import type {
  ManufacturerStatus,
  ResellerStatus,
  SubscriptionStatus,
  UserProfile,
  UserRole,
} from '../types/models';

export const CACHED_PROFILE_STORAGE_KEY = 'quickbill_cached_profile_v1';
export const AUTH_INIT_SAFETY_TIMEOUT_MS = 3000;

const VALID_ROLES: ReadonlySet<UserRole> = new Set([
  'super_admin',
  'retailer',
  'reseller',
  'manufacturer',
]);

const VALID_SUBSCRIPTION_STATUSES: ReadonlySet<SubscriptionStatus> = new Set([
  'inactive',
  'pending_verification',
  'active',
  'expired',
]);

const VALID_MANUFACTURER_STATUSES: ReadonlySet<ManufacturerStatus> = new Set([
  'pending_approval',
  'active',
  'suspended',
]);

const VALID_RESELLER_STATUSES: ReadonlySet<ResellerStatus> = new Set([
  'active',
  'suspended',
]);

/**
 * Minimal, non-sensitive profile snapshot stored in localStorage to eliminate
 * the blocking startup loading screen for returning users while Firebase Auth
 * silently verifies the session in the background.
 */
export interface CachedProfileSnapshot {
  uid: string;
  role: UserRole;
  shopName: string;
  email: string;
  subscriptionStatus?: SubscriptionStatus;
  expiresAtMs?: number;
  trialEndsAtMs?: number;
  createdAtMs?: number;
  manufacturerStatus?: ManufacturerStatus;
  assignedCompanyName?: string;
  approvedKeywords?: string[];
  fullName?: string;
  referralCode?: string;
  resellerStatus?: ResellerStatus;
  cachedAtMs: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function toOptionalPositiveMs(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.floor(value);
}

export function buildCachedProfileSnapshot(
  profile: UserProfile,
  options?: { trialEndsAtMs?: number; nowMs?: number },
): CachedProfileSnapshot {
  const snapshot: CachedProfileSnapshot = {
    uid: String(profile.uid || '').trim(),
    role: VALID_ROLES.has(profile.role) ? profile.role : 'retailer',
    shopName: String(profile.shopName || '').trim(),
    email: String(profile.email || '').trim(),
    cachedAtMs: options?.nowMs ?? Date.now(),
  };

  if (profile.subscriptionStatus && VALID_SUBSCRIPTION_STATUSES.has(profile.subscriptionStatus)) {
    snapshot.subscriptionStatus = profile.subscriptionStatus;
  }

  const expiresAtMs = toOptionalPositiveMs(profile.subscriptionExpiresAtMs);
  if (expiresAtMs !== undefined) {
    snapshot.expiresAtMs = expiresAtMs;
  }

  const trialEndsAtMs = toOptionalPositiveMs(options?.trialEndsAtMs);
  if (trialEndsAtMs !== undefined) {
    snapshot.trialEndsAtMs = trialEndsAtMs;
  }

  const createdAtMs = toOptionalPositiveMs(profile.createdAtMs);
  if (createdAtMs !== undefined) {
    snapshot.createdAtMs = createdAtMs;
  }

  if (snapshot.role === 'manufacturer') {
    if (
      profile.manufacturerStatus &&
      VALID_MANUFACTURER_STATUSES.has(profile.manufacturerStatus)
    ) {
      snapshot.manufacturerStatus = profile.manufacturerStatus;
    }
    if (profile.assignedCompanyName?.trim()) {
      snapshot.assignedCompanyName = profile.assignedCompanyName.trim();
    }
    if (Array.isArray(profile.approvedKeywords) && profile.approvedKeywords.length > 0) {
      snapshot.approvedKeywords = profile.approvedKeywords
        .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
        .slice(0, 20);
    }
  }

  if (snapshot.role === 'reseller') {
    if (profile.fullName?.trim()) {
      snapshot.fullName = profile.fullName.trim();
    }
    if (profile.referralCode?.trim()) {
      snapshot.referralCode = profile.referralCode.trim();
    }
    if (profile.resellerStatus && VALID_RESELLER_STATUSES.has(profile.resellerStatus)) {
      snapshot.resellerStatus = profile.resellerStatus;
    }
  }

  return snapshot;
}

export function parseCachedProfile(raw: string | null | undefined): CachedProfileSnapshot | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    const uid = typeof parsed.uid === 'string' ? parsed.uid.trim() : '';
    const role = parsed.role as UserRole;
    if (!uid || !VALID_ROLES.has(role)) return null;

    const shopName = typeof parsed.shopName === 'string' ? parsed.shopName.trim() : '';
    const email = typeof parsed.email === 'string' ? parsed.email.trim() : '';
    const cachedAtMs = toOptionalPositiveMs(parsed.cachedAtMs) ?? 0;

    const snapshot: CachedProfileSnapshot = {
      uid,
      role,
      shopName,
      email,
      cachedAtMs,
    };

    if (
      typeof parsed.subscriptionStatus === 'string' &&
      VALID_SUBSCRIPTION_STATUSES.has(parsed.subscriptionStatus as SubscriptionStatus)
    ) {
      snapshot.subscriptionStatus = parsed.subscriptionStatus as SubscriptionStatus;
    }

    const expiresAtMs = toOptionalPositiveMs(parsed.expiresAtMs);
    if (expiresAtMs !== undefined) snapshot.expiresAtMs = expiresAtMs;

    const trialEndsAtMs = toOptionalPositiveMs(parsed.trialEndsAtMs);
    if (trialEndsAtMs !== undefined) snapshot.trialEndsAtMs = trialEndsAtMs;

    const createdAtMs = toOptionalPositiveMs(parsed.createdAtMs);
    if (createdAtMs !== undefined) snapshot.createdAtMs = createdAtMs;

    if (role === 'manufacturer') {
      if (
        typeof parsed.manufacturerStatus === 'string' &&
        VALID_MANUFACTURER_STATUSES.has(parsed.manufacturerStatus as ManufacturerStatus)
      ) {
        snapshot.manufacturerStatus = parsed.manufacturerStatus as ManufacturerStatus;
      }
      if (typeof parsed.assignedCompanyName === 'string' && parsed.assignedCompanyName.trim()) {
        snapshot.assignedCompanyName = parsed.assignedCompanyName.trim();
      }
      if (Array.isArray(parsed.approvedKeywords)) {
        const cleanKeywords = parsed.approvedKeywords
          .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
          .slice(0, 20);
        if (cleanKeywords.length > 0) {
          snapshot.approvedKeywords = cleanKeywords;
        }
      }
    }

    if (role === 'reseller') {
      if (typeof parsed.fullName === 'string' && parsed.fullName.trim()) {
        snapshot.fullName = parsed.fullName.trim();
      }
      if (typeof parsed.referralCode === 'string' && parsed.referralCode.trim()) {
        snapshot.referralCode = parsed.referralCode.trim();
      }
      if (
        typeof parsed.resellerStatus === 'string' &&
        VALID_RESELLER_STATUSES.has(parsed.resellerStatus as ResellerStatus)
      ) {
        snapshot.resellerStatus = parsed.resellerStatus as ResellerStatus;
      }
    }

    return snapshot;
  } catch {
    return null;
  }
}

export function hydrateProfileFromSnapshot(snapshot: CachedProfileSnapshot): UserProfile {
  return {
    uid: snapshot.uid,
    email: snapshot.email,
    role: snapshot.role,
    shopName: snapshot.shopName || 'My Retail Store',
    ...(snapshot.subscriptionStatus ? { subscriptionStatus: snapshot.subscriptionStatus } : {}),
    ...(snapshot.expiresAtMs !== undefined ? { subscriptionExpiresAtMs: snapshot.expiresAtMs } : {}),
    ...(snapshot.manufacturerStatus ? { manufacturerStatus: snapshot.manufacturerStatus } : {}),
    ...(snapshot.assignedCompanyName ? { assignedCompanyName: snapshot.assignedCompanyName } : {}),
    ...(snapshot.approvedKeywords ? { approvedKeywords: snapshot.approvedKeywords } : {}),
    ...(snapshot.fullName ? { fullName: snapshot.fullName } : {}),
    ...(snapshot.referralCode ? { referralCode: snapshot.referralCode } : {}),
    ...(snapshot.resellerStatus ? { resellerStatus: snapshot.resellerStatus } : {}),
    createdAtMs: snapshot.createdAtMs ?? 0,
    updatedAtMs: snapshot.cachedAtMs,
  };
}

export function readCachedProfile(storage: StorageLike | null = getDefaultStorage()): UserProfile | null {
  if (!storage) return null;
  try {
    const snapshot = parseCachedProfile(storage.getItem(CACHED_PROFILE_STORAGE_KEY));
    return snapshot ? hydrateProfileFromSnapshot(snapshot) : null;
  } catch {
    return null;
  }
}

export function writeCachedProfile(
  profile: UserProfile,
  storage: StorageLike | null = getDefaultStorage(),
  options?: { trialEndsAtMs?: number; nowMs?: number },
): void {
  if (!storage || !profile?.uid) return;
  try {
    const snapshot = buildCachedProfileSnapshot(profile, options);
    storage.setItem(CACHED_PROFILE_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function clearCachedProfile(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(CACHED_PROFILE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
