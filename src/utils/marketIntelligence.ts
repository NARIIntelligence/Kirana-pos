/**
 * Privacy-safe two-tier NIQ-inspired Market Intelligence computation engine.
 * Hard k-anonymity firewall: MIN_COMPANIES = 3 && MIN_STORES = 3.
 * ZERO competitor company names, brand names, SKU names, or individual competitor sales ever leave this module.
 */
import { normalizeMatchToken } from './companyExtractor.ts';
import { normalizePincode, parsePincodeList, resolveRetailerState } from './indianGeo.ts';
import type { StockSummaryKpis } from './stockIntelligence.ts';
import {
  canonicalCompanyKey,
  getEffectiveApprovedKeywords,
  type ManufacturerScopeProfile,
  matchesApprovedKeywords,
  normalizeKeywordList,
  resolveApprovedKeywordExact,
  resolveAssignedBrandExact,
} from './manufacturerScope.ts';
import { safeTimestampToIso, safeTimestampToMillis } from './timestamp.ts';

export const K_ANONYMITY_MIN_COMPANIES = 3;
export const K_ANONYMITY_MIN_STORES = 3;

export const SUPPRESSION_MESSAGE =
  'Cross-company benchmark suppressed for this narrow geography to protect individual company confidentiality (minimum 3 companies and 3 active stores required). Expand to a Pincode Cluster, City, or State.';

export type IntelligenceDateRange =
  | '7d'
  | '30d'
  | '90d'
  | 'this_month'
  | 'last_month'
  | 'custom';

export type IntelligenceGeoLevel = 'all' | 'state' | 'city' | 'pincode' | 'pincode_cluster';

export interface MarketSalesDailyRecord {
  dateKey: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  retailerUid: string;
  shopName: string;
  shopCategory: string;
  state: string;
  city: string;
  pincode: string;
  district?: string;
  locality?: string;
  barcode: string;
  productName: string;
  brand: string;
  companyName: string;
  category: string;
  subCategory: string;
  unit: string;
  mrp: number;
  unitsSold: number;
  revenue: number;
  mrpValue: number;
  billCount: number;
  avgSellingPrice: number;
  minSellingPrice?: number;
  maxSellingPrice?: number;
  priceDiscountValue?: number;
  variantLabel?: string;
  attributes?: Record<string, string>;
}

export interface DistrictFilterSelection {
  stateSlug: string;
  districtSlug: string;
  name: string;
}

export interface UncoveredPincodeRow {
  pincode: string;
  locality: string;
  district: string;
  state: string;
  hasCategoryStores: boolean;
}

export interface DistrictCoverageResult {
  totalOfficialPincodes: number;
  activeSellingPincodes: number;
  uncoveredPincodesCount: number;
  pincodeCoveragePct: number;
  uncoveredPincodes: UncoveredPincodeRow[];
}

export interface IntelligenceQueryFilters {
  dateRange: IntelligenceDateRange;
  startDate?: string;
  endDate?: string;
  geoLevel: IntelligenceGeoLevel;
  states?: string[];
  cities?: string[];
  districts?: DistrictFilterSelection[];
  pincodes?: string[];
  brand?: string;
  category?: string;
  approvedKeyword?: string;
}

export interface CategoryBenchmarkResult {
  category: string;
  benchmarkAvailable: boolean;
  suppressionReason?: string;
  ownRevenue: number;
  ownUnits: number;
  ownSellingStores: number;
  totalCategoryStores: number;
  numericDistributionPct: number;
  // Populated ONLY when distinctCompanies >= 3 && distinctStores >= 3
  categoryTotalRevenue?: number;
  categoryTotalUnits?: number;
  ownValueSharePct?: number;
  ownVolumeSharePct?: number;
  restOfMarketRevenue?: number;
  restOfMarketSharePct?: number;
  ownCategoryRank?: number;
  totalCompaniesInCategory?: number;
  weightedDistributionAcvPct?: number;
  categoryPriceIndex?: number;
  categoryGrowthPct?: number | null;
  shareChangeBps?: number | null;
}

export interface OwnBrandPerformanceRow {
  brand: string;
  revenue: number;
  units: number;
  bills: number;
  portfolioSharePct: number;
  storeReach: number;
  avgSellingPrice: number;
  avgMrp: number;
  priceRealizationPct: number;
  avgDiscountPct: number;
  growthPct: number | null;
  matchedKeyword?: string;
}

export interface OwnSkuPerformanceRow {
  barcode: string;
  productName: string;
  brand: string;
  category: string;
  unit: string;
  revenue: number;
  units: number;
  storeReach: number;
  avgSellingPrice: number;
  mrp: number;
  priceRealizationPct: number;
  avgDiscountPct: number;
  priceAlert: 'below_mrp_heavy' | 'above_mrp' | 'normal';
  growthPct: number | null;
  matchedKeyword?: string;
}

export interface RetailerOwnBreakdownRow {
  retailerUid: string;
  shopName: string;
  shopCategory: string;
  city: string;
  district?: string;
  locality?: string;
  state: string;
  pincode: string;
  ownUnitsSold: number;
  ownRevenue: number;
  ownSkusCarried: number;
  avgPriceVsMrpPct: number;
  lastSaleDate: string;
  topOwnBrand: string;
  belowMrpFlag: boolean;
}

export interface GeoBreakdownRow {
  key: string;
  level: 'state' | 'city' | 'pincode';
  state: string;
  city: string;
  district?: string;
  locality?: string;
  pincode: string;
  ownRevenue: number;
  ownUnits: number;
  activeRetailers: number;
  velocityPerStore: number;
  benchmarkAvailable: boolean;
  categoryValueSharePct?: number;
}

export interface WhiteSpaceStoreRow {
  shopName: string;
  shopCategory: string;
  city: string;
  district?: string;
  locality?: string;
  state: string;
  pincode: string;
  category: string;
  storeTier: 'High-Volume' | 'Medium-Volume' | 'Emerging';
}

export interface DailyTrendPoint {
  dateKey: string;
  ownRevenue: number;
  ownUnits: number;
  categoryRevenue?: number;
  categoryUnits?: number;
}

export interface MarketIntelligenceResponse {
  scope: {
    assignedCompanyName: string;
    assignedBrands: string[];
    approvedKeywords: string[];
    excludedKeywords: string[];
    dateRange: IntelligenceDateRange;
    startDate: string;
    endDate: string;
    prevStartDate: string;
    prevEndDate: string;
    geoLevel: IntelligenceGeoLevel;
    states: string[];
    cities: string[];
    pincodes: string[];
    brandFilter: string;
    categoryFilter: string;
    approvedKeywordFilter: string;
  };
  dataSourceNote: string;
  availableGeo: {
    states: string[];
    citiesByState: Record<string, string[]>;
    activePincodes: string[];
  };
  availableCategories: string[];
  summary: {
    ownRevenue: number;
    ownRevenueGrowthPct: number | null;
    ownUnits: number;
    ownUnitsGrowthPct: number | null;
    ownBills: number;
    activeSellingStores: number;
    totalCategoryStores: number;
    velocityRevenuePerStore: number;
    velocityUnitsPerStore: number;
    avgSellingPrice: number;
    avgMrp: number;
    priceRealizationPct: number;
    avgDiscountPct: number;
    overallBenchmarkAvailable: boolean;
    overallSuppressionReason?: string;
    overallValueSharePct?: number;
    overallVolumeSharePct?: number;
    overallCategoryRank?: number;
    overallCompaniesCount?: number;
    overallNumericDistributionPct: number;
    overallWeightedAcvPct?: number;
    whiteSpaceCount: number;
  };
  categoryBenchmarks: CategoryBenchmarkResult[];
  brandLeaderboard: OwnBrandPerformanceRow[];
  skuLeaderboard: OwnSkuPerformanceRow[];
  retailerBreakdown: RetailerOwnBreakdownRow[];
  geoBreakdown: {
    states: GeoBreakdownRow[];
    cities: GeoBreakdownRow[];
    pincodes: GeoBreakdownRow[];
  };
  dailyTrend: DailyTrendPoint[];
  whiteSpaceStores: WhiteSpaceStoreRow[];
  districtCoverage?: DistrictCoverageResult;
  stockSummary?: StockSummaryKpis;
}

function r2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function growthPct(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? null : 0;
  return r2(((current - previous) / previous) * 100);
}

export function toDateKey(dateInput: Date | unknown): string {
  const date =
    dateInput instanceof Date
      ? dateInput
      : new Date(safeTimestampToMillis(dateInput) || Date.now());
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeDateKey(val: unknown): string {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const iso = safeTimestampToIso(trimmed);
    return iso ? iso.slice(0, 10) : '';
  }
  const iso = safeTimestampToIso(val);
  return iso ? iso.slice(0, 10) : '';
}

export function formatMonthKey(dateKey: string): string {
  return String(dateKey ?? '').slice(0, 7);
}

function parseDateKeyUtc(key: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function addDaysUtc(dt: Date, days: number): Date {
  const copy = new Date(dt.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

export function resolveDateWindows(
  range: IntelligenceDateRange,
  customStart?: string,
  customEnd?: string,
  nowInput?: Date,
): { startDate: string; endDate: string; prevStartDate: string; prevEndDate: string } {
  const now = nowInput ? new Date(nowInput.getTime()) : new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  let start: Date;
  let end: Date = todayUtc;

  if (range === '7d') {
    start = addDaysUtc(todayUtc, -6);
  } else if (range === '90d') {
    start = addDaysUtc(todayUtc, -89);
  } else if (range === 'this_month') {
    start = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 1));
  } else if (range === 'last_month') {
    end = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 0));
    start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
  } else if (range === 'custom') {
    const parsedStart = customStart ? parseDateKeyUtc(customStart) : null;
    const parsedEnd = customEnd ? parseDateKeyUtc(customEnd) : null;
    if (parsedStart && parsedEnd && parsedStart <= parsedEnd) {
      start = parsedStart;
      end = parsedEnd;
    } else {
      start = addDaysUtc(todayUtc, -29);
      end = todayUtc;
    }
  } else {
    // 30d default
    start = addDaysUtc(todayUtc, -29);
  }

  const daySpan = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
  const prevEnd = addDaysUtc(start, -1);
  const prevStart = addDaysUtc(prevEnd, -(daySpan - 1));

  return {
    startDate: toDateKey(start),
    endDate: toDateKey(end),
    prevStartDate: toDateKey(prevStart),
    prevEndDate: toDateKey(prevEnd),
  };
}

function matchesGeo(
  rec: MarketSalesDailyRecord,
  statesSet: Set<string>,
  citiesSet: Set<string>,
  pincodesSet: Set<string>,
): boolean {
  const recState = resolveRetailerState(rec.state, rec.pincode).toLowerCase();
  const recCity = String(rec.city ?? '').trim().toLowerCase();
  const recPin = normalizePincode(rec.pincode);

  if (statesSet.size > 0 && !statesSet.has(recState)) return false;
  if (citiesSet.size > 0 && !citiesSet.has(recCity)) return false;
  if (pincodesSet.size > 0 && !pincodesSet.has(recPin)) return false;
  return true;
}

function computeRank(
  ownKey: string,
  companyRevenues: Map<string, number>,
): { rank: number | undefined; total: number } {
  const sorted = Array.from(companyRevenues.entries()).sort((a, b) => b[1] - a[1]);
  const total = sorted.length;
  const idx = sorted.findIndex(([key]) => key === ownKey);
  return {
    rank: idx >= 0 ? idx + 1 : undefined,
    total,
  };
}

function evaluateGeoGroupShare(
  recs: MarketSalesDailyRecord[],
  ownPredicate: (r: MarketSalesDailyRecord) => boolean,
): { benchmarkAvailable: boolean; ownSharePct?: number } {
  const companies = new Set<string>();
  const stores = new Set<string>();
  let totalRev = 0;
  let ownRev = 0;

  for (const r of recs) {
    const ck = canonicalCompanyKey(r.companyName, r.brand);
    if (ck) companies.add(ck);
    if (r.retailerUid) stores.add(r.retailerUid);
    totalRev += r.revenue;
    if (ownPredicate(r)) ownRev += r.revenue;
  }

  if (companies.size < K_ANONYMITY_MIN_COMPANIES || stores.size < K_ANONYMITY_MIN_STORES || totalRev <= 0) {
    return { benchmarkAvailable: false };
  }
  return { benchmarkAvailable: true, ownSharePct: r2((ownRev / totalRev) * 100) };
}

export function computeMarketIntelligence(
  allRecords: MarketSalesDailyRecord[],
  profile: ManufacturerScopeProfile,
  filters: IntelligenceQueryFilters,
  options?: { dataSourceNote?: string; now?: Date },
): MarketIntelligenceResponse {
  const assignedCompanyName = String(profile.assignedCompanyName ?? '').trim();
  const assignedBrands = Array.isArray(profile.assignedBrands)
    ? profile.assignedBrands.map((b) => String(b).trim()).filter(Boolean)
    : [];
  const approvedKeywords = getEffectiveApprovedKeywords(profile);
  const excludedKeywords = normalizeKeywordList(profile.excludedKeywords);

  // Validate requested brand strictly against assignedBrands (or approved keywords)
  const requestedBrandRaw = String(filters.brand ?? '').trim();
  const brandFilter = requestedBrandRaw
    ? resolveAssignedBrandExact(requestedBrandRaw, assignedBrands) ||
      resolveApprovedKeywordExact(requestedBrandRaw, profile) ||
      ''
    : '';

  const requestedKeywordRaw = String(filters.approvedKeyword ?? '').trim();
  const approvedKeywordFilter = requestedKeywordRaw
    ? resolveApprovedKeywordExact(requestedKeywordRaw, profile) || ''
    : '';

  const { startDate, endDate, prevStartDate, prevEndDate } = resolveDateWindows(
    filters.dateRange,
    filters.startDate,
    filters.endDate,
    options?.now,
  );

  // Normalize geo filter sets
  const cleanStates = Array.from(
    new Set((filters.states ?? []).map((s) => String(s).trim()).filter(Boolean)),
  );
  const cleanCities = Array.from(
    new Set((filters.cities ?? []).map((c) => String(c).trim()).filter(Boolean)),
  );
  const cleanPincodes = parsePincodeList((filters.pincodes ?? []).join(','));

  const statesSet = new Set(cleanStates.map((s) => s.toLowerCase()));
  const citiesSet = new Set(cleanCities.map((c) => c.toLowerCase()));
  const pincodesSet = new Set(cleanPincodes);

  // Normalize records with pincode-based state fallback and safe dateKey parsing
  const normalized = allRecords.map((r) => ({
    ...r,
    dateKey: normalizeDateKey(r.dateKey),
    state: resolveRetailerState(r.state, r.pincode),
    city: String(r.city ?? '').trim(),
    pincode: normalizePincode(r.pincode),
    category: String(r.category ?? '').trim() || 'Uncategorized',
    revenue: Math.max(0, Number(r.revenue) || 0),
    unitsSold: Math.max(0, Number(r.unitsSold) || 0),
    mrpValue: Math.max(0, Number(r.mrpValue) || 0),
    billCount: Math.max(0, Number(r.billCount) || 0),
    mrp: Math.max(0, Number(r.mrp) || 0),
  }));

  const matchCache = new WeakMap<MarketSalesDailyRecord, { matched: boolean; matchedKeyword: string | null }>();
  const getMatch = (r: MarketSalesDailyRecord) => {
    const cached = matchCache.get(r);
    if (cached) return cached;
    const res = matchesApprovedKeywords(
      {
        name: r.productName,
        productName: r.productName,
        companyName: r.companyName,
        brand: r.brand,
        variantLabel: r.variantLabel,
        attributes: r.attributes,
      },
      profile,
    );
    matchCache.set(r, res);
    return res;
  };

  const isOwnedProduct = (r: MarketSalesDailyRecord): boolean => getMatch(r).matched;

  const isOwnedWithBrandFilter = (r: MarketSalesDailyRecord): boolean => {
    const m = getMatch(r);
    if (!m.matched) return false;
    if (
      brandFilter &&
      normalizeMatchToken(r.brand) !== normalizeMatchToken(brandFilter) &&
      (m.matchedKeyword ?? '').toLowerCase() !== brandFilter.toLowerCase()
    ) {
      return false;
    }
    if (
      approvedKeywordFilter &&
      (m.matchedKeyword ?? '').toLowerCase() !== approvedKeywordFilter.toLowerCase()
    ) {
      const reTest = matchesApprovedKeywords(
        {
          name: r.productName,
          productName: r.productName,
          companyName: r.companyName,
          brand: r.brand,
          variantLabel: r.variantLabel,
          attributes: r.attributes,
        },
        {
          approvedKeywords: [approvedKeywordFilter],
          excludedKeywords: profile.excludedKeywords,
        },
      );
      if (!reTest.matched) return false;
    }
    return true;
  };

  // Own categories define the ONLY categories exposed to this manufacturer
  const ownCategoryMap = new Map<string, string>();
  const availableStateSet = new Set<string>();
  const citiesByStateMap = new Map<string, Set<string>>();
  const activePincodeSet = new Set<string>();

  for (const r of normalized) {
    if (isOwnedProduct(r)) {
      const catKey = normalizeMatchToken(r.category);
      if (catKey && !ownCategoryMap.has(catKey)) {
        ownCategoryMap.set(catKey, r.category);
      }
    }
  }

  // Only reveal active geo options for states/cities/pincodes with activity inside manufacturer's categories
  for (const r of normalized) {
    const catKey = normalizeMatchToken(r.category);
    if (!ownCategoryMap.has(catKey) && !isOwnedProduct(r)) continue;
    if (r.state) {
      availableStateSet.add(r.state);
      if (!citiesByStateMap.has(r.state)) citiesByStateMap.set(r.state, new Set());
      if (r.city) citiesByStateMap.get(r.state)!.add(r.city);
    }
    if (r.pincode) activePincodeSet.add(r.pincode);
  }

  const availableCategories = Array.from(ownCategoryMap.values()).sort((a, b) => a.localeCompare(b));
  const rawCategoryFilter = String(filters.category ?? '').trim();
  const categoryFilterKey = rawCategoryFilter ? normalizeMatchToken(rawCategoryFilter) : '';
  const categoryFilter =
    categoryFilterKey && ownCategoryMap.has(categoryFilterKey)
      ? ownCategoryMap.get(categoryFilterKey)!
      : '';

  const inSelectedCategories = (r: MarketSalesDailyRecord): boolean => {
    const key = normalizeMatchToken(r.category);
    if (!ownCategoryMap.has(key)) return false;
    if (categoryFilter && key !== normalizeMatchToken(categoryFilter)) return false;
    return true;
  };

  // Slice records for current & previous periods in selected geo + own categories
  const currentCatRecs = normalized.filter(
    (r) =>
      r.dateKey >= startDate &&
      r.dateKey <= endDate &&
      inSelectedCategories(r) &&
      matchesGeo(r, statesSet, citiesSet, pincodesSet),
  );
  const prevCatRecs = normalized.filter(
    (r) =>
      r.dateKey >= prevStartDate &&
      r.dateKey <= prevEndDate &&
      inSelectedCategories(r) &&
      matchesGeo(r, statesSet, citiesSet, pincodesSet),
  );

  const currentOwnRecs = currentCatRecs.filter(isOwnedWithBrandFilter);
  const prevOwnRecs = prevCatRecs.filter(isOwnedWithBrandFilter);

  // ----- TIER 1: Own Brand Granular Metrics -----
  let ownRevenue = 0;
  let ownUnits = 0;
  let ownMrpValue = 0;
  let ownBills = 0;
  const ownStoreSet = new Set<string>();

  for (const r of currentOwnRecs) {
    ownRevenue += r.revenue;
    ownUnits += r.unitsSold;
    ownMrpValue += r.mrpValue > 0 ? r.mrpValue : r.mrp * r.unitsSold;
    ownBills += r.billCount || 1;
    if (r.retailerUid) ownStoreSet.add(r.retailerUid);
  }

  let prevOwnRevenue = 0;
  let prevOwnUnits = 0;
  for (const r of prevOwnRecs) {
    prevOwnRevenue += r.revenue;
    prevOwnUnits += r.unitsSold;
  }

  const activeSellingStores = ownStoreSet.size;
  const avgSellingPrice = ownUnits > 0 ? r2(ownRevenue / ownUnits) : 0;
  const avgMrp = ownUnits > 0 ? r2(ownMrpValue / ownUnits) : 0;
  const priceRealizationPct = ownMrpValue > 0 ? r2((ownRevenue / ownMrpValue) * 100) : 0;
  const avgDiscountPct = ownMrpValue > 0 ? r2(Math.max(0, 100 - priceRealizationPct)) : 0;

  // Brand Leaderboard (Own Brands Only)
  const brandAgg = new Map<
    string,
    {
      revenue: number;
      units: number;
      mrpValue: number;
      bills: number;
      stores: Set<string>;
      prevRev: number;
      matchedKeyword: string;
    }
  >();
  for (const r of currentOwnRecs) {
    const label = r.brand || 'Unbranded';
    const m = getMatch(r);
    const b = brandAgg.get(label) ?? {
      revenue: 0,
      units: 0,
      mrpValue: 0,
      bills: 0,
      stores: new Set<string>(),
      prevRev: 0,
      matchedKeyword: m.matchedKeyword ?? '',
    };
    b.revenue += r.revenue;
    b.units += r.unitsSold;
    b.mrpValue += r.mrpValue > 0 ? r.mrpValue : r.mrp * r.unitsSold;
    b.bills += r.billCount || 1;
    if (r.retailerUid) b.stores.add(r.retailerUid);
    if (!b.matchedKeyword && m.matchedKeyword) b.matchedKeyword = m.matchedKeyword;
    brandAgg.set(label, b);
  }
  for (const r of prevOwnRecs) {
    const label = r.brand || 'Unbranded';
    const b = brandAgg.get(label);
    if (b) b.prevRev += r.revenue;
  }

  const brandLeaderboard: OwnBrandPerformanceRow[] = Array.from(brandAgg.entries())
    .map(([brand, b]) => {
      const real = b.mrpValue > 0 ? r2((b.revenue / b.mrpValue) * 100) : 0;
      return {
        brand,
        revenue: r2(b.revenue),
        units: r2(b.units),
        bills: b.bills,
        portfolioSharePct: ownRevenue > 0 ? r2((b.revenue / ownRevenue) * 100) : 0,
        storeReach: b.stores.size,
        avgSellingPrice: b.units > 0 ? r2(b.revenue / b.units) : 0,
        avgMrp: b.units > 0 ? r2(b.mrpValue / b.units) : 0,
        priceRealizationPct: real,
        avgDiscountPct: b.mrpValue > 0 ? r2(Math.max(0, 100 - real)) : 0,
        growthPct: growthPct(b.revenue, b.prevRev),
        ...(b.matchedKeyword ? { matchedKeyword: b.matchedKeyword } : {}),
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  // SKU Leaderboard (Own SKUs Only)
  const skuAgg = new Map<
    string,
    {
      barcode: string;
      productName: string;
      brand: string;
      category: string;
      unit: string;
      revenue: number;
      units: number;
      mrpValue: number;
      mrpSum: number;
      mrpCount: number;
      stores: Set<string>;
      prevRev: number;
      matchedKeyword: string;
    }
  >();
  for (const r of currentOwnRecs) {
    const m = getMatch(r);
    const s = skuAgg.get(r.barcode) ?? {
      barcode: r.barcode,
      productName: r.productName,
      brand: r.brand,
      category: r.category,
      unit: r.unit,
      revenue: 0,
      units: 0,
      mrpValue: 0,
      mrpSum: 0,
      mrpCount: 0,
      stores: new Set<string>(),
      prevRev: 0,
      matchedKeyword: m.matchedKeyword ?? '',
    };
    s.revenue += r.revenue;
    s.units += r.unitsSold;
    s.mrpValue += r.mrpValue > 0 ? r.mrpValue : r.mrp * r.unitsSold;
    if (r.mrp > 0) {
      s.mrpSum += r.mrp;
      s.mrpCount += 1;
    }
    if (r.retailerUid) s.stores.add(r.retailerUid);
    if (!s.matchedKeyword && m.matchedKeyword) s.matchedKeyword = m.matchedKeyword;
    skuAgg.set(r.barcode, s);
  }
  for (const r of prevOwnRecs) {
    const s = skuAgg.get(r.barcode);
    if (s) s.prevRev += r.revenue;
  }

  const skuLeaderboard: OwnSkuPerformanceRow[] = Array.from(skuAgg.values())
    .map((s) => {
      const avgSp = s.units > 0 ? r2(s.revenue / s.units) : 0;
      const mrp = s.units > 0 && s.mrpValue > 0 ? r2(s.mrpValue / s.units) : s.mrpCount > 0 ? r2(s.mrpSum / s.mrpCount) : 0;
      const real = s.mrpValue > 0 ? r2((s.revenue / s.mrpValue) * 100) : 0;
      const disc = s.mrpValue > 0 ? r2(Math.max(0, 100 - real)) : 0;
      let priceAlert: 'below_mrp_heavy' | 'above_mrp' | 'normal' = 'normal';
      if (mrp > 0 && avgSp > mrp * 1.005) priceAlert = 'above_mrp';
      else if (mrp > 0 && real < 90) priceAlert = 'below_mrp_heavy';
      return {
        barcode: s.barcode,
        productName: s.productName,
        brand: s.brand,
        category: s.category,
        unit: s.unit,
        revenue: r2(s.revenue),
        units: r2(s.units),
        storeReach: s.stores.size,
        avgSellingPrice: avgSp,
        mrp,
        priceRealizationPct: real,
        avgDiscountPct: disc,
        priceAlert,
        growthPct: growthPct(s.revenue, s.prevRev),
        ...(s.matchedKeyword ? { matchedKeyword: s.matchedKeyword } : {}),
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  // Retailer Breakdown (STRICTLY Own Brands Only)
  const retailerAgg = new Map<
    string,
    {
      retailerUid: string;
      shopName: string;
      shopCategory: string;
      city: string;
      district: string;
      locality: string;
      state: string;
      pincode: string;
      ownUnits: number;
      ownRevenue: number;
      ownMrpValue: number;
      skus: Set<string>;
      lastSaleDate: string;
      brandRev: Map<string, number>;
    }
  >();
  for (const r of currentOwnRecs) {
    const rt = retailerAgg.get(r.retailerUid) ?? {
      retailerUid: r.retailerUid,
      shopName: r.shopName || 'Retail Store',
      shopCategory: r.shopCategory || '',
      city: r.city,
      district: r.district || '',
      locality: r.locality || '',
      state: r.state,
      pincode: r.pincode,
      ownUnits: 0,
      ownRevenue: 0,
      ownMrpValue: 0,
      skus: new Set<string>(),
      lastSaleDate: r.dateKey,
      brandRev: new Map<string, number>(),
    };
    rt.ownUnits += r.unitsSold;
    rt.ownRevenue += r.revenue;
    rt.ownMrpValue += r.mrpValue > 0 ? r.mrpValue : r.mrp * r.unitsSold;
    rt.skus.add(r.barcode);
    if (!rt.district && r.district) rt.district = r.district;
    if (!rt.locality && r.locality) rt.locality = r.locality;
    if (safeTimestampToMillis(r.dateKey) > safeTimestampToMillis(rt.lastSaleDate)) {
      rt.lastSaleDate = r.dateKey;
    }
    const brandName = r.brand || 'Unbranded';
    rt.brandRev.set(brandName, (rt.brandRev.get(brandName) ?? 0) + r.revenue);
    retailerAgg.set(r.retailerUid, rt);
  }

  const retailerBreakdown: RetailerOwnBreakdownRow[] = Array.from(retailerAgg.values())
    .map((rt) => {
      const topBrand =
        Array.from(rt.brandRev.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      const avgVsMrp = rt.ownMrpValue > 0 ? r2((rt.ownRevenue / rt.ownMrpValue) * 100) : 0;
      return {
        retailerUid: rt.retailerUid,
        shopName: rt.shopName,
        shopCategory: rt.shopCategory,
        city: rt.city,
        ...(rt.district ? { district: rt.district } : {}),
        ...(rt.locality ? { locality: rt.locality } : {}),
        state: rt.state,
        pincode: rt.pincode,
        ownUnitsSold: r2(rt.ownUnits),
        ownRevenue: r2(rt.ownRevenue),
        ownSkusCarried: rt.skus.size,
        avgPriceVsMrpPct: avgVsMrp,
        lastSaleDate: rt.lastSaleDate,
        topOwnBrand: topBrand,
        belowMrpFlag: rt.ownMrpValue > 0 && avgVsMrp < 95,
      };
    })
    .sort((a, b) => b.ownRevenue - a.ownRevenue);

  // ----- TIER 2: Category Benchmarks with k-Anonymity Firewall -----
  const ownCompanyCanonicalKey = canonicalCompanyKey(assignedCompanyName, assignedBrands[0]);
  const categoriesToEvaluate = categoryFilter ? [categoryFilter] : availableCategories;

  const categoryBenchmarks: CategoryBenchmarkResult[] = categoriesToEvaluate.map((cat) => {
    const catKey = normalizeMatchToken(cat);
    const catRecsNow = currentCatRecs.filter((r) => normalizeMatchToken(r.category) === catKey);
    const catRecsPrev = prevCatRecs.filter((r) => normalizeMatchToken(r.category) === catKey);

    const companiesNow = new Set<string>();
    const storesNow = new Set<string>();
    const companyRevNow = new Map<string, number>();
    const storeCatRevNow = new Map<string, number>();
    const ownStoresNow = new Set<string>();

    let totalRevNow = 0;
    let totalUnitsNow = 0;
    let ownRevNow = 0;
    let ownUnitsNow = 0;

    for (const r of catRecsNow) {
      const ck = canonicalCompanyKey(r.companyName, r.brand);
      const isOwn = isOwnedWithBrandFilter(r);
      const bucketKey = isOwn ? ownCompanyCanonicalKey || ck : ck;
      if (bucketKey) {
        companiesNow.add(bucketKey);
        companyRevNow.set(bucketKey, (companyRevNow.get(bucketKey) ?? 0) + r.revenue);
      }
      if (r.retailerUid) {
        storesNow.add(r.retailerUid);
        storeCatRevNow.set(r.retailerUid, (storeCatRevNow.get(r.retailerUid) ?? 0) + r.revenue);
      }
      totalRevNow += r.revenue;
      totalUnitsNow += r.unitsSold;
      if (isOwn) {
        ownRevNow += r.revenue;
        ownUnitsNow += r.unitsSold;
        if (r.retailerUid) ownStoresNow.add(r.retailerUid);
      }
    }

    const totalCategoryStores = storesNow.size;
    const numericDistributionPct =
      totalCategoryStores > 0 ? r2((ownStoresNow.size / totalCategoryStores) * 100) : 0;

    if (
      companiesNow.size < K_ANONYMITY_MIN_COMPANIES ||
      storesNow.size < K_ANONYMITY_MIN_STORES ||
      totalRevNow <= 0
    ) {
      return {
        category: cat,
        benchmarkAvailable: false,
        suppressionReason: SUPPRESSION_MESSAGE,
        ownRevenue: r2(ownRevNow),
        ownUnits: r2(ownUnitsNow),
        ownSellingStores: ownStoresNow.size,
        totalCategoryStores,
        numericDistributionPct,
      };
    }

    // Previous period for category growth & share shift bps
    let totalRevPrev = 0;
    let ownRevPrev = 0;
    const companiesPrev = new Set<string>();
    const storesPrev = new Set<string>();
    for (const r of catRecsPrev) {
      const ck = canonicalCompanyKey(r.companyName, r.brand);
      const isOwn = isOwnedWithBrandFilter(r);
      const bucketKey = isOwn ? ownCompanyCanonicalKey || ck : ck;
      if (bucketKey) companiesPrev.add(bucketKey);
      if (r.retailerUid) storesPrev.add(r.retailerUid);
      totalRevPrev += r.revenue;
      if (isOwn) ownRevPrev += r.revenue;
    }

    const ownValueSharePct = r2((ownRevNow / totalRevNow) * 100);
    const ownVolumeSharePct = totalUnitsNow > 0 ? r2((ownUnitsNow / totalUnitsNow) * 100) : 0;
    const restOfMarketRevenue = r2(Math.max(0, totalRevNow - ownRevNow));
    const restOfMarketSharePct = r2(Math.max(0, 100 - ownValueSharePct));

    const prevCanShare =
      totalRevPrev > 0 &&
      companiesPrev.size >= K_ANONYMITY_MIN_COMPANIES &&
      storesPrev.size >= K_ANONYMITY_MIN_STORES;
    const prevValueSharePct = prevCanShare ? (ownRevPrev / totalRevPrev) * 100 : null;
    const shareChangeBps =
      prevValueSharePct !== null ? Math.round((ownValueSharePct - prevValueSharePct) * 100) : null;

    let ownStoresCatRev = 0;
    for (const uid of ownStoresNow) {
      ownStoresCatRev += storeCatRevNow.get(uid) ?? 0;
    }
    const weightedDistributionAcvPct = r2((ownStoresCatRev / totalRevNow) * 100);

    const ownAvgPrice = ownUnitsNow > 0 ? ownRevNow / ownUnitsNow : 0;
    const catAvgPrice = totalUnitsNow > 0 ? totalRevNow / totalUnitsNow : 0;
    const categoryPriceIndex =
      ownAvgPrice > 0 && catAvgPrice > 0 ? r2((ownAvgPrice / catAvgPrice) * 100) : 0;

    const { rank, total } = computeRank(ownCompanyCanonicalKey, companyRevNow);

    return {
      category: cat,
      benchmarkAvailable: true,
      ownRevenue: r2(ownRevNow),
      ownUnits: r2(ownUnitsNow),
      ownSellingStores: ownStoresNow.size,
      totalCategoryStores,
      numericDistributionPct,
      categoryTotalRevenue: r2(totalRevNow),
      categoryTotalUnits: r2(totalUnitsNow),
      ownValueSharePct,
      ownVolumeSharePct,
      restOfMarketRevenue,
      restOfMarketSharePct,
      ownCategoryRank: rank,
      totalCompaniesInCategory: total,
      weightedDistributionAcvPct,
      categoryPriceIndex,
      categoryGrowthPct: prevCanShare ? growthPct(totalRevNow, totalRevPrev) : null,
      shareChangeBps,
    };
  });

  // Overall anonymized k-checked benchmark across selected own categories
  const overallCompanies = new Set<string>();
  const overallStores = new Set<string>();
  const overallCompanyRev = new Map<string, number>();
  const overallStoreCatRev = new Map<string, number>();
  let totalAllCatRev = 0;
  let totalAllCatUnits = 0;

  for (const r of currentCatRecs) {
    const ck = canonicalCompanyKey(r.companyName, r.brand);
    const isOwn = isOwnedWithBrandFilter(r);
    const bucketKey = isOwn ? ownCompanyCanonicalKey || ck : ck;
    if (bucketKey) {
      overallCompanies.add(bucketKey);
      overallCompanyRev.set(bucketKey, (overallCompanyRev.get(bucketKey) ?? 0) + r.revenue);
    }
    if (r.retailerUid) {
      overallStores.add(r.retailerUid);
      overallStoreCatRev.set(r.retailerUid, (overallStoreCatRev.get(r.retailerUid) ?? 0) + r.revenue);
    }
    totalAllCatRev += r.revenue;
    totalAllCatUnits += r.unitsSold;
  }

  const overallBenchmarkAvailable =
    overallCompanies.size >= K_ANONYMITY_MIN_COMPANIES &&
    overallStores.size >= K_ANONYMITY_MIN_STORES &&
    totalAllCatRev > 0;

  let ownStoresAllCatRev = 0;
  for (const uid of ownStoreSet) {
    ownStoresAllCatRev += overallStoreCatRev.get(uid) ?? 0;
  }

  const overallRank = overallBenchmarkAvailable
    ? computeRank(ownCompanyCanonicalKey, overallCompanyRev)
    : { rank: undefined, total: overallCompanies.size };

  // Geographic Drilldowns (State, City, Pincode) — each independently gated by k-anonymity
  const buildGeoRows = (level: 'state' | 'city' | 'pincode'): GeoBreakdownRow[] => {
    const groups = new Map<
      string,
      { state: string; city: string; district: string; locality: string; pincode: string; recs: MarketSalesDailyRecord[] }
    >();
    for (const r of currentCatRecs) {
      const cityLabel = r.district || r.city || 'Unknown';
      const key =
        level === 'state'
          ? r.state || 'Unknown'
          : level === 'city'
            ? `${r.state || 'Unknown'}||${cityLabel}`
            : `${r.state || 'Unknown'}||${r.pincode || 'Unknown'}`;
      const g = groups.get(key) ?? {
        state: r.state || 'Unknown',
        city: level === 'state' ? '' : cityLabel,
        district: level === 'state' ? '' : r.district || r.city || '',
        locality: level === 'pincode' ? r.locality || '' : '',
        pincode: level === 'pincode' ? r.pincode || 'Unknown' : '',
        recs: [],
      };
      if (!g.locality && level === 'pincode' && r.locality) g.locality = r.locality;
      if (!g.district && level !== 'state' && r.district) g.district = r.district;
      g.recs.push(r);
      groups.set(key, g);
    }

    return Array.from(groups.entries())
      .map(([key, g]) => {
        let gOwnRev = 0;
        let gOwnUnits = 0;
        const gOwnStores = new Set<string>();
        for (const r of g.recs) {
          if (isOwnedWithBrandFilter(r)) {
            gOwnRev += r.revenue;
            gOwnUnits += r.unitsSold;
            if (r.retailerUid) gOwnStores.add(r.retailerUid);
          }
        }
        const share = evaluateGeoGroupShare(g.recs, isOwnedWithBrandFilter);
        return {
          key,
          level,
          state: g.state,
          city: g.city,
          ...(g.district ? { district: g.district } : {}),
          ...(g.locality ? { locality: g.locality } : {}),
          pincode: g.pincode,
          ownRevenue: r2(gOwnRev),
          ownUnits: r2(gOwnUnits),
          activeRetailers: gOwnStores.size,
          velocityPerStore: gOwnStores.size > 0 ? r2(gOwnRev / gOwnStores.size) : 0,
          benchmarkAvailable: share.benchmarkAvailable,
          ...(share.benchmarkAvailable ? { categoryValueSharePct: share.ownSharePct } : {}),
        };
      })
      .filter((row) => row.ownRevenue > 0 || row.benchmarkAvailable)
      .sort((a, b) => b.ownRevenue - a.ownRevenue);
  };

  // Daily Trend (own sales + anonymized category total ONLY when overallBenchmarkAvailable)
  const dailyMap = new Map<string, { ownRev: number; ownUnits: number; catRev: number; catUnits: number }>();
  for (const r of currentCatRecs) {
    const entry = dailyMap.get(r.dateKey) ?? { ownRev: 0, ownUnits: 0, catRev: 0, catUnits: 0 };
    entry.catRev += r.revenue;
    entry.catUnits += r.unitsSold;
    if (isOwnedWithBrandFilter(r)) {
      entry.ownRev += r.revenue;
      entry.ownUnits += r.unitsSold;
    }
    dailyMap.set(r.dateKey, entry);
  }

  const dailyTrend: DailyTrendPoint[] = Array.from(dailyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateKey, d]) => ({
      dateKey,
      ownRevenue: r2(d.ownRev),
      ownUnits: r2(d.ownUnits),
      ...(overallBenchmarkAvailable
        ? { categoryRevenue: r2(d.catRev), categoryUnits: r2(d.catUnits) }
        : {}),
    }));

  // White-Space Distribution Opportunities (ZERO competitor brand/revenue exposure!)
  const storeCategoryAgg = new Map<
    string,
    {
      retailerUid: string;
      shopName: string;
      shopCategory: string;
      city: string;
      district: string;
      locality: string;
      state: string;
      pincode: string;
      category: string;
      catUnits: number;
      ownUnits: number;
    }
  >();
  for (const r of currentCatRecs) {
    const key = `${r.retailerUid}||${normalizeMatchToken(r.category)}`;
    const entry = storeCategoryAgg.get(key) ?? {
      retailerUid: r.retailerUid,
      shopName: r.shopName || 'Retail Store',
      shopCategory: r.shopCategory || '',
      city: r.city,
      district: r.district || '',
      locality: r.locality || '',
      state: r.state,
      pincode: r.pincode,
      category: r.category,
      catUnits: 0,
      ownUnits: 0,
    };
    entry.catUnits += r.unitsSold;
    if (isOwnedWithBrandFilter(r)) entry.ownUnits += r.unitsSold;
    if (!entry.district && r.district) entry.district = r.district;
    if (!entry.locality && r.locality) entry.locality = r.locality;
    storeCategoryAgg.set(key, entry);
  }

  const missingCandidates = Array.from(storeCategoryAgg.values()).filter(
    (s) => s.catUnits > 0 && s.ownUnits === 0,
  );
  const unitThresholds = missingCandidates.map((s) => s.catUnits).sort((a, b) => a - b);
  const p33 = unitThresholds[Math.floor(unitThresholds.length * 0.33)] ?? 0;
  const p66 = unitThresholds[Math.floor(unitThresholds.length * 0.66)] ?? 0;

  const whiteSpaceStores: WhiteSpaceStoreRow[] = missingCandidates
    .sort((a, b) => b.catUnits - a.catUnits)
    .map((s) => {
      const storeTier: 'High-Volume' | 'Medium-Volume' | 'Emerging' =
        unitThresholds.length >= 3 && s.catUnits >= p66
          ? 'High-Volume'
          : unitThresholds.length >= 3 && s.catUnits >= p33
            ? 'Medium-Volume'
            : s.catUnits >= 20
              ? 'High-Volume'
              : s.catUnits >= 5
                ? 'Medium-Volume'
                : 'Emerging';
      return {
        shopName: s.shopName,
        shopCategory: s.shopCategory,
        city: s.city,
        ...(s.district ? { district: s.district } : {}),
        ...(s.locality ? { locality: s.locality } : {}),
        state: s.state,
        pincode: s.pincode,
        category: s.category,
        storeTier,
      };
    });

  const citiesByState: Record<string, string[]> = {};
  for (const [st, cSet] of citiesByStateMap.entries()) {
    citiesByState[st] = Array.from(cSet).sort((a, b) => a.localeCompare(b));
  }

  return {
    scope: {
      assignedCompanyName,
      assignedBrands,
      approvedKeywords,
      excludedKeywords,
      dateRange: filters.dateRange,
      startDate,
      endDate,
      prevStartDate,
      prevEndDate,
      geoLevel: filters.geoLevel,
      states: cleanStates,
      cities: cleanCities,
      pincodes: cleanPincodes,
      brandFilter,
      categoryFilter,
      approvedKeywordFilter,
    },
    dataSourceNote: options?.dataSourceNote || 'Aggregated from live QuickBill POS telemetry.',
    availableGeo: {
      states: Array.from(availableStateSet).sort((a, b) => a.localeCompare(b)),
      citiesByState,
      activePincodes: Array.from(activePincodeSet).sort(),
    },
    availableCategories,
    summary: {
      ownRevenue: r2(ownRevenue),
      ownRevenueGrowthPct: growthPct(ownRevenue, prevOwnRevenue),
      ownUnits: r2(ownUnits),
      ownUnitsGrowthPct: growthPct(ownUnits, prevOwnUnits),
      ownBills,
      activeSellingStores,
      totalCategoryStores: overallStores.size,
      velocityRevenuePerStore: activeSellingStores > 0 ? r2(ownRevenue / activeSellingStores) : 0,
      velocityUnitsPerStore: activeSellingStores > 0 ? r2(ownUnits / activeSellingStores) : 0,
      avgSellingPrice,
      avgMrp,
      priceRealizationPct,
      avgDiscountPct,
      overallBenchmarkAvailable,
      ...(!overallBenchmarkAvailable ? { overallSuppressionReason: SUPPRESSION_MESSAGE } : {}),
      ...(overallBenchmarkAvailable
        ? {
            overallValueSharePct: r2((ownRevenue / totalAllCatRev) * 100),
            overallVolumeSharePct:
              totalAllCatUnits > 0 ? r2((ownUnits / totalAllCatUnits) * 100) : 0,
            overallCategoryRank: overallRank.rank,
            overallCompaniesCount: overallRank.total,
            overallWeightedAcvPct: r2((ownStoresAllCatRev / totalAllCatRev) * 100),
          }
        : {}),
      overallNumericDistributionPct:
        overallStores.size > 0 ? r2((activeSellingStores / overallStores.size) * 100) : 0,
      whiteSpaceCount: whiteSpaceStores.length,
    },
    categoryBenchmarks,
    brandLeaderboard,
    skuLeaderboard,
    retailerBreakdown,
    geoBreakdown: {
      states: buildGeoRows('state'),
      cities: buildGeoRows('city'),
      pincodes: buildGeoRows('pincode'),
    },
    dailyTrend,
    whiteSpaceStores,
  };
}

/**
 * Formats safe CSV export containing ONLY own-brand metrics and k-checked anonymized category shares.
 */
export function buildSafeIntelligenceCsv(data: MarketIntelligenceResponse): string {
  const esc = (val: unknown): string => {
    const str = String(val ?? '');
    if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
    return str;
  };

  const lines: string[] = [];
  lines.push('Section,Name,Category,Locality,District/City,State,Pincode,Own Revenue INR,Own Units,Active SKUs,Price vs MRP %,Extra');

  for (const row of data.brandLeaderboard) {
    lines.push(
      ['Own Brand', row.brand, '', '', '', '', '', row.revenue, row.units, '', row.priceRealizationPct, `Stores:${row.storeReach}`]
        .map(esc)
        .join(','),
    );
  }
  for (const row of data.skuLeaderboard) {
    lines.push(
      ['Own SKU', `${row.productName} (${row.unit})`, row.category, '', '', '', '', row.revenue, row.units, '', row.priceRealizationPct, `Barcode:${row.barcode}`]
        .map(esc)
        .join(','),
    );
  }
  for (const row of data.retailerBreakdown) {
    lines.push(
      ['Retailer (Own Brands)', row.shopName, '', row.locality || '', row.district || row.city, row.state, row.pincode, row.ownRevenue, row.ownUnitsSold, row.ownSkusCarried, row.avgPriceVsMrpPct, `TopBrand:${row.topOwnBrand}`]
        .map(esc)
        .join(','),
    );
  }
  for (const b of data.categoryBenchmarks) {
    const extra = b.benchmarkAvailable
      ? `ValueShare:${b.ownValueSharePct}%|RestOfMarket:${b.restOfMarketSharePct}%|Rank:${b.ownCategoryRank}/${b.totalCompaniesInCategory}|ACV:${b.weightedDistributionAcvPct}%`
      : 'Benchmark suppressed (k-anonymity)';
    lines.push(
      ['Category Benchmark', b.category, b.category, '', '', '', '', b.ownRevenue, b.ownUnits, '', '', extra]
        .map(esc)
        .join(','),
    );
  }
  for (const ws of data.whiteSpaceStores) {
    lines.push(
      ['White-Space Opportunity', ws.shopName, ws.category, ws.locality || '', ws.district || ws.city, ws.state, ws.pincode, '', '', '', '', `Tier:${ws.storeTier}`]
        .map(esc)
        .join(','),
    );
  }
  return lines.join('\n');
}

/**
 * Computes privacy-safe official District Pincode Coverage for selected districts.
 * Exposes ONLY a boolean `hasCategoryStores` flag per uncovered pincode (zero competitor brands/revenue).
 */
export function computeDistrictCoverage(
  officialPincodes: Array<{ pincode: string; locality: string; district: string; state: string }>,
  allRecords: MarketSalesDailyRecord[],
  profile: ManufacturerScopeProfile,
  window: { startDate: string; endDate: string; categoryFilter?: string },
): DistrictCoverageResult {
  const uniqueMap = new Map<string, { pincode: string; locality: string; district: string; state: string }>();
  for (const p of officialPincodes) {
    const pin = normalizePincode(p.pincode);
    if (pin && !uniqueMap.has(pin)) {
      uniqueMap.set(pin, { ...p, pincode: pin });
    }
  }

  const activeOwnPins = new Set<string>();
  const activeCatPins = new Set<string>();
  const catFilterNorm = window.categoryFilter ? normalizeMatchToken(window.categoryFilter) : '';

  for (const r of allRecords) {
    if (r.dateKey < window.startDate || r.dateKey > window.endDate) continue;
    const pin = normalizePincode(r.pincode);
    if (!pin || !uniqueMap.has(pin)) continue;
    if (r.unitsSold <= 0) continue;
    if (catFilterNorm && normalizeMatchToken(r.category) !== catFilterNorm) continue;

    activeCatPins.add(pin);
    const isOwn = matchesApprovedKeywords(
      {
        name: r.productName,
        productName: r.productName,
        companyName: r.companyName,
        brand: r.brand,
        variantLabel: r.variantLabel,
        attributes: r.attributes,
      },
      profile,
    ).matched;
    if (isOwn) activeOwnPins.add(pin);
  }

  const uncoveredPincodes: UncoveredPincodeRow[] = [];
  for (const entry of uniqueMap.values()) {
    if (activeOwnPins.has(entry.pincode)) continue;
    uncoveredPincodes.push({
      pincode: entry.pincode,
      locality: entry.locality || entry.district,
      district: entry.district,
      state: entry.state,
      hasCategoryStores: activeCatPins.has(entry.pincode),
    });
  }

  // Prioritize pincodes with active category demand at the top
  uncoveredPincodes.sort((a, b) => {
    if (a.hasCategoryStores !== b.hasCategoryStores) return a.hasCategoryStores ? -1 : 1;
    return a.pincode.localeCompare(b.pincode);
  });

  const totalOfficialPincodes = uniqueMap.size;
  const activeSellingPincodes = activeOwnPins.size;
  const uncoveredPincodesCount = uncoveredPincodes.length;
  const pincodeCoveragePct =
    totalOfficialPincodes > 0 ? r2((activeSellingPincodes / totalOfficialPincodes) * 100) : 0;

  return {
    totalOfficialPincodes,
    activeSellingPincodes,
    uncoveredPincodesCount,
    pincodeCoveragePct,
    uncoveredPincodes,
  };
}

export interface RetailerSkuDrilldownRow {
  barcode: string;
  productName: string;
  brand: string;
  unit: string;
  category: string;
  unitsSold: number;
  revenue: number;
  avgSellingPrice: number;
  mrp: number;
  priceRealizationPct: number;
  lastSaleDate: string;
  matchedKeyword: string;
}

/**
 * Returns own approved-keyword SKU-by-SKU breakdown for a single retailer or pincode slice.
 * Never exposes competitor products or unrelated retailer records.
 */
export function computeOwnSkuDrilldown(
  allRecords: MarketSalesDailyRecord[],
  profile: ManufacturerScopeProfile,
  options: {
    startDate: string;
    endDate: string;
    retailerUid?: string;
    pincode?: string;
    state?: string;
    city?: string;
  },
): RetailerSkuDrilldownRow[] {
  const agg = new Map<
    string,
    {
      barcode: string;
      productName: string;
      brand: string;
      unit: string;
      category: string;
      unitsSold: number;
      revenue: number;
      mrpValue: number;
      lastSaleDate: string;
      matchedKeyword: string;
    }
  >();

  const targetPin = options.pincode ? normalizePincode(options.pincode) : '';
  const targetState = options.state ? options.state.trim().toLowerCase() : '';
  const targetCity = options.city ? options.city.trim().toLowerCase() : '';

  for (const r of allRecords) {
    const recDateKey = normalizeDateKey(r.dateKey);
    if (!recDateKey || recDateKey < options.startDate || recDateKey > options.endDate) continue;
    if (options.retailerUid && r.retailerUid !== options.retailerUid) continue;
    if (targetPin && normalizePincode(r.pincode) !== targetPin) continue;
    if (targetState && resolveRetailerState(r.state, r.pincode).toLowerCase() !== targetState) continue;
    if (targetCity && String(r.city ?? '').trim().toLowerCase() !== targetCity) continue;

    const match = matchesApprovedKeywords(
      {
        name: r.productName,
        productName: r.productName,
        companyName: r.companyName,
        brand: r.brand,
        variantLabel: r.variantLabel,
        attributes: r.attributes,
      },
      profile,
    );
    if (!match.matched) continue;

    const prev = agg.get(r.barcode) ?? {
      barcode: r.barcode,
      productName: r.productName,
      brand: r.brand,
      unit: r.unit,
      category: r.category,
      unitsSold: 0,
      revenue: 0,
      mrpValue: 0,
      lastSaleDate: recDateKey,
      matchedKeyword: match.matchedKeyword ?? '',
    };
    prev.unitsSold += Math.max(0, Number(r.unitsSold) || 0);
    prev.revenue += Math.max(0, Number(r.revenue) || 0);
    prev.mrpValue +=
      r.mrpValue > 0 ? r.mrpValue : Math.max(0, Number(r.mrp) || 0) * Math.max(0, Number(r.unitsSold) || 0);
    if (safeTimestampToMillis(recDateKey) > safeTimestampToMillis(prev.lastSaleDate)) {
      prev.lastSaleDate = recDateKey;
    }
    agg.set(r.barcode, prev);
  }

  return Array.from(agg.values())
    .map((x) => ({
      barcode: x.barcode,
      productName: x.productName,
      brand: x.brand,
      unit: x.unit,
      category: x.category,
      unitsSold: r2(x.unitsSold),
      revenue: r2(x.revenue),
      avgSellingPrice: x.unitsSold > 0 ? r2(x.revenue / x.unitsSold) : 0,
      mrp: x.unitsSold > 0 ? r2(x.mrpValue / x.unitsSold) : 0,
      priceRealizationPct: x.mrpValue > 0 ? r2((x.revenue / x.mrpValue) * 100) : 0,
      lastSaleDate: x.lastSaleDate,
      matchedKeyword: x.matchedKeyword,
    }))
    .sort((a, b) => b.revenue - a.revenue);
}
