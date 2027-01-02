import type {
  CommissionType,
  ResellerCommission,
  ResellerStatus,
  SubscriptionConfig,
  SubscriptionPayment,
  SubscriptionPlan,
  SubscriptionStatus,
  UserProfile,
} from '../types/models';
import { SUBSCRIPTION_LIMITS } from '../types/models';
import { clampText, round2 } from './format';

export const DEFAULT_GST_PERCENT = 18;

export const DEFAULT_SUBSCRIPTION_CONFIG: SubscriptionConfig = {
  monthlyPrice: 99,
  yearlyDiscountPercent: 10,
  resellerCommissionPercent: 60,
  resellerRenewalCommissionPercent: 50,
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

export interface SoftwareCommissionOptions {
  /** Set true when the input amount includes GST and needs to be backed out to net ex-GST. */
  includesGst?: boolean;
  /** GST rate percentage used when includesGst is true (defaults to 18%). */
  gstPercent?: number;
  /** Any gross hardware kit amount bundled in the transaction — always excluded from commission. */
  hardwareAmount?: number;
  /** When true, applies renewalCommissionPercent (default 50%) instead of first-sale commissionPercent. */
  isRenewal?: boolean;
  /** Override renewal commission rate when isRenewal is true (defaults to 50%). */
  renewalCommissionPercent?: number;
}

/**
 * Resolves the net ex-GST software subscription revenue eligible for reseller commission.
 * Hardware kit prices and GST are strictly excluded.
 */
export function computeNetExGstSoftwareRevenue(
  amount: number,
  options?: SoftwareCommissionOptions,
): number {
  const safeAmount = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const safeHardware =
    options?.hardwareAmount && Number.isFinite(options.hardwareAmount) && options.hardwareAmount > 0
      ? options.hardwareAmount
      : 0;
  const softwarePortion = Math.max(0, safeAmount - safeHardware);
  if (!options?.includesGst) {
    return round2(softwarePortion);
  }
  const gstPercent =
    options.gstPercent !== undefined && Number.isFinite(options.gstPercent) && options.gstPercent >= 0
      ? options.gstPercent
      : DEFAULT_GST_PERCENT;
  return round2(softwarePortion / (1 + gstPercent / 100));
}

export function resolveCommissionType(isRenewal: boolean): CommissionType {
  return isRenewal ? 'renewal' : 'first_sale';
}

/**
 * Checks whether a retailer already has at least one prior approved subscription payment.
 */
export function hasPriorApprovedPayment(
  payments: ReadonlyArray<Pick<SubscriptionPayment, 'id' | 'retailerUid' | 'status'>>,
  retailerUid: string,
  excludePaymentId?: string,
): boolean {
  if (!retailerUid) return false;
  return payments.some(
    (p) =>
      p.retailerUid === retailerUid &&
      p.status === 'approved' &&
      (!excludePaymentId || p.id !== excludePaymentId),
  );
}

/**
 * Calculates reseller commission strictly on net ex-GST software subscription revenue
 * (never on GST or gross hardware kit prices).
 * When options.isRenewal is true, uses options.renewalCommissionPercent (default 50%).
 */
export function computeCommissionAmount(
  amountPaid: number,
  commissionPercent: number,
  options?: SoftwareCommissionOptions,
): number {
  const netSoftwareRevenue = computeNetExGstSoftwareRevenue(amountPaid, options);
  const rawPercent = options?.isRenewal
    ? (options.renewalCommissionPercent ?? DEFAULT_SUBSCRIPTION_CONFIG.resellerRenewalCommissionPercent)
    : commissionPercent;
  const safePercent = Math.max(0, Math.min(100, Number(rawPercent) || 0));
  return round2(netSoftwareRevenue * (safePercent / 100));
}

export interface TieredCommissionResult {
  commissionType: CommissionType;
  commissionPercentApplied: number;
  netSoftwareRevenue: number;
  commissionAmount: number;
}

/**
 * Computes auditable 2-tier reseller commission on net ex-GST software subscription revenue:
 * - First approved payment (!isRenewal): resellerCommissionPercent (default 60%)
 * - Every subsequent renewal (isRenewal): resellerRenewalCommissionPercent (default 50%)
 */
export function computeTieredResellerCommission(params: {
  amountPaid: number;
  isRenewal: boolean;
  config?: Pick<SubscriptionConfig, 'resellerCommissionPercent' | 'resellerRenewalCommissionPercent'>;
  firstSaleCommissionPercent?: number;
  renewalCommissionPercent?: number;
  includesGst?: boolean;
  gstPercent?: number;
  hardwareAmount?: number;
}): TieredCommissionResult {
  const commissionType = resolveCommissionType(Boolean(params.isRenewal));
  const rawRate = params.isRenewal
    ? (params.renewalCommissionPercent ??
      params.config?.resellerRenewalCommissionPercent ??
      DEFAULT_SUBSCRIPTION_CONFIG.resellerRenewalCommissionPercent)
    : (params.firstSaleCommissionPercent ??
      params.config?.resellerCommissionPercent ??
      DEFAULT_SUBSCRIPTION_CONFIG.resellerCommissionPercent);
  const commissionPercentApplied = Math.max(
    0,
    Math.min(SUBSCRIPTION_LIMITS.MAX_COMMISSION, Math.round(Number(rawRate) || 0)),
  );
  const netSoftwareRevenue = computeNetExGstSoftwareRevenue(params.amountPaid, {
    includesGst: params.includesGst,
    gstPercent: params.gstPercent,
    hardwareAmount: params.hardwareAmount,
  });
  const commissionAmount = round2(netSoftwareRevenue * (commissionPercentApplied / 100));
  return {
    commissionType,
    commissionPercentApplied,
    netSoftwareRevenue,
    commissionAmount,
  };
}

export interface EarningsEstimate {
  retailersPerMonth: number;
  planType: SubscriptionPlan;
  retailFee: number;
  commissionPercent: number;
  commissionPerRetailer: number;
  renewalCommissionPercent: number;
  renewalCommissionPerRetailer: number;
  monthlyEarnings: number;
  renewalMonthlyEarnings: number;
  annualEarnings: number;
  renewalAnnualEarnings: number;
}

export function computeEarningsEstimate(
  retailersPerMonth: number,
  planType: SubscriptionPlan,
  config: Pick<SubscriptionConfig, 'monthlyPrice' | 'yearlyDiscountPercent' | 'resellerCommissionPercent'> &
    Partial<Pick<SubscriptionConfig, 'resellerRenewalCommissionPercent'>>,
): EarningsEstimate {
  const count = Math.max(0, Math.round(Number(retailersPerMonth) || 0));
  const fullConfig: SubscriptionConfig = {
    ...DEFAULT_SUBSCRIPTION_CONFIG,
    ...config,
  };
  const retailFee = getPlanAmount(planType, fullConfig);
  const commissionPercent = Math.max(0, Math.min(90, Number(fullConfig.resellerCommissionPercent) || 0));
  const renewalCommissionPercent = Math.max(
    0,
    Math.min(90, Number(fullConfig.resellerRenewalCommissionPercent) || 0),
  );
  const commissionPerRetailer = computeCommissionAmount(retailFee, commissionPercent);
  const renewalCommissionPerRetailer = computeCommissionAmount(retailFee, renewalCommissionPercent);

  const monthlyEarnings = round2(count * commissionPerRetailer);
  const renewalMonthlyEarnings = round2(count * renewalCommissionPerRetailer);
  const annualEarnings = round2(monthlyEarnings * 12);
  const renewalAnnualEarnings = round2(renewalMonthlyEarnings * 12);

  return {
    retailersPerMonth: count,
    planType,
    retailFee,
    commissionPercent,
    commissionPerRetailer,
    renewalCommissionPercent,
    renewalCommissionPerRetailer,
    monthlyEarnings,
    renewalMonthlyEarnings,
    annualEarnings,
    renewalAnnualEarnings,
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
  const resellerRenewalCommissionPercent = Number(src.resellerRenewalCommissionPercent);
  const freeTrialDays = Number(src.freeTrialDays);

  const hasExplicitRenewalRate =
    src.resellerRenewalCommissionPercent !== undefined &&
    src.resellerRenewalCommissionPercent !== null &&
    Number.isFinite(resellerRenewalCommissionPercent) &&
    resellerRenewalCommissionPercent >= 0;

  // Legacy single-tier configs saved before the 2-tier rollout had resellerCommissionPercent: 30
  // and no resellerRenewalCommissionPercent field. Upgrade those automatically to 60% / 50%,
  // while honoring any explicit 2-tier config saved by Super Admin verbatim.
  const resolvedFirstSalePercent =
    Number.isFinite(resellerCommissionPercent) && resellerCommissionPercent >= 0
      ? !hasExplicitRenewalRate && Math.round(resellerCommissionPercent) === 30
        ? DEFAULT_SUBSCRIPTION_CONFIG.resellerCommissionPercent
        : Math.round(Math.min(SUBSCRIPTION_LIMITS.MAX_COMMISSION, resellerCommissionPercent))
      : DEFAULT_SUBSCRIPTION_CONFIG.resellerCommissionPercent;

  return {
    monthlyPrice:
      Number.isFinite(monthlyPrice) && monthlyPrice >= SUBSCRIPTION_LIMITS.MIN_PRICE
        ? round2(Math.min(SUBSCRIPTION_LIMITS.MAX_PRICE, monthlyPrice))
        : DEFAULT_SUBSCRIPTION_CONFIG.monthlyPrice,
    yearlyDiscountPercent:
      Number.isFinite(yearlyDiscountPercent) && yearlyDiscountPercent >= 0
        ? Math.round(Math.min(SUBSCRIPTION_LIMITS.MAX_DISCOUNT, yearlyDiscountPercent))
        : DEFAULT_SUBSCRIPTION_CONFIG.yearlyDiscountPercent,
    resellerCommissionPercent: resolvedFirstSalePercent,
    resellerRenewalCommissionPercent: hasExplicitRenewalRate
      ? Math.round(Math.min(SUBSCRIPTION_LIMITS.MAX_COMMISSION, resellerRenewalCommissionPercent))
      : DEFAULT_SUBSCRIPTION_CONFIG.resellerRenewalCommissionPercent,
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
    return { ok: false, error: `First-sale reseller commission must be between 0% and ${SUBSCRIPTION_LIMITS.MAX_COMMISSION}%.` };
  }

  const resellerRenewalCommissionPercent = Math.round(
    Number(config.resellerRenewalCommissionPercent ?? DEFAULT_SUBSCRIPTION_CONFIG.resellerRenewalCommissionPercent),
  );
  if (
    !Number.isFinite(resellerRenewalCommissionPercent) ||
    resellerRenewalCommissionPercent < 0 ||
    resellerRenewalCommissionPercent > SUBSCRIPTION_LIMITS.MAX_COMMISSION
  ) {
    return { ok: false, error: `Renewal reseller commission must be between 0% and ${SUBSCRIPTION_LIMITS.MAX_COMMISSION}%.` };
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
      resellerRenewalCommissionPercent,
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
    resellerRenewalCommissionPercent: config.resellerRenewalCommissionPercent,
    companyUpiId: config.companyUpiId,
    companyUpiName: config.companyUpiName,
    enforcePaywall: config.enforcePaywall,
    freeTrialDays: config.freeTrialDays,
    retailerTrainingVideoUrl: config.retailerTrainingVideoUrl,
    resellerTrainingVideoUrl: config.resellerTrainingVideoUrl,
  };
}

export type PayoutFilterStatus = 'all' | 'pending' | 'paid';

export interface ResellerPayoutTotals {
  totalEarned: number;
  totalPaid: number;
  balanceLeft: number;
  firstSaleEarned: number;
  firstSaleCount: number;
  renewalEarned: number;
  renewalCount: number;
  pendingCount: number;
  paidCount: number;
}

export interface ResellerPayoutSummaryRow {
  resellerUid: string;
  resellerName: string;
  referralCode: string;
  upiId: string;
  phone: string;
  city: string;
  email: string;
  resellerStatus: ResellerStatus;
  totalRetailers: number;
  activePaidRetailers: number;
  totalEarned: number;
  totalPaid: number;
  balanceLeft: number;
  pendingCount: number;
  paidCount: number;
  pendingCommissions: ResellerCommission[];
}

/**
 * Deterministic Firestore document ID for a payment's commission entry, preventing
 * duplicate ledger rows if approval is retried.
 */
export function buildCommissionDocId(paymentId: string): string {
  const safe = String(paymentId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return `comm_${safe || Date.now()}`.slice(0, 128);
}

/**
 * Computes exact Paid vs. Left commission totals from a reseller's commission ledger.
 */
export function computeResellerPayoutTotals(
  commissions: ReadonlyArray<
    Pick<ResellerCommission, 'commissionAmount' | 'commissionType' | 'payoutStatus'>
  >,
): ResellerPayoutTotals {
  let firstSaleEarned = 0;
  let firstSaleCount = 0;
  let renewalEarned = 0;
  let renewalCount = 0;
  let totalPaid = 0;
  let paidCount = 0;
  let pendingCount = 0;

  for (const c of commissions) {
    const amt = Number.isFinite(c.commissionAmount) && c.commissionAmount > 0 ? c.commissionAmount : 0;
    if (c.commissionType === 'renewal') {
      renewalEarned += amt;
      renewalCount++;
    } else {
      firstSaleEarned += amt;
      firstSaleCount++;
    }
    if (c.payoutStatus === 'paid') {
      totalPaid += amt;
      paidCount++;
    } else {
      pendingCount++;
    }
  }

  const roundedFirst = round2(firstSaleEarned);
  const roundedRenewal = round2(renewalEarned);
  const totalEarned = round2(roundedFirst + roundedRenewal);
  const roundedPaid = round2(totalPaid);
  const balanceLeft = round2(Math.max(0, totalEarned - roundedPaid));

  return {
    totalEarned,
    totalPaid: roundedPaid,
    balanceLeft,
    firstSaleEarned: roundedFirst,
    firstSaleCount,
    renewalEarned: roundedRenewal,
    renewalCount,
    pendingCount,
    paidCount,
  };
}

/**
 * Aggregates one payout summary row per reseller combining profile metadata,
 * active paid retailers, Total Earned, Total Paid, and Balance Left to Pay.
 */
export function buildResellerPayoutSummaries(
  resellers: ReadonlyArray<UserProfile>,
  retailers: ReadonlyArray<UserProfile>,
  commissions: ReadonlyArray<ResellerCommission>,
  nowMs = Date.now(),
): ResellerPayoutSummaryRow[] {
  const byUid = new Map<string, ResellerPayoutSummaryRow>();

  for (const r of resellers) {
    byUid.set(r.uid, {
      resellerUid: r.uid,
      resellerName: r.fullName || r.shopName || r.email || 'Reseller Partner',
      referralCode: r.referralCode || '',
      upiId: r.upiId || '',
      phone: r.phone || '',
      city: r.city || '',
      email: r.email || '',
      resellerStatus: r.resellerStatus === 'suspended' ? 'suspended' : 'active',
      totalRetailers: 0,
      activePaidRetailers: 0,
      totalEarned: 0,
      totalPaid: 0,
      balanceLeft: 0,
      pendingCount: 0,
      paidCount: 0,
      pendingCommissions: [],
    });
  }

  for (const shop of retailers) {
    const uid = shop.referredByResellerUid;
    if (!uid) continue;
    const row = byUid.get(uid);
    if (!row) continue;
    row.totalRetailers++;
    const isActivePaid =
      shop.subscriptionStatus === 'active' &&
      (!shop.subscriptionExpiresAtMs || shop.subscriptionExpiresAtMs > nowMs);
    if (isActivePaid) {
      row.activePaidRetailers++;
    }
  }

  for (const c of commissions) {
    if (!c.resellerUid) continue;
    let row = byUid.get(c.resellerUid);
    if (!row) {
      row = {
        resellerUid: c.resellerUid,
        resellerName: c.resellerName || 'Reseller Partner',
        referralCode: c.resellerCode || '',
        upiId: c.resellerUpiId || '',
        phone: '',
        city: '',
        email: '',
        resellerStatus: 'active',
        totalRetailers: 0,
        activePaidRetailers: 0,
        totalEarned: 0,
        totalPaid: 0,
        balanceLeft: 0,
        pendingCount: 0,
        paidCount: 0,
        pendingCommissions: [],
      };
      byUid.set(c.resellerUid, row);
    }
    if (!row.referralCode && c.resellerCode) {
      row.referralCode = c.resellerCode;
    }
    if (!row.upiId && c.resellerUpiId) {
      row.upiId = c.resellerUpiId;
    }
    const amt = Number.isFinite(c.commissionAmount) && c.commissionAmount > 0 ? c.commissionAmount : 0;
    row.totalEarned = round2(row.totalEarned + amt);
    if (c.payoutStatus === 'paid') {
      row.totalPaid = round2(row.totalPaid + amt);
      row.paidCount++;
    } else {
      row.pendingCount++;
      row.pendingCommissions.push(c);
    }
  }

  const rows = Array.from(byUid.values()).map((row) => ({
    ...row,
    balanceLeft: round2(Math.max(0, row.totalEarned - row.totalPaid)),
    pendingCommissions: [...row.pendingCommissions].sort((a, b) => b.createdAtMs - a.createdAtMs),
  }));

  return rows.sort((a, b) => {
    if (b.balanceLeft !== a.balanceLeft) return b.balanceLeft - a.balanceLeft;
    if (b.totalEarned !== a.totalEarned) return b.totalEarned - a.totalEarned;
    return a.resellerName.localeCompare(b.resellerName);
  });
}

export function filterCommissionsByPayoutStatus(
  commissions: ReadonlyArray<ResellerCommission>,
  filter: PayoutFilterStatus,
): ResellerCommission[] {
  if (filter === 'pending') return commissions.filter((c) => c.payoutStatus !== 'paid');
  if (filter === 'paid') return commissions.filter((c) => c.payoutStatus === 'paid');
  return [...commissions];
}

export function filterResellerSummariesByPayoutStatus(
  summaries: ReadonlyArray<ResellerPayoutSummaryRow>,
  filter: PayoutFilterStatus,
): ResellerPayoutSummaryRow[] {
  if (filter === 'pending') return summaries.filter((s) => s.balanceLeft > 0 || s.pendingCount > 0);
  if (filter === 'paid') return summaries.filter((s) => s.totalPaid > 0 || s.paidCount > 0);
  return [...summaries];
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Generates an accounting-ready CSV export of reseller commission & UPI payout entries.
 */
export function buildResellerPayoutsCsv(
  commissions: ReadonlyArray<ResellerCommission>,
  resellerMap?: ReadonlyMap<string, Pick<UserProfile, 'fullName' | 'referralCode' | 'upiId'>>,
): string {
  const headers = [
    'Commission Date',
    'Commission ID',
    'Payment ID',
    'Reseller Name',
    'Referral Code',
    'Payout UPI ID',
    'Retailer Shop',
    'Plan',
    'Commission Type',
    'Rate (%)',
    'Net Subscription (INR)',
    'Commission Amount (INR)',
    'Payout Status',
    'Paid Date',
    'Payout UTR',
    'Payout Note',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const c of commissions) {
    const liveReseller = resellerMap?.get(c.resellerUid);
    const resellerName = liveReseller?.fullName || c.resellerName || '';
    const resellerCode = liveReseller?.referralCode || c.resellerCode || '';
    const upiId = liveReseller?.upiId || c.resellerUpiId || '';
    const shopName = c.retailerShopName || c.shopName || '';
    const commTypeLabel = c.commissionType === 'renewal' ? 'Renewal' : 'First Sale';
    const rate = c.commissionPercentApplied ?? c.commissionPercent;
    const netAmount = c.netSubscriptionAmount ?? c.retailAmountPaid;
    const createdIso = c.createdAtMs ? new Date(c.createdAtMs).toISOString() : '';
    const paidIso = c.paidAtMs ? new Date(c.paidAtMs).toISOString() : '';

    const row = [
      createdIso,
      c.id,
      c.paymentId,
      resellerName,
      resellerCode,
      upiId,
      shopName,
      c.planType,
      commTypeLabel,
      rate,
      round2(netAmount).toFixed(2),
      round2(c.commissionAmount).toFixed(2),
      c.payoutStatus === 'paid' ? 'Paid' : 'Pending',
      paidIso,
      c.payoutUtr || '',
      c.payoutNote || '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return lines.join('\r\n');
}

