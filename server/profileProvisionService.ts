import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getAdminApp, getFirebaseAppletConfig } from './authGuard.ts';
import {
  buildServerNewUserDocument,
  evaluateOneTimeReferralLinkEligibility,
  extractRawReferralCodeFromBody,
  isEligibleActiveReseller,
  resolveNewRetailerReferralOutcome,
  resolveServerProvisionRole,
  type ServerEnsureProfileBody,
} from '../src/utils/serverProfileProvision.ts';
import {
  SHOP_CATEGORIES,
  type ManufacturerStatus,
  type ResellerStatus,
  type ShopCategory,
  type SubscriptionPlan,
  type SubscriptionStatus,
  type UserProfile,
  type UserRole,
} from '../src/types/models.ts';
import { normalizeBrandList, normalizeKeywordList } from '../src/utils/manufacturerScope.ts';
import {
  generateReferralCode,
  isValidReferralCode,
  normalizeReferralCode,
} from '../src/utils/subscription.ts';
import { safeTimestampToMillis } from '../src/utils/timestamp.ts';

export class ProfileProvisionHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let cachedDb: Firestore | null = null;

function getProvisionAdminDb(): Firestore {
  if (cachedDb) return cachedDb;
  const app = getAdminApp();
  const { firestoreDatabaseId } = getFirebaseAppletConfig();
  cachedDb =
    firestoreDatabaseId && firestoreDatabaseId !== '(default)'
      ? getFirestore(app, firestoreDatabaseId)
      : getFirestore(app);
  return cachedDb;
}

function mapAdminDocToUserProfile(uid: string, d: Record<string, unknown>): UserProfile {
  const rawCategory = typeof d.shopCategory === 'string' ? d.shopCategory : '';
  const shopCategory: ShopCategory | '' = SHOP_CATEGORIES.includes(rawCategory as ShopCategory)
    ? (rawCategory as ShopCategory)
    : '';

  const role: UserRole =
    d.role === 'super_admin'
      ? 'super_admin'
      : d.role === 'reseller'
        ? 'reseller'
        : d.role === 'manufacturer'
          ? 'manufacturer'
          : 'retailer';

  const rawSubStatus = d.subscriptionStatus;
  const subscriptionStatus: SubscriptionStatus | undefined =
    rawSubStatus === 'inactive' ||
    rawSubStatus === 'pending_verification' ||
    rawSubStatus === 'active' ||
    rawSubStatus === 'expired'
      ? rawSubStatus
      : undefined;

  const subscriptionPlan: SubscriptionPlan | undefined =
    d.subscriptionPlan === 'monthly' || d.subscriptionPlan === 'yearly'
      ? d.subscriptionPlan
      : undefined;

  const resellerStatus: ResellerStatus | undefined =
    d.resellerStatus === 'active' || d.resellerStatus === 'suspended'
      ? d.resellerStatus
      : undefined;

  const rawMfgStatus = d.manufacturerStatus;
  const manufacturerStatus: ManufacturerStatus | undefined =
    rawMfgStatus === 'pending_approval' ||
    rawMfgStatus === 'active' ||
    rawMfgStatus === 'suspended'
      ? rawMfgStatus
      : undefined;

  const assignedBrands = Array.isArray(d.assignedBrands)
    ? normalizeBrandList(d.assignedBrands.filter((b): b is string => typeof b === 'string'))
    : undefined;

  const approvedKeywords = Array.isArray(d.approvedKeywords)
    ? normalizeKeywordList(d.approvedKeywords.filter((k): k is string => typeof k === 'string'))
    : undefined;

  const excludedKeywords = Array.isArray(d.excludedKeywords)
    ? normalizeKeywordList(d.excludedKeywords.filter((k): k is string => typeof k === 'string'))
    : undefined;

  const subStartMs = safeTimestampToMillis(d.subscriptionStartAt);
  const subExpiresMs = safeTimestampToMillis(d.subscriptionExpiresAt);
  const referredAtMs =
    typeof d.referredAtMs === 'number' && Number.isFinite(d.referredAtMs) && d.referredAtMs > 0
      ? Math.floor(d.referredAtMs)
      : undefined;

  return {
    uid,
    email: String(d.email ?? ''),
    role,
    shopName: String(d.shopName ?? ''),
    ownerName: d.ownerName ? String(d.ownerName) : '',
    phone: d.phone ? String(d.phone) : '',
    shopCategory,
    address: d.address ? String(d.address) : '',
    state: d.state ? String(d.state) : '',
    city: d.city ? String(d.city) : '',
    pincode: d.pincode ? String(d.pincode) : '',
    gstin: d.gstin ? String(d.gstin) : '',
    receiptFooter: d.receiptFooter ? String(d.receiptFooter) : '',
    referredByResellerUid: d.referredByResellerUid ? String(d.referredByResellerUid) : undefined,
    referredByCode: d.referredByCode ? String(d.referredByCode) : undefined,
    referredAtMs,
    subscriptionStatus,
    subscriptionPlan,
    subscriptionStartAtMs: subStartMs > 0 ? subStartMs : undefined,
    subscriptionExpiresAtMs: subExpiresMs > 0 ? subExpiresMs : undefined,
    fullName: d.fullName ? String(d.fullName) : undefined,
    upiId: d.upiId ? String(d.upiId) : undefined,
    referralCode: d.referralCode ? String(d.referralCode) : undefined,
    resellerStatus,
    assignedCompanyName: d.assignedCompanyName ? String(d.assignedCompanyName) : undefined,
    assignedBrands,
    approvedKeywords,
    excludedKeywords,
    manufacturerStatus,
    contactPerson: d.contactPerson ? String(d.contactPerson) : undefined,
    contactPhone: d.contactPhone ? String(d.contactPhone) : undefined,
    createdAtMs: safeTimestampToMillis(d.createdAt),
    updatedAtMs: safeTimestampToMillis(d.updatedAt),
  };
}

/**
 * Authoritatively resolves an active reseller partner by referral code.
 * Checks `referral_codes/{code}` first and falls back to querying `users` by `referralCode`
 * (filtering `role === 'reseller'` and `resellerStatus !== 'suspended'` without requiring a composite index).
 */
async function resolveActiveResellerByCode(
  db: Firestore,
  rawCode: string,
  excludeRetailerUid: string,
): Promise<{ resellerUid: string; code: string; resellerName: string } | null> {
  const cleanCode = normalizeReferralCode(rawCode);
  if (!cleanCode || !isValidReferralCode(cleanCode)) return null;

  // 1. Primary lookup via `referral_codes/{cleanCode}`
  const refSnap = await db.collection('referral_codes').doc(cleanCode).get();
  if (refSnap.exists) {
    const refData = refSnap.data() as Record<string, unknown> | undefined;
    const resellerUid = typeof refData?.resellerUid === 'string' ? refData.resellerUid.trim() : '';
    if (refData?.active === true && resellerUid && resellerUid !== excludeRetailerUid) {
      const userSnap = await db.collection('users').doc(resellerUid).get();
      if (!userSnap.exists) {
        return {
          resellerUid,
          code: cleanCode,
          resellerName: String(refData.resellerName ?? 'Reseller Partner'),
        };
      }
      const ud = (userSnap.data() ?? {}) as Record<string, unknown>;
      if (
        isEligibleActiveReseller(
          {
            uid: resellerUid,
            role: ud.role,
            resellerStatus: ud.resellerStatus,
            referralCode: ud.referralCode,
            fullName: ud.fullName,
            shopName: ud.shopName,
          },
          excludeRetailerUid,
          cleanCode,
        )
      ) {
        return {
          resellerUid,
          code: cleanCode,
          resellerName: String(ud.fullName || refData.resellerName || 'Reseller Partner'),
        };
      }
    }
  }

  // 2. Fallback lookup in `users` collection by single-field `referralCode` index
  const usersSnap = await db
    .collection('users')
    .where('referralCode', '==', cleanCode)
    .limit(5)
    .get();

  for (const docSnap of usersSnap.docs) {
    const ud = (docSnap.data() ?? {}) as Record<string, unknown>;
    if (
      isEligibleActiveReseller(
        {
          uid: docSnap.id,
          role: ud.role,
          resellerStatus: ud.resellerStatus,
          referralCode: ud.referralCode,
          fullName: ud.fullName,
          shopName: ud.shopName,
        },
        excludeRetailerUid,
        cleanCode,
      )
    ) {
      return {
        resellerUid: docSnap.id,
        code: cleanCode,
        resellerName: String(ud.fullName || ud.shopName || 'Reseller Partner'),
      };
    }
  }

  return null;
}

/**
 * Verifies a user's Firestore profile exists or atomically creates it with strict server-enforced
 * role defaults. NEVER overwrites an existing `users/{uid}` document.
 */
export async function ensureUserProfileServer(
  decoded: DecodedIdToken,
  rawBody: unknown,
): Promise<{ profile: UserProfile; created: boolean; referralWarning?: string }> {
  const db = getProvisionAdminDb();
  const uid = decoded.uid;
  const userRef = db.collection('users').doc(uid);

  // Fast path: if profile already exists, return it immediately without any write
  // (existing retailers NEVER have their referredByCode / reseller mapping overwritten).
  const existingSnap = await userRef.get();
  if (existingSnap.exists) {
    return {
      profile: mapAdminDocToUserProfile(uid, (existingSnap.data() ?? {}) as Record<string, unknown>),
      created: false,
    };
  }

  const body: ServerEnsureProfileBody =
    rawBody && typeof rawBody === 'object' ? (rawBody as ServerEnsureProfileBody) : {};

  const targetRole = resolveServerProvisionRole(decoded, body.role);

  // For new retailer sign-ups with an optional referralCode, look up the matching active reseller.
  // Invalid or unmatched codes NEVER block onboarding.
  const rawReferralInput = targetRole === 'retailer' ? extractRawReferralCodeFromBody(body) : '';
  const matchedReseller =
    targetRole === 'retailer' && rawReferralInput
      ? await resolveActiveResellerByCode(db, rawReferralInput, uid)
      : null;
  const nowMs = Date.now();
  const { verifiedReferral, referralWarning } = resolveNewRetailerReferralOutcome({
    rawInput: rawReferralInput,
    matchedReseller,
    nowMs,
  });

  // For resellers, prepare candidate referral codes so the transaction can reserve one atomically.
  const resellerCandidates: string[] = [];
  if (targetRole === 'reseller') {
    const preview = buildServerNewUserDocument(decoded, body);
    const fullName = String(preview.fields.fullName ?? 'QuickBill Partner');
    for (let attempt = 0; attempt < 5; attempt++) {
      const suffix =
        attempt === 0
          ? uid.slice(-4)
          : `${uid.slice(-2)}${Math.random().toString(36).slice(2, 5)}`;
      const candidate = generateReferralCode(fullName, suffix);
      if (candidate && !resellerCandidates.includes(candidate)) {
        resellerCandidates.push(candidate);
      }
    }
    resellerCandidates.push(
      normalizeReferralCode(`QB-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`),
    );
  }

  const txResult = await db.runTransaction(async (tx) => {
    const freshSnap = await tx.get(userRef);
    if (freshSnap.exists) {
      return {
        profile: mapAdminDocToUserProfile(uid, (freshSnap.data() ?? {}) as Record<string, unknown>),
        created: false,
      };
    }

    let reservedCode = '';
    if (targetRole === 'reseller') {
      for (const candidate of resellerCandidates) {
        const codeRef = db.collection('referral_codes').doc(candidate);
        const codeSnap = await tx.get(codeRef);
        if (!codeSnap.exists) {
          reservedCode = candidate;
          break;
        }
      }
    }

    const { fields } = buildServerNewUserDocument(decoded, body, {
      verifiedReferral,
      reservedReferralCode: reservedCode || undefined,
      nowMs,
    });

    const docPayload: Record<string, unknown> = {
      ...fields,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    tx.create(userRef, docPayload);

    if (targetRole === 'reseller' && reservedCode) {
      const codeRef = db.collection('referral_codes').doc(reservedCode);
      tx.create(codeRef, {
        code: reservedCode,
        resellerUid: uid,
        resellerName: String(fields.fullName ?? 'QuickBill Partner'),
        active: true,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    return {
      profile: mapAdminDocToUserProfile(uid, {
        ...fields,
        createdAt: nowMs,
        updatedAt: nowMs,
      }),
      created: true,
      ...(referralWarning ? { referralWarning } : {}),
    };
  });

  return txResult;
}

/**
 * Post-signup one-time safeguard for new retailers (e.g., Google Sign-In directly from the Sign-In tab)
 * to link a reseller referral code strictly while `referredByCode` is empty and they have
 * 0 approved paid subscriptions. Once linked, the mapping is locked permanently.
 */
export async function linkRetailerReferralServer(
  decoded: DecodedIdToken,
  rawBody: unknown,
): Promise<{
  referredByCode: string;
  referredByResellerUid: string;
  referredAtMs: number;
  resellerName: string;
}> {
  const db = getProvisionAdminDb();
  const uid = decoded.uid;
  const rawReferralCode =
    rawBody && typeof rawBody === 'object'
      ? (rawBody as { referralCode?: unknown }).referralCode
      : '';

  const userRef = db.collection('users').doc(uid);
  const initialUserSnap = await userRef.get();
  if (!initialUserSnap.exists) {
    throw new ProfileProvisionHttpError(404, 'Retailer account profile not found.');
  }
  const initialData = (initialUserSnap.data() ?? {}) as Record<string, unknown>;

  // Count approved subscription payments for this retailer (single-field retailerUid index)
  const paymentsSnap = await db
    .collection('subscription_payments')
    .where('retailerUid', '==', uid)
    .get();
  const approvedCount = paymentsSnap.docs.filter((d) => d.data().status === 'approved').length;

  const eligibility = evaluateOneTimeReferralLinkEligibility({
    role: initialData.role,
    existingReferredByCode: initialData.referredByCode,
    existingReferredByResellerUid: initialData.referredByResellerUid,
    approvedSubscriptionCount: approvedCount,
    rawReferralCode,
  });
  if (!eligibility.ok) {
    throw new ProfileProvisionHttpError(eligibility.status, eligibility.error);
  }

  const match = await resolveActiveResellerByCode(db, eligibility.cleanCode, uid);
  if (!match) {
    throw new ProfileProvisionHttpError(
      400,
      'Referral code not found or partner account is inactive. Please check the code and try again.',
    );
  }

  const referredAtMs = Date.now();
  await db.runTransaction(async (tx) => {
    const freshSnap = await tx.get(userRef);
    if (!freshSnap.exists) {
      throw new ProfileProvisionHttpError(404, 'Retailer account profile not found.');
    }
    const freshData = (freshSnap.data() ?? {}) as Record<string, unknown>;
    const recheck = evaluateOneTimeReferralLinkEligibility({
      role: freshData.role,
      existingReferredByCode: freshData.referredByCode,
      existingReferredByResellerUid: freshData.referredByResellerUid,
      approvedSubscriptionCount: approvedCount,
      rawReferralCode: match.code,
    });
    if (!recheck.ok) {
      throw new ProfileProvisionHttpError(recheck.status, recheck.error);
    }

    tx.update(userRef, {
      referredByCode: match.code,
      referredByResellerUid: match.resellerUid,
      referredAtMs,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  return {
    referredByCode: match.code,
    referredByResellerUid: match.resellerUid,
    referredAtMs,
    resellerName: match.resellerName,
  };
}
