import {
  FIELD_LIMITS,
  SUBSCRIPTION_LIMITS,
  type UserRole,
} from '../types/models';
import { clampText } from './format';
import { isValidReferralCode, isValidUpiId, normalizeReferralCode } from './subscription';

export const BOOTSTRAPPED_SUPER_ADMIN_EMAIL = 'houseofnari797@gmail.com';

export interface VerifiedTokenIdentity {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  firebase?: {
    sign_in_provider?: string;
    identities?: {
      email?: string[];
    };
  };
}

export interface ServerEnsureProfileBody {
  role?: unknown;
  requestedShopName?: unknown;
  referralCode?: unknown;
  referredByCode?: unknown;
  resellerInput?: {
    fullName?: unknown;
    phone?: unknown;
    city?: unknown;
    upiId?: unknown;
  };
  manufacturerInput?: {
    companyName?: unknown;
    contactPerson?: unknown;
    contactPhone?: unknown;
  };
}

/**
 * Extracts and normalizes an optional referral code from either `referralCode` or
 * legacy `referredByCode` request fields.
 */
export function extractRawReferralCodeFromBody(body: ServerEnsureProfileBody): string {
  const candidate =
    typeof body.referralCode === 'string' && body.referralCode.trim()
      ? body.referralCode
      : typeof body.referredByCode === 'string'
        ? body.referredByCode
        : '';
  return candidate.trim();
}

export function extractNormalizedReferralCode(body: ServerEnsureProfileBody): string {
  const raw = extractRawReferralCodeFromBody(body);
  return raw ? normalizeReferralCode(raw) : '';
}

export function resolveVerifiedTokenEmail(decoded: VerifiedTokenIdentity): string {
  const direct = typeof decoded.email === 'string' ? decoded.email.trim() : '';
  if (direct) return clampText(direct, 254);
  const identityEmails = decoded.firebase?.identities?.email;
  if (Array.isArray(identityEmails)) {
    const first = identityEmails.find((e): e is string => typeof e === 'string' && e.trim().length > 0);
    if (first) return clampText(first.trim(), 254);
  }
  return '';
}

export function isVerifiedBootstrappedAdmin(decoded: VerifiedTokenIdentity): boolean {
  const directEmail = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
  if (directEmail === BOOTSTRAPPED_SUPER_ADMIN_EMAIL && decoded.email_verified === true) {
    return true;
  }
  const provider = decoded.firebase?.sign_in_provider;
  const identityEmails = decoded.firebase?.identities?.email;
  if (provider === 'google.com' && Array.isArray(identityEmails)) {
    return identityEmails.some(
      (e) => typeof e === 'string' && e.trim().toLowerCase() === BOOTSTRAPPED_SUPER_ADMIN_EMAIL,
    );
  }
  return false;
}

/**
 * Strictly resolves the allowed role for a newly provisioned profile.
 * Never allows `'super_admin'` from untrusted request input — only from verified admin token claims.
 */
export function resolveServerProvisionRole(
  decoded: VerifiedTokenIdentity,
  rawRequestedRole: unknown,
): UserRole {
  if (isVerifiedBootstrappedAdmin(decoded)) {
    return 'super_admin';
  }
  if (rawRequestedRole === 'manufacturer') return 'manufacturer';
  if (rawRequestedRole === 'reseller') return 'reseller';
  return 'retailer';
}

export interface VerifiedReferralAttribution {
  resellerUid: string;
  code: string;
  referredAtMs?: number;
  resellerName?: string;
}

export interface ActiveResellerCandidate {
  uid: string;
  role?: unknown;
  resellerStatus?: unknown;
  referralCode?: unknown;
  fullName?: unknown;
  shopName?: unknown;
}

/**
 * Validates whether a candidate user record is an eligible active reseller for a given retailer.
 * Blocks non-resellers, suspended resellers, and self-referrals.
 */
export function isEligibleActiveReseller(
  candidate: ActiveResellerCandidate | null | undefined,
  retailerUid: string,
  expectedCode?: string,
): boolean {
  if (!candidate || !candidate.uid || candidate.uid === retailerUid) return false;
  if (candidate.role !== 'reseller') return false;
  if (candidate.resellerStatus === 'suspended') return false;
  if (expectedCode) {
    const cleanExpected = normalizeReferralCode(expectedCode);
    const cleanCandidate = normalizeReferralCode(
      typeof candidate.referralCode === 'string' ? candidate.referralCode : '',
    );
    if (cleanCandidate && cleanExpected && cleanCandidate !== cleanExpected) {
      return false;
    }
  }
  return true;
}

/**
 * Evaluates whether a retailer account is eligible for the one-time post-signup referral link.
 * Only permitted when role === 'retailer', no existing referral mapping exists, and
 * the retailer has 0 approved paid subscriptions.
 */
export function evaluateOneTimeReferralLinkEligibility(params: {
  role: unknown;
  existingReferredByCode?: unknown;
  existingReferredByResellerUid?: unknown;
  approvedSubscriptionCount: number;
  rawReferralCode: unknown;
}): { ok: true; cleanCode: string } | { ok: false; status: number; error: string } {
  if (params.role !== 'retailer') {
    return {
      ok: false,
      status: 403,
      error: 'Only retailer accounts can link a reseller referral code.',
    };
  }
  const hasExistingCode =
    typeof params.existingReferredByCode === 'string' &&
    params.existingReferredByCode.trim().length > 0;
  const hasExistingUid =
    typeof params.existingReferredByResellerUid === 'string' &&
    params.existingReferredByResellerUid.trim().length > 0;
  if (hasExistingCode || hasExistingUid) {
    return {
      ok: false,
      status: 409,
      error: 'This shop is already linked to a reseller partner and cannot be changed.',
    };
  }
  if (params.approvedSubscriptionCount > 0) {
    return {
      ok: false,
      status: 409,
      error: 'A referral code can only be linked before your first approved paid subscription.',
    };
  }
  const cleanCode = normalizeReferralCode(
    typeof params.rawReferralCode === 'string' ? params.rawReferralCode : '',
  );
  if (!cleanCode || !isValidReferralCode(cleanCode)) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid reseller referral code (e.g., QB-RAHULXYZ).',
    };
  }
  return { ok: true, cleanCode };
}

/**
 * Resolves the referral attribution write result for a new retailer sign-up without ever
 * blocking onboarding if a referral code is empty, malformed, or unmatched.
 */
export function resolveNewRetailerReferralOutcome(params: {
  rawInput: string;
  matchedReseller: { resellerUid: string; code: string; resellerName?: string } | null;
  nowMs?: number;
}): {
  verifiedReferral: VerifiedReferralAttribution | null;
  referralWarning?: string;
} {
  const trimmed = params.rawInput.trim();
  if (!trimmed) {
    return { verifiedReferral: null };
  }
  const cleanCode = normalizeReferralCode(trimmed);
  if (!cleanCode || !isValidReferralCode(cleanCode) || !params.matchedReseller) {
    return {
      verifiedReferral: null,
      referralWarning:
        'Referral code was not recognized or is inactive. Your retailer account was created normally—you can link a valid partner code once from Profile or Subscription before paying.',
    };
  }
  return {
    verifiedReferral: {
      resellerUid: params.matchedReseller.resellerUid,
      code: normalizeReferralCode(params.matchedReseller.code),
      referredAtMs: Math.floor(params.nowMs ?? Date.now()),
      resellerName: params.matchedReseller.resellerName,
    },
  };
}

/**
 * Builds a strictly sanitized, privilege-safe new-user document payload (without timestamps)
 * for server-side Admin Firestore provisioning.
 */
export function buildServerNewUserDocument(
  decoded: VerifiedTokenIdentity,
  body: ServerEnsureProfileBody,
  options?: {
    verifiedReferral?: VerifiedReferralAttribution | null;
    reservedReferralCode?: string;
    nowMs?: number;
  },
): { role: UserRole; fields: Record<string, unknown> } {
  const email = resolveVerifiedTokenEmail(decoded);
  const role = resolveServerProvisionRole(decoded, body.role);
  const requestedShopName =
    typeof body.requestedShopName === 'string' ? body.requestedShopName : '';
  const tokenDisplayName = typeof decoded.name === 'string' ? decoded.name.trim() : '';
  const emailPrefix = email.includes('@') ? email.split('@')[0].trim() : '';

  if (role === 'super_admin') {
    const shopName =
      clampText(requestedShopName, FIELD_LIMITS.SHOP_NAME_MAX) || 'Catalog Administration';
    return {
      role: 'super_admin',
      fields: {
        email,
        role: 'super_admin',
        shopName,
      },
    };
  }

  if (role === 'manufacturer') {
    const mfg = body.manufacturerInput && typeof body.manufacturerInput === 'object'
      ? body.manufacturerInput
      : undefined;
    const rawCompany = typeof mfg?.companyName === 'string' ? mfg.companyName : '';
    const rawContact = typeof mfg?.contactPerson === 'string' ? mfg.contactPerson : '';
    const rawPhone = typeof mfg?.contactPhone === 'string' ? mfg.contactPhone : '';

    const shopName =
      clampText(rawCompany || requestedShopName || tokenDisplayName || emailPrefix, FIELD_LIMITS.SHOP_NAME_MAX) ||
      'Manufacturer Account';
    const contactPerson = clampText(
      rawContact || tokenDisplayName || emailPrefix || 'Brand Contact',
      FIELD_LIMITS.OWNER_NAME_MAX,
    );
    const contactPhone = clampText(rawPhone, FIELD_LIMITS.PHONE_MAX);

    return {
      role: 'manufacturer',
      fields: {
        email,
        role: 'manufacturer',
        shopName,
        assignedCompanyName: '',
        assignedBrands: [],
        approvedKeywords: [],
        excludedKeywords: [],
        manufacturerStatus: 'pending_approval',
        contactPerson,
        contactPhone,
      },
    };
  }

  if (role === 'reseller') {
    const res = body.resellerInput && typeof body.resellerInput === 'object'
      ? body.resellerInput
      : undefined;
    const rawFullName = typeof res?.fullName === 'string' ? res.fullName : '';
    const rawPhone = typeof res?.phone === 'string' ? res.phone : '';
    const rawCity = typeof res?.city === 'string' ? res.city : '';
    const rawUpi = typeof res?.upiId === 'string' ? res.upiId : '';

    const fullName =
      clampText(
        rawFullName || requestedShopName || tokenDisplayName || emailPrefix,
        SUBSCRIPTION_LIMITS.FULL_NAME_MAX,
      ) || 'QuickBill Partner';
    const shopName =
      clampText(`Partner — ${fullName}`, FIELD_LIMITS.SHOP_NAME_MAX) || 'QuickBill Partner';
    const cleanUpi = clampText(rawUpi, SUBSCRIPTION_LIMITS.UPI_ID_MAX);
    const safeUpi = cleanUpi && isValidUpiId(cleanUpi) ? cleanUpi : '';

    const fields: Record<string, unknown> = {
      email,
      role: 'reseller',
      shopName,
      fullName,
      phone: clampText(rawPhone, FIELD_LIMITS.PHONE_MAX),
      city: clampText(rawCity, FIELD_LIMITS.CITY_MAX),
      upiId: safeUpi,
      resellerStatus: 'active',
    };

    const reservedCode = normalizeReferralCode(options?.reservedReferralCode);
    if (reservedCode.length >= 4 && reservedCode.length <= 24) {
      fields.referralCode = reservedCode;
    }

    return { role: 'reseller', fields };
  }

  // Default: retailer
  const shopName =
    clampText(requestedShopName, FIELD_LIMITS.SHOP_NAME_MAX) || 'My Retail Store';
  const fields: Record<string, unknown> = {
    email,
    role: 'retailer',
    shopName,
    subscriptionStatus: 'inactive',
  };

  const verifiedRef = options?.verifiedReferral;
  if (verifiedRef && verifiedRef.resellerUid && verifiedRef.code) {
    const cleanCode = normalizeReferralCode(verifiedRef.code);
    const cleanUid = clampText(verifiedRef.resellerUid, 128);
    if (cleanUid && cleanCode.length >= 4 && cleanCode.length <= 24) {
      fields.referredByResellerUid = cleanUid;
      fields.referredByCode = cleanCode;
      fields.referredAtMs =
        typeof verifiedRef.referredAtMs === 'number' &&
        Number.isFinite(verifiedRef.referredAtMs) &&
        verifiedRef.referredAtMs > 0
          ? Math.floor(verifiedRef.referredAtMs)
          : Math.floor(options?.nowMs ?? Date.now());
    }
  }

  return { role: 'retailer', fields };
}
