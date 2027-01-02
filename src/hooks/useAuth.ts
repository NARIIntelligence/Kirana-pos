import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { useCallback, useEffect, useRef, useState } from 'react';
import { auth, db, googleProvider } from '../lib/firebase';
import { formatAuthError, handleFirestoreError, OperationType, parseReadableFirestoreError } from '../lib/firestoreErrors';
import {
  ensureResellerReferralCode,
  ensureUserProfile,
  flushTelemetryQueue,
  LinkedReferralResult,
  linkRetailerReferralCode,
  lookupReferralCode,
  mapUserProfileData,
  saveResellerProfile,
  saveRetailerProfile,
  updateShopName,
} from '../lib/firestoreOps';
import {
  ManufacturerSignupInput,
  ResellerProfileInput,
  RetailerProfileInput,
  UserProfile,
} from '../types/models';
import {
  AUTH_INIT_SAFETY_TIMEOUT_MS,
  clearCachedProfile,
  readCachedProfile,
  writeCachedProfile,
} from '../utils/profileCache';
import { isValidReferralCode, normalizeReferralCode } from '../utils/subscription';

export type AuthPortal = 'retailer' | 'reseller' | 'manufacturer';

export const REFERRAL_SESSION_KEY = 'quickbill_ref_code';
export const PENDING_PORTAL_SESSION_KEY = 'quickbill_pending_portal';

export interface PortalNotice {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

export function savePendingPortal(portal: AuthPortal): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(PENDING_PORTAL_SESSION_KEY, portal);
  } catch {
    // Ignore storage errors
  }
}

export function readPendingPortal(): AuthPortal | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.sessionStorage.getItem(PENDING_PORTAL_SESSION_KEY);
    return val === 'reseller' || val === 'retailer' || val === 'manufacturer' ? val : null;
  } catch {
    return null;
  }
}

export function clearPendingPortal(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(PENDING_PORTAL_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

export interface AuthState {
  authReady: boolean;
  authVerified: boolean;
  user: User | null;
  profile: UserProfile | null;
  error: string;
  portalNotice: PortalNotice | null;
  clearPortalNotice: () => void;
  submitting: boolean;
  clearError: () => void;
  signInEmail: (email: string, password: string, portal?: AuthPortal) => Promise<void>;
  signUpEmail: (
    email: string,
    password: string,
    shopName: string,
    referralCode?: string,
  ) => Promise<void>;
  signUpResellerEmail: (
    email: string,
    password: string,
    input: ResellerProfileInput,
  ) => Promise<void>;
  signUpManufacturerEmail: (
    email: string,
    password: string,
    input: ManufacturerSignupInput,
  ) => Promise<void>;
  signInGoogle: (portal?: AuthPortal, referralCode?: string) => Promise<void>;
  logout: () => Promise<void>;
  renameShop: (shopName: string) => Promise<void>;
  saveProfile: (input: RetailerProfileInput) => Promise<RetailerProfileInput>;
  saveResellerDetails: (input: ResellerProfileInput) => Promise<ResellerProfileInput>;
  linkReferralCode: (referralCode: string) => Promise<LinkedReferralResult>;
}

async function resolveReferralAttribution(rawCode?: string): Promise<{
  referredByResellerUid?: string;
  referredByCode?: string;
}> {
  let code = normalizeReferralCode(rawCode);
  if (!code && typeof window !== 'undefined') {
    try {
      code = normalizeReferralCode(window.sessionStorage.getItem(REFERRAL_SESSION_KEY));
    } catch {
      code = '';
    }
  }
  if (!code) return {};
  try {
    const match = await lookupReferralCode(code);
    if (!match || !match.resellerUid) return {};
    return {
      referredByResellerUid: match.resellerUid,
      referredByCode: match.code,
    };
  } catch {
    return {};
  }
}

function readSavedReferralCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeReferralCode(window.sessionStorage.getItem(REFERRAL_SESSION_KEY));
  } catch {
    return '';
  }
}

function saveSavedReferralCode(rawCode?: string): void {
  if (typeof window === 'undefined') return;
  const clean = normalizeReferralCode(rawCode);
  if (!clean || !isValidReferralCode(clean)) return;
  try {
    window.sessionStorage.setItem(REFERRAL_SESSION_KEY, clean);
  } catch {
    // Ignore storage errors
  }
}

function clearSavedReferralCode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(REFERRAL_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

async function resolveAuthIdentity(nextUser: User): Promise<{
  email: string;
  emailVerified: boolean;
  isGoogleVerifiedAdmin: boolean;
}> {
  let tokenEmail = '';
  let tokenEmailVerified = false;
  let signInProvider = '';
  let identityEmails: string[] = [];

  try {
    const tokenResult = await nextUser.getIdTokenResult();
    const claims = tokenResult.claims as Record<string, unknown>;
    if (typeof claims.email === 'string') tokenEmail = claims.email;
    tokenEmailVerified = claims.email_verified === true;
    const firebaseClaim = claims.firebase as
      | { sign_in_provider?: unknown; identities?: { email?: unknown } }
      | undefined;
    if (typeof firebaseClaim?.sign_in_provider === 'string') {
      signInProvider = firebaseClaim.sign_in_provider;
    }
    if (Array.isArray(firebaseClaim?.identities?.email)) {
      identityEmails = firebaseClaim.identities.email.filter(
        (item): item is string => typeof item === 'string',
      );
    }
  } catch {
    // Fallback to user object properties if token result lookup fails
  }

  const providerEmail = nextUser.providerData.find((p) => Boolean(p.email))?.email || '';
  const email = nextUser.email || tokenEmail || identityEmails[0] || providerEmail || '';
  const emailVerified = tokenEmailVerified;
  const isGoogleVerifiedAdmin =
    signInProvider === 'google.com' &&
    identityEmails.some((e) => e.toLowerCase() === 'houseofnari797@gmail.com');

  return {
    email,
    emailVerified,
    isGoogleVerifiedAdmin,
  };
}

export function useAuth(): AuthState {
  const [initialCachedProfile] = useState<UserProfile | null>(() => readCachedProfile());
  const [authReady, setAuthReady] = useState<boolean>(() => initialCachedProfile !== null);
  const [authVerified, setAuthVerified] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(initialCachedProfile);
  const [error, setError] = useState('');
  const [portalNotice, setPortalNotice] = useState<PortalNotice | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Prevents onAuthStateChanged from racing ahead of explicit signUpEmail / signUpResellerEmail
  // and creating a duplicate/conflicting users/{uid} document with default retailer fields.
  const manualSignupPromiseRef = useRef<
    Promise<{ ok: true; profile: UserProfile } | { ok: false }> | null
  >(null);
  const manualSignupActiveRef = useRef(false);
  const repairedCodeUidsRef = useRef<Set<string>>(new Set());

  const clearPortalNotice = useCallback(() => setPortalNotice(null), []);

  useEffect(() => {
    let active = true;
    let sessionSeq = 0;
    let unsubProfile: (() => void) | null = null;

    // 3-second safety timeout so slow mobile networks never hang indefinitely on the loading screen.
    // Firebase onAuthStateChanged remains subscribed in the background and upgrades seamlessly.
    const safetyTimer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (active) {
              setAuthReady(true);
            }
          }, AUTH_INIT_SAFETY_TIMEOUT_MS)
        : null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      if (safetyTimer !== null) {
        window.clearTimeout(safetyTimer);
      }
      sessionSeq++;
      const currentSeq = sessionSeq;
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      setUser(nextUser);
      if (!nextUser) {
        clearCachedProfile();
        setProfile(null);
        setAuthVerified(true);
        setAuthReady(true);
        return;
      }

      try {
        let nextProfile: UserProfile | null = null;
        const savedPortal = readPendingPortal();

        if (manualSignupActiveRef.current && manualSignupPromiseRef.current) {
          const outcome = await manualSignupPromiseRef.current;
          if (!active || currentSeq !== sessionSeq) return;
          if (!outcome.ok) {
            return;
          }
          nextProfile = outcome.profile;
        }

        if (!nextProfile) {
          const intendedPortal: AuthPortal = savedPortal ?? 'retailer';
          const identity = await resolveAuthIdentity(nextUser);
          if (!active || currentSeq !== sessionSeq || auth.currentUser?.uid !== nextUser.uid) {
            return;
          }
          const rawPendingReferral =
            intendedPortal === 'retailer' ? readSavedReferralCode() : '';
          const referral =
            intendedPortal === 'retailer'
              ? await resolveReferralAttribution(rawPendingReferral || undefined)
              : {};
          if (!active || currentSeq !== sessionSeq || auth.currentUser?.uid !== nextUser.uid) {
            return;
          }
          const emailPrefix = identity.email.includes('@')
            ? identity.email.split('@')[0].trim()
            : '';
          const fallbackName =
            nextUser.displayName?.trim() || emailPrefix || 'QuickBill Partner';

          const effectiveReferralCode =
            rawPendingReferral || referral.referredByCode || undefined;

          nextProfile = await ensureUserProfile(
            nextUser.uid,
            identity.email,
            identity.emailVerified,
            intendedPortal === 'reseller' || intendedPortal === 'manufacturer'
              ? fallbackName
              : undefined,
            identity.isGoogleVerifiedAdmin,
            intendedPortal === 'reseller'
              ? {
                  role: 'reseller',
                  resellerInput: {
                    fullName: fallbackName,
                    phone: '',
                    city: '',
                    upiId: '',
                  },
                }
              : intendedPortal === 'manufacturer'
                ? {
                    role: 'manufacturer',
                    manufacturerInput: {
                      companyName: fallbackName,
                      contactPerson: nextUser.displayName?.trim() || emailPrefix || 'Brand Contact',
                      contactPhone: '',
                    },
                  }
                : {
                    role: 'retailer',
                    requestedShopName: 'My Retail Store',
                    referralCode: effectiveReferralCode,
                    ...referral,
                    onReferralWarning: (warning) => {
                      if (active && currentSeq === sessionSeq) {
                        setPortalNotice({ id: Date.now(), kind: 'info', text: warning });
                      }
                    },
                  },
          );

          // Clear sessionStorage referral code only after profile creation/resolution succeeds.
          if (effectiveReferralCode && nextProfile.role === 'retailer') {
            clearSavedReferralCode();
          }
        }

        // Always clear pending portal once user profile is resolved/created.
        clearPendingPortal();

        // Warn when an existing account logs in through the opposite portal tab.
        if (savedPortal && nextProfile.role !== 'super_admin' && nextProfile.role !== savedPortal) {
          const roleLabel =
            nextProfile.role === 'reseller'
              ? 'Reseller Partner'
              : nextProfile.role === 'manufacturer'
                ? 'Manufacturer'
                : 'Retailer';
          const msg = `This email is registered as a ${roleLabel} account. Opening your ${roleLabel} portal.`;
          if (active && currentSeq === sessionSeq) {
            setPortalNotice({ id: Date.now(), kind: 'info', text: msg });
          }
        }

        // Auto-repair manually promoted resellers missing a referralCode + referral_codes doc.
        if (
          nextProfile.role === 'reseller' &&
          !nextProfile.referralCode &&
          nextProfile.resellerStatus !== 'suspended' &&
          !repairedCodeUidsRef.current.has(nextProfile.uid)
        ) {
          repairedCodeUidsRef.current.add(nextProfile.uid);
          try {
            nextProfile = await ensureResellerReferralCode(nextProfile);
          } catch {
            repairedCodeUidsRef.current.delete(nextProfile.uid);
          }
        }

        if (!active || currentSeq !== sessionSeq) return;
        writeCachedProfile(nextProfile);
        setProfile(nextProfile);
        setError('');

        const userPath = `users/${nextUser.uid}`;
        unsubProfile = onSnapshot(
          doc(db, 'users', nextUser.uid),
          (snap) => {
            if (!active || currentSeq !== sessionSeq) return;
            if (snap.exists()) {
              const liveProfile = mapUserProfileData(
                nextUser.uid,
                snap.data() as Record<string, unknown>,
              );
              writeCachedProfile(liveProfile);
              setProfile(liveProfile);
              if (
                liveProfile.role === 'reseller' &&
                !liveProfile.referralCode &&
                liveProfile.resellerStatus !== 'suspended' &&
                !repairedCodeUidsRef.current.has(liveProfile.uid)
              ) {
                repairedCodeUidsRef.current.add(liveProfile.uid);
                void ensureResellerReferralCode(liveProfile)
                  .then((updated) => {
                    if (active && currentSeq === sessionSeq) {
                      writeCachedProfile(updated);
                      setProfile(updated);
                    }
                  })
                  .catch(() => {
                    repairedCodeUidsRef.current.delete(liveProfile.uid);
                  });
              }
            }
          },
          (err) => {
            if (!active || currentSeq !== sessionSeq) return;
            try {
              handleFirestoreError(err, OperationType.GET, userPath);
            } catch (wrappedErr) {
              setError(parseReadableFirestoreError(wrappedErr));
            }
          },
        );
      } catch (err) {
        if (active && currentSeq === sessionSeq) {
          setError(parseReadableFirestoreError(err));
        }
      } finally {
        if (active && currentSeq === sessionSeq) {
          setAuthVerified(true);
          setAuthReady(true);
        }
      }
    });

    return () => {
      active = false;
      if (safetyTimer !== null) {
        window.clearTimeout(safetyTimer);
      }
      if (unsubProfile) unsubProfile();
      unsubscribeAuth();
    };
  }, []);

  const signInEmail = useCallback(
    async (email: string, password: string, portal: AuthPortal = 'retailer') => {
      setSubmitting(true);
      setError('');
      savePendingPortal(portal);
      try {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } catch (err) {
        clearPendingPortal();
        setError(formatAuthError(err));
      } finally {
        setSubmitting(false);
      }
    },
    [],
  );

  const signUpEmail = useCallback(
    async (email: string, password: string, shopName: string, referralCode?: string) => {
      setSubmitting(true);
      setError('');
      savePendingPortal('retailer');
      let deferred: {
        resolve: (res: { ok: true; profile: UserProfile } | { ok: false }) => void;
      } = { resolve: () => {} };
      manualSignupActiveRef.current = true;
      manualSignupPromiseRef.current = new Promise((resolve) => {
        deferred.resolve = resolve;
      });

      try {
        const cleanCode = normalizeReferralCode(referralCode) || readSavedReferralCode();
        const referral = await resolveReferralAttribution(cleanCode || undefined);
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        const identity = await resolveAuthIdentity(cred.user);
        const created = await ensureUserProfile(
          cred.user.uid,
          identity.email || email.trim(),
          identity.emailVerified,
          shopName.trim() || 'My Retail Store',
          identity.isGoogleVerifiedAdmin,
          {
            requestedShopName: shopName.trim() || 'My Retail Store',
            role: 'retailer',
            referralCode: cleanCode || referral.referredByCode || undefined,
            ...referral,
            onReferralWarning: (warning) => {
              setPortalNotice({ id: Date.now(), kind: 'info', text: warning });
            },
          },
        );
        if (cleanCode || referral.referredByCode) clearSavedReferralCode();
        clearPendingPortal();
        writeCachedProfile(created);
        setProfile(created);
        deferred.resolve({ ok: true, profile: created });
      } catch (err) {
        clearPendingPortal();
        deferred.resolve({ ok: false });
        setError(formatAuthError(err));
      } finally {
        manualSignupActiveRef.current = false;
        manualSignupPromiseRef.current = null;
        setSubmitting(false);
      }
    },
    [],
  );

  const signUpResellerEmail = useCallback(
    async (email: string, password: string, input: ResellerProfileInput) => {
      setSubmitting(true);
      setError('');
      savePendingPortal('reseller');
      let deferred: {
        resolve: (res: { ok: true; profile: UserProfile } | { ok: false }) => void;
      } = { resolve: () => {} };
      manualSignupActiveRef.current = true;
      manualSignupPromiseRef.current = new Promise((resolve) => {
        deferred.resolve = resolve;
      });

      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        const identity = await resolveAuthIdentity(cred.user);
        const created = await ensureUserProfile(
          cred.user.uid,
          identity.email || email.trim(),
          identity.emailVerified,
          input.fullName.trim(),
          identity.isGoogleVerifiedAdmin,
          {
            role: 'reseller',
            resellerInput: input,
          },
        );
        clearPendingPortal();
        writeCachedProfile(created);
        setProfile(created);
        deferred.resolve({ ok: true, profile: created });
      } catch (err) {
        clearPendingPortal();
        deferred.resolve({ ok: false });
        setError(formatAuthError(err));
      } finally {
        manualSignupActiveRef.current = false;
        manualSignupPromiseRef.current = null;
        setSubmitting(false);
      }
    },
    [],
  );

  const signUpManufacturerEmail = useCallback(
    async (email: string, password: string, input: ManufacturerSignupInput) => {
      setSubmitting(true);
      setError('');
      savePendingPortal('manufacturer');
      let deferred: {
        resolve: (res: { ok: true; profile: UserProfile } | { ok: false }) => void;
      } = { resolve: () => {} };
      manualSignupActiveRef.current = true;
      manualSignupPromiseRef.current = new Promise((resolve) => {
        deferred.resolve = resolve;
      });

      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        const identity = await resolveAuthIdentity(cred.user);
        const created = await ensureUserProfile(
          cred.user.uid,
          identity.email || email.trim(),
          identity.emailVerified,
          input.companyName.trim(),
          identity.isGoogleVerifiedAdmin,
          {
            role: 'manufacturer',
            manufacturerInput: {
              companyName: input.companyName.trim(),
              contactPerson: input.contactPerson.trim(),
              contactPhone: input.contactPhone.trim(),
            },
          },
        );
        clearPendingPortal();
        writeCachedProfile(created);
        setProfile(created);
        deferred.resolve({ ok: true, profile: created });
      } catch (err) {
        clearPendingPortal();
        deferred.resolve({ ok: false });
        setError(formatAuthError(err));
      } finally {
        manualSignupActiveRef.current = false;
        manualSignupPromiseRef.current = null;
        setSubmitting(false);
      }
    },
    [],
  );

  const signInGoogle = useCallback(
    async (portal: AuthPortal = 'retailer', referralCode?: string) => {
      setSubmitting(true);
      setError('');
      savePendingPortal(portal);
      if (portal === 'retailer' && referralCode) {
        saveSavedReferralCode(referralCode);
      }
      try {
        await signInWithPopup(auth, googleProvider);
      } catch (err) {
        clearPendingPortal();
        setError(formatAuthError(err));
      } finally {
        setSubmitting(false);
      }
    },
    [],
  );

  const logout = useCallback(async () => {
    setError('');
    setPortalNotice(null);
    clearPendingPortal();
    try {
      const currentUid = auth.currentUser?.uid;
      if (currentUid) {
        await Promise.race([
          flushTelemetryQueue(currentUid).catch(() => undefined),
          new Promise<void>((resolve) => window.setTimeout(resolve, 4000)),
        ]);
      }
      await signOut(auth);
    } finally {
      clearPendingPortal();
      clearCachedProfile();
      setProfile(null);
    }
  }, []);

  const renameShop = useCallback(
    async (shopName: string) => {
      if (!user) return;
      await updateShopName(user.uid, shopName);
      setProfile((prev) => {
        if (!prev) return prev;
        const next = { ...prev, shopName: shopName.trim(), updatedAtMs: Date.now() };
        writeCachedProfile(next);
        return next;
      });
    },
    [user],
  );

  const saveProfile = useCallback(
    async (input: RetailerProfileInput) => {
      if (!user) throw new Error('You must be signed in to update your profile.');
      const saved = await saveRetailerProfile(user.uid, input);
      setProfile((prev) => {
        if (!prev) return prev;
        const next = {
          ...prev,
          ...saved,
          updatedAtMs: Date.now(),
        };
        writeCachedProfile(next);
        return next;
      });
      return saved;
    },
    [user],
  );

  const saveResellerDetails = useCallback(
    async (input: ResellerProfileInput) => {
      if (!user) throw new Error('You must be signed in to update your partner profile.');
      const saved = await saveResellerProfile(user.uid, input);
      setProfile((prev) => {
        if (!prev) return prev;
        const next = {
          ...prev,
          fullName: saved.fullName,
          phone: saved.phone,
          city: saved.city,
          upiId: saved.upiId,
          shopName: `Partner — ${saved.fullName}`,
          updatedAtMs: Date.now(),
        };
        writeCachedProfile(next);
        return next;
      });
      return saved;
    },
    [user],
  );

  const linkReferralCode = useCallback(
    async (referralCode: string) => {
      if (!user) throw new Error('You must be signed in to link a reseller partner code.');
      const linked = await linkRetailerReferralCode(user.uid, referralCode);
      setProfile((prev) => {
        if (!prev) return prev;
        const next: UserProfile = {
          ...prev,
          referredByCode: linked.referredByCode,
          referredByResellerUid: linked.referredByResellerUid,
          referredAtMs: linked.referredAtMs,
          updatedAtMs: Date.now(),
        };
        writeCachedProfile(next);
        return next;
      });
      return linked;
    },
    [user],
  );

  return {
    authReady,
    authVerified,
    user,
    profile,
    error,
    portalNotice,
    clearPortalNotice,
    submitting,
    clearError: () => setError(''),
    signInEmail,
    signUpEmail,
    signUpResellerEmail,
    signUpManufacturerEmail,
    signInGoogle,
    logout,
    renameShop,
    saveProfile,
    saveResellerDetails,
    linkReferralCode,
  };
}
