import { safeTimestampToIso, safeTimestampToMillis } from './timestamp.ts';

export type PricingStatus = 'below_mrp' | 'at_mrp' | 'above_mrp';
export type PricingFilterStatus = 'all' | PricingStatus;

export interface PricingObservationInput {
  retailerUid: string;
  shopName: string;
  shopCategory: string;
  state: string;
  city: string;
  area: string;
  pincode: string;
  barcode: string;
  productName: string;
  brand: string;
  companyName: string;
  category: string;
  unit: string;
  mrp: number;
  listedSellingPrice: number | null;
  stockQty: number | null;
  unitsSold: number;
  revenue: number;
  avgBilledPrice: number | null;
  minBilledPrice: number | null;
  maxBilledPrice: number | null;
  lastUpdatedMs: number;
  matchedKeyword?: string;
}

export interface StoreSkuPricingRow {
  key: string;
  retailerUid: string;
  shopName: string;
  shopCategory: string;
  state: string;
  city: string;
  area: string;
  pincode: string;
  barcode: string;
  productName: string;
  brand: string;
  companyName: string;
  category: string;
  unit: string;
  mrp: number;
  listedSellingPrice: number | null;
  avgBilledPrice: number | null;
  minBilledPrice: number | null;
  maxBilledPrice: number | null;
  effectiveSellingPrice: number;
  priceDiffRs: number;
  priceDiffPct: number;
  priceRealizationPct: number;
  billedLeakageRs: number;
  shelfExposureRs: number;
  totalPriceLeakageRs: number;
  stockQty: number | null;
  unitsSold: number;
  revenue: number;
  pricingStatus: PricingStatus;
  lastUpdatedMs: number;
  updatedAt: string | null;
  matchedKeyword?: string;
}

export interface SkuPricingSummaryRow {
  barcode: string;
  productName: string;
  brand: string;
  category: string;
  unit: string;
  mrp: number;
  storeCount: number;
  storesBelowMrp: number;
  storesAtMrp: number;
  storesAboveMrp: number;
  avgListedPrice: number | null;
  minListedPrice: number | null;
  maxListedPrice: number | null;
  avgBilledPrice: number | null;
  minBilledPrice: number | null;
  maxBilledPrice: number | null;
  effectiveAvgPrice: number;
  avgDiffRs: number;
  avgDiffPct: number;
  priceRealizationPct: number;
  totalUnitsSold: number;
  totalRevenue: number;
  totalPriceLeakageRs: number;
  dominantStatus: PricingStatus;
}

export interface GeoPricingSummaryRow {
  key: string;
  state: string;
  city: string;
  area: string;
  pincode: string;
  storeCount: number;
  skuCount: number;
  avgPriceRealizationPct: number;
  avgDiscountPct: number;
  belowMrpCount: number;
  atMrpCount: number;
  aboveMrpCount: number;
  totalUnitsSold: number;
  totalRevenue: number;
  totalPriceLeakageRs: number;
}

export interface PricingComplianceKpis {
  avgPriceRealizationPct: number;
  avgDiscountPct: number;
  totalPriceLeakageRs: number;
  billedLeakageRs: number;
  shelfExposureRs: number;
  leakageBasis: 'billed_sales' | 'listed_shelf';
  storeSkuBelowMrpCount: number;
  storeSkuAtMrpCount: number;
  storeSkuAboveMrpCount: number;
  storesDiscountingCount: number;
  storesOverchargingCount: number;
  totalTrackedPairs: number;
}

export interface PricingComplianceResponse {
  generatedAt: string;
  pricingStatusFilter: PricingFilterStatus;
  kpis: PricingComplianceKpis;
  skuPricing: SkuPricingSummaryRow[];
  storeSkuPricing: StoreSkuPricingRow[];
  geoPricing: GeoPricingSummaryRow[];
}

function round1(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function classifyPricingStatus(effectiveSellingPrice: number, mrp: number): PricingStatus {
  if (!Number.isFinite(mrp) || mrp <= 0 || !Number.isFinite(effectiveSellingPrice)) {
    return 'at_mrp';
  }
  const tolerance = Math.max(0.01, mrp * 0.005);
  if (effectiveSellingPrice < mrp - tolerance) return 'below_mrp';
  if (effectiveSellingPrice > mrp + tolerance) return 'above_mrp';
  return 'at_mrp';
}

export function computePricingCompliance(
  observations: PricingObservationInput[],
  pricingStatusFilter: PricingFilterStatus = 'all',
): PricingComplianceResponse {
  const storeSkuAll: StoreSkuPricingRow[] = [];

  for (const obs of observations) {
    const mrp = Number.isFinite(obs.mrp) ? round2(Math.max(0, obs.mrp)) : 0;
    const listed =
      obs.listedSellingPrice !== null &&
      obs.listedSellingPrice !== undefined &&
      Number.isFinite(obs.listedSellingPrice) &&
      obs.listedSellingPrice >= 0
        ? round2(obs.listedSellingPrice)
        : null;
    const unitsSold = Number.isFinite(obs.unitsSold) ? round2(Math.max(0, obs.unitsSold)) : 0;
    const revenue = Number.isFinite(obs.revenue) ? round2(Math.max(0, obs.revenue)) : 0;
    const avgBilled =
      unitsSold > 0 && revenue >= 0
        ? round2(revenue / unitsSold)
        : obs.avgBilledPrice !== null &&
            obs.avgBilledPrice !== undefined &&
            Number.isFinite(obs.avgBilledPrice) &&
            obs.avgBilledPrice > 0
          ? round2(obs.avgBilledPrice)
          : null;

    const effectiveSellingPrice =
      avgBilled !== null && avgBilled > 0
        ? avgBilled
        : listed !== null && listed > 0
          ? listed
          : mrp;

    if (mrp <= 0 && effectiveSellingPrice <= 0) continue;

    const status = classifyPricingStatus(effectiveSellingPrice, mrp);
    if (pricingStatusFilter !== 'all' && status !== pricingStatusFilter) continue;

    const priceDiffRs = round2(effectiveSellingPrice - mrp);
    const priceDiffPct = mrp > 0 ? round1(((effectiveSellingPrice - mrp) / mrp) * 100) : 0;
    const priceRealizationPct = mrp > 0 ? round1((effectiveSellingPrice / mrp) * 100) : 100;

    const billedLeakageRs =
      unitsSold > 0 && mrp > 0 ? round2(Math.max(0, mrp * unitsSold - revenue)) : 0;
    const stockUnits =
      obs.stockQty !== null && obs.stockQty !== undefined && Number.isFinite(obs.stockQty)
        ? round2(Math.max(0, obs.stockQty))
        : null;
    const shelfBasisQty = stockUnits !== null && stockUnits > 0 ? stockUnits : 1;
    const shelfExposureRs =
      mrp > effectiveSellingPrice ? round2((mrp - effectiveSellingPrice) * shelfBasisQty) : 0;
    const totalPriceLeakageRs = billedLeakageRs > 0 ? billedLeakageRs : shelfExposureRs;

    const cleanState = obs.state.trim() || 'Unassigned State';
    const cleanCity = obs.city.trim() || 'Unassigned District';
    const cleanPin = obs.pincode.trim() || 'No Pincode';
    const cleanArea =
      obs.area.trim() || (cleanPin !== 'No Pincode' ? `${cleanCity} (${cleanPin})` : cleanCity);
    const updatedAtMs = safeTimestampToMillis(obs.lastUpdatedMs);

    storeSkuAll.push({
      key: `${obs.retailerUid}__${obs.barcode}`,
      retailerUid: obs.retailerUid,
      shopName: obs.shopName || 'Retail Store',
      shopCategory: obs.shopCategory || 'Kirana / General',
      state: cleanState,
      city: cleanCity,
      area: cleanArea,
      pincode: cleanPin,
      barcode: obs.barcode,
      productName: obs.productName,
      brand: obs.brand,
      companyName: obs.companyName,
      category: obs.category,
      unit: obs.unit || 'pcs',
      mrp,
      listedSellingPrice: listed,
      avgBilledPrice: avgBilled,
      minBilledPrice:
        obs.minBilledPrice !== null && Number.isFinite(obs.minBilledPrice) && obs.minBilledPrice > 0
          ? round2(obs.minBilledPrice)
          : avgBilled,
      maxBilledPrice:
        obs.maxBilledPrice !== null && Number.isFinite(obs.maxBilledPrice) && obs.maxBilledPrice > 0
          ? round2(obs.maxBilledPrice)
          : avgBilled,
      effectiveSellingPrice,
      priceDiffRs,
      priceDiffPct,
      priceRealizationPct,
      billedLeakageRs,
      shelfExposureRs,
      totalPriceLeakageRs,
      stockQty: stockUnits,
      unitsSold,
      revenue,
      pricingStatus: status,
      lastUpdatedMs: updatedAtMs,
      updatedAt: safeTimestampToIso(updatedAtMs),
      matchedKeyword: obs.matchedKeyword,
    });
  }

  storeSkuAll.sort(
    (a, b) =>
      b.totalPriceLeakageRs - a.totalPriceLeakageRs ||
      Math.abs(b.priceDiffPct) - Math.abs(a.priceDiffPct) ||
      b.revenue - a.revenue ||
      a.shopName.localeCompare(b.shopName),
  );

  // Aggregate SKU Pricing Summary
  const skuAccMap = new Map<
    string,
    {
      barcode: string;
      productName: string;
      brand: string;
      category: string;
      unit: string;
      mrp: number;
      stores: Set<string>;
      storesBelowMrp: number;
      storesAtMrp: number;
      storesAboveMrp: number;
      listedPrices: number[];
      billedWeightedSum: number;
      billedUnits: number;
      billedFallbackPrices: number[];
      minBilled: number | null;
      maxBilled: number | null;
      effectivePrices: number[];
      totalUnitsSold: number;
      totalRevenue: number;
      billedLeakageRs: number;
      shelfExposureRs: number;
    }
  >();

  // Aggregate Geo Pricing Summary (by Pincode + Area)
  const geoAccMap = new Map<
    string,
    {
      key: string;
      state: string;
      city: string;
      area: string;
      pincode: string;
      stores: Set<string>;
      skus: Set<string>;
      realizationSum: number;
      pairCount: number;
      belowMrpCount: number;
      atMrpCount: number;
      aboveMrpCount: number;
      totalUnitsSold: number;
      totalRevenue: number;
      billedLeakageRs: number;
      shelfExposureRs: number;
    }
  >();

  const storesDiscounting = new Set<string>();
  const storesOvercharging = new Set<string>();
  let storeSkuBelowMrpCount = 0;
  let storeSkuAtMrpCount = 0;
  let storeSkuAboveMrpCount = 0;
  let totalBilledLeakageRs = 0;
  let totalShelfExposureRs = 0;
  let realizationSum = 0;
  let discountWeightedRev = 0;
  let discountWeightedMrp = 0;

  for (const row of storeSkuAll) {
    if (row.pricingStatus === 'below_mrp') {
      storeSkuBelowMrpCount += 1;
      storesDiscounting.add(row.retailerUid);
    } else if (row.pricingStatus === 'above_mrp') {
      storeSkuAboveMrpCount += 1;
      storesOvercharging.add(row.retailerUid);
    } else {
      storeSkuAtMrpCount += 1;
    }

    totalBilledLeakageRs += row.billedLeakageRs;
    totalShelfExposureRs += row.shelfExposureRs;
    realizationSum += row.priceRealizationPct;

    if (row.unitsSold > 0 && row.mrp > 0) {
      discountWeightedRev += row.revenue;
      discountWeightedMrp += row.mrp * row.unitsSold;
    }

    // SKU Acc
    let skuAcc = skuAccMap.get(row.barcode);
    if (!skuAcc) {
      skuAcc = {
        barcode: row.barcode,
        productName: row.productName,
        brand: row.brand,
        category: row.category,
        unit: row.unit,
        mrp: row.mrp,
        stores: new Set(),
        storesBelowMrp: 0,
        storesAtMrp: 0,
        storesAboveMrp: 0,
        listedPrices: [],
        billedWeightedSum: 0,
        billedUnits: 0,
        billedFallbackPrices: [],
        minBilled: null,
        maxBilled: null,
        effectivePrices: [],
        totalUnitsSold: 0,
        totalRevenue: 0,
        billedLeakageRs: 0,
        shelfExposureRs: 0,
      };
      skuAccMap.set(row.barcode, skuAcc);
    }
    skuAcc.stores.add(row.retailerUid);
    if (row.pricingStatus === 'below_mrp') skuAcc.storesBelowMrp += 1;
    else if (row.pricingStatus === 'above_mrp') skuAcc.storesAboveMrp += 1;
    else skuAcc.storesAtMrp += 1;

    if (row.listedSellingPrice !== null && row.listedSellingPrice > 0) {
      skuAcc.listedPrices.push(row.listedSellingPrice);
    }
    if (row.avgBilledPrice !== null && row.avgBilledPrice > 0) {
      if (row.unitsSold > 0) {
        skuAcc.billedWeightedSum += row.revenue;
        skuAcc.billedUnits += row.unitsSold;
      } else {
        skuAcc.billedFallbackPrices.push(row.avgBilledPrice);
      }
      const lo = row.minBilledPrice ?? row.avgBilledPrice;
      const hi = row.maxBilledPrice ?? row.avgBilledPrice;
      skuAcc.minBilled = skuAcc.minBilled === null ? lo : Math.min(skuAcc.minBilled, lo);
      skuAcc.maxBilled = skuAcc.maxBilled === null ? hi : Math.max(skuAcc.maxBilled, hi);
    }
    skuAcc.effectivePrices.push(row.effectiveSellingPrice);
    skuAcc.totalUnitsSold += row.unitsSold;
    skuAcc.totalRevenue += row.revenue;
    skuAcc.billedLeakageRs += row.billedLeakageRs;
    skuAcc.shelfExposureRs += row.shelfExposureRs;

    // Geo Acc (by pincode + area)
    const gKey = `${row.pincode}::${row.area.toLowerCase()}`;
    let geoAcc = geoAccMap.get(gKey);
    if (!geoAcc) {
      geoAcc = {
        key: gKey,
        state: row.state,
        city: row.city,
        area: row.area,
        pincode: row.pincode,
        stores: new Set(),
        skus: new Set(),
        realizationSum: 0,
        pairCount: 0,
        belowMrpCount: 0,
        atMrpCount: 0,
        aboveMrpCount: 0,
        totalUnitsSold: 0,
        totalRevenue: 0,
        billedLeakageRs: 0,
        shelfExposureRs: 0,
      };
      geoAccMap.set(gKey, geoAcc);
    }
    geoAcc.stores.add(row.retailerUid);
    geoAcc.skus.add(row.barcode);
    geoAcc.realizationSum += row.priceRealizationPct;
    geoAcc.pairCount += 1;
    if (row.pricingStatus === 'below_mrp') geoAcc.belowMrpCount += 1;
    else if (row.pricingStatus === 'above_mrp') geoAcc.aboveMrpCount += 1;
    else geoAcc.atMrpCount += 1;
    geoAcc.totalUnitsSold += row.unitsSold;
    geoAcc.totalRevenue += row.revenue;
    geoAcc.billedLeakageRs += row.billedLeakageRs;
    geoAcc.shelfExposureRs += row.shelfExposureRs;
  }

  const skuPricing: SkuPricingSummaryRow[] = Array.from(skuAccMap.values())
    .map((s) => {
      const avgListedPrice =
        s.listedPrices.length > 0
          ? round2(s.listedPrices.reduce((a, b) => a + b, 0) / s.listedPrices.length)
          : null;
      const avgBilledPrice =
        s.billedUnits > 0
          ? round2(s.billedWeightedSum / s.billedUnits)
          : s.billedFallbackPrices.length > 0
            ? round2(s.billedFallbackPrices.reduce((a, b) => a + b, 0) / s.billedFallbackPrices.length)
            : null;
      const effectiveAvgPrice =
        avgBilledPrice ??
        avgListedPrice ??
        (s.effectivePrices.length > 0
          ? round2(s.effectivePrices.reduce((a, b) => a + b, 0) / s.effectivePrices.length)
          : s.mrp);
      const avgDiffRs = round2(effectiveAvgPrice - s.mrp);
      const avgDiffPct = s.mrp > 0 ? round1(((effectiveAvgPrice - s.mrp) / s.mrp) * 100) : 0;
      const priceRealizationPct = s.mrp > 0 ? round1((effectiveAvgPrice / s.mrp) * 100) : 100;
      return {
        barcode: s.barcode,
        productName: s.productName,
        brand: s.brand,
        category: s.category,
        unit: s.unit,
        mrp: s.mrp,
        storeCount: s.stores.size,
        storesBelowMrp: s.storesBelowMrp,
        storesAtMrp: s.storesAtMrp,
        storesAboveMrp: s.storesAboveMrp,
        avgListedPrice,
        minListedPrice: s.listedPrices.length > 0 ? round2(Math.min(...s.listedPrices)) : null,
        maxListedPrice: s.listedPrices.length > 0 ? round2(Math.max(...s.listedPrices)) : null,
        avgBilledPrice,
        minBilledPrice: s.minBilled,
        maxBilledPrice: s.maxBilled,
        effectiveAvgPrice,
        avgDiffRs,
        avgDiffPct,
        priceRealizationPct,
        totalUnitsSold: round2(s.totalUnitsSold),
        totalRevenue: round2(s.totalRevenue),
        totalPriceLeakageRs: round2(s.billedLeakageRs > 0 ? s.billedLeakageRs : s.shelfExposureRs),
        dominantStatus: classifyPricingStatus(effectiveAvgPrice, s.mrp),
      };
    })
    .sort(
      (a, b) =>
        b.totalPriceLeakageRs - a.totalPriceLeakageRs ||
        Math.abs(b.avgDiffPct) - Math.abs(a.avgDiffPct) ||
        b.totalRevenue - a.totalRevenue,
    );

  const geoPricing: GeoPricingSummaryRow[] = Array.from(geoAccMap.values())
    .map((g) => {
      const avgReal = g.pairCount > 0 ? round1(g.realizationSum / g.pairCount) : 100;
      return {
        key: g.key,
        state: g.state,
        city: g.city,
        area: g.area,
        pincode: g.pincode,
        storeCount: g.stores.size,
        skuCount: g.skus.size,
        avgPriceRealizationPct: avgReal,
        avgDiscountPct: round1(100 - avgReal),
        belowMrpCount: g.belowMrpCount,
        atMrpCount: g.atMrpCount,
        aboveMrpCount: g.aboveMrpCount,
        totalUnitsSold: round2(g.totalUnitsSold),
        totalRevenue: round2(g.totalRevenue),
        totalPriceLeakageRs: round2(g.billedLeakageRs > 0 ? g.billedLeakageRs : g.shelfExposureRs),
      };
    })
    .sort(
      (a, b) =>
        b.totalPriceLeakageRs - a.totalPriceLeakageRs ||
        b.belowMrpCount - a.belowMrpCount ||
        b.totalRevenue - a.totalRevenue,
    );

  const totalPairs = storeSkuAll.length;
  const avgPriceRealizationPct =
    discountWeightedMrp > 0
      ? round1((discountWeightedRev / discountWeightedMrp) * 100)
      : totalPairs > 0
        ? round1(realizationSum / totalPairs)
        : 100;

  const leakageBasis: 'billed_sales' | 'listed_shelf' =
    totalBilledLeakageRs > 0 ? 'billed_sales' : 'listed_shelf';

  return {
    generatedAt: safeTimestampToIso(Date.now()) || new Date().toISOString(),
    pricingStatusFilter,
    kpis: {
      avgPriceRealizationPct,
      avgDiscountPct: round1(100 - avgPriceRealizationPct),
      totalPriceLeakageRs: round2(
        totalBilledLeakageRs > 0 ? totalBilledLeakageRs : totalShelfExposureRs,
      ),
      billedLeakageRs: round2(totalBilledLeakageRs),
      shelfExposureRs: round2(totalShelfExposureRs),
      leakageBasis,
      storeSkuBelowMrpCount,
      storeSkuAtMrpCount,
      storeSkuAboveMrpCount,
      storesDiscountingCount: storesDiscounting.size,
      storesOverchargingCount: storesOvercharging.size,
      totalTrackedPairs: totalPairs,
    },
    skuPricing,
    storeSkuPricing: storeSkuAll,
    geoPricing,
  };
}
