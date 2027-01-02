import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocFromServer,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  CommissionType,
  CustomProduct,
  DailyPnlDoc,
  ExcelCatalogRow,
  FIELD_LIMITS,
  GlobalProduct,
  InlineVariant,
  InquiryStatus,
  LandingPageConfig,
  ManufacturerCmsConfig,
  ManufacturerInquiryInput,
  ManufacturerSignupInput,
  ManufacturerStatus,
  MergedProduct,
  PaymentMode,
  PincodeCluster,
  ReferralCodeDoc,
  ResellerCmsConfig,
  ResellerCommission,
  ResellerProfileInput,
  ResellerStatus,
  RetailerOverride,
  RetailerProfileInput,
  SalesBill,
  SalesBillItem,
  SHOP_CATEGORIES,
  ShopCategory,
  SUBSCRIPTION_LIMITS,
  SubscriptionConfig,
  SubscriptionPayment,
  SubscriptionPlan,
  SubscriptionStatus,
  UserProfile,
  UserRole,
  WholesaleBill,
  WholesaleBillItem,
} from '../types/models';
import {
  sanitizeHttpsUrl,
  sanitizeImageList,
} from '../utils/blinkitNormalizer';
import {
  computeSalesTotals,
  computeWholesaleStockDeltas,
  computeWholesaleTotal,
  isLooseProduct,
  roundQty,
} from '../utils/billing';
import { clampText, round2, todayISO } from '../utils/format';
import { GlobalProductInput, sanitizeBarcode } from '../utils/inventory';
import { extractCompanyName } from '../utils/companyExtractor';
import {
  type CommittedTelemetryKeys,
  TELEMETRY_FLUSH_SKU_THRESHOLD,
  telemetryFlushQueue,
} from '../utils/telemetryFlushQueue';
import { normalizePincode, parsePincodeList, resolveRetailerState } from '../utils/indianGeo';
import { normalizeBrandList, normalizeKeywordList } from '../utils/manufacturerScope';
import { clampUtf8, DEFAULT_LANDING_CONFIG, validateLandingConfig } from '../utils/landingDefaults';
import {
  DEFAULT_MANUFACTURER_CMS_CONFIG,
  validateManufacturerCmsConfig,
} from '../utils/manufacturerCmsDefaults';
import { sanitizeProductAttributes } from '../utils/productSanitizer';
import {
  buildNewUserProfileFields,
  validateManufacturerInquiry,
  validateRetailerProfile,
} from '../utils/profile';
import {
  DEFAULT_RESELLER_CMS_CONFIG,
  validateResellerCmsConfig,
} from '../utils/resellerCmsDefaults';
import {
  buildCommissionDocId,
  computeExtendedExpiryMs,
  computeTieredResellerCommission,
  DEFAULT_SUBSCRIPTION_CONFIG,
  generateReferralCode,
  isValidReferralCode,
  isValidUpiId,
  isValidUtrNumber,
  normalizeReferralCode,
  resolveCommissionType,
  validateSubscriptionConfig,
} from '../utils/subscription';
import { auth, db } from './firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';
import { safeTimestampToMillis } from '../utils/timestamp';

const BOOTSTRAPPED_ADMIN_EMAIL = 'houseofnari797@gmail.com';
const MAX_BATCH_SIZE = 400;

export function timestampToMs(value: unknown): number {
  return safeTimestampToMillis(value);
}

export function mapUserProfileData(uid: string, d: Record<string, unknown>): UserProfile {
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

  const subStartMs = timestampToMs(d.subscriptionStartAt);
  const subExpiresMs = timestampToMs(d.subscriptionExpiresAt);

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
    referredAtMs:
      typeof d.referredAtMs === 'number' && Number.isFinite(d.referredAtMs) && d.referredAtMs > 0
        ? Math.floor(d.referredAtMs)
        : undefined,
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
    createdAtMs: timestampToMs(d.createdAt),
    updatedAtMs: timestampToMs(d.updatedAt),
  };
}

function isOfflineFirestoreError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    msg.includes('client is offline') ||
    msg.includes('could not reach cloud firestore')
  );
}

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return mapUserProfileData(uid, snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

function isPermissionDeniedFirestoreError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
}

/**
 * Retries a Firestore operation once after force-refreshing the active Firebase Auth ID token.
 * Prevents transient PERMISSION_DENIED errors right after switching Google accounts (for example,
 * signing out of Super Admin and signing into a new Google user while Firestore's multi-tab
 * credential stream finishes switching tokens).
 */
async function runWithFreshAuthRetry<T>(uid: string, op: () => Promise<T>): Promise<T> {
  const delays = [400, 900];
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await op();
    } catch (error) {
      lastError = error;
      if (
        attempt === delays.length ||
        !isPermissionDeniedFirestoreError(error) ||
        auth.currentUser?.uid !== uid
      ) {
        throw error;
      }
      try {
        await auth.currentUser.getIdToken(true);
      } catch {
        // Fall through to retry with current token
      }
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
  throw lastError;
}

/**
 * Verified server-side fallback for new-user profile creation (`POST /api/auth/ensure-profile`).
 * Uses the caller's Firebase ID token; the server never overwrites an existing user document and
 * strictly enforces default role privileges.
 */
async function ensureUserProfileViaServer(
  uid: string,
  body: Record<string, unknown>,
): Promise<{ profile: UserProfile; created: boolean; referralWarning?: string } | null> {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid) return null;
  try {
    const token = await currentUser.getIdToken(true).catch(() => currentUser.getIdToken());
    if (!token) return null;
    const res = await fetch('/api/auth/ensure-profile', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    const rawText = await res.text();
    let parsed: {
      profile?: UserProfile;
      created?: boolean;
      referralWarning?: string;
      error?: string;
    } | null = null;
    try {
      parsed = rawText
        ? (JSON.parse(rawText) as {
            profile?: UserProfile;
            created?: boolean;
            referralWarning?: string;
            error?: string;
          })
        : null;
    } catch {
      parsed = null;
    }
    if (res.ok && parsed?.profile && parsed.profile.uid === uid) {
      return {
        profile: parsed.profile,
        created: Boolean(parsed.created),
        referralWarning:
          typeof parsed.referralWarning === 'string' && parsed.referralWarning.trim()
            ? parsed.referralWarning.trim()
            : undefined,
      };
    }
    console.warn(
      'Server profile provisioning fallback returned non-OK:',
      res.status,
      parsed?.error || rawText.slice(0, 160),
    );
    return null;
  } catch (err) {
    console.warn('Server profile provisioning fallback request failed:', err);
    return null;
  }
}

/**
 * Authoritative server lookup for `users/{uid}` so persistent local cache misses
 * never trigger a conflicting `setDoc` (evaluated as `update`) against an existing user doc.
 */
async function fetchUserProfileAuthoritative(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await runWithFreshAuthRetry(uid, () => getDocFromServer(doc(db, 'users', uid)));
    if (!snap.exists()) return null;
    return mapUserProfileData(uid, snap.data() as Record<string, unknown>);
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      return fetchUserProfile(uid);
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function lookupReferralCode(rawCode: string): Promise<ReferralCodeDoc | null> {
  const code = normalizeReferralCode(rawCode);
  if (!code || !isValidReferralCode(code)) return null;
  const path = `referral_codes/${code}`;
  try {
    const snap = await getDoc(doc(db, 'referral_codes', code));
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    if (d.active !== true) return null;
    return {
      code: String(d.code ?? code),
      resellerUid: String(d.resellerUid ?? ''),
      resellerName: String(d.resellerName ?? ''),
      active: Boolean(d.active),
      createdAtMs: timestampToMs(d.createdAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export interface EnsureUserProfileOptions {
  requestedShopName?: string;
  isGoogleVerifiedAdmin?: boolean;
  referralCode?: string;
  referredByResellerUid?: string;
  referredByCode?: string;
  onReferralWarning?: (warning: string) => void;
  role?: 'retailer' | 'reseller' | 'manufacturer';
  resellerInput?: ResellerProfileInput;
  manufacturerInput?: ManufacturerSignupInput;
}

const inFlightEnsureByUid = new Map<string, Promise<UserProfile>>();

async function referralCodeExistsAuthoritative(code: string): Promise<boolean> {
  try {
    const snap = await getDocFromServer(doc(db, 'referral_codes', code));
    return snap.exists();
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      const snap = await getDoc(doc(db, 'referral_codes', code));
      return snap.exists();
    }
    throw error;
  }
}

async function reserveUniqueReferralCode(
  fullName: string,
  uid: string,
  forceRandom = false,
): Promise<string> {
  let referralCode = '';
  for (let attempt = 0; attempt < 6; attempt++) {
    const suffix =
      attempt === 0 && !forceRandom
        ? uid.slice(-4)
        : `${uid.slice(-2)}${Math.random().toString(36).slice(2, 5)}`;
    const candidate = generateReferralCode(fullName, suffix);
    const exists = await referralCodeExistsAuthoritative(candidate);
    if (!exists) {
      referralCode = candidate;
      break;
    }
  }
  if (!referralCode) {
    referralCode = normalizeReferralCode(
      `QB-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    );
  }
  return referralCode;
}

async function ensureUserProfileInternal(
  uid: string,
  email: string,
  emailVerified: boolean,
  requestedShopName?: string,
  isGoogleVerifiedAdmin = false,
  options?: EnsureUserProfileOptions,
): Promise<UserProfile> {
  const existing = await fetchUserProfileAuthoritative(uid);
  if (existing) return existing;

  const normalizedEmail = clampText(email, 254);
  const isAdmin =
    isGoogleVerifiedAdmin ||
    Boolean(options?.isGoogleVerifiedAdmin) ||
    (emailVerified && normalizedEmail.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL);

  const requestedRole: UserRole =
    options?.role === 'reseller' && !isAdmin
      ? 'reseller'
      : options?.role === 'manufacturer' && !isAdmin
        ? 'manufacturer'
        : 'retailer';
  const role: UserRole = isAdmin ? 'super_admin' : requestedRole;
  const path = `users/${uid}`;

  if (role === 'manufacturer') {
    const mfg = options?.manufacturerInput;
    const baseFields = buildNewUserProfileFields({
      email: normalizedEmail,
      role: 'manufacturer',
      requestedShopName,
      manufacturerCompanyName: mfg?.companyName,
      manufacturerContactPerson: mfg?.contactPerson,
      manufacturerContactPhone: mfg?.contactPhone,
    });
    const payload: Record<string, unknown> = {
      ...baseFields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await runWithFreshAuthRetry(uid, () => setDoc(doc(db, 'users', uid), payload));
      const now = Date.now();
      return {
        uid,
        email: String(baseFields.email),
        role: 'manufacturer',
        shopName: String(baseFields.shopName),
        assignedCompanyName: '',
        assignedBrands: [],
        approvedKeywords: [],
        excludedKeywords: [],
        manufacturerStatus: 'pending_approval',
        contactPerson: String(baseFields.contactPerson ?? ''),
        contactPhone: String(baseFields.contactPhone ?? ''),
        createdAtMs: now,
        updatedAtMs: now,
      };
    } catch (error) {
      const racedExisting = await fetchUserProfileAuthoritative(uid).catch(() => null);
      if (racedExisting) return racedExisting;
      if (isPermissionDeniedFirestoreError(error)) {
        const serverRes = await ensureUserProfileViaServer(uid, {
          role: 'manufacturer',
          requestedShopName,
          manufacturerInput: mfg,
        });
        if (serverRes) return serverRes.profile;
      }
      handleFirestoreError(error, OperationType.CREATE, path, {
        attemptedRole: role,
        payloadKeys: Object.keys(payload),
        shopNameLen: String(baseFields.shopName ?? '').length,
      });
    }
  }

  if (role === 'reseller') {
    const input = options?.resellerInput;
    const fullName =
      clampText(
        input?.fullName || requestedShopName || 'QuickBill Partner',
        SUBSCRIPTION_LIMITS.FULL_NAME_MAX,
      ) || 'QuickBill Partner';
    const phone = clampText(input?.phone || '', FIELD_LIMITS.PHONE_MAX);
    const city = clampText(input?.city || '', FIELD_LIMITS.CITY_MAX);
    const upiId = clampText(input?.upiId || '', SUBSCRIPTION_LIMITS.UPI_ID_MAX);
    if (upiId && !isValidUpiId(upiId)) {
      throw new Error('Enter a valid payout UPI ID (e.g., name@upi).');
    }

    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      // Reserve a unique referral code atomically with the reseller profile.
      const referralCode = await reserveUniqueReferralCode(fullName, uid, attempt > 0);
      const baseFields = buildNewUserProfileFields({
        email: normalizedEmail,
        role: 'reseller',
        requestedShopName,
        resellerFullName: fullName,
        resellerPhone: phone,
        resellerCity: city,
        resellerUpiId: upiId,
        referralCode,
      });
      const payload: Record<string, unknown> = {
        ...baseFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await runWithFreshAuthRetry(uid, async () => {
          const batch = writeBatch(db);
          batch.set(doc(db, 'users', uid), payload);
          batch.set(doc(db, 'referral_codes', referralCode), {
            code: referralCode,
            resellerUid: uid,
            resellerName: fullName,
            active: true,
            createdAt: serverTimestamp(),
          });
          await batch.commit();
        });
        const now = Date.now();
        return {
          uid,
          email: String(baseFields.email),
          role: 'reseller',
          shopName: String(baseFields.shopName),
          fullName,
          phone,
          city,
          upiId,
          referralCode,
          resellerStatus: 'active',
          createdAtMs: now,
          updatedAtMs: now,
        };
      } catch (error) {
        lastError = error;
        const racedExisting = await fetchUserProfileAuthoritative(uid).catch(() => null);
        if (racedExisting) return racedExisting;
        // If another reseller claimed the same referral code concurrently, retry with a fresh code.
        const codeCollided = await referralCodeExistsAuthoritative(referralCode).catch(() => false);
        if (codeCollided && attempt < 2) {
          continue;
        }
        break;
      }
    }

    // Fallback: create users/{uid} without referralCode so useAuth's ensureResellerReferralCode
    // can attach the code afterward rather than blocking partner sign-in.
    const fallbackFields = buildNewUserProfileFields({
      email: normalizedEmail,
      role: 'reseller',
      requestedShopName,
      resellerFullName: fullName,
      resellerPhone: phone,
      resellerCity: city,
      resellerUpiId: upiId,
    });
    const fallbackPayload: Record<string, unknown> = {
      ...fallbackFields,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await runWithFreshAuthRetry(uid, () => setDoc(doc(db, 'users', uid), fallbackPayload));
      const now = Date.now();
      return {
        uid,
        email: String(fallbackFields.email),
        role: 'reseller',
        shopName: String(fallbackFields.shopName),
        fullName,
        phone,
        city,
        upiId,
        resellerStatus: 'active',
        createdAtMs: now,
        updatedAtMs: now,
      };
    } catch (fallbackError) {
      const racedExisting = await fetchUserProfileAuthoritative(uid).catch(() => null);
      if (racedExisting) return racedExisting;
      if (isPermissionDeniedFirestoreError(fallbackError ?? lastError)) {
        const serverRes = await ensureUserProfileViaServer(uid, {
          role: 'reseller',
          requestedShopName,
          resellerInput: {
            fullName,
            phone,
            city,
            upiId,
          },
        });
        if (serverRes) return serverRes.profile;
      }
      handleFirestoreError(fallbackError ?? lastError, OperationType.CREATE, path, {
        attemptedRole: role,
        payloadKeys: Object.keys(fallbackPayload),
        shopNameLen: String(fallbackFields.shopName ?? '').length,
      });
    }
  }

  const normalizedReferralInput = normalizeReferralCode(
    options?.referralCode || options?.referredByCode,
  );

  // For new retailers signing up (especially via Google Sign-In with a referralCode),
  // prefer the server-side provisioner so active reseller lookup checks both `referral_codes`
  // and `users` atomically without blocking onboarding on invalid codes.
  if (role === 'retailer' && normalizedReferralInput) {
    const serverRes = await ensureUserProfileViaServer(uid, {
      role: 'retailer',
      requestedShopName: options?.requestedShopName || requestedShopName,
      referralCode: normalizedReferralInput,
      referredByCode: normalizedReferralInput,
    });
    if (serverRes) {
      if (serverRes.referralWarning) {
        options?.onReferralWarning?.(serverRes.referralWarning);
      }
      return serverRes.profile;
    }
  }

  // Client fallback when server endpoint is unavailable (e.g., offline mode):
  let clientRefUid = options?.referredByResellerUid;
  let clientRefCode = options?.referredByCode;
  if (role === 'retailer' && !clientRefUid && normalizedReferralInput && isValidReferralCode(normalizedReferralInput)) {
    try {
      const refDoc = await lookupReferralCode(normalizedReferralInput);
      if (refDoc && refDoc.resellerUid && refDoc.resellerUid !== uid) {
        clientRefUid = refDoc.resellerUid;
        clientRefCode = refDoc.code;
      }
    } catch {
      // Non-blocking fallback
    }
  }

  const nowMs = Date.now();
  const baseFields = buildNewUserProfileFields({
    email: normalizedEmail,
    role,
    requestedShopName: options?.requestedShopName || requestedShopName,
    referredByResellerUid: clientRefUid,
    referredByCode: clientRefCode,
    referredAtMs: clientRefUid && clientRefCode ? nowMs : undefined,
  });

  const payload: Record<string, unknown> = {
    ...baseFields,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await runWithFreshAuthRetry(uid, () => setDoc(doc(db, 'users', uid), payload));
    return {
      uid,
      email: String(baseFields.email),
      role,
      shopName: String(baseFields.shopName),
      ...(role === 'retailer'
        ? {
            subscriptionStatus: 'inactive' as SubscriptionStatus,
            ...(typeof baseFields.referredByResellerUid === 'string' &&
            typeof baseFields.referredByCode === 'string'
              ? {
                  referredByResellerUid: baseFields.referredByResellerUid,
                  referredByCode: baseFields.referredByCode,
                  referredAtMs:
                    typeof baseFields.referredAtMs === 'number' ? baseFields.referredAtMs : nowMs,
                }
              : {}),
          }
        : {}),
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
  } catch (error) {
    const racedExisting = await fetchUserProfileAuthoritative(uid).catch(() => null);
    if (racedExisting) return racedExisting;
    if (isPermissionDeniedFirestoreError(error)) {
      const serverRes = await ensureUserProfileViaServer(uid, {
        role,
        requestedShopName: options?.requestedShopName || requestedShopName,
        referralCode: normalizedReferralInput || undefined,
        referredByCode: normalizedReferralInput || undefined,
      });
      if (serverRes) {
        if (serverRes.referralWarning) {
          options?.onReferralWarning?.(serverRes.referralWarning);
        }
        return serverRes.profile;
      }
    }
    handleFirestoreError(error, OperationType.CREATE, path, {
      attemptedRole: role,
      payloadKeys: Object.keys(payload),
      shopNameLen: String(baseFields.shopName ?? '').length,
    });
  }
}

export interface LinkedReferralResult {
  referredByCode: string;
  referredByResellerUid: string;
  referredAtMs: number;
  resellerName?: string;
}

/**
 * Post-signup one-time safeguard for new retailers to link a reseller code
 * strictly while referredByCode is empty and they have 0 approved paid subscriptions.
 */
export async function linkRetailerReferralCode(
  uid: string,
  rawCode: string,
): Promise<LinkedReferralResult> {
  const cleanCode = normalizeReferralCode(rawCode);
  if (!cleanCode || !isValidReferralCode(cleanCode)) {
    throw new Error('Enter a valid reseller referral code (e.g., QB-RAHULXYZ).');
  }

  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== uid) {
    throw new Error('You must be signed in to link a referral code.');
  }

  // Primary authoritative server route (validates 0 approved payments + active reseller atomically)
  try {
    const token = await currentUser.getIdToken(true).catch(() => currentUser.getIdToken());
    if (token) {
      const res = await fetch('/api/auth/link-referral', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ referralCode: cleanCode }),
      });
      const rawText = await res.text();
      let parsed: (Partial<LinkedReferralResult> & { error?: string }) | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as Partial<LinkedReferralResult> & { error?: string }) : null;
      } catch {
        parsed = null;
      }
      if (res.ok && parsed?.referredByCode && parsed?.referredByResellerUid) {
        return {
          referredByCode: parsed.referredByCode,
          referredByResellerUid: parsed.referredByResellerUid,
          referredAtMs: parsed.referredAtMs ?? Date.now(),
          resellerName: parsed.resellerName,
        };
      }
      // Surface explicit 4xx validation/eligibility errors directly to the user
      if (res.status >= 400 && res.status < 500) {
        throw new Error(parsed?.error || 'Could not link this referral code.');
      }
    }
  } catch (err) {
    if (err instanceof Error && !err.message.toLowerCase().includes('fetch')) {
      throw err;
    }
  }

  // Fallback client Firestore update (guarded by strict Firestore rules)
  const match = await lookupReferralCode(cleanCode);
  if (!match || !match.resellerUid || match.resellerUid === uid) {
    throw new Error('Referral code not found or partner account is inactive.');
  }
  const referredAtMs = Date.now();
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      referredByCode: match.code,
      referredByResellerUid: match.resellerUid,
      referredAtMs,
      updatedAt: serverTimestamp(),
    });
    return {
      referredByCode: match.code,
      referredByResellerUid: match.resellerUid,
      referredAtMs,
      resellerName: match.resellerName,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  emailVerified: boolean,
  requestedShopName?: string,
  isGoogleVerifiedAdmin = false,
  options?: EnsureUserProfileOptions,
): Promise<UserProfile> {
  const inflight = inFlightEnsureByUid.get(uid);
  if (inflight) return inflight;

  const task = ensureUserProfileInternal(
    uid,
    email,
    emailVerified,
    requestedShopName,
    isGoogleVerifiedAdmin,
    options,
  ).finally(() => {
    inFlightEnsureByUid.delete(uid);
  });

  inFlightEnsureByUid.set(uid, task);
  return task;
}

export async function updateShopName(uid: string, shopName: string): Promise<void> {
  const cleanName = clampText(shopName, FIELD_LIMITS.SHOP_NAME_MAX);
  if (!cleanName) throw new Error('Shop name cannot be empty.');
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      shopName: cleanName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveRetailerProfile(
  uid: string,
  input: RetailerProfileInput,
): Promise<RetailerProfileInput> {
  const result = validateRetailerProfile(input);
  if (!result.ok) {
    throw new Error(result.error);
  }
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      shopName: result.data.shopName,
      ownerName: result.data.ownerName,
      phone: result.data.phone,
      shopCategory: result.data.shopCategory,
      address: result.data.address,
      state: result.data.state || '',
      city: result.data.city,
      pincode: result.data.pincode,
      gstin: result.data.gstin,
      receiptFooter: result.data.receiptFooter,
      updatedAt: serverTimestamp(),
    });
    return result.data;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function submitManufacturerInquiry(
  input: ManufacturerInquiryInput,
): Promise<string> {
  const result = validateManufacturerInquiry(input);
  if (!result.ok) {
    throw new Error(result.error);
  }
  const inquiryRef = doc(collection(db, 'manufacturer_inquiries'));
  const path = `manufacturer_inquiries/${inquiryRef.id}`;
  try {
    await setDoc(inquiryRef, {
      brandName: result.data.brandName,
      contactName: result.data.contactName,
      phone: result.data.phone,
      email: result.data.email,
      category: result.data.category,
      skuCount: result.data.skuCount,
      notes: result.data.notes,
      status: 'new',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return inquiryRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateManufacturerInquiryStatus(
  inquiryId: string,
  status: InquiryStatus,
): Promise<void> {
  const path = `manufacturer_inquiries/${inquiryId}`;
  try {
    await updateDoc(doc(db, 'manufacturer_inquiries', inquiryId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Super Admin: Global Products
// ---------------------------------------------------------------------------

function buildGlobalProductDocPayload(
  product: Omit<GlobalProduct, 'updatedAtMs'> | GlobalProductInput | ExcelCatalogRow,
): Record<string, unknown> {
  const barcode = sanitizeBarcode(product.barcode);
  const payload: Record<string, unknown> = {
    barcode,
    name: clampText(product.name, FIELD_LIMITS.NAME_MAX),
    brand: clampText(product.brand, FIELD_LIMITS.BRAND_MAX),
    category: clampText(product.category, FIELD_LIMITS.CATEGORY_MAX),
    mrp: round2(Math.max(0, Number(product.mrp) || 0)),
    basePrice: round2(Math.max(0, Number(product.basePrice) || 0)),
    mfgDate: clampText(product.mfgDate, FIELD_LIMITS.DATE_MAX),
    expiryDate: clampText(product.expiryDate, FIELD_LIMITS.DATE_MAX),
    unit: clampText(product.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
    updatedAt: serverTimestamp(),
  };

  if ('companyName' in product) {
    const companyName = clampText(product.companyName, FIELD_LIMITS.COMPANY_MAX);
    if (companyName) payload.companyName = companyName;
  }

  if ('subCategory' in product) {
    const subCategory = clampText(product.subCategory, FIELD_LIMITS.SUBCATEGORY_MAX);
    if (subCategory) payload.subCategory = subCategory;
  }

  if ('images' in product && Array.isArray(product.images)) {
    const images = sanitizeImageList(product.images);
    if (images.length > 0) payload.images = images;
  }

  if ('imageUrl' in product) {
    const imageUrl = sanitizeHttpsUrl(product.imageUrl);
    if (imageUrl) payload.imageUrl = imageUrl;
  } else if (Array.isArray(payload.images) && payload.images.length > 0) {
    payload.imageUrl = payload.images[0];
  }

  if ('description' in product) {
    const description = clampText(product.description, FIELD_LIMITS.DESCRIPTION_MAX);
    if (description) payload.description = description;
  }

  if ('highlights' in product && Array.isArray(product.highlights)) {
    const highlights = product.highlights
      .map((h) => clampText(h, FIELD_LIMITS.HIGHLIGHT_MAX))
      .filter(Boolean)
      .slice(0, FIELD_LIMITS.MAX_HIGHLIGHTS);
    if (highlights.length > 0) payload.highlights = highlights;
  }

  if ('attributes' in product && product.attributes && typeof product.attributes === 'object') {
    const filtered = sanitizeProductAttributes(product.attributes);
    const attrs: Record<string, string> = {};
    for (const [k, v] of Object.entries(filtered)) {
      if (Object.keys(attrs).length >= FIELD_LIMITS.MAX_ATTRIBUTES) break;
      const cleanK = clampText(k, FIELD_LIMITS.ATTR_KEY_MAX);
      const cleanV = clampText(v, FIELD_LIMITS.ATTR_VAL_MAX);
      if (cleanK && cleanV) attrs[cleanK] = cleanV;
    }
    if (Object.keys(attrs).length > 0) payload.attributes = attrs;
  }

  if ('shelfLife' in product) {
    const shelfLife = clampText(product.shelfLife, FIELD_LIMITS.SHELF_LIFE_MAX);
    if (shelfLife) payload.shelfLife = shelfLife;
  }

  if (
    'source' in product &&
    (product.source === 'manual' ||
      product.source === 'excel' ||
      product.source === 'blinkit_datablue')
  ) {
    payload.source = product.source;
  }

  if ('sourceProductId' in product) {
    const sourceProductId = clampText(product.sourceProductId, FIELD_LIMITS.SOURCE_ID_MAX);
    if (sourceProductId) payload.sourceProductId = sourceProductId;
  }

  if ('sourceVariantId' in product) {
    const sourceVariantId = clampText(product.sourceVariantId, FIELD_LIMITS.SOURCE_ID_MAX);
    if (sourceVariantId) payload.sourceVariantId = sourceVariantId;
  }

  if (
    'barcodeStatus' in product &&
    (product.barcodeStatus === 'verified_ean' ||
      product.barcodeStatus === 'manual' ||
      product.barcodeStatus === 'missing')
  ) {
    payload.barcodeStatus = product.barcodeStatus;
  }

  if ('variantGroupId' in product) {
    const variantGroupId = clampText(product.variantGroupId, FIELD_LIMITS.VARIANT_GROUP_MAX);
    if (variantGroupId) payload.variantGroupId = variantGroupId;
  }

  if ('variantLabel' in product) {
    const variantLabel = clampText(product.variantLabel, FIELD_LIMITS.VARIANT_LABEL_MAX);
    if (variantLabel) payload.variantLabel = variantLabel;
  }

  if ('inlineVariants' in product && Array.isArray(product.inlineVariants)) {
    const variants: InlineVariant[] = [];
    for (const v of product.inlineVariants) {
      if (!v || typeof v !== 'object') continue;
      const label = clampText(v.label, FIELD_LIMITS.VARIANT_LABEL_MAX);
      if (!label) continue;
      const entry: InlineVariant = {
        label,
        mrp: round2(Math.max(0, Number(v.mrp) || 0)),
        basePrice: round2(Math.max(0, Number(v.basePrice) || 0)),
      };
      const unit = clampText(v.unit, FIELD_LIMITS.UNIT_MAX);
      if (unit) entry.unit = unit;
      const imageUrl = sanitizeHttpsUrl(v.imageUrl);
      if (imageUrl) entry.imageUrl = imageUrl;
      variants.push(entry);
      if (variants.length >= FIELD_LIMITS.MAX_INLINE_VARIANTS) break;
    }
    if (variants.length > 0) payload.inlineVariants = variants;
  }

  return payload;
}

export async function bumpCatalogMeta(
  lastAction: string,
  updatedByRole: UserRole | 'system' = 'super_admin',
): Promise<void> {
  try {
    await setDoc(
      doc(db, 'site_config', 'catalog_meta'),
      {
        version: increment(1),
        updatedAtMs: Date.now(),
        updatedAt: serverTimestamp(),
        lastAction: clampText(lastAction, 120),
        updatedByRole,
      },
      { merge: true },
    );
  } catch {
    // Non-fatal cache-bust notification
  }
}

export async function upsertGlobalProduct(
  product: Omit<GlobalProduct, 'updatedAtMs'>,
): Promise<void> {
  const barcode = sanitizeBarcode(product.barcode);
  const path = `global_products/${barcode}`;
  try {
    await setDoc(doc(db, 'global_products', barcode), {
      ...buildGlobalProductDocPayload(product),
      lastUpdatedByRole: 'super_admin',
    });
    void bumpCatalogMeta(`admin_upsert:${barcode}`, 'super_admin');
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteGlobalProduct(barcode: string): Promise<void> {
  const clean = sanitizeBarcode(barcode);
  const path = `global_products/${clean}`;
  try {
    await deleteDoc(doc(db, 'global_products', clean));
    void bumpCatalogMeta(`admin_delete:${clean}`, 'super_admin');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchUpsertGlobalProducts(
  rows: (ExcelCatalogRow | GlobalProductInput)[],
  onProgress?: (committed: number, total: number) => void,
  options?: {
    skipCatalogMetaBump?: boolean;
    onChunkCommitted?: (barcodes: string[]) => void;
  },
): Promise<number> {
  let committed = 0;
  for (let i = 0; i < rows.length; i += MAX_BATCH_SIZE) {
    const chunk = rows.slice(i, i + MAX_BATCH_SIZE);
    const batch = writeBatch(db);
    const chunkBarcodes: string[] = [];
    for (const row of chunk) {
      const barcode = sanitizeBarcode(row.barcode);
      if (!barcode) continue;
      chunkBarcodes.push(barcode);
      batch.set(
        doc(db, 'global_products', barcode),
        {
          ...buildGlobalProductDocPayload(row),
          lastUpdatedByRole: 'super_admin',
        },
        { merge: true },
      );
    }
    try {
      await batch.commit();
      committed += chunkBarcodes.length;
      options?.onChunkCommitted?.(chunkBarcodes);
      onProgress?.(committed, rows.length);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'global_products');
    }
  }
  if (committed > 0 && !options?.skipCatalogMetaBump) {
    void bumpCatalogMeta(`admin_batch_upsert:${committed}`, 'super_admin');
  }
  return committed;
}

export interface GlobalProductQuickPatch {
  barcode: string;
  fields: Partial<
    Pick<
      GlobalProduct,
      | 'mrp'
      | 'basePrice'
      | 'unit'
      | 'variantLabel'
      | 'name'
      | 'brand'
      | 'companyName'
      | 'category'
      | 'subCategory'
      | 'imageUrl'
    >
  >;
}

/**
 * Updates only the changed global catalog fields on existing documents in chunked batches (max 400/batch),
 * preserving verified barcodes, images (when unchanged), descriptions, attributes, and retailer overrides.
 */
export async function batchQuickUpdateGlobalProducts(
  patches: GlobalProductQuickPatch[],
  onProgress?: (committed: number, total: number) => void,
): Promise<number> {
  const validPatches = patches
    .map((p) => {
      const barcode = sanitizeBarcode(p.barcode);
      if (!barcode) return null;
      const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
      let fieldCount = 0;

      if (p.fields.mrp !== undefined) {
        payload.mrp = round2(Math.max(0, Number(p.fields.mrp) || 0));
        fieldCount++;
      }
      if (p.fields.basePrice !== undefined) {
        payload.basePrice = round2(Math.max(0, Number(p.fields.basePrice) || 0));
        fieldCount++;
      }
      if (p.fields.unit !== undefined) {
        const unit = clampText(p.fields.unit, FIELD_LIMITS.UNIT_MAX);
        if (unit) {
          payload.unit = unit;
          fieldCount++;
        }
      }
      if (p.fields.variantLabel !== undefined) {
        const label = clampText(p.fields.variantLabel, FIELD_LIMITS.VARIANT_LABEL_MAX);
        if (label) {
          payload.variantLabel = label;
          fieldCount++;
        }
      }
      if (p.fields.name !== undefined) {
        const name = clampText(p.fields.name, FIELD_LIMITS.NAME_MAX);
        if (name) {
          payload.name = name;
          fieldCount++;
        }
      }
      if (p.fields.brand !== undefined) {
        payload.brand = clampText(p.fields.brand, FIELD_LIMITS.BRAND_MAX);
        fieldCount++;
      }
      if (p.fields.companyName !== undefined) {
        const companyName = clampText(p.fields.companyName, FIELD_LIMITS.COMPANY_MAX);
        if (companyName) {
          payload.companyName = companyName;
          fieldCount++;
        }
      }
      if (p.fields.category !== undefined) {
        payload.category = clampText(p.fields.category, FIELD_LIMITS.CATEGORY_MAX);
        fieldCount++;
      }
      if (p.fields.subCategory !== undefined) {
        const subCategory = clampText(p.fields.subCategory, FIELD_LIMITS.SUBCATEGORY_MAX);
        if (subCategory) {
          payload.subCategory = subCategory;
          fieldCount++;
        }
      }
      if (p.fields.imageUrl !== undefined) {
        const imageUrl = sanitizeHttpsUrl(p.fields.imageUrl);
        if (imageUrl) {
          payload.imageUrl = imageUrl;
          fieldCount++;
        }
      }

      if (fieldCount === 0) return null;
      return { barcode, payload };
    })
    .filter((entry): entry is { barcode: string; payload: Record<string, unknown> } => entry !== null);

  let committed = 0;
  for (let i = 0; i < validPatches.length; i += MAX_BATCH_SIZE) {
    const chunk = validPatches.slice(i, i + MAX_BATCH_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.update(doc(db, 'global_products', item.barcode), item.payload);
    }
    try {
      await batch.commit();
      committed += chunk.length;
      onProgress?.(committed, validPatches.length);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'global_products');
    }
  }
  if (committed > 0) {
    void bumpCatalogMeta(`admin_quick_update:${committed}`, 'super_admin');
  }
  return committed;
}

// ---------------------------------------------------------------------------
// Retailer: Overrides & Custom Products
// ---------------------------------------------------------------------------

type RetailerStockMeta = Pick<UserProfile, 'shopName' | 'shopCategory' | 'state' | 'city' | 'pincode'>;

function upsertMarketStockToBatch(
  uid: string,
  batch: ReturnType<typeof writeBatch>,
  product: MergedProduct,
  nextStock: number,
  retailerMeta?: RetailerStockMeta,
  sellingPriceOverride?: number,
  lowStockThreshold = 5,
): void {
  if (product.source === 'custom' || isLooseProduct(product)) return;
  const barcode = sanitizeBarcode(product.barcode);
  if (!barcode || !uid) return;
  const docId = `${uid}_${barcode}`.slice(0, 128);
  const pincode = normalizePincode(retailerMeta?.pincode || '');
  const state = clampText(resolveRetailerState(retailerMeta?.state, pincode), FIELD_LIMITS.STATE_MAX);
  const companyName = clampText(
    product.companyName || extractCompanyName(product.attributes) || '',
    FIELD_LIMITS.COMPANY_MAX,
  );
  const safeShopName = clampText(
    (retailerMeta?.shopName ?? '').trim() || 'Retail Store',
    FIELD_LIMITS.SHOP_NAME_MAX,
  ) || 'Retail Store';
  const safeMrp = round2(Math.max(0, Number(product.mrp) || 0));
  const rawSelling =
    sellingPriceOverride !== undefined && Number.isFinite(Number(sellingPriceOverride))
      ? Number(sellingPriceOverride)
      : Number.isFinite(Number(product.sellingPrice)) && Number(product.sellingPrice) >= 0
        ? Number(product.sellingPrice)
        : safeMrp;
  const safeSellingPrice = round2(Math.max(0, rawSelling));
  const safeStock = round2(Number.isFinite(Number(nextStock)) ? Number(nextStock) : 0);
  const safeThreshold = round2(Math.max(0, Number(lowStockThreshold) || 5));

  batch.set(doc(db, 'market_stock_current', docId), {
    retailerUid: uid,
    shopName: safeShopName,
    shopCategory: clampText(retailerMeta?.shopCategory || '', 60),
    state,
    city: clampText(retailerMeta?.city || '', FIELD_LIMITS.CITY_MAX),
    pincode,
    barcode,
    productName: clampText(product.name || barcode, FIELD_LIMITS.NAME_MAX),
    brand: clampText(product.brand || '', FIELD_LIMITS.BRAND_MAX),
    companyName,
    category: clampText(product.category || '', FIELD_LIMITS.CATEGORY_MAX),
    subCategory: clampText(product.subCategory || '', FIELD_LIMITS.SUBCATEGORY_MAX),
    unit: clampText(product.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
    mrp: safeMrp,
    sellingPrice: safeSellingPrice,
    stockQty: safeStock,
    lowStockThreshold: safeThreshold,
    updatedAt: serverTimestamp(),
  });
}

export async function saveRetailerOverride(
  uid: string,
  override: Omit<RetailerOverride, 'updatedAtMs'>,
  product?: MergedProduct,
  retailerMeta?: RetailerStockMeta,
): Promise<void> {
  const barcode = sanitizeBarcode(override.barcode);
  const nextStock = round2(override.stockQty);
  const safeSellingPrice = round2(Math.max(0, override.sellingPrice));
  const path = `retailers/${uid}/overrides/${barcode}`;
  try {
    const overridePayload = {
      barcode,
      sellingPrice: safeSellingPrice,
      wholesaleCost: round2(Math.max(0, override.wholesaleCost)),
      stockQty: nextStock,
      updatedAt: serverTimestamp(),
    };
    if (product && product.source !== 'custom') {
      const batch = writeBatch(db);
      batch.set(doc(db, 'retailers', uid, 'overrides', barcode), overridePayload);
      upsertMarketStockToBatch(uid, batch, product, nextStock, retailerMeta, safeSellingPrice);
      await batch.commit();
    } else {
      await setDoc(doc(db, 'retailers', uid, 'overrides', barcode), overridePayload);
    }
    telemetryFlushQueue.clearQueuedStockBarcodes(uid, [barcode]);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

async function submitCustomCatalogContributionAsync(
  product: Omit<CustomProduct, 'updatedAtMs'>,
  barcode: string,
): Promise<void> {
  try {
    const upper = barcode.toUpperCase();
    if (
      !barcode ||
      barcode.length < 3 ||
      upper.startsWith('LOOSE_') ||
      upper.startsWith('ADHOC_') ||
      isLooseProduct({ ...product, barcode })
    ) {
      return;
    }
    const token = await auth.currentUser?.getIdToken();
    if (!token) return;
    await fetch('/api/catalog/custom-contribution', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        barcode,
        name: clampText(product.name, FIELD_LIMITS.NAME_MAX),
        brand: clampText(product.brand, FIELD_LIMITS.BRAND_MAX),
        category: clampText(product.category, FIELD_LIMITS.CATEGORY_MAX),
        mrp: round2(Math.max(0, product.mrp)),
        unit: clampText(product.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
        mfgDate: clampText(product.mfgDate, FIELD_LIMITS.DATE_MAX),
        expiryDate: clampText(product.expiryDate, FIELD_LIMITS.DATE_MAX),
      }),
    });
  } catch {
    // Non-blocking best-effort consensus signal; never interrupts retailer custom save
  }
}

export async function upsertCustomProduct(
  uid: string,
  product: Omit<CustomProduct, 'updatedAtMs'>,
): Promise<void> {
  const barcode = sanitizeBarcode(product.barcode);
  const path = `retailers/${uid}/custom_products/${barcode}`;
  const isLoose = isLooseProduct({ ...product, barcode });
  const resolvedItemKind = isLoose
    ? 'loose'
    : product.itemKind === 'standard'
      ? 'standard'
      : undefined;
  try {
    await setDoc(doc(db, 'retailers', uid, 'custom_products', barcode), {
      barcode,
      name: clampText(product.name, FIELD_LIMITS.NAME_MAX),
      brand: clampText(product.brand, FIELD_LIMITS.BRAND_MAX),
      category: clampText(product.category || (isLoose ? 'Loose' : ''), FIELD_LIMITS.CATEGORY_MAX),
      mrp: round2(Math.max(0, product.mrp)),
      sellingPrice: round2(Math.max(0, product.sellingPrice)),
      wholesaleCost: round2(Math.max(0, product.wholesaleCost)),
      mfgDate: clampText(product.mfgDate, FIELD_LIMITS.DATE_MAX),
      expiryDate: clampText(product.expiryDate, FIELD_LIMITS.DATE_MAX),
      stockQty: roundQty(product.stockQty),
      unit: clampText(product.unit || (isLoose ? 'kg' : 'pcs'), FIELD_LIMITS.UNIT_MAX) || (isLoose ? 'kg' : 'pcs'),
      ...(resolvedItemKind ? { itemKind: resolvedItemKind } : {}),
      updatedAt: serverTimestamp(),
    });
    telemetryFlushQueue.clearQueuedStockBarcodes(uid, [barcode]);
    if (!isLoose) {
      void submitCustomCatalogContributionAsync(product, barcode);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCustomProduct(uid: string, barcode: string): Promise<void> {
  const clean = sanitizeBarcode(barcode);
  const path = `retailers/${uid}/custom_products/${clean}`;
  try {
    await deleteDoc(doc(db, 'retailers', uid, 'custom_products', clean));
    telemetryFlushQueue.clearQueuedStockBarcodes(uid, [clean]);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Retailer: POS Sales Bill (1 immediate write/bill + batched telemetry queue)
// ---------------------------------------------------------------------------

export async function saveSalesBillWithStockDeduction(
  uid: string,
  billNo: string,
  items: SalesBillItem[],
  paymentMode: PaymentMode,
  catalog: Map<string, MergedProduct>,
  retailerMeta?: Pick<UserProfile, 'shopName' | 'shopCategory' | 'state' | 'city' | 'pincode'>,
  customerPhone?: string,
): Promise<SalesBill> {
  if (items.length === 0) throw new Error('Add at least one item before saving the bill.');
  if (items.length > FIELD_LIMITS.MAX_ITEMS_PER_BILL) {
    throw new Error(`Maximum ${FIELD_LIMITS.MAX_ITEMS_PER_BILL} items allowed per bill.`);
  }

  const sanitizedItems: SalesBillItem[] = items.map((item) => {
    const cleanBarcode = sanitizeBarcode(item.barcode);
    const resolvedKind =
      item.itemKind === 'loose' || cleanBarcode.toUpperCase().startsWith('LOOSE_')
        ? 'loose'
        : item.itemKind === 'standard'
          ? 'standard'
          : undefined;
    const cleanQty = roundQty(Math.max(0.001, item.qty));
    const cleanSellingPrice = round2(Math.max(0, item.sellingPrice));
    const cleanUnit = clampText(item.unit || '', FIELD_LIMITS.UNIT_MAX);
    return {
      barcode: cleanBarcode,
      name: clampText(item.name, FIELD_LIMITS.NAME_MAX),
      qty: cleanQty,
      mrp: round2(Math.max(0, item.mrp)),
      sellingPrice: cleanSellingPrice,
      costPrice: round2(Math.max(0, item.costPrice)),
      lineTotal: round2(Math.max(0, cleanQty * cleanSellingPrice)),
      ...(cleanUnit ? { unit: cleanUnit } : {}),
      ...(item.isAdHoc ? { isAdHoc: true } : {}),
      ...(resolvedKind ? { itemKind: resolvedKind } : {}),
    };
  });

  const cleanCustomerPhone = clampText(customerPhone, 15).replace(/\D+/g, '').slice(-10);

  const totals = computeSalesTotals(sanitizedItems);
  const billRef = doc(collection(db, 'retailers', uid, 'sales_bills'));

  // Write ONLY the sales receipt immediately (1 write/bill, 0 pre-bill getDoc reads)
  // NOTE: customerPhone stays strictly inside retailers/{uid}/sales_bills and is NEVER copied into market telemetry.
  try {
    await setDoc(billRef, {
      billNo: clampText(billNo, FIELD_LIMITS.BILL_NO_MAX),
      items: sanitizedItems,
      grandTotal: totals.grandTotal,
      totalCost: totals.totalCost,
      profit: totals.profit,
      paymentMode,
      ...(cleanCustomerPhone ? { customerPhone: cleanCustomerPhone } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `retailers/${uid}/sales_bills`);
  }

  // Enqueue stock, market_stock_current, market_sales_daily, and daily_pnl deltas locally
  const nowDate = new Date();
  const nowMs = nowDate.getTime();
  const marketDateKey = `${nowDate.getUTCFullYear()}-${String(nowDate.getUTCMonth() + 1).padStart(
    2,
    '0',
  )}-${String(nowDate.getUTCDate()).padStart(2, '0')}`;
  const monthKey = marketDateKey.slice(0, 7);
  const pnlDateKey = todayISO(nowDate);

  const shopName = clampText(retailerMeta?.shopName || 'Retail Store', FIELD_LIMITS.SHOP_NAME_MAX);
  const shopCategory = clampText(retailerMeta?.shopCategory || '', 60);
  const pincode = normalizePincode(retailerMeta?.pincode || '');
  const state = clampText(resolveRetailerState(retailerMeta?.state, pincode), FIELD_LIMITS.STATE_MAX);
  const city = clampText(retailerMeta?.city || '', FIELD_LIMITS.CITY_MAX);

  // Normalize companyName on global products before enqueueing; strictly skip ad-hoc/loose items
  const enrichedCatalog = new Map<string, MergedProduct>();
  for (const line of sanitizedItems) {
    if (line.isAdHoc) continue;
    const product = catalog.get(line.barcode);
    if (!product) continue;
    const companyName = clampText(
      product.companyName || extractCompanyName(product.attributes) || '',
      FIELD_LIMITS.COMPANY_MAX,
    );
    enrichedCatalog.set(line.barcode, {
      ...product,
      companyName,
    });
  }

  telemetryFlushQueue.enqueuePosSale({
    retailer: {
      uid,
      shopName,
      shopCategory,
      state,
      city,
      pincode,
    },
    dateKey: marketDateKey,
    monthKey,
    pnlDateKey,
    paymentMode,
    grandTotal: totals.grandTotal,
    totalCost: totals.totalCost,
    profit: totals.profit,
    items: sanitizedItems,
    mergedMap: enrichedCatalog,
    nowMs,
  });

  // Trigger an automatic background flush if unique queued SKUs reached the threshold
  const summary = telemetryFlushQueue.getPendingSummary(uid);
  if (summary.uniqueSkuCount >= TELEMETRY_FLUSH_SKU_THRESHOLD) {
    void flushTelemetryQueue(uid).catch(() => {
      // Non-fatal: durable queue will retry on next timer/hide/login
    });
  }

  return {
    id: billRef.id,
    billNo,
    items: sanitizedItems,
    grandTotal: totals.grandTotal,
    totalCost: totals.totalCost,
    profit: totals.profit,
    paymentMode,
    ...(cleanCustomerPhone ? { customerPhone: cleanCustomerPhone } : {}),
    createdAtMs: nowMs,
  };
}

// ---------------------------------------------------------------------------
// Batched Telemetry & Stock Flush (chunked <= 400 ops/batch, partial-safe)
// ---------------------------------------------------------------------------

const activeFlushesByUid = new Map<string, Promise<{ flushedOps: number; remainingOps: number }>>();

type FlushWorkUnit = {
  apply: (batch: ReturnType<typeof writeBatch>) => void;
  recordCommitted: (committed: CommittedTelemetryKeys) => void;
};

export async function flushTelemetryQueue(
  uid: string,
): Promise<{ flushedOps: number; remainingOps: number }> {
  if (!uid) return { flushedOps: 0, remainingOps: 0 };
  const inFlight = activeFlushesByUid.get(uid);
  if (inFlight) return inFlight;

  const task = (async () => {
    await telemetryFlushQueue.hydrateFromIndexedDb(uid);
    const snapshot = telemetryFlushQueue.getState(uid);
    const workUnits: FlushWorkUnit[] = [];

    // 1. Retailer global product overrides
    for (const ov of Object.values(snapshot.pendingOverrides)) {
      const barcode = sanitizeBarcode(ov.barcode);
      if (!barcode) continue;
      workUnits.push({
        apply: (batch) => {
          batch.set(
            doc(db, 'retailers', uid, 'overrides', barcode),
            {
              barcode,
              sellingPrice: round2(Math.max(0, ov.sellingPrice)),
              wholesaleCost: round2(Math.max(0, ov.wholesaleCost)),
              stockQty: round2(ov.stockQty),
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        },
        recordCommitted: (c) => {
          (c.overrides ??= []).push({ barcode: ov.barcode, updatedAtMs: ov.updatedAtMs });
        },
      });
    }

    // 2. Retailer custom product stock updates (merge: true preserves name/brand/category)
    for (const cp of Object.values(snapshot.pendingCustomProducts)) {
      const barcode = sanitizeBarcode(cp.barcode);
      if (!barcode) continue;
      workUnits.push({
        apply: (batch) => {
          batch.set(
            doc(db, 'retailers', uid, 'custom_products', barcode),
            {
              stockQty: roundQty(cp.stockQty),
              sellingPrice: round2(Math.max(0, cp.sellingPrice)),
              wholesaleCost: round2(Math.max(0, cp.wholesaleCost)),
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        },
        recordCommitted: (c) => {
          (c.customProducts ??= []).push({ barcode: cp.barcode, updatedAtMs: cp.updatedAtMs });
        },
      });
    }

    // 3. Manufacturer stock snapshots (`market_stock_current`)
    for (const ms of Object.values(snapshot.pendingMarketStock)) {
      const barcode = sanitizeBarcode(ms.barcode);
      if (!barcode) continue;
      const docId = `${uid}_${barcode}`.slice(0, 128);
      workUnits.push({
        apply: (batch) => {
          batch.set(
            doc(db, 'market_stock_current', docId),
            {
              retailerUid: uid,
              shopName: clampText(ms.shopName || 'Retail Store', FIELD_LIMITS.SHOP_NAME_MAX),
              shopCategory: clampText(ms.shopCategory || '', 60),
              state: clampText(ms.state || '', FIELD_LIMITS.STATE_MAX),
              city: clampText(ms.city || '', FIELD_LIMITS.CITY_MAX),
              pincode: normalizePincode(ms.pincode || ''),
              barcode,
              productName: clampText(ms.productName || '', FIELD_LIMITS.NAME_MAX),
              brand: clampText(ms.brand || '', FIELD_LIMITS.BRAND_MAX),
              companyName: clampText(ms.companyName || '', FIELD_LIMITS.COMPANY_MAX),
              category: clampText(ms.category || '', FIELD_LIMITS.CATEGORY_MAX),
              subCategory: clampText(ms.subCategory || '', FIELD_LIMITS.SUBCATEGORY_MAX),
              unit: clampText(ms.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
              mrp: round2(Math.max(0, ms.mrp)),
              sellingPrice: round2(Math.max(0, ms.sellingPrice)),
              stockQty: round2(ms.stockQty),
              lowStockThreshold: 10,
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        },
        recordCommitted: (c) => {
          (c.marketStock ??= []).push({ barcode: ms.barcode, updatedAtMs: ms.updatedAtMs });
        },
      });
    }

    // 4. Manufacturer daily sales rollups (`market_sales_daily`)
    for (const [salesKey, msd] of Object.entries(snapshot.pendingMarketSales)) {
      const barcode = sanitizeBarcode(msd.barcode);
      if (!barcode) continue;
      const docId = `${msd.dateKey}_${uid}_${barcode}`.slice(0, 128);
      workUnits.push({
        apply: (batch) => {
          batch.set(
            doc(db, 'market_sales_daily', docId),
            {
              dateKey: msd.dateKey,
              monthKey: msd.monthKey,
              retailerUid: uid,
              shopName: clampText(msd.shopName || 'Retail Store', FIELD_LIMITS.SHOP_NAME_MAX),
              shopCategory: clampText(msd.shopCategory || '', 60),
              state: clampText(msd.state || '', FIELD_LIMITS.STATE_MAX),
              city: clampText(msd.city || '', FIELD_LIMITS.CITY_MAX),
              pincode: normalizePincode(msd.pincode || ''),
              barcode,
              productName: clampText(msd.productName || '', FIELD_LIMITS.NAME_MAX),
              brand: clampText(msd.brand || '', FIELD_LIMITS.BRAND_MAX),
              companyName: clampText(msd.companyName || '', FIELD_LIMITS.COMPANY_MAX),
              category: clampText(msd.category || '', FIELD_LIMITS.CATEGORY_MAX),
              subCategory: clampText(msd.subCategory || '', FIELD_LIMITS.SUBCATEGORY_MAX),
              unit: clampText(msd.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
              mrp: round2(Math.max(0, msd.mrp)),
              unitsSold: increment(msd.unitsSoldDelta),
              revenue: increment(msd.revenueDelta),
              mrpValue: increment(msd.mrpValueDelta),
              priceDiscountValue: increment(msd.priceDiscountDelta),
              billCount: increment(msd.billCountDelta),
              avgSellingPrice: round2(Math.max(0, msd.avgSellingPrice)),
              minSellingPrice: round2(Math.max(0, msd.minSellingPrice)),
              maxSellingPrice: round2(Math.max(0, msd.maxSellingPrice)),
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        },
        recordCommitted: (c) => {
          (c.marketSales ??= []).push({
            key: salesKey,
            unitsSoldDelta: msd.unitsSoldDelta,
            revenueDelta: msd.revenueDelta,
            mrpValueDelta: msd.mrpValueDelta,
            priceDiscountDelta: msd.priceDiscountDelta,
            billCountDelta: msd.billCountDelta,
          });
        },
      });
    }

    // 5. Retailer compact daily P&L rollups (`retailers/{uid}/daily_pnl/{YYYY-MM-DD}`)
    for (const pnl of Object.values(snapshot.pendingDailyPnl)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(pnl.dateKey)) continue;
      workUnits.push({
        apply: (batch) => {
          batch.set(
            doc(db, 'retailers', uid, 'daily_pnl', pnl.dateKey),
            {
              dateKey: pnl.dateKey,
              salesRevenue: increment(pnl.salesRevenueDelta),
              salesCost: increment(pnl.salesCostDelta),
              salesProfit: increment(pnl.salesProfitDelta),
              billCount: increment(pnl.billCountDelta),
              cashTotal: increment(pnl.cashDelta),
              upiTotal: increment(pnl.upiDelta),
              cardTotal: increment(pnl.cardDelta),
              wholesaleTotal: increment(0),
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        },
        recordCommitted: (c) => {
          (c.dailyPnl ??= []).push({
            dateKey: pnl.dateKey,
            salesRevenueDelta: pnl.salesRevenueDelta,
            salesCostDelta: pnl.salesCostDelta,
            salesProfitDelta: pnl.salesProfitDelta,
            billCountDelta: pnl.billCountDelta,
            cashDelta: pnl.cashDelta,
            upiDelta: pnl.upiDelta,
            cardDelta: pnl.cardDelta,
          });
        },
      });
    }

    if (workUnits.length === 0) {
      return { flushedOps: 0, remainingOps: 0 };
    }

    let flushedOps = 0;
    const CHUNK_SIZE = 400;

    for (let i = 0; i < workUnits.length; i += CHUNK_SIZE) {
      const chunk = workUnits.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const unit of chunk) {
        unit.apply(batch);
      }
      await batch.commit();

      // Clear ONLY the keys committed in this batch so partial failures keep remaining items safe
      const committed: CommittedTelemetryKeys = {};
      for (const unit of chunk) {
        unit.recordCommitted(committed);
      }
      telemetryFlushQueue.markCommitted(uid, committed);
      flushedOps += chunk.length;
    }

    const after = telemetryFlushQueue.getPendingSummary(uid);
    return { flushedOps, remainingOps: after.totalWriteOps };
  })().finally(() => {
    activeFlushesByUid.delete(uid);
  });

  activeFlushesByUid.set(uid, task);
  return task;
}

// ---------------------------------------------------------------------------
// Retailer: Delta & On-Demand Read Helpers (zero-waste reads)
// ---------------------------------------------------------------------------

export async function fetchRetailerOverridesDelta(
  uid: string,
  sinceMs: number,
): Promise<RetailerOverride[]> {
  const colRef = collection(db, 'retailers', uid, 'overrides');
  const q =
    sinceMs > 0
      ? query(colRef, where('updatedAt', '>', Timestamp.fromMillis(sinceMs)))
      : query(colRef);
  const snap = await getDocs(q);
  return snap.docs.map((docSnap) => {
    const d = docSnap.data();
    return {
      barcode: String(d.barcode ?? docSnap.id),
      sellingPrice: Number(d.sellingPrice ?? 0),
      wholesaleCost: Number(d.wholesaleCost ?? 0),
      stockQty: Number(d.stockQty ?? 0),
      updatedAtMs: safeTimestampToMillis(d.updatedAt),
    };
  });
}

export async function fetchRetailerCustomProductsDelta(
  uid: string,
  sinceMs: number,
): Promise<CustomProduct[]> {
  const colRef = collection(db, 'retailers', uid, 'custom_products');
  const q =
    sinceMs > 0
      ? query(colRef, where('updatedAt', '>', Timestamp.fromMillis(sinceMs)))
      : query(colRef);
  const snap = await getDocs(q);
  return snap.docs.map((docSnap) => {
    const d = docSnap.data();
    const barcode = String(d.barcode ?? docSnap.id);
    const category = String(d.category ?? '');
    const rawKind = d.itemKind === 'loose' || d.itemKind === 'standard' ? d.itemKind : undefined;
    const itemKind = isLooseProduct({ barcode, category, itemKind: rawKind })
      ? ('loose' as const)
      : rawKind;
    return {
      barcode,
      name: String(d.name ?? ''),
      brand: String(d.brand ?? ''),
      category,
      mrp: Number(d.mrp ?? 0),
      sellingPrice: Number(d.sellingPrice ?? 0),
      wholesaleCost: Number(d.wholesaleCost ?? 0),
      mfgDate: String(d.mfgDate ?? ''),
      expiryDate: String(d.expiryDate ?? ''),
      stockQty: Number(d.stockQty ?? 0),
      unit: String(d.unit ?? 'pcs'),
      ...(itemKind ? { itemKind } : {}),
      updatedAtMs: safeTimestampToMillis(d.updatedAt),
    };
  });
}

export async function fetchSalesBillsInRange(
  uid: string,
  startISO: string,
  endISO: string,
): Promise<SalesBill[]> {
  const colRef = collection(db, 'retailers', uid, 'sales_bills');
  const constraints = [];
  if (startISO && /^\d{4}-\d{2}-\d{2}$/.test(startISO)) {
    const [y, m, d] = startISO.split('-').map(Number);
    const startDate = new Date(y, m - 1, d, 0, 0, 0, 0);
    constraints.push(where('createdAt', '>=', Timestamp.fromDate(startDate)));
  }
  if (endISO && /^\d{4}-\d{2}-\d{2}$/.test(endISO)) {
    const [y, m, d] = endISO.split('-').map(Number);
    const endDate = new Date(y, m - 1, d, 23, 59, 59, 999);
    constraints.push(where('createdAt', '<=', Timestamp.fromDate(endDate)));
  }
  const q = query(colRef, ...constraints, orderBy('createdAt', 'desc'), limit(1000));
  const snap = await getDocs(q);
  return snap.docs.map((docSnap) => {
    const d = docSnap.data();
    const customerPhone =
      typeof d.customerPhone === 'string' && d.customerPhone.trim()
        ? d.customerPhone.trim()
        : undefined;
    return {
      id: docSnap.id,
      billNo: String(d.billNo ?? ''),
      items: Array.isArray(d.items) ? (d.items as SalesBill['items']) : [],
      grandTotal: Number(d.grandTotal ?? 0),
      totalCost: Number(d.totalCost ?? 0),
      profit: Number(d.profit ?? 0),
      paymentMode: (d.paymentMode as SalesBill['paymentMode']) || 'Cash',
      ...(customerPhone ? { customerPhone } : {}),
      createdAtMs: safeTimestampToMillis(d.createdAt),
    };
  });
}

export async function fetchRecentWholesaleBills(
  uid: string,
  days = 60,
): Promise<WholesaleBill[]> {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - Math.max(1, days));
  const cutoffISO = todayISO(cutoffDate);
  const colRef = collection(db, 'retailers', uid, 'wholesale_bills');
  const q = query(
    colRef,
    where('date', '>=', cutoffISO),
    orderBy('date', 'desc'),
    limit(500),
  );
  const snap = await getDocs(q);
  return snap.docs
    .map((docSnap) => {
      const d = docSnap.data();
      return {
        id: docSnap.id,
        supplierName: String(d.supplierName ?? ''),
        invoiceNo: String(d.invoiceNo ?? ''),
        date: String(d.date ?? ''),
        items: Array.isArray(d.items) ? (d.items as WholesaleBill['items']) : [],
        totalAmount: Number(d.totalAmount ?? 0),
        createdAtMs: safeTimestampToMillis(d.createdAt),
        updatedAtMs: safeTimestampToMillis(d.updatedAt),
      };
    })
    .sort((a, b) => (b.date !== a.date ? b.date.localeCompare(a.date) : b.createdAtMs - a.createdAtMs));
}

export async function fetchDailyPnlRange(
  uid: string,
  startISO: string,
  endISO: string,
): Promise<DailyPnlDoc[]> {
  const colRef = collection(db, 'retailers', uid, 'daily_pnl');
  const constraints = [];
  if (startISO && /^\d{4}-\d{2}-\d{2}$/.test(startISO)) {
    constraints.push(where(documentId(), '>=', startISO));
  }
  if (endISO && /^\d{4}-\d{2}-\d{2}$/.test(endISO)) {
    constraints.push(where(documentId(), '<=', endISO));
  }
  const q = query(colRef, ...constraints, orderBy(documentId(), 'asc'), limit(366));
  const snap = await getDocs(q);
  return snap.docs.map((docSnap) => {
    const d = docSnap.data();
    return {
      dateKey: String(d.dateKey ?? docSnap.id),
      salesRevenue: round2(Number(d.salesRevenue ?? 0)),
      salesCost: round2(Number(d.salesCost ?? 0)),
      salesProfit: round2(Number(d.salesProfit ?? 0)),
      billCount: Math.max(0, Math.round(Number(d.billCount ?? 0))),
      cashTotal: round2(Number(d.cashTotal ?? 0)),
      upiTotal: round2(Number(d.upiTotal ?? 0)),
      cardTotal: round2(Number(d.cardTotal ?? 0)),
      wholesaleTotal: round2(Number(d.wholesaleTotal ?? 0)),
      updatedAtMs: safeTimestampToMillis(d.updatedAt),
    };
  });
}

export async function deleteSalesBill(uid: string, billId: string): Promise<void> {
  const path = `retailers/${uid}/sales_bills/${billId}`;
  try {
    await deleteDoc(doc(db, 'retailers', uid, 'sales_bills', billId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Retailer: Wholesale Bills + Automatic Stock & Cost Sync
// ---------------------------------------------------------------------------

function applyWholesaleStockDeltasToBatch(
  uid: string,
  batch: ReturnType<typeof writeBatch>,
  previousItems: WholesaleBillItem[],
  nextItems: WholesaleBillItem[],
  catalog: Map<string, MergedProduct>,
  retailerMeta?: RetailerStockMeta,
): void {
  const deltas = computeWholesaleStockDeltas(previousItems, nextItems);

  for (const delta of deltas) {
    const product = catalog.get(delta.barcode);
    if (!product) continue;

    const nextStock = round2(product.stockQty + delta.qtyDelta);
    const nextCost =
      delta.latestUnitCost !== undefined ? round2(delta.latestUnitCost) : product.wholesaleCost;

    if (product.source === 'custom') {
      batch.set(doc(db, 'retailers', uid, 'custom_products', product.barcode), {
        barcode: product.barcode,
        name: product.name,
        brand: product.brand,
        category: product.category,
        mrp: product.mrp,
        sellingPrice: product.sellingPrice,
        wholesaleCost: nextCost,
        mfgDate: product.mfgDate,
        expiryDate: product.expiryDate,
        stockQty: nextStock,
        unit: product.unit || 'pcs',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'retailers', uid, 'overrides', product.barcode), {
        barcode: product.barcode,
        sellingPrice: product.sellingPrice,
        wholesaleCost: nextCost,
        stockQty: nextStock,
        updatedAt: serverTimestamp(),
      });
      upsertMarketStockToBatch(uid, batch, product, nextStock, retailerMeta, product.sellingPrice);
    }
  }
}

function addWholesaleDeltaToDailyPnl(
  uid: string,
  batch: ReturnType<typeof writeBatch>,
  dateKey: string,
  amountDelta: number,
): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || Math.abs(amountDelta) < 0.005) return;
  batch.set(
    doc(db, 'retailers', uid, 'daily_pnl', dateKey),
    {
      dateKey,
      salesRevenue: increment(0),
      salesCost: increment(0),
      salesProfit: increment(0),
      billCount: increment(0),
      cashTotal: increment(0),
      upiTotal: increment(0),
      cardTotal: increment(0),
      wholesaleTotal: increment(round2(amountDelta)),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

export async function saveWholesaleBillWithStockSync(
  uid: string,
  payload: {
    id?: string;
    supplierName: string;
    invoiceNo: string;
    date: string;
    items: WholesaleBillItem[];
  },
  previousBill: WholesaleBill | null,
  catalog: Map<string, MergedProduct>,
  retailerMeta?: RetailerStockMeta,
): Promise<WholesaleBill> {
  const supplierName = clampText(payload.supplierName, FIELD_LIMITS.SUPPLIER_MAX);
  if (!supplierName) throw new Error('Supplier name is required.');
  if (payload.items.length === 0) throw new Error('Add at least one item to the wholesale bill.');
  if (payload.items.length > FIELD_LIMITS.MAX_ITEMS_PER_BILL) {
    throw new Error(`Maximum ${FIELD_LIMITS.MAX_ITEMS_PER_BILL} items allowed per wholesale bill.`);
  }

  const sanitizedItems: WholesaleBillItem[] = payload.items.map((item) => ({
    barcode: sanitizeBarcode(item.barcode),
    name: clampText(item.name, FIELD_LIMITS.NAME_MAX),
    qty: round2(Math.max(0.01, item.qty)),
    unitCost: round2(Math.max(0, item.unitCost)),
    lineTotal: round2(Math.max(0, item.qty * item.unitCost)),
  }));

  const totalAmount = computeWholesaleTotal(sanitizedItems);
  const cleanDate = clampText(payload.date, FIELD_LIMITS.DATE_MAX);
  const cleanInvoice = clampText(payload.invoiceNo, FIELD_LIMITS.INVOICE_MAX);
  const billRef = payload.id
    ? doc(db, 'retailers', uid, 'wholesale_bills', payload.id)
    : doc(collection(db, 'retailers', uid, 'wholesale_bills'));

  const batch = writeBatch(db);

  if (previousBill) {
    batch.update(billRef, {
      supplierName,
      invoiceNo: cleanInvoice,
      date: cleanDate,
      items: sanitizedItems,
      totalAmount,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(billRef, {
      supplierName,
      invoiceNo: cleanInvoice,
      date: cleanDate,
      items: sanitizedItems,
      totalAmount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  applyWholesaleStockDeltasToBatch(
    uid,
    batch,
    previousBill ? previousBill.items : [],
    sanitizedItems,
    catalog,
    retailerMeta,
  );

  // Atomically keep compact daily_pnl wholesaleTotal in sync
  if (previousBill) {
    if (previousBill.date === cleanDate) {
      addWholesaleDeltaToDailyPnl(uid, batch, cleanDate, round2(totalAmount - previousBill.totalAmount));
    } else {
      addWholesaleDeltaToDailyPnl(uid, batch, previousBill.date, round2(-previousBill.totalAmount));
      addWholesaleDeltaToDailyPnl(uid, batch, cleanDate, totalAmount);
    }
  } else {
    addWholesaleDeltaToDailyPnl(uid, batch, cleanDate, totalAmount);
  }

  try {
    await batch.commit();
    const affectedBarcodes = Array.from(
      new Set([
        ...(previousBill ? previousBill.items.map((i) => sanitizeBarcode(i.barcode)) : []),
        ...sanitizedItems.map((i) => i.barcode),
      ]),
    ).filter(Boolean);
    telemetryFlushQueue.clearQueuedStockBarcodes(uid, affectedBarcodes);

    const nowMs = Date.now();
    return {
      id: billRef.id,
      supplierName,
      invoiceNo: cleanInvoice,
      date: cleanDate,
      items: sanitizedItems,
      totalAmount,
      createdAtMs: previousBill?.createdAtMs ?? nowMs,
      updatedAtMs: nowMs,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `retailers/${uid}/wholesale_bills`);
  }
}

export async function deleteWholesaleBillWithStockSync(
  uid: string,
  bill: WholesaleBill,
  catalog: Map<string, MergedProduct>,
  retailerMeta?: RetailerStockMeta,
): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'retailers', uid, 'wholesale_bills', bill.id));
  applyWholesaleStockDeltasToBatch(uid, batch, bill.items, [], catalog, retailerMeta);
  addWholesaleDeltaToDailyPnl(uid, batch, bill.date, round2(-bill.totalAmount));
  try {
    await batch.commit();
    const affectedBarcodes = Array.from(
      new Set(bill.items.map((i) => sanitizeBarcode(i.barcode))),
    ).filter(Boolean);
    telemetryFlushQueue.clearQueuedStockBarcodes(uid, affectedBarcodes);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `retailers/${uid}/wholesale_bills/${bill.id}`);
  }
}

// ---------------------------------------------------------------------------
// Super Admin: Single-Document Public Landing Page CMS
// ---------------------------------------------------------------------------

export async function saveLandingConfig(
  config: LandingPageConfig,
  adminEmail: string,
): Promise<Omit<LandingPageConfig, 'updatedAt' | 'updatedBy'> & { updatedBy: string }> {
  const validated = validateLandingConfig(config);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const cleanEmail = clampUtf8(adminEmail, 254);
  const path = 'site_config/landing_page';
  try {
    await setDoc(doc(db, 'site_config', 'landing_page'), {
      ...validated.data,
      updatedBy: cleanEmail,
      updatedAt: serverTimestamp(),
    });
    return {
      ...validated.data,
      updatedBy: cleanEmail,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function resetLandingConfig(
  adminEmail: string,
): Promise<Omit<LandingPageConfig, 'updatedAt' | 'updatedBy'> & { updatedBy: string }> {
  return saveLandingConfig(DEFAULT_LANDING_CONFIG, adminEmail);
}

// ---------------------------------------------------------------------------
// Super Admin: Reseller Partner Page CMS (`site_config/reseller_cms`)
// ---------------------------------------------------------------------------

export async function saveResellerCmsConfig(
  config: ResellerCmsConfig,
  adminEmail: string,
): Promise<Omit<ResellerCmsConfig, 'updatedAt' | 'updatedBy'> & { updatedBy: string }> {
  const validated = validateResellerCmsConfig(config);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const cleanEmail = clampUtf8(adminEmail, 254);
  const path = 'site_config/reseller_cms';
  try {
    await setDoc(doc(db, 'site_config', 'reseller_cms'), {
      ...validated.data,
      updatedBy: cleanEmail,
      updatedAt: serverTimestamp(),
    });
    return {
      ...validated.data,
      updatedBy: cleanEmail,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function resetResellerCmsConfig(
  adminEmail: string,
): Promise<Omit<ResellerCmsConfig, 'updatedAt' | 'updatedBy'> & { updatedBy: string }> {
  return saveResellerCmsConfig(DEFAULT_RESELLER_CMS_CONFIG, adminEmail);
}

// ---------------------------------------------------------------------------
// Super Admin: Manufacturer B2B Landing Page CMS (`site_config/manufacturer_cms`)
// ---------------------------------------------------------------------------

export async function saveManufacturerCmsConfig(
  config: ManufacturerCmsConfig,
  adminEmail: string,
): Promise<Omit<ManufacturerCmsConfig, 'updatedAt' | 'updatedBy'> & { updatedBy: string }> {
  const validated = validateManufacturerCmsConfig(config);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const cleanEmail = clampUtf8(adminEmail, 254);
  const path = 'site_config/manufacturer_cms';
  try {
    await setDoc(doc(db, 'site_config', 'manufacturer_cms'), {
      ...validated.data,
      updatedBy: cleanEmail,
      updatedAt: serverTimestamp(),
    });
    return {
      ...validated.data,
      updatedBy: cleanEmail,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function resetManufacturerCmsConfig(
  adminEmail: string,
): Promise<Omit<ManufacturerCmsConfig, 'updatedAt' | 'updatedBy'> & { updatedBy: string }> {
  return saveManufacturerCmsConfig(DEFAULT_MANUFACTURER_CMS_CONFIG, adminEmail);
}

// ---------------------------------------------------------------------------
// Subscriptions, UPI Payments & Reseller Commissions
// ---------------------------------------------------------------------------

export async function saveResellerProfile(
  uid: string,
  input: ResellerProfileInput,
): Promise<ResellerProfileInput> {
  const fullName = clampText(input.fullName, SUBSCRIPTION_LIMITS.FULL_NAME_MAX);
  const phone = clampText(input.phone, FIELD_LIMITS.PHONE_MAX);
  const city = clampText(input.city, FIELD_LIMITS.CITY_MAX);
  const upiId = clampText(input.upiId, SUBSCRIPTION_LIMITS.UPI_ID_MAX);

  if (!fullName) throw new Error('Full name is required.');
  if (upiId && !isValidUpiId(upiId)) {
    throw new Error('Enter a valid payout UPI ID (e.g., name@upi).');
  }

  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      fullName,
      shopName: clampText(`Partner — ${fullName}`, FIELD_LIMITS.SHOP_NAME_MAX),
      phone,
      city,
      upiId,
      updatedAt: serverTimestamp(),
    });
    return { fullName, phone, city, upiId };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveSubscriptionConfig(
  config: SubscriptionConfig,
  adminEmail: string,
): Promise<Omit<SubscriptionConfig, 'updatedAt' | 'updatedBy'> & { updatedBy: string }> {
  const validated = validateSubscriptionConfig(config);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const cleanEmail = clampUtf8(adminEmail, 254);
  const path = 'site_config/subscription_config';
  try {
    await setDoc(doc(db, 'site_config', 'subscription_config'), {
      ...validated.data,
      updatedBy: cleanEmail,
      updatedAt: serverTimestamp(),
    });
    return {
      ...validated.data,
      updatedBy: cleanEmail,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function mapSubscriptionPaymentDoc(
  id: string,
  d: Record<string, unknown>,
): SubscriptionPayment {
  const rawStatus = d.status;
  const status =
    rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
  const commissionType: CommissionType | undefined =
    d.commissionType === 'first_sale' || d.commissionType === 'renewal'
      ? d.commissionType
      : undefined;
  const commissionPercent = Number(d.commissionPercent ?? 0);
  const commissionPercentApplied =
    d.commissionPercentApplied !== undefined
      ? Number(d.commissionPercentApplied)
      : commissionPercent;
  return {
    id,
    retailerUid: String(d.retailerUid ?? ''),
    shopName: String(d.shopName ?? ''),
    retailerEmail: String(d.retailerEmail ?? ''),
    retailerPhone: String(d.retailerPhone ?? ''),
    planType: d.planType === 'yearly' ? 'yearly' : 'monthly',
    amountPaid: Number(d.amountPaid ?? 0),
    upiIdPaidTo: String(d.upiIdPaidTo ?? ''),
    utrNumber: String(d.utrNumber ?? ''),
    payerUpiId: d.payerUpiId ? String(d.payerUpiId) : undefined,
    referredByResellerUid: d.referredByResellerUid ? String(d.referredByResellerUid) : undefined,
    referredByCode: d.referredByCode ? String(d.referredByCode) : undefined,
    commissionType,
    commissionPercent,
    commissionPercentApplied,
    commissionAmount: Number(d.commissionAmount ?? 0),
    status,
    adminNote: d.adminNote ? String(d.adminNote) : undefined,
    submittedAtMs: timestampToMs(d.submittedAt),
    reviewedAtMs: timestampToMs(d.reviewedAt) || undefined,
    reviewedBy: d.reviewedBy ? String(d.reviewedBy) : undefined,
  };
}

export function mapResellerCommissionDoc(
  id: string,
  d: Record<string, unknown>,
): ResellerCommission {
  const commissionType: CommissionType | undefined =
    d.commissionType === 'first_sale' || d.commissionType === 'renewal'
      ? d.commissionType
      : undefined;
  const commissionPercent = Number(d.commissionPercent ?? 0);
  const commissionPercentApplied =
    d.commissionPercentApplied !== undefined
      ? Number(d.commissionPercentApplied)
      : commissionPercent;
  const retailAmountPaid = Number(d.retailAmountPaid ?? d.netSubscriptionAmount ?? 0);
  const netSubscriptionAmount =
    d.netSubscriptionAmount !== undefined
      ? Number(d.netSubscriptionAmount)
      : retailAmountPaid;
  const shopName = String(d.shopName ?? d.retailerShopName ?? '');
  const retailerShopName = String(d.retailerShopName ?? d.shopName ?? '');
  const paidAtMs =
    (typeof d.paidAtMs === 'number' && Number.isFinite(d.paidAtMs) && d.paidAtMs > 0
      ? d.paidAtMs
      : 0) ||
    timestampToMs(d.paidAt) ||
    undefined;
  const createdAtMs =
    (typeof d.createdAtMs === 'number' && Number.isFinite(d.createdAtMs) && d.createdAtMs > 0
      ? d.createdAtMs
      : 0) || timestampToMs(d.createdAt);

  return {
    id,
    resellerUid: String(d.resellerUid ?? ''),
    resellerCode: d.resellerCode ? String(d.resellerCode) : undefined,
    resellerName: String(d.resellerName ?? ''),
    resellerUpiId: String(d.resellerUpiId ?? ''),
    retailerUid: String(d.retailerUid ?? ''),
    shopName,
    retailerShopName: retailerShopName || undefined,
    paymentId: String(d.paymentId ?? ''),
    planType: d.planType === 'yearly' ? 'yearly' : 'monthly',
    retailAmountPaid,
    netSubscriptionAmount,
    commissionType,
    commissionPercent,
    commissionPercentApplied,
    commissionAmount: Number(d.commissionAmount ?? 0),
    payoutStatus: d.payoutStatus === 'paid' ? 'paid' : 'pending',
    payoutUtr: d.payoutUtr ? String(d.payoutUtr) : undefined,
    payoutNote: d.payoutNote ? String(d.payoutNote) : undefined,
    payoutBatchAmount:
      typeof d.payoutBatchAmount === 'number' && Number.isFinite(d.payoutBatchAmount)
        ? d.payoutBatchAmount
        : undefined,
    paidBy: d.paidBy ? String(d.paidBy) : undefined,
    paidAtMs,
    createdAtMs,
  };
}

export async function submitSubscriptionPayment(params: {
  profile: UserProfile;
  planType: SubscriptionPlan;
  amountPaid: number;
  upiIdPaidTo: string;
  utrNumber: string;
  payerUpiId?: string;
  commissionPercent: number;
  renewalCommissionPercent?: number;
  isRenewal?: boolean;
}): Promise<string> {
  const utr = params.utrNumber.trim().replace(/\s+/g, '');
  if (!isValidUtrNumber(utr)) {
    throw new Error('Enter a valid UTR / UPI Transaction Reference (6–40 letters or digits).');
  }

  const payerUpi = clampText(params.payerUpiId, SUBSCRIPTION_LIMITS.UPI_ID_MAX);
  if (payerUpi && !isValidUpiId(payerUpi)) {
    throw new Error('Enter a valid payer UPI ID (e.g., yourname@upi) or leave it blank.');
  }

  const hasReseller = Boolean(params.profile.referredByResellerUid);
  const isRenewal = Boolean(params.isRenewal);
  const tiered = hasReseller
    ? computeTieredResellerCommission({
        amountPaid: params.amountPaid,
        isRenewal,
        firstSaleCommissionPercent: params.commissionPercent,
        renewalCommissionPercent:
          params.renewalCommissionPercent ??
          DEFAULT_SUBSCRIPTION_CONFIG.resellerRenewalCommissionPercent,
      })
    : {
        commissionType: resolveCommissionType(isRenewal),
        commissionPercentApplied: 0,
        netSoftwareRevenue: round2(Math.max(0, params.amountPaid)),
        commissionAmount: 0,
      };

  const paymentRef = doc(collection(db, 'subscription_payments'));
  const path = `subscription_payments/${paymentRef.id}`;
  const payload: Record<string, unknown> = {
    retailerUid: params.profile.uid,
    shopName: clampText(params.profile.shopName || 'My Retail Store', FIELD_LIMITS.SHOP_NAME_MAX),
    retailerEmail: clampText(params.profile.email, 254),
    retailerPhone: clampText(params.profile.phone, 24),
    planType: params.planType,
    amountPaid: round2(Math.max(1, params.amountPaid)),
    upiIdPaidTo: clampText(params.upiIdPaidTo, SUBSCRIPTION_LIMITS.UPI_ID_MAX),
    utrNumber: clampText(utr, SUBSCRIPTION_LIMITS.UTR_MAX),
    commissionType: tiered.commissionType,
    commissionPercent: tiered.commissionPercentApplied,
    commissionPercentApplied: tiered.commissionPercentApplied,
    commissionAmount: tiered.commissionAmount,
    status: 'pending',
    submittedAt: serverTimestamp(),
  };

  if (payerUpi) payload.payerUpiId = payerUpi;
  if (params.profile.referredByResellerUid) {
    payload.referredByResellerUid = clampText(params.profile.referredByResellerUid, 128);
  }
  if (params.profile.referredByCode) {
    payload.referredByCode = normalizeReferralCode(params.profile.referredByCode);
  }

  try {
    await setDoc(paymentRef, payload);
    return paymentRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function approveSubscriptionPayment(
  payment: SubscriptionPayment,
  adminEmail: string,
  liveCommissionConfig?:
    | number
    | Pick<SubscriptionConfig, 'resellerCommissionPercent' | 'resellerRenewalCommissionPercent'>,
): Promise<void> {
  const path = `subscription_payments/${payment.id}`;
  try {
    const paymentRef = doc(db, 'subscription_payments', payment.id);
    const [paymentSnap, retailerSnap] = await Promise.all([
      getDoc(paymentRef),
      getDoc(doc(db, 'users', payment.retailerUid)),
    ]);

    if (paymentSnap.exists() && paymentSnap.data().status === 'approved') {
      throw new Error('This payment has already been approved.');
    }

    const retailerRef = doc(db, 'users', payment.retailerUid);
    const currentData = retailerSnap.exists() ? (retailerSnap.data() as Record<string, unknown>) : {};
    const currentExpiryMs = timestampToMs(currentData.subscriptionExpiresAt);
    const nextExpiryMs = computeExtendedExpiryMs(
      currentExpiryMs > 0 ? currentExpiryMs : undefined,
      payment.planType,
    );

    // Authoritatively detect whether this retailer already has at least one prior approved payment
    const priorPaymentsSnap = await getDocs(
      query(
        collection(db, 'subscription_payments'),
        where('retailerUid', '==', payment.retailerUid),
      ),
    );
    const isRenewal = priorPaymentsSnap.docs.some(
      (d) => d.id !== payment.id && d.data().status === 'approved',
    );

    let resellerUid =
      payment.referredByResellerUid ||
      (currentData.referredByResellerUid ? String(currentData.referredByResellerUid) : '');
    let resellerCode = normalizeReferralCode(
      payment.referredByCode ||
        (currentData.referredByCode ? String(currentData.referredByCode) : ''),
    );

    // Fallback: if retailer/payment only carries referredByCode, resolve resellerUid via referral_codes
    if (!resellerUid && resellerCode && isValidReferralCode(resellerCode)) {
      const refDoc = await lookupReferralCode(resellerCode);
      if (refDoc && refDoc.resellerUid && refDoc.resellerUid !== payment.retailerUid) {
        resellerUid = refDoc.resellerUid;
      }
    }

    // Block accidental self-referral commissions
    if (resellerUid && resellerUid === payment.retailerUid) {
      resellerUid = '';
    }

    const firstSaleRate =
      typeof liveCommissionConfig === 'number'
        ? liveCommissionConfig
        : (liveCommissionConfig?.resellerCommissionPercent ??
          DEFAULT_SUBSCRIPTION_CONFIG.resellerCommissionPercent);
    const renewalRate =
      typeof liveCommissionConfig === 'number'
        ? DEFAULT_SUBSCRIPTION_CONFIG.resellerRenewalCommissionPercent
        : (liveCommissionConfig?.resellerRenewalCommissionPercent ??
          DEFAULT_SUBSCRIPTION_CONFIG.resellerRenewalCommissionPercent);

    const tiered = resellerUid
      ? computeTieredResellerCommission({
          amountPaid: payment.amountPaid,
          isRenewal,
          firstSaleCommissionPercent: firstSaleRate,
          renewalCommissionPercent: renewalRate,
        })
      : {
          commissionType: resolveCommissionType(isRenewal),
          commissionPercentApplied: 0,
          netSoftwareRevenue: round2(Math.max(0, payment.amountPaid)),
          commissionAmount: 0,
        };

    const commPercent = tiered.commissionPercentApplied;
    const commAmount = tiered.commissionAmount;
    const commType = tiered.commissionType;
    const netSubscriptionAmount = tiered.netSoftwareRevenue;

    let resellerName = 'Reseller Partner';
    let resellerUpiId = '';
    if (resellerUid) {
      const resellerSnap = await getDoc(doc(db, 'users', resellerUid));
      if (resellerSnap.exists()) {
        const rd = resellerSnap.data() as Record<string, unknown>;
        resellerName = clampText(
          String(rd.fullName || rd.shopName || 'Reseller Partner'),
          SUBSCRIPTION_LIMITS.FULL_NAME_MAX,
        );
        resellerUpiId = clampText(String(rd.upiId || ''), SUBSCRIPTION_LIMITS.UPI_ID_MAX);
        if (!resellerCode && typeof rd.referralCode === 'string') {
          resellerCode = normalizeReferralCode(rd.referralCode);
        }
      }
    }

    const nowMs = Date.now();
    const resolvedShopName = clampText(
      payment.shopName ||
        (typeof currentData.shopName === 'string' ? currentData.shopName : '') ||
        'Retail Store',
      FIELD_LIMITS.SHOP_NAME_MAX,
    );

    const batch = writeBatch(db);
    const paymentUpdate: Record<string, unknown> = {
      status: 'approved',
      commissionType: commType,
      commissionPercent: commPercent,
      commissionPercentApplied: commPercent,
      commissionAmount: commAmount,
      reviewedAt: serverTimestamp(),
      reviewedBy: clampText(adminEmail, 254),
    };
    if (resellerUid && !payment.referredByResellerUid) {
      paymentUpdate.referredByResellerUid = clampText(resellerUid, 128);
    }
    if (resellerCode && !payment.referredByCode) {
      paymentUpdate.referredByCode = resellerCode;
    }
    batch.update(paymentRef, paymentUpdate);

    if (retailerSnap.exists()) {
      batch.update(retailerRef, {
        subscriptionStatus: 'active',
        subscriptionPlan: payment.planType,
        subscriptionStartAt: serverTimestamp(),
        subscriptionExpiresAt: Timestamp.fromMillis(nextExpiryMs),
        updatedAt: serverTimestamp(),
      });
    }

    if (resellerUid && commAmount > 0) {
      // Deterministic commission ID per payment guarantees idempotency and prevents duplicates
      const commRef = doc(db, 'reseller_commissions', buildCommissionDocId(payment.id));
      const commPayload: Record<string, unknown> = {
        resellerUid,
        resellerName,
        resellerUpiId,
        retailerUid: payment.retailerUid,
        shopName: resolvedShopName,
        retailerShopName: resolvedShopName,
        paymentId: payment.id,
        planType: payment.planType,
        retailAmountPaid: round2(payment.amountPaid),
        netSubscriptionAmount,
        commissionType: commType,
        commissionPercent: commPercent,
        commissionPercentApplied: commPercent,
        commissionAmount: commAmount,
        payoutStatus: 'pending',
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      };
      if (resellerCode) {
        commPayload.resellerCode = resellerCode;
      }
      batch.set(commRef, commPayload);
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function rejectSubscriptionPayment(
  paymentId: string,
  adminEmail: string,
  adminNote?: string,
): Promise<void> {
  const path = `subscription_payments/${paymentId}`;
  try {
    const payload: Record<string, unknown> = {
      status: 'rejected',
      reviewedAt: serverTimestamp(),
      reviewedBy: clampText(adminEmail, 254),
    };
    const cleanNote = clampText(adminNote, SUBSCRIPTION_LIMITS.ADMIN_NOTE_MAX);
    if (cleanNote) payload.adminNote = cleanNote;
    await updateDoc(doc(db, 'subscription_payments', paymentId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminUpdateRetailerSubscription(
  retailerUid: string,
  update: {
    subscriptionStatus: SubscriptionStatus;
    subscriptionPlan?: SubscriptionPlan;
    subscriptionExpiresAtMs?: number | null;
    referredByResellerUid?: string;
    referredByCode?: string;
  },
): Promise<void> {
  const path = `users/${retailerUid}`;
  const payload: Record<string, unknown> = {
    subscriptionStatus: update.subscriptionStatus,
    updatedAt: serverTimestamp(),
  };
  if (update.subscriptionPlan) payload.subscriptionPlan = update.subscriptionPlan;
  if (update.subscriptionExpiresAtMs && update.subscriptionExpiresAtMs > 0) {
    payload.subscriptionExpiresAt = Timestamp.fromMillis(update.subscriptionExpiresAtMs);
  }
  if (update.referredByResellerUid !== undefined) {
    payload.referredByResellerUid = clampText(update.referredByResellerUid, 128);
  }
  if (update.referredByCode !== undefined) {
    payload.referredByCode = normalizeReferralCode(update.referredByCode);
  }

  try {
    await updateDoc(doc(db, 'users', retailerUid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminUpdateResellerStatus(
  resellerUid: string,
  referralCode: string | undefined,
  status: ResellerStatus,
): Promise<void> {
  const path = `users/${resellerUid}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', resellerUid), {
      resellerStatus: status,
      updatedAt: serverTimestamp(),
    });
    if (referralCode) {
      batch.update(doc(db, 'referral_codes', normalizeReferralCode(referralCode)), {
        active: status === 'active',
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function ensureResellerReferralCode(profile: UserProfile): Promise<UserProfile> {
  if (profile.role !== 'reseller' || profile.referralCode) return profile;
  if (profile.resellerStatus === 'suspended') return profile;

  const fallbackFromEmail = profile.email.includes('@') ? profile.email.split('@')[0] : '';
  const resellerName = clampText(
    profile.fullName || profile.ownerName || profile.shopName || fallbackFromEmail || 'QuickBill Partner',
    SUBSCRIPTION_LIMITS.FULL_NAME_MAX,
  );
  const referralCode = await reserveUniqueReferralCode(resellerName, profile.uid);
  const path = `users/${profile.uid}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', profile.uid), {
      referralCode,
      ...(profile.resellerStatus ? {} : { resellerStatus: 'active' }),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'referral_codes', referralCode), {
      code: referralCode,
      resellerUid: profile.uid,
      resellerName,
      active: true,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return {
      ...profile,
      referralCode,
      resellerStatus: profile.resellerStatus || 'active',
      updatedAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminConvertRetailerToReseller(retailer: UserProfile): Promise<string> {
  const fallbackFromEmail = retailer.email.includes('@') ? retailer.email.split('@')[0] : '';
  const fullName = clampText(
    retailer.ownerName || retailer.fullName || retailer.shopName || fallbackFromEmail || 'QuickBill Partner',
    SUBSCRIPTION_LIMITS.FULL_NAME_MAX,
  );
  const referralCode = retailer.referralCode
    ? normalizeReferralCode(retailer.referralCode)
    : await reserveUniqueReferralCode(fullName, retailer.uid);
  const path = `users/${retailer.uid}`;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', retailer.uid), {
      role: 'reseller',
      resellerStatus: 'active',
      fullName,
      referralCode,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'referral_codes', referralCode), {
      code: referralCode,
      resellerUid: retailer.uid,
      resellerName: fullName,
      active: true,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return referralCode;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markCommissionsBatchPaid(params: {
  commissionIds: string[];
  payoutUtr: string;
  resellerUpiId: string;
  paidAmount?: number;
  payoutNote?: string;
  adminEmail?: string;
}): Promise<number> {
  const uniqueIds = Array.from(
    new Set(params.commissionIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (uniqueIds.length === 0) {
    throw new Error('Select at least one pending commission entry to mark as paid.');
  }

  const cleanUtr = params.payoutUtr.trim().replace(/\s+/g, '');
  if (!isValidUtrNumber(cleanUtr)) {
    throw new Error('Enter a valid payout UTR / transaction reference (6–40 characters).');
  }

  const cleanUpi = clampText(params.resellerUpiId, SUBSCRIPTION_LIMITS.UPI_ID_MAX);
  if (cleanUpi && !isValidUpiId(cleanUpi)) {
    throw new Error('Enter a valid reseller UPI ID (e.g., partner@upi) or leave it blank.');
  }

  const cleanNote = clampText(params.payoutNote, SUBSCRIPTION_LIMITS.ADMIN_NOTE_MAX);
  const cleanAdmin = clampText(params.adminEmail, 254);
  const safeBatchAmount =
    params.paidAmount !== undefined && Number.isFinite(params.paidAmount) && params.paidAmount >= 0
      ? round2(params.paidAmount)
      : undefined;
  const nowMs = Date.now();
  const path = `reseller_commissions/${uniqueIds[0]}`;

  try {
    // Commit in chunks of 400 to stay comfortably under Firestore's 500-op batch limit
    for (let i = 0; i < uniqueIds.length; i += 400) {
      const chunk = uniqueIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const commissionId of chunk) {
        const updatePayload: Record<string, unknown> = {
          payoutStatus: 'paid',
          payoutUtr: clampText(cleanUtr, SUBSCRIPTION_LIMITS.UTR_MAX),
          resellerUpiId: cleanUpi,
          paidAt: serverTimestamp(),
          paidAtMs: nowMs,
        };
        if (cleanNote) updatePayload.payoutNote = cleanNote;
        if (safeBatchAmount !== undefined) updatePayload.payoutBatchAmount = safeBatchAmount;
        if (cleanAdmin) updatePayload.paidBy = cleanAdmin;
        batch.update(doc(db, 'reseller_commissions', commissionId), updatePayload);
      }
      await batch.commit();
    }
    return uniqueIds.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markCommissionPaid(
  commissionId: string,
  payoutUtr: string,
  resellerUpiId: string,
  options?: { payoutNote?: string; paidAmount?: number; adminEmail?: string },
): Promise<void> {
  await markCommissionsBatchPaid({
    commissionIds: [commissionId],
    payoutUtr,
    resellerUpiId,
    payoutNote: options?.payoutNote,
    paidAmount: options?.paidAmount,
    adminEmail: options?.adminEmail,
  });
}

// ---------------------------------------------------------------------------
// Super Admin: Manufacturer Account Management & Brand Assignments
// ---------------------------------------------------------------------------

export async function adminUpdateManufacturer(
  manufacturerUid: string,
  update: {
    assignedCompanyName: string;
    assignedBrands: string[];
    approvedKeywords?: string[];
    excludedKeywords?: string[];
    manufacturerStatus: ManufacturerStatus;
    contactPerson?: string;
    contactPhone?: string;
  },
): Promise<void> {
  const cleanCompany = clampText(update.assignedCompanyName, FIELD_LIMITS.COMPANY_MAX);
  const cleanBrands = normalizeBrandList(update.assignedBrands).slice(
    0,
    FIELD_LIMITS.MAX_ASSIGNED_BRANDS,
  );
  const cleanApproved = normalizeKeywordList(update.approvedKeywords).slice(
    0,
    FIELD_LIMITS.MAX_APPROVED_KEYWORDS,
  );
  const cleanExcluded = normalizeKeywordList(update.excludedKeywords).slice(
    0,
    FIELD_LIMITS.MAX_APPROVED_KEYWORDS,
  );
  if (
    update.manufacturerStatus === 'active' &&
    !cleanCompany &&
    cleanBrands.length === 0 &&
    cleanApproved.length === 0
  ) {
    throw new Error('Assign a Company Name, Brand, or Approved Keyword before activating.');
  }

  const path = `users/${manufacturerUid}`;
  const payload: Record<string, unknown> = {
    role: 'manufacturer',
    assignedCompanyName: cleanCompany,
    assignedBrands: cleanBrands,
    approvedKeywords: cleanApproved,
    excludedKeywords: cleanExcluded,
    manufacturerStatus: update.manufacturerStatus,
    updatedAt: serverTimestamp(),
  };
  if (cleanCompany) payload.shopName = clampText(cleanCompany, FIELD_LIMITS.SHOP_NAME_MAX);
  if (update.contactPerson !== undefined) {
    payload.contactPerson = clampText(update.contactPerson, FIELD_LIMITS.OWNER_NAME_MAX);
  }
  if (update.contactPhone !== undefined) {
    payload.contactPhone = clampText(update.contactPhone, FIELD_LIMITS.PHONE_MAX);
  }

  try {
    await updateDoc(doc(db, 'users', manufacturerUid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------------------------------------------------------------------------
// Manufacturer: Saved Pincode Clusters (`users/{uid}/pincode_clusters`)
// ---------------------------------------------------------------------------

export function mapPincodeClusterDoc(id: string, d: Record<string, unknown>): PincodeCluster {
  return {
    id,
    name: String(d.name ?? ''),
    pincodes: Array.isArray(d.pincodes)
      ? parsePincodeList(d.pincodes.filter((p): p is string => typeof p === 'string').join(','))
      : [],
    createdAtMs: timestampToMs(d.createdAt),
    updatedAtMs: timestampToMs(d.updatedAt),
  };
}

export async function savePincodeCluster(
  uid: string,
  input: { id?: string; name: string; pincodes: string[] },
): Promise<string> {
  const name = clampText(input.name, FIELD_LIMITS.CLUSTER_NAME_MAX);
  if (!name) throw new Error('Enter a name for this pincode cluster.');
  const pincodes = parsePincodeList(input.pincodes.join(',')).slice(
    0,
    FIELD_LIMITS.MAX_PINCODES_PER_CLUSTER,
  );
  if (pincodes.length === 0) throw new Error('Add at least one valid 6-digit pincode.');

  const ref = input.id
    ? doc(db, 'users', uid, 'pincode_clusters', input.id)
    : doc(collection(db, 'users', uid, 'pincode_clusters'));
  const path = `users/${uid}/pincode_clusters/${ref.id}`;

  try {
    if (input.id) {
      await updateDoc(ref, {
        name,
        pincodes,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        name,
        pincodes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePincodeCluster(uid: string, clusterId: string): Promise<void> {
  const path = `users/${uid}/pincode_clusters/${clusterId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'pincode_clusters', clusterId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
