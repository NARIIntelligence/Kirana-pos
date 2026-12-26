import type {
  SubscriptionConfig,
  SubscriptionPlan,
  SubscriptionStatus,
  UserProfile,
} from '../types/models';
import { SUBSCRIPTION_LIMITS } from '../types/models';
import { clampText, round2 } from './format';

export const DEFAULT_SUBSCRIPTION_CONFIG: SubscriptionConfig = {
  monthlyPrice: 99,
  yearlyDiscountPercent: 10,
  resellerCommissionPercent: 30,
  companyUpiId: '',
  companyUpiName: 'QuickBill POS',
  enforcePaywall: true,
  freeTrialDays: 0,
  retailerTrainingVideoUrl: '',
  resellerTrainingVideoUrl: '',
};

const UPI_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/;
const REFERRAL_CODE_REGEX = /^[A-Z0-9_-]{4,24}$/;
const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export function computeYearlyBasePrice(monthlyPrice: number): number {
  const safeMonthly = Number.isFinite(monthlyPrice) && monthlyPrice > 0 ? monthlyPrice : 0;
  return Math.round(safeMonthly * 12);
}

export function computeYearlyPrice(monthlyPrice: number, yearlyDiscountPercent: number): number {
  const safeMonthly = Number.isFinite(monthlyPrice) && monthlyPrice > 0 ? monthlyPrice : 0;
  const safeDiscount = Math.max(0, Math.min(90, Number(yearlyDiscountPercent) || 0));
  return Math.round(safeMonthly * 12 * (1 - safeDiscount / 100));
}

export function computeYearlySavings(monthlyPrice: number, yearlyDiscountPercent: number): number {
  const base = computeYearlyBasePrice(monthlyPrice);
  const discounted = computeYearlyPrice(monthlyPrice, yearlyDiscountPercent);
  return Math.max(0, base - discounted);
}

export function getPlanAmount(planType: SubscriptionPlan, config: SubscriptionConfig): number {
  if (planType === 'yearly') {
    return computeYearlyPrice(config.monthlyPrice, config.yearlyDiscountPercent);
  }
  return round2(Math.max(0, Number(config.monthlyPrice) || 0));
}

export function computeCommissionAmount(amountPaid: number, commissionPercent: number): number {
  const safeAmount = Number.isFinite(amountPaid) && amountPaid > 0 ? amountPaid : 0;
  const safePercent = Math.max(0, Math.min(100, Number(commissionPercent) || 0));
  return round2(safeAmount * (safePercent / 100));
}

export interface EarningsEstimate {
  retailersPerMonth: number;
  planType: SubscriptionPlan;
  retailFee: number;
  commissionPercent: number;
  commissionPerRetailer: number;
  monthlyEarnings: number;
  annualEarnings: number;
}

export function computeEarningsEstimate(
  retailersPerMonth: number,
  planType: SubscriptionPlan,
  config: Pick<SubscriptionConfig, 'monthlyPrice' | 'yearlyDiscountPercent' | 'resellerCommissionPercent'>,
): EarningsEstimate {
  const count = Math.max(0, Math.round(Number(retailersPerMonth) || 0));
  const fullConfig: SubscriptionConfig = {
    ...DEFAULT_SUBSCRIPTION_CONFIG,
    ...config,
  };
  const retailFee = getPlanAmount(planType, fullConfig);
  const commissionPercent = Math.max(0, Math.min(90, Number(config.resellerCommissionPercent) || 0));
  const commissionPerRetailer = computeCommissionAmount(retailFee, commissionPercent);

  if (planType === 'yearly') {
    // Each cohort of `count` retailers onboarded in a month pays the yearly fee once per year.
    const monthlyEarnings = round2(count * commissionPerRetailer);
    const annualEarnings = round2(monthlyEarnings * 12);
    return {
      retailersPerMonth: count,
      planType,
      retailFee,
      commissionPercent,
      commissionPerRetailer,
      monthlyEarnings,
      annualEarnings,
    };
  }

  const monthlyEarnings = round2(count * commissionPerRetailer);
  const annualEarnings = round2(monthlyEarnings * 12);
  return {
    retailersPerMonth: count,
    planType,
    retailFee,
    commissionPercent,
    commissionPerRetailer,
    monthlyEarnings,
    annualEarnings,
  };
}

export function isValidUpiId(upiId: string): boolean {
  const clean = upiId.trim();
  if (!clean || clean.length > SUBSCRIPTION_LIMITS.UPI_ID_MAX) return false;
  return UPI_REGEX.test(clean);
}

export function isValidUtrNumber(utr: string): boolean {
  const clean = utr.trim().replace(/\s+/g, '');
  return clean.length >= 6 && clean.length <= SUBSCRIPTION_LIMITS.UTR_MAX && /^[a-zA-Z0-9-]+$/.test(clean);
}

export function normalizeReferralCode(raw: string | undefined | null): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, SUBSCRIPTION_LIMITS.REF_CODE_MAX);
}

export function isValidReferralCode(code: string): boolean {
  return REFERRAL_CODE_REGEX.test(normalizeReferralCode(code));
}

export function generateReferralCode(fullName: string, uidSuffix: string): string {
  const alpha = fullName
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 6);
  const baseName = alpha.length >= 3 ? alpha : 'PARTNER';
  const suffix = uidSuffix
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(-3)
    .padStart(2, '0');
  const raw = `QB-${baseName}${suffix}`;
  return normalizeReferralCode(raw);
}

export function buildUpiPaymentUri(params: {
  upiId: string;
  payeeName: string;
  amount: number;
  note: string;
}): string {
  const cleanUpi = params.upiId.trim();
  const cleanName = clampText(params.payeeName || 'QuickBill POS', SUBSCRIPTION_LIMITS.UPI_NAME_MAX);
  const safeAmount = round2(Math.max(0, params.amount)).toFixed(2);
  const cleanNote = clampText(params.note || 'QuickBill Subscription', 80);

  const query = new URLSearchParams({
    pa: cleanUpi,
    pn: cleanName,
    am: safeAmount,
    cu: 'INR',
    tn: cleanNote,
  });
  return `upi://pay?${query.toString()}`;
}

/**
 * Strictly parses standard YouTube links (watch, youtu.be, shorts, embed) into
 * safe https://www.youtube.com/embed/{id} URLs. Returns null for invalid/unsafe links.
 */
export function getYouTubeEmbedUrl(url?: string | null): string | null {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  let videoId = '';

  if (host === 'youtu.be') {
    const seg = parsed.pathname.split('/').filter(Boolean)[0] ?? '';
    videoId = seg;
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (parsed.pathname === '/watch') {
      videoId = parsed.searchParams.get('v') ?? '';
    } else if (parsed.pathname.startsWith('/embed/')) {
      videoId = parsed.pathname.split('/')[2] ?? '';
    } else if (parsed.pathname.startsWith('/shorts/')) {
      videoId = parsed.pathname.split('/')[2] ?? '';
    } else if (parsed.pathname.startsWith('/live/')) {
      videoId = parsed.pathname.split('/')[2] ?? '';
    }
  } else {
    return null;
  }

  const cleanId = videoId.trim();
  if (!YOUTUBE_ID_REGEX.test(cleanId)) return null;
  return `https://www.youtube.com/embed/${cleanId}`;
}

export function computeExtendedExpiryMs(
  currentExpiresAtMs: number | undefined,
  planType: SubscriptionPlan,
  nowMs = Date.now(),
): number {
  const days = planType === 'yearly' ? 365 : 30;
  const baseMs = currentExpiresAtMs && currentExpiresAtMs > nowMs ? currentExpiresAtMs : nowMs;
  return baseMs + days * DAY_MS;
}

export interface EffectiveSubscriptionState {
  status: SubscriptionStatus;
  hasAccess: boolean;
  isTrialActive: boolean;
  trialDaysRemaining: number;
  expiresAtMs: number;
}

export function computeEffectiveSubscriptionState(
  profile: Pick<
    UserProfile,
    'role' | 'subscriptionStatus' | 'subscriptionExpiresAtMs' | 'createdAtMs'
  >,
  config: Pick<SubscriptionConfig, 'enforcePaywall' | 'freeTrialDays'>,
  hasPendingPayment: boolean,
  nowMs = Date.now(),
): EffectiveSubscriptionState {
  if (profile.role === 'super_admin' || profile.role === 'reseller') {
    return {
      status: 'active',
      hasAccess: true,
      isTrialActive: false,
      trialDaysRemaining: 0,
      expiresAtMs: 0,
    };
  }

  const expiresAtMs = profile.subscriptionExpiresAtMs ?? 0;
  const rawStatus: SubscriptionStatus = profile.subscriptionStatus ?? 'inactive';

  if (rawStatus === 'active' && (expiresAtMs === 0 || expiresAtMs > nowMs)) {
    return {
      status: 'active',
      hasAccess: true,
      isTrialActive: false,
      trialDaysRemaining: 0,
      expiresAtMs,
    };
  }

  const trialDays = Math.max(0, Math.floor(Number(config.freeTrialDays) || 0));
  if (trialDays > 0 && profile.createdAtMs > 0) {
    const trialEndsMs = profile.createdAtMs + trialDays * DAY_MS;
    if (trialEndsMs > nowMs) {
      const remaining = Math.ceil((trialEndsMs - nowMs) / DAY_MS);
      return {
        status: hasPendingPayment ? 'pending_verification' : 'active',
        hasAccess: true,
        isTrialActive: true,
        trialDaysRemaining: remaining,
        expiresAtMs: trialEndsMs,
      };
    }
  }

  if (hasPendingPayment || rawStatus === 'pending_verification') {
    return {
      status: 'pending_verification',
      hasAccess: !config.enforcePaywall,
      isTrialActive: false,
      trialDaysRemaining: 0,
      expiresAtMs,
    };
  }

  if (expiresAtMs > 0 && expiresAtMs <= nowMs) {
    return {
      status: 'expired',
      hasAccess: !config.enforcePaywall,
      isTrialActive: false,
      trialDaysRemaining: 0,
      expiresAtMs,
    };
  }

  return {
    status: 'inactive',
    hasAccess: !config.enforcePaywall,
    isTrialActive: false,
    trialDaysRemaining: 0,
    expiresAtMs: 0,
  };
}

export function formatShortDate(ms: number | undefined): string {
  if (!ms) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(ms));
}

export function mergeSubscriptionConfig(
  raw?: Partial<SubscriptionConfig> | null,
): SubscriptionConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const monthlyPrice = Number(src.monthlyPrice);
  const yearlyDiscountPercent = Number(src.yearlyDiscountPercent);
  const resellerCommissionPercent = Number(src.resellerCommissionPercent);
  const freeTrialDays = Number(src.freeTrialDays);

  return {
    monthlyPrice:
      Number.isFinite(monthlyPrice) && monthlyPrice >= SUBSCRIPTION_LIMITS.MIN_PRICE
        ? round2(Math.min(SUBSCRIPTION_LIMITS.MAX_PRICE, monthlyPrice))
        : DEFAULT_SUBSCRIPTION_CONFIG.monthlyPrice,
    yearlyDiscountPercent:
      Number.isFinite(yearlyDiscountPercent) && yearlyDiscountPercent >= 0
        ? Math.round(Math.min(SUBSCRIPTION_LIMITS.MAX_DISCOUNT, yearlyDiscountPercent))
        : DEFAULT_SUBSCRIPTION_CONFIG.yearlyDiscountPercent,
    resellerCommissionPercent:
      Number.isFinite(resellerCommissionPercent) && resellerCommissionPercent >= 0
        ? Math.round(Math.min(SUBSCRIPTION_LIMITS.MAX_COMMISSION, resellerCommissionPercent))
        : DEFAULT_SUBSCRIPTION_CONFIG.resellerCommissionPercent,
    companyUpiId:
      typeof src.companyUpiId === 'string'
        ? clampText(src.companyUpiId, SUBSCRIPTION_LIMITS.UPI_ID_MAX)
        : DEFAULT_SUBSCRIPTION_CONFIG.companyUpiId,
    companyUpiName:
      typeof src.companyUpiName === 'string' && src.companyUpiName.trim()
        ? clampText(src.companyUpiName, SUBSCRIPTION_LIMITS.UPI_NAME_MAX)
        : DEFAULT_SUBSCRIPTION_CONFIG.companyUpiName,
    enforcePaywall:
      typeof src.enforcePaywall === 'boolean'
        ? src.enforcePaywall
        : DEFAULT_SUBSCRIPTION_CONFIG.enforcePaywall,
    freeTrialDays:
      Number.isFinite(freeTrialDays) && freeTrialDays >= 0
        ? Math.floor(Math.min(SUBSCRIPTION_LIMITS.MAX_TRIAL_DAYS, freeTrialDays))
        : DEFAULT_SUBSCRIPTION_CONFIG.freeTrialDays,
    retailerTrainingVideoUrl:
      typeof src.retailerTrainingVideoUrl === 'string'
        ? clampText(src.retailerTrainingVideoUrl, SUBSCRIPTION_LIMITS.VIDEO_URL_MAX)
        : '',
    resellerTrainingVideoUrl:
      typeof src.resellerTrainingVideoUrl === 'string'
        ? clampText(src.resellerTrainingVideoUrl, SUBSCRIPTION_LIMITS.VIDEO_URL_MAX)
        : '',
    updatedAt: src.updatedAt,
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy : undefined,
  };
}

export function validateSubscriptionConfig(
  config: SubscriptionConfig,
):
  | { ok: true; data: Omit<SubscriptionConfig, 'updatedAt' | 'updatedBy'> }
  | { ok: false; error: string } {
  const monthlyPrice = round2(Number(config.monthlyPrice));
  if (!Number.isFinite(monthlyPrice) || monthlyPrice < SUBSCRIPTION_LIMITS.MIN_PRICE || monthlyPrice > SUBSCRIPTION_LIMITS.MAX_PRICE) {
    return {
      ok: false,
      error: `Monthly price must be between ₹${SUBSCRIPTION_LIMITS.MIN_PRICE} and ₹${SUBSCRIPTION_LIMITS.MAX_PRICE}.`,
    };
  }

  const yearlyDiscountPercent = Math.round(Number(config.yearlyDiscountPercent));
  if (!Number.isFinite(yearlyDiscountPercent) || yearlyDiscountPercent < 0 || yearlyDiscountPercent > SUBSCRIPTION_LIMITS.MAX_DISCOUNT) {
    return { ok: false, error: `Yearly discount must be between 0% and ${SUBSCRIPTION_LIMITS.MAX_DISCOUNT}%.` };
  }

  const resellerCommissionPercent = Math.round(Number(config.resellerCommissionPercent));
  if (!Number.isFinite(resellerCommissionPercent) || resellerCommissionPercent < 0 || resellerCommissionPercent > SUBSCRIPTION_LIMITS.MAX_COMMISSION) {
    return { ok: false, error: `Reseller commission must be between 0% and ${SUBSCRIPTION_LIMITS.MAX_COMMISSION}%.` };
  }

  const companyUpiId = clampText(config.companyUpiId, SUBSCRIPTION_LIMITS.UPI_ID_MAX);
  if (companyUpiId && !isValidUpiId(companyUpiId)) {
    return { ok: false, error: 'Enter a valid Company UPI ID (e.g., business@upi).' };
  }

  const companyUpiName = clampText(config.companyUpiName, SUBSCRIPTION_LIMITS.UPI_NAME_MAX) || 'QuickBill POS';

  const freeTrialDays = Math.floor(Number(config.freeTrialDays) || 0);
  if (freeTrialDays < 0 || freeTrialDays > SUBSCRIPTION_LIMITS.MAX_TRIAL_DAYS) {
    return { ok: false, error: `Free trial days must be between 0 and ${SUBSCRIPTION_LIMITS.MAX_TRIAL_DAYS}.` };
  }

  const retailerVideo = clampText(config.retailerTrainingVideoUrl, SUBSCRIPTION_LIMITS.VIDEO_URL_MAX);
  if (retailerVideo && !getYouTubeEmbedUrl(retailerVideo)) {
    return { ok: false, error: 'Retailer training video must be a valid YouTube link.' };
  }

  const resellerVideo = clampText(config.resellerTrainingVideoUrl, SUBSCRIPTION_LIMITS.VIDEO_URL_MAX);
  if (resellerVideo && !getYouTubeEmbedUrl(resellerVideo)) {
    return { ok: false, error: 'Reseller training video must be a valid YouTube link.' };
  }

  return {
    ok: true,
    data: {
      monthlyPrice,
      yearlyDiscountPercent,
      resellerCommissionPercent,
      companyUpiId,
      companyUpiName,
      enforcePaywall: Boolean(config.enforcePaywall),
      freeTrialDays,
      retailerTrainingVideoUrl: retailerVideo,
      resellerTrainingVideoUrl: resellerVideo,
    },
  };
}

export function stripSubscriptionConfigForCompare(
  config: SubscriptionConfig,
): Omit<SubscriptionConfig, 'updatedAt' | 'updatedBy'> {
  return {
    monthlyPrice: config.monthlyPrice,
    yearlyDiscountPercent: config.yearlyDiscountPercent,
    resellerCommissionPercent: config.resellerCommissionPercent,
    companyUpiId: config.companyUpiId,
    companyUpiName: config.companyUpiName,
    enforcePaywall: config.enforcePaywall,
    freeTrialDays: config.freeTrialDays,
    retailerTrainingVideoUrl: config.retailerTrainingVideoUrl,
    resellerTrainingVideoUrl: config.resellerTrainingVideoUrl,
  };
}
