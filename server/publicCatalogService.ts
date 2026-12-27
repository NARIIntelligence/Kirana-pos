import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getAdminApp, getFirebaseAppletConfig } from './authGuard.ts';
import { TtlCache } from './ttlCache.ts';
import { normalizeMatchToken } from '../src/utils/companyExtractor.ts';
import {
  buildPublicCatalogSummary,
  findForbiddenPublicPayloadIssues,
  resolveFmcgHouse,
  sanitizePublicSearchMatch,
  type PublicCatalogRawDoc,
  type PublicCatalogSearchMatch,
  type PublicCatalogSummary,
} from '../src/utils/publicCatalogSanitizer.ts';
import { computeYearlyPrice, DEFAULT_SUBSCRIPTION_CONFIG } from '../src/utils/subscription.ts';
import {
  detectPublicTopics,
  extractPublicSearchKeywords,
} from '../src/utils/aiIntent.ts';

// Hard public security boundary: this module ONLY reads `global_products` and public
// `site_config/subscription_config`. It never imports or queries sales, stock, user,
// payment, commission, or manufacturer AI memory collections.

const PUBLIC_CACHE_TTL_MS = 5 * 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_RATE_KEYS = 2000;

export class PublicServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let cachedPublicDb: Firestore | null = null;
function getPublicAdminDb(): Firestore {
  if (cachedPublicDb) return cachedPublicDb;
  const app = getAdminApp();
  const { firestoreDatabaseId } = getFirebaseAppletConfig();
  cachedPublicDb =
    firestoreDatabaseId && firestoreDatabaseId !== '(default)'
      ? getFirestore(app, firestoreDatabaseId)
      : getFirestore(app);
  return cachedPublicDb;
}

const rawPublicCatalogCache = new TtlCache<PublicCatalogRawDoc[]>(PUBLIC_CACHE_TTL_MS);
const publicSummaryCache = new TtlCache<PublicCatalogSummary>(PUBLIC_CACHE_TTL_MS);
const publicSubConfigCache = new TtlCache<{
  monthlyPrice: number;
  yearlyDiscountPercent: number;
  yearlyPrice: number;
  freeTrialDays: number;
  resellerCommissionPercent: number;
}>(PUBLIC_CACHE_TTL_MS);

const rateBuckets = new Map<string, number[]>();

export function checkPublicRateLimit(key: string, maxRequestsPerMinute: number): boolean {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;

  if (rateBuckets.size >= MAX_RATE_KEYS && !rateBuckets.has(key)) {
    const oldest = rateBuckets.keys().next().value;
    if (oldest !== undefined) rateBuckets.delete(oldest);
  }

  const timestamps = (rateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (timestamps.length >= maxRequestsPerMinute) {
    rateBuckets.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  return true;
}

export function extractClientIp(headers: Record<string, string | string[] | undefined>, remoteAddr?: string): string {
  const forwarded = headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof first === 'string' && first.trim()) {
    return first.split(',')[0].trim().slice(0, 64);
  }
  return String(remoteAddr || 'unknown').slice(0, 64);
}

/**
 * Loads ONLY public catalog metadata fields from `global_products`, cached for 5 minutes.
 * Never loads basePrice, sourceUrl, blinkitProductId, or any non-public collection.
 */
async function loadPublicCatalogDocs(): Promise<PublicCatalogRawDoc[]> {
  const cached = rawPublicCatalogCache.get();
  if (cached) return cached;

  try {
    const db = getPublicAdminDb();
    const snap = await db
      .collection('global_products')
      .select('name', 'brand', 'companyName', 'category', 'subCategory', 'unit', 'mrp', 'shelfLife', 'imageUrl', 'images')
      .get();

    const docs: PublicCatalogRawDoc[] = [];
    for (const docSnap of snap.docs) {
      const d = docSnap.data() ?? {};
      docs.push({
        barcode: docSnap.id,
        name: typeof d.name === 'string' ? d.name : '',
        brand: typeof d.brand === 'string' ? d.brand : '',
        companyName: typeof d.companyName === 'string' ? d.companyName : '',
        category: typeof d.category === 'string' ? d.category : '',
        subCategory: typeof d.subCategory === 'string' ? d.subCategory : '',
        unit: typeof d.unit === 'string' ? d.unit : 'pcs',
        mrp: Number(d.mrp ?? 0),
        shelfLife: typeof d.shelfLife === 'string' ? d.shelfLife : '',
        imageUrl: typeof d.imageUrl === 'string' ? d.imageUrl : '',
        images: Array.isArray(d.images)
          ? d.images.filter((u): u is string => typeof u === 'string').slice(0, 1)
          : [],
      });
    }

    rawPublicCatalogCache.set(docs);
    return docs;
  } catch (err) {
    console.warn('[publicCatalogService] Falling back to empty public catalog summary:', err instanceof Error ? err.message : err);
    return [];
  }
}

export async function getPublicCatalogSummary(): Promise<PublicCatalogSummary> {
  const cached = publicSummaryCache.get();
  if (cached) return cached;

  const docs = await loadPublicCatalogDocs();
  const summary = buildPublicCatalogSummary(docs);
  const issues = findForbiddenPublicPayloadIssues(summary);
  if (issues.length > 0) {
    console.error('[publicCatalogService] Blocked unsafe public payload:', issues);
    throw new PublicServiceError(500, 'Public catalog summary failed privacy verification.');
  }

  publicSummaryCache.set(summary);
  return summary;
}

export async function searchPublicCatalog(args: {
  query?: string;
  companyName?: string;
  category?: string;
  limit?: number;
}): Promise<{
  totalMatched: number;
  matches: PublicCatalogSearchMatch[];
}> {
  const docs = await loadPublicCatalogDocs();
  const limit = Math.min(Math.max(1, Number(args.limit) || 10), 15);
  const qNorm = normalizeMatchToken(args.query ?? '');
  const qTokens = qNorm ? qNorm.split(' ').filter(Boolean) : [];
  const companyNorm = normalizeMatchToken(args.companyName ?? '');
  const catNorm = normalizeMatchToken(args.category ?? '');
  const targetHouse = companyNorm ? resolveFmcgHouse({ companyName: args.companyName }) : null;

  const scored: Array<{ score: number; doc: PublicCatalogRawDoc }> = [];

  for (const doc of docs) {
    const nameStr = typeof doc.name === 'string' ? doc.name : '';
    const brandStr = typeof doc.brand === 'string' ? doc.brand : '';
    const compStr = typeof doc.companyName === 'string' ? doc.companyName : '';
    const catStr = typeof doc.category === 'string' ? doc.category : '';
    const subCatStr = typeof doc.subCategory === 'string' ? doc.subCategory : '';

    if (catNorm) {
      const itemCatNorm = normalizeMatchToken(`${catStr} ${subCatStr}`);
      if (!itemCatNorm.includes(catNorm)) continue;
    }

    if (companyNorm) {
      const itemHouse = resolveFmcgHouse({ companyName: compStr, brand: brandStr, name: nameStr });
      const rawCompNorm = normalizeMatchToken(compStr);
      const rawBrandNorm = normalizeMatchToken(brandStr);
      const houseMatches = Boolean(targetHouse && itemHouse && targetHouse.key === itemHouse.key);
      const textMatches = rawCompNorm.includes(companyNorm) || rawBrandNorm.includes(companyNorm);
      if (!houseMatches && !textMatches) continue;
    }

    let score = 1;
    if (qTokens.length > 0) {
      const haystack = normalizeMatchToken(`${nameStr} ${brandStr} ${compStr} ${catStr} ${subCatStr}`);
      const allPresent = qTokens.every((t) => haystack.includes(t));
      if (!allPresent) continue;
      const nameNorm = normalizeMatchToken(nameStr);
      const brandNorm = normalizeMatchToken(brandStr);
      if (nameNorm.startsWith(qNorm)) score += 6;
      else if (nameNorm.includes(qNorm)) score += 4;
      if (brandNorm === qNorm || brandNorm.includes(qNorm)) score += 3;
    } else if (doc.imageUrl) {
      score += 1;
    }

    scored.push({ score, doc });
  }

  scored.sort((a, b) => b.score - a.score);
  const matches = scored.slice(0, limit).map(({ doc }) => sanitizePublicSearchMatch(doc));
  return {
    totalMatched: scored.length,
    matches,
  };
}

export async function getPublicSubscriptionPricing() {
  const cached = publicSubConfigCache.get();
  if (cached) return cached;

  let monthlyPrice = DEFAULT_SUBSCRIPTION_CONFIG.monthlyPrice;
  let yearlyDiscountPercent = DEFAULT_SUBSCRIPTION_CONFIG.yearlyDiscountPercent;
  let freeTrialDays = DEFAULT_SUBSCRIPTION_CONFIG.freeTrialDays;
  let resellerCommissionPercent = DEFAULT_SUBSCRIPTION_CONFIG.resellerCommissionPercent;

  try {
    const db = getPublicAdminDb();
    const snap = await db.collection('site_config').doc('subscription_config').get();
    if (snap.exists) {
      const d = snap.data() ?? {};
      if (typeof d.monthlyPrice === 'number' && Number.isFinite(d.monthlyPrice) && d.monthlyPrice >= 0) {
        monthlyPrice = d.monthlyPrice;
      }
      if (
        typeof d.yearlyDiscountPercent === 'number' &&
        Number.isFinite(d.yearlyDiscountPercent) &&
        d.yearlyDiscountPercent >= 0 &&
        d.yearlyDiscountPercent <= 90
      ) {
        yearlyDiscountPercent = d.yearlyDiscountPercent;
      }
      if (typeof d.freeTrialDays === 'number' && Number.isFinite(d.freeTrialDays) && d.freeTrialDays >= 0) {
        freeTrialDays = d.freeTrialDays;
      }
      if (
        typeof d.resellerCommissionPercent === 'number' &&
        Number.isFinite(d.resellerCommissionPercent) &&
        d.resellerCommissionPercent >= 0 &&
        d.resellerCommissionPercent <= 95
      ) {
        resellerCommissionPercent = d.resellerCommissionPercent;
      }
    }
  } catch {
    // Use safe defaults when Firestore config is unavailable
  }

  const pricing = {
    monthlyPrice,
    yearlyDiscountPercent,
    yearlyPrice: computeYearlyPrice(monthlyPrice, yearlyDiscountPercent),
    freeTrialDays,
    resellerCommissionPercent,
  };
  publicSubConfigCache.set(pricing);
  return pricing;
}

export type PublicPlatformInfoTopic =
  | 'retailer_pos'
  | 'manufacturer_intelligence'
  | 'pricing_plans'
  | 'reseller_partner'
  | 'privacy_firewall'
  | 'how_it_works';

export async function getPublicPlatformInfo(topic: PublicPlatformInfoTopic): Promise<Record<string, unknown>> {
  const pricing = await getPublicSubscriptionPricing();

  switch (topic) {
    case 'retailer_pos':
      return {
        topic,
        title: 'QuickBill Retailer POS & Billing',
        highlights: [
          'Pre-loaded Global FMCG Catalog synced live across India’s top FMCG houses.',
          'Supports phone camera barcode scanning plus USB and Bluetooth scanners.',
          'Fast GST/cash memo billing with 80mm thermal and A4 receipt printing.',
          'Private shop ledger for custom selling prices, stock counts, wholesale bills, and daily P&L.',
          'Lightweight installable PWA that works smoothly on Android phones and desktop browsers.',
        ],
        gettingStarted:
          'Create a Retailer account, fill in shop details and pincode, scan any product barcode from the Global Catalog, and start billing in under 5 minutes.',
        pricing,
      };
    case 'manufacturer_intelligence':
      return {
        topic,
        title: 'QuickBill Manufacturer Intelligence Universe',
        highlights: [
          'Own-brand sell-out analytics across India Post verified State → District → Area → Pincode boundaries.',
          'Retailer selling price vs. official MRP compliance monitoring to detect discounting and overcharging.',
          'Live store stock, out-of-stock (OOS), low-stock alerts, and estimated days of supply (DOI).',
          'Global Catalog adoption tracking, dormant SKU alerts, and white-space territory discovery.',
          'One-click 10-sheet Executive Intelligence Workbook (.xlsx) export.',
          'Built-in data-grounded AI Market Analyst scoped strictly to the brand’s approved keywords.',
        ],
        onboardingNote:
          'Companies request onboarding, get verified by Super Admin, and receive strictly scoped approved keywords before viewing any live data.',
      };
    case 'pricing_plans':
      return {
        topic,
        title: 'QuickBill Retailer Subscription Pricing',
        monthlyPriceInr: pricing.monthlyPrice,
        yearlyPriceInr: pricing.yearlyPrice,
        yearlyDiscountPercent: pricing.yearlyDiscountPercent,
        freeTrialDays: pricing.freeTrialDays,
        note: 'Brand catalog listing inquiry is free to submit. Verified Manufacturer Intelligence workspaces are onboarded directly through the catalog team.',
      };
    case 'reseller_partner':
      return {
        topic,
        title: 'QuickBill Reseller Partner Program',
        commissionPercent: pricing.resellerCommissionPercent,
        highlights: [
          `Partners earn ${pricing.resellerCommissionPercent}% commission on referred retailer subscriptions.`,
          'Unique referral link and referral code issued automatically upon partner sign-up.',
          'Track referred retailers and commission payouts from the dedicated Reseller Partner Portal.',
        ],
      };
    case 'privacy_firewall':
      return {
        topic,
        title: 'Two-Tier Privacy Firewall & k-Anonymity Protection',
        tiers: [
          'Tier 1 — Server-Side Keyword Scoping: Verified manufacturers can ONLY access granular sales, selling price, and stock data for SKUs matching their Super Admin-approved keywords (never competitor brands).',
          'Tier 2 — k-Anonymity Benchmark Gate: Category share (% ACV) and peer benchmarks are unlocked ONLY when at least 3 distinct companies and 3 active stores exist in the filtered slice; competitor names and sales are always anonymized as "Rest of Market".',
          'Public Boundary: Public landing pages and this AI assistant NEVER read or expose sales, revenue, store stock, or retailer identities.',
        ],
      };
    case 'how_it_works':
    default:
      return {
        topic: 'how_it_works',
        stages: [
          '1. Pre-Loaded Global FMCG Catalog: Super Admin curates verified barcodes, MRPs, pack sizes, and shelf life across India’s major FMCG houses.',
          '2. Fast Retailer Counter Billing: Shops scan packs via camera or USB scanner, print 80mm/A4 bills, and manage stock & P&L privately.',
          '3. Real-Time Pincode Telemetry & Privacy Firewall: Checkouts map to official Indian State → District → Area → Pincode hierarchies behind strict keyword scoping and k-anonymity.',
          '4. Manufacturer Intelligence & AI Analyst: Verified brands inspect own-brand sell-out, MRP compliance, live store stock, 10-sheet Excel workbooks, and AI insights.',
        ],
      };
  }
}

export async function prewarmPublicCatalogCache(): Promise<void> {
  await Promise.allSettled([getPublicCatalogSummary(), getPublicSubscriptionPricing()]);
}

export interface CompactPublicContext {
  catalogOverview: {
    totalSkus: number;
    totalBrands: number;
    totalCompanies: number;
    totalCategories: number;
    fmcgHouses: Array<{
      displayName: string;
      skuCount: number;
      brands: string[];
    }>;
    topCategories: Array<{ name: string; skuCount: number }>;
  };
  pricing: {
    monthlyPrice: number;
    yearlyDiscountPercent: number;
    yearlyPrice: number;
    freeTrialDays: number;
    resellerCommissionPercent: number;
  };
  topicFacts: Array<Record<string, unknown>>;
  matchedSkus: PublicCatalogSearchMatch[];
}

/**
 * Deterministic <5ms local pre-retrieval from cached public catalog metadata.
 * Never reads sales, stock, user, payment, commission, or private AI memory collections.
 */
export async function buildCompactPublicContext(question: string): Promise<CompactPublicContext> {
  const [summary, pricing, docs] = await Promise.all([
    getPublicCatalogSummary(),
    getPublicSubscriptionPricing(),
    loadPublicCatalogDocs(),
  ]);

  const keywords = extractPublicSearchKeywords(question);
  const topics = detectPublicTopics(question);
  const topicFacts = await Promise.all(topics.map((t) => getPublicPlatformInfo(t)));

  // Score public catalog SKUs locally across houses, brands, product names, and categories
  const matchedHouseKeys = new Set<string>();
  for (const kw of keywords) {
    const resolved = resolveFmcgHouse({ companyName: kw, brand: kw, name: kw });
    if (resolved) matchedHouseKeys.add(resolved.key);
  }

  const scored: Array<{ score: number; doc: PublicCatalogRawDoc }> = [];
  for (const doc of docs) {
    const nameStr = typeof doc.name === 'string' ? doc.name : '';
    const brandStr = typeof doc.brand === 'string' ? doc.brand : '';
    const compStr = typeof doc.companyName === 'string' ? doc.companyName : '';
    const catStr = typeof doc.category === 'string' ? doc.category : '';
    const subCatStr = typeof doc.subCategory === 'string' ? doc.subCategory : '';
    const haystack = normalizeMatchToken(`${nameStr} ${brandStr} ${compStr} ${catStr} ${subCatStr}`);
    const itemHouse = resolveFmcgHouse({ companyName: compStr, brand: brandStr, name: nameStr });

    let score = 0;
    if (itemHouse && matchedHouseKeys.has(itemHouse.key)) {
      score += 5;
    }
    for (const kw of keywords) {
      if (haystack.includes(kw)) {
        score += 3;
        if (normalizeMatchToken(brandStr).includes(kw)) score += 2;
        if (normalizeMatchToken(nameStr).includes(kw)) score += 1;
      }
    }

    if (keywords.length === 0) {
      score = doc.imageUrl ? 2 : 1;
    }

    if (score > 0) {
      scored.push({ score, doc });
    }
  }

  scored.sort((a, b) => b.score - a.score || (Number(b.doc.mrp) || 0) - (Number(a.doc.mrp) || 0));

  // If multiple FMCG houses were asked in one prompt (e.g., HUL, ITC, Dabur, Fortune),
  // interleave top matches per house so every mentioned house is represented in top 12.
  const top12Docs: PublicCatalogRawDoc[] = [];
  if (matchedHouseKeys.size > 1) {
    const perHouse = new Map<string, PublicCatalogRawDoc[]>();
    for (const { doc } of scored) {
      const h = resolveFmcgHouse({
        companyName: typeof doc.companyName === 'string' ? doc.companyName : undefined,
        brand: typeof doc.brand === 'string' ? doc.brand : undefined,
        name: typeof doc.name === 'string' ? doc.name : undefined,
      });
      if (h && matchedHouseKeys.has(h.key)) {
        const list = perHouse.get(h.key) ?? [];
        if (list.length < 4) {
          list.push(doc);
          perHouse.set(h.key, list);
        }
      }
    }
    for (let i = 0; i < 4 && top12Docs.length < 12; i++) {
      for (const hKey of matchedHouseKeys) {
        const pick = perHouse.get(hKey)?.[i];
        if (pick && top12Docs.length < 12) top12Docs.push(pick);
      }
    }
  }

  if (top12Docs.length < 12) {
    const seen = new Set(top12Docs.map((d) => `${d.barcode}|${d.name}`));
    for (const { doc } of scored) {
      const k = `${doc.barcode}|${doc.name}`;
      if (seen.has(k)) continue;
      seen.add(k);
      top12Docs.push(doc);
      if (top12Docs.length >= 12) break;
    }
  }

  const matchedSkus = top12Docs.map((doc) => sanitizePublicSearchMatch(doc));

  return {
    catalogOverview: {
      totalSkus: summary.totalSkus,
      totalBrands: summary.totalBrands,
      totalCompanies: summary.totalCompanies,
      totalCategories: summary.totalCategories,
      fmcgHouses: summary.fmcgHouses.map((h) => ({
        displayName: h.displayName,
        skuCount: h.skuCount,
        brands: h.brands.slice(0, 8),
      })),
      topCategories: summary.topCategories.slice(0, 10),
    },
    pricing,
    topicFacts,
    matchedSkus,
  };
}
