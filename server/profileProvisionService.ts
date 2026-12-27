import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getAdminApp, getFirebaseAppletConfig } from './authGuard.ts';
import {
  buildServerNewUserDocument,
  resolveServerProvisionRole,
  type ServerEnsureProfileBody,
  type VerifiedReferralAttribution,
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
 * Verifies a user's Firestore profile exists or atomically creates it with strict server-enforced
 * role defaults. NEVER overwrites an existing `users/{uid}` document.
 */
export async function ensureUserProfileServer(
  decoded: DecodedIdToken,
  rawBody: unknown,
): Promise<{ profile: UserProfile; created: boolean }> {
  const db = getProvisionAdminDb();
  const uid = decoded.uid;
  const userRef = db.collection('users').doc(uid);

  // Fast path: if profile already exists, return it immediately without any write.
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

  // For retailer sign-ups with a referral code, verify the referral_codes doc authoritatively on server.
  let verifiedReferral: VerifiedReferralAttribution | null = null;
  if (targetRole === 'retailer' && typeof body.referredByCode === 'string') {
    const cleanCode = normalizeReferralCode(body.referredByCode);
    if (cleanCode && isValidReferralCode(cleanCode)) {
      const refSnap = await db.collection('referral_codes').doc(cleanCode).get();
      if (refSnap.exists) {
        const refData = refSnap.data() as Record<string, unknown> | undefined;
        const resellerUid = typeof refData?.resellerUid === 'string' ? refData.resellerUid.trim() : '';
        if (refData?.active === true && resellerUid && resellerUid !== uid) {
          verifiedReferral = { resellerUid, code: cleanCode };
        }
      }
    }
  }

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

    const nowMs = Date.now();
    return {
      profile: mapAdminDocToUserProfile(uid, {
        ...fields,
        createdAt: nowMs,
        updatedAt: nowMs,
      }),
      created: true,
    };
  });

  return txResult;
}
