export const PEER_MIN_K_ANONYMITY_STORES = 3;

export const FORBIDDEN_PEER_FIELDS = [
  'revenue',
  'unitsSold',
  'sales',
  'billCount',
  'wholesaleCost',
  'profit',
  'avgSellingPrice',
  'retailerBreakdown',
  'storeNames',
  'exactStockUnits',
  'exactMarketSharePct',
] as const;

export interface PackSizeTiers {
  entryLe30: number;
  mid31To150: number;
  premiumGt150: number;
}

export type PresenceLevel = 'Strong' | 'Moderate' | 'Emerging' | 'Limited Data';
export type ShelfAvailabilitySignal =
  | 'High Availability'
  | 'Moderate'
  | 'Frequent Stock-Outs'
  | 'Limited Data';
export type MarketMomentumSignal = 'Accelerating' | 'Steady' | 'Softening' | 'Limited Data';
export type PricePositioningSignal = 'Value-Led' | 'Parity' | 'Premium';

export interface PeerCompanyInsight {
  peerId: string;
  companyName: string;
  brandsList: string[];
  overlappingCategories: string[];
  activeSkuCount: number;
  packSizeTiers: PackSizeTiers;
  mrpMin: number;
  mrpMax: number;
  avgMrp: number;
  mrpIndexVsOwn: number | null;
  pricePositioningSignal: PricePositioningSignal;
  geographicFootprint: {
    presenceLevel: PresenceLevel;
    statesCoveredCount: number;
    districtsCoveredCount: number;
  };
  shelfAvailabilitySignal: ShelfAvailabilitySignal;
  marketMomentumSignal: MarketMomentumSignal;
  densityGatePassed: boolean;
  densityNote?: string;
  strategicGapNote: string;
}

export interface OwnCompanyCatalogBaseline {
  companyName: string;
  activeSkuCount: number;
  brandsList: string[];
  categories: string[];
  packSizeTiers: PackSizeTiers;
  mrpMin: number;
  mrpMax: number;
  avgMrp: number;
}

export interface PeerInsightsResponse {
  generatedAt: string;
  privacyNotice: string;
  kAnonymityMinStores: number;
  ownBaseline: OwnCompanyCatalogBaseline;
  availablePeers: string[];
  peers: PeerCompanyInsight[];
}

export interface PeerCatalogProductInput {
  barcode: string;
  companyName: string;
  brand: string;
  category: string;
  mrp: number;
  unit?: string;
}

/**
 * Internal server-side telemetry rollups for computing ONLY non-sales directional bands.
 * Never serialized or returned directly to the client.
 */
export interface PeerInternalSignalsInput {
  companyKey: string;
  activeStoreCount: number;
  statesCoveredCount: number;
  districtsCoveredCount: number;
  inStockRecordCount: number;
  totalStockRecordCount: number;
  currentPeriodActivityIndex: number; // relative internal count, never exposed
  priorPeriodActivityIndex: number;   // relative internal count, never exposed
  categoryActiveStoresTotal: number;
}

function round1(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function normalizeCompanyKey(name: string): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function computePackSizeTiers(mrps: number[]): PackSizeTiers {
  let entryLe30 = 0;
  let mid31To150 = 0;
  let premiumGt150 = 0;
  for (const raw of mrps) {
    const m = Number.isFinite(raw) ? raw : 0;
    if (m <= 30) entryLe30 += 1;
    else if (m <= 150) mid31To150 += 1;
    else premiumGt150 += 1;
  }
  return { entryLe30, mid31To150, premiumGt150 };
}

export function derivePresenceLevel(
  activeStores: number,
  categoryStoresTotal: number,
  densityGatePassed: boolean,
): PresenceLevel {
  if (!densityGatePassed || activeStores < PEER_MIN_K_ANONYMITY_STORES) return 'Limited Data';
  const denom = Math.max(activeStores, categoryStoresTotal, 1);
  const ratio = activeStores / denom;
  if (ratio >= 0.55) return 'Strong';
  if (ratio >= 0.25) return 'Moderate';
  return 'Emerging';
}

export function deriveShelfAvailabilitySignal(
  inStockCount: number,
  totalStockCount: number,
  densityGatePassed: boolean,
): ShelfAvailabilitySignal {
  if (!densityGatePassed || totalStockCount <= 0) return 'Limited Data';
  const rate = inStockCount / totalStockCount;
  if (rate >= 0.85) return 'High Availability';
  if (rate >= 0.65) return 'Moderate';
  return 'Frequent Stock-Outs';
}

export function deriveMomentumSignal(
  currentActivity: number,
  priorActivity: number,
  densityGatePassed: boolean,
): MarketMomentumSignal {
  if (!densityGatePassed || (currentActivity <= 0 && priorActivity <= 0)) {
    return 'Limited Data';
  }
  if (priorActivity <= 0 && currentActivity > 0) return 'Accelerating';
  const ratio = (currentActivity - priorActivity) / Math.max(priorActivity, 1);
  if (ratio >= 0.1) return 'Accelerating';
  if (ratio <= -0.1) return 'Softening';
  return 'Steady';
}

export function derivePricePositioning(mrpIndexVsOwn: number | null): PricePositioningSignal {
  if (mrpIndexVsOwn === null || !Number.isFinite(mrpIndexVsOwn)) return 'Parity';
  if (mrpIndexVsOwn <= 92) return 'Value-Led';
  if (mrpIndexVsOwn >= 108) return 'Premium';
  return 'Parity';
}

function buildStrategicGapNote(
  companyName: string,
  ownTiers: PackSizeTiers,
  peerTiers: PackSizeTiers,
  priceSignal: PricePositioningSignal,
  availability: ShelfAvailabilitySignal,
  momentum: MarketMomentumSignal,
  densityGatePassed: boolean,
): string {
  const notes: string[] = [];

  if (peerTiers.entryLe30 > ownTiers.entryLe30) {
    notes.push(
      `broader entry-pack coverage (<=Rs.30: ${peerTiers.entryLe30} vs your ${ownTiers.entryLe30})`,
    );
  }
  if (peerTiers.premiumGt150 > ownTiers.premiumGt150) {
    notes.push(
      `more premium-tier SKUs (>Rs.150: ${peerTiers.premiumGt150} vs your ${ownTiers.premiumGt150})`,
    );
  }
  if (priceSignal === 'Value-Led') {
    notes.push('lower average MRP positioning than your portfolio');
  } else if (priceSignal === 'Premium') {
    notes.push('higher average MRP positioning than your portfolio');
  }

  if (densityGatePassed) {
    if (availability === 'Frequent Stock-Outs') {
      notes.push('frequent shelf stock-outs creating potential fill-in demand');
    } else if (momentum === 'Accelerating') {
      notes.push('accelerating directional momentum in selected territory');
    }
  }

  if (notes.length === 0) {
    return `${companyName} shows a broadly comparable catalog assortment and price ladder.`;
  }
  return `${companyName} shows ${notes.slice(0, 2).join(' and ')}.`;
}

export interface ComputePeerInsightsParams {
  ownCompanyName: string;
  ownProducts: PeerCatalogProductInput[];
  allCatalogProducts: PeerCatalogProductInput[];
  internalSignalsByCompanyKey: Map<string, PeerInternalSignalsInput>;
  selectedPeerCompanies?: string[];
  excludeCompanyKeys?: Set<string>;
}

export function computePeerCompanyInsights(
  params: ComputePeerInsightsParams,
): PeerInsightsResponse {
  const ownKey = normalizeCompanyKey(params.ownCompanyName);
  const excluded = new Set<string>(params.excludeCompanyKeys || []);
  if (ownKey) excluded.add(ownKey);

  const ownCategoriesSet = new Set<string>();
  const ownBrandsSet = new Set<string>();
  const ownMrps: number[] = [];
  const ownBarcodeSet = new Set<string>();

  for (const p of params.ownProducts) {
    if (p.barcode) ownBarcodeSet.add(p.barcode);
    const cat = (p.category || '').trim().toLowerCase();
    if (cat) ownCategoriesSet.add(cat);
    if (p.brand) ownBrandsSet.add(p.brand.trim());
    if (Number.isFinite(p.mrp) && p.mrp > 0) ownMrps.push(p.mrp);
  }

  const ownAvgMrp =
    ownMrps.length > 0 ? round2(ownMrps.reduce((a, b) => a + b, 0) / ownMrps.length) : 0;
  const ownTiers = computePackSizeTiers(ownMrps);

  const ownBaseline: OwnCompanyCatalogBaseline = {
    companyName: params.ownCompanyName || 'Your Company',
    activeSkuCount: ownBarcodeSet.size,
    brandsList: Array.from(ownBrandsSet).filter(Boolean).sort((a, b) => a.localeCompare(b)),
    categories: Array.from(
      new Set(params.ownProducts.map((p) => (p.category || '').trim()).filter(Boolean)),
    ).sort((a, b) => a.localeCompare(b)),
    packSizeTiers: ownTiers,
    mrpMin: ownMrps.length > 0 ? round2(Math.min(...ownMrps)) : 0,
    mrpMax: ownMrps.length > 0 ? round2(Math.max(...ownMrps)) : 0,
    avgMrp: ownAvgMrp,
  };

  // Discover dynamic peer companies from catalog products sharing at least one category
  // (or fallback to any non-own company if caller has no categories tagged yet)
  const peerGroups = new Map<
    string,
    {
      displayName: string;
      brands: Set<string>;
      overlappingCategories: Set<string>;
      barcodes: Set<string>;
      mrps: number[];
    }
  >();

  for (const prod of params.allCatalogProducts) {
    if (!prod.barcode || ownBarcodeSet.has(prod.barcode)) continue;
    const rawCompany = (prod.companyName || '').trim();
    const rawBrand = (prod.brand || '').trim();
    const displayName = rawCompany || rawBrand;
    if (!displayName) continue;

    const cKey = normalizeCompanyKey(displayName);
    if (!cKey || excluded.has(cKey)) continue;

    const prodCatRaw = (prod.category || '').trim();
    const prodCatLower = prodCatRaw.toLowerCase();
    const hasOverlap =
      ownCategoriesSet.size === 0 || (prodCatLower && ownCategoriesSet.has(prodCatLower));
    if (!hasOverlap) continue;

    let group = peerGroups.get(cKey);
    if (!group) {
      group = {
        displayName,
        brands: new Set(),
        overlappingCategories: new Set(),
        barcodes: new Set(),
        mrps: [],
      };
      peerGroups.set(cKey, group);
    }
    group.barcodes.add(prod.barcode);
    if (rawBrand) group.brands.add(rawBrand);
    if (prodCatRaw && (ownCategoriesSet.size === 0 || ownCategoriesSet.has(prodCatLower))) {
      group.overlappingCategories.add(prodCatRaw);
    }
    if (Number.isFinite(prod.mrp) && prod.mrp > 0) {
      group.mrps.push(prod.mrp);
    }
  }

  const allPeerEntries = Array.from(peerGroups.entries()).sort(
    (a, b) => b[1].barcodes.size - a[1].barcodes.size || a[1].displayName.localeCompare(b[1].displayName),
  );
  const availablePeers = allPeerEntries.map(([, g]) => g.displayName);

  const selectedFilterSet = new Set(
    (params.selectedPeerCompanies || [])
      .map((s) => normalizeCompanyKey(s))
      .filter(Boolean),
  );

  const peers: PeerCompanyInsight[] = [];
  for (const [cKey, group] of allPeerEntries) {
    if (selectedFilterSet.size > 0 && !selectedFilterSet.has(cKey)) continue;

    const mrpMin = group.mrps.length > 0 ? round2(Math.min(...group.mrps)) : 0;
    const mrpMax = group.mrps.length > 0 ? round2(Math.max(...group.mrps)) : 0;
    const avgMrp =
      group.mrps.length > 0
        ? round2(group.mrps.reduce((a, b) => a + b, 0) / group.mrps.length)
        : 0;
    const mrpIndexVsOwn = ownAvgMrp > 0 && avgMrp > 0 ? round1((avgMrp / ownAvgMrp) * 100) : null;
    const packSizeTiers = computePackSizeTiers(group.mrps);
    const pricePositioningSignal = derivePricePositioning(mrpIndexVsOwn);

    const internal = params.internalSignalsByCompanyKey.get(cKey);
    const densityGatePassed = Boolean(
      internal && internal.activeStoreCount >= PEER_MIN_K_ANONYMITY_STORES,
    );

    const presenceLevel = derivePresenceLevel(
      internal?.activeStoreCount || 0,
      internal?.categoryActiveStoresTotal || 0,
      densityGatePassed,
    );
    const shelfAvailabilitySignal = deriveShelfAvailabilitySignal(
      internal?.inStockRecordCount || 0,
      internal?.totalStockRecordCount || 0,
      densityGatePassed,
    );
    const marketMomentumSignal = deriveMomentumSignal(
      internal?.currentPeriodActivityIndex || 0,
      internal?.priorPeriodActivityIndex || 0,
      densityGatePassed,
    );

    const peerObj: PeerCompanyInsight = {
      peerId: cKey.replace(/\s+/g, '_').slice(0, 64),
      companyName: group.displayName,
      brandsList: Array.from(group.brands).sort((a, b) => a.localeCompare(b)).slice(0, 12),
      overlappingCategories: Array.from(group.overlappingCategories)
        .sort((a, b) => a.localeCompare(b))
        .slice(0, 8),
      activeSkuCount: group.barcodes.size,
      packSizeTiers,
      mrpMin,
      mrpMax,
      avgMrp,
      mrpIndexVsOwn,
      pricePositioningSignal,
      geographicFootprint: {
        presenceLevel,
        statesCoveredCount: densityGatePassed ? internal?.statesCoveredCount || 0 : 0,
        districtsCoveredCount: densityGatePassed ? internal?.districtsCoveredCount || 0 : 0,
      },
      shelfAvailabilitySignal,
      marketMomentumSignal,
      densityGatePassed,
      ...(!densityGatePassed
        ? { densityNote: 'Insufficient store density for territory signal' }
        : {}),
      strategicGapNote: buildStrategicGapNote(
        group.displayName,
        ownTiers,
        packSizeTiers,
        pricePositioningSignal,
        shelfAvailabilitySignal,
        marketMomentumSignal,
        densityGatePassed,
      ),
    };

    peers.push(peerObj);
    if (peers.length >= 25) break;
  }

  return {
    generatedAt: new Date().toISOString(),
    privacyNotice:
      'Directional non-sales competitive intelligence only. Competitor sales revenue, unit sales, bill counts, wholesale costs, exact stock counts, and store-level identities are strictly blocked.',
    kAnonymityMinStores: PEER_MIN_K_ANONYMITY_STORES,
    ownBaseline,
    availablePeers,
    peers,
  };
}

/**
 * Recursively asserts that zero forbidden sales/store fields exist inside any peer payload.
 */
export function findForbiddenPeerFields(value: unknown, path = 'root'): string[] {
  const hits: string[] = [];
  if (!value || typeof value !== 'object') return hits;

  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      hits.push(...findForbiddenPeerFields(item, `${path}[${idx}]`));
    });
    return hits;
  }

  const forbiddenSet = new Set<string>(FORBIDDEN_PEER_FIELDS);
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = `${path}.${k}`;
    if (forbiddenSet.has(k)) {
      hits.push(nextPath);
    }
    hits.push(...findForbiddenPeerFields(v, nextPath));
  }
  return hits;
}
