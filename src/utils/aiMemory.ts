export type AiMemoryEntryType =
  | 'auto_signal'
  | 'generated_insight'
  | 'user_note'
  | 'feedback_correction';

export type AiMemoryConfidence = 'verified_data' | 'user_provided';

export interface AiMemoryEntry {
  id: string;
  type: AiMemoryEntryType;
  title: string;
  summary: string;
  tags: string[];
  geoScope?: string;
  keyword?: string;
  metricsSnapshot?: Record<string, string | number>;
  confidence: AiMemoryConfidence;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string;
  rating?: 'up' | 'down';
  pinned?: boolean;
  dedupKey?: string;
}

export const AI_MEMORY_MAX_ENTRIES = 50;
export const AI_MEMORY_MAX_AUTO_SIGNALS = 15;
export const AI_MEMORY_TOP_K = 8;

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'are',
  'was',
  'were',
  'have',
  'has',
  'our',
  'your',
  'my',
  'about',
  'what',
  'which',
  'show',
  'tell',
  'give',
  'can',
  'could',
  'will',
  'would',
  'how',
  'why',
  'when',
  'where',
  'into',
  'over',
  'than',
  'them',
  'then',
]);

export function sanitizeMemoryText(text: string, maxLen = 400): string {
  const cleaned = String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

export function extractMemoryTokens(text: string): string[] {
  return Array.from(
    new Set(
      String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !STOP_WORDS.has(t)),
    ),
  );
}

export function buildMemoryDedupKey(input: {
  type: AiMemoryEntryType;
  title: string;
  geoScope?: string;
  keyword?: string;
}): string {
  const titleTokens = extractMemoryTokens(input.title).slice(0, 6).join('_');
  const geo = (input.geoScope || 'all').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const kw = (input.keyword || 'all').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  return `${input.type}::${geo}::${kw}::${titleTokens}`.slice(0, 140);
}

export function capMemoryEntries(
  entries: AiMemoryEntry[],
  maxEntries: number = AI_MEMORY_MAX_ENTRIES,
): { kept: AiMemoryEntry[]; evictedIds: string[] } {
  const priority = (e: AiMemoryEntry): number => {
    if (e.pinned) return 4;
    if (e.type === 'user_note') return 3;
    if (e.type === 'feedback_correction') return 3;
    if (e.type === 'generated_insight') return 2;
    return 1;
  };

  const sorted = [...entries].sort((a, b) => {
    const pDiff = priority(b) - priority(a);
    if (pDiff !== 0) return pDiff;
    return Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt);
  });

  const kept = sorted.slice(0, Math.max(1, maxEntries));
  const evictedIds = sorted.slice(Math.max(1, maxEntries)).map((e) => e.id);
  return { kept, evictedIds };
}

export interface MemoryRetrievalContext {
  query: string;
  states?: string[];
  cities?: string[];
  pincodes?: string[];
  approvedKeyword?: string;
  brand?: string;
}

export function retrieveRelevantMemoryEntries(
  entries: AiMemoryEntry[],
  context: MemoryRetrievalContext,
  topK: number = AI_MEMORY_TOP_K,
): AiMemoryEntry[] {
  if (entries.length === 0) return [];

  const qTokens = new Set(extractMemoryTokens(context.query));
  const geoTerms = [
    ...(context.states || []),
    ...(context.cities || []),
    ...(context.pincodes || []),
  ]
    .map((s) => s.toLowerCase().trim())
    .filter(Boolean);
  const kwLower = (context.approvedKeyword || context.brand || '').toLowerCase().trim();
  const nowMs = Date.now();

  const scored = entries.map((entry) => {
    let score = 0;
    const entryText = `${entry.title} ${entry.summary} ${entry.tags.join(' ')} ${entry.geoScope || ''} ${entry.keyword || ''}`.toLowerCase();
    const entryTokens = extractMemoryTokens(entryText);

    for (const t of entryTokens) {
      if (qTokens.has(t)) score += 2.2;
    }

    if (entry.geoScope) {
      const g = entry.geoScope.toLowerCase();
      if (geoTerms.some((term) => g.includes(term) || term.includes(g))) {
        score += 3.5;
      }
    }

    if (kwLower && (entry.keyword || '').toLowerCase().includes(kwLower)) {
      score += 3;
    }

    if (entry.pinned) score += 4;
    if (entry.type === 'feedback_correction') score += 2.5;
    else if (entry.type === 'user_note') score += 1.5;

    if (entry.rating === 'up') score += 2;
    else if (entry.rating === 'down') score -= 1.5;

    const ageDays = Math.max(0, (nowMs - Date.parse(entry.updatedAt || entry.createdAt || '')) / 86_400_000);
    if (Number.isFinite(ageDays)) {
      score += Math.max(0, 1.5 - ageDays * 0.05);
    }

    return { entry, score };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, topK))
    .map((x) => x.entry);
}

export interface AutoSignalSourceData {
  ownRevenue: number;
  ownUnitsSold: number;
  ownGrowthPct: number | null;
  topSkuName?: string;
  topSkuRevenue?: number;
  dormantSkuCount: number;
  mrpLeakageCount: number;
  pricingRealizationPct?: number;
  pricingTotalLeakageRs?: number;
  pricingBelowMrpPairs?: number;
  pricingAboveMrpPairs?: number;
  topDiscountStoreSku?: {
    shopName: string;
    productName: string;
    mrp: number;
    effectiveSellingPrice: number;
    priceDiffPct: number;
    area: string;
    pincode: string;
  };
  topOverchargeStoreSku?: {
    shopName: string;
    productName: string;
    mrp: number;
    effectiveSellingPrice: number;
    priceDiffPct: number;
    area: string;
    pincode: string;
  };
  stockInRatePct?: number;
  stockOosCount?: number;
  stockLowCount?: number;
  topOosHotspot?: { productName: string; area: string; pincode: string; oosStores: number };
  peerSignals?: Array<{
    companyName: string;
    pricePositioningSignal: string;
    shelfAvailabilitySignal: string;
    marketMomentumSignal: string;
    densityGatePassed: boolean;
  }>;
  geoScopeLabel?: string;
}

export function buildAutoSignalsFromSnapshot(
  snapshot: AutoSignalSourceData,
  nowIso: string = new Date().toISOString(),
): Array<Omit<AiMemoryEntry, 'id'>> {
  const geoScope = snapshot.geoScopeLabel || 'All India';
  const signals: Array<Omit<AiMemoryEntry, 'id'>> = [];

  const push = (
    title: string,
    summary: string,
    tags: string[],
    metricsSnapshot?: Record<string, string | number>,
  ) => {
    if (signals.length >= AI_MEMORY_MAX_AUTO_SIGNALS) return;
    const cleanTitle = sanitizeMemoryText(title, 90);
    signals.push({
      type: 'auto_signal',
      title: cleanTitle,
      summary: sanitizeMemoryText(summary, 300),
      tags: Array.from(new Set(tags.map((t) => t.toLowerCase().trim()).filter(Boolean))).slice(0, 6),
      geoScope,
      metricsSnapshot,
      confidence: 'verified_data',
      createdAt: nowIso,
      updatedAt: nowIso,
      lastUsedAt: nowIso,
      dedupKey: buildMemoryDedupKey({ type: 'auto_signal', title: cleanTitle, geoScope }),
    });
  };

  if (snapshot.ownRevenue > 0 || snapshot.ownUnitsSold > 0) {
    const growthText =
      snapshot.ownGrowthPct !== null && Number.isFinite(snapshot.ownGrowthPct)
        ? ` (${snapshot.ownGrowthPct >= 0 ? '+' : ''}${snapshot.ownGrowthPct.toFixed(1)}% vs prior period)`
        : '';
    push(
      '30D Own-Brand Sales Baseline',
      `Recorded Rs.${Math.round(snapshot.ownRevenue).toLocaleString('en-IN')} revenue and ${Math.round(snapshot.ownUnitsSold).toLocaleString('en-IN')} units sold over the last 30 days${growthText}.`,
      ['sales', 'baseline', 'velocity'],
      {
        revenue: Math.round(snapshot.ownRevenue),
        unitsSold: Math.round(snapshot.ownUnitsSold),
      },
    );
  }

  if (snapshot.topSkuName) {
    push(
      `Top Revenue SKU: ${snapshot.topSkuName}`,
      `${snapshot.topSkuName} led own-brand performance with Rs.${Math.round(snapshot.topSkuRevenue || 0).toLocaleString('en-IN')} in recent 30-day sales.`,
      ['sku', 'top-mover'],
      { revenue: Math.round(snapshot.topSkuRevenue || 0) },
    );
  }

  if (snapshot.dormantSkuCount > 0) {
    push(
      `${snapshot.dormantSkuCount} Dormant Catalog SKUs`,
      `${snapshot.dormantSkuCount} approved-keyword SKUs had zero billed sales in the last 30 days and represent distribution/activation opportunities.`,
      ['dormant', 'catalog', 'whitespace'],
      { dormantSkuCount: snapshot.dormantSkuCount },
    );
  }

  if ((snapshot.pricingBelowMrpPairs ?? 0) > 0 || snapshot.topDiscountStoreSku || snapshot.mrpLeakageCount > 0) {
    const belowPairs = snapshot.pricingBelowMrpPairs ?? snapshot.mrpLeakageCount;
    const leakageRs = Math.round(snapshot.pricingTotalLeakageRs || 0);
    const realization =
      snapshot.pricingRealizationPct !== undefined
        ? `${snapshot.pricingRealizationPct.toFixed(1)}% MRP realization`
        : 'below-MRP retail pricing';
    const topDiscText = snapshot.topDiscountStoreSku
      ? ` Top discount: ${snapshot.topDiscountStoreSku.shopName} (${snapshot.topDiscountStoreSku.area} ${snapshot.topDiscountStoreSku.pincode}) selling ${snapshot.topDiscountStoreSku.productName} at Rs.${snapshot.topDiscountStoreSku.effectiveSellingPrice} vs MRP Rs.${snapshot.topDiscountStoreSku.mrp} (${snapshot.topDiscountStoreSku.priceDiffPct.toFixed(1)}%).`
      : '';
    push(
      `Pricing & MRP Discount Alert (${belowPairs})`,
      `${belowPairs} store-SKU combination(s) are priced below MRP (${realization}, Rs.${leakageRs.toLocaleString('en-IN')} price leakage).${topDiscText}`,
      ['pricing', 'mrp', 'discount', 'leakage'],
      {
        belowMrpPairs: belowPairs,
        totalLeakageRs: leakageRs,
      },
    );
  }

  if ((snapshot.pricingAboveMrpPairs ?? 0) > 0 && snapshot.topOverchargeStoreSku) {
    const overPairs = snapshot.pricingAboveMrpPairs || 0;
    const ex = snapshot.topOverchargeStoreSku;
    push(
      `Above-MRP Overcharging Alert (${overPairs})`,
      `${overPairs} store-SKU combination(s) exceed MRP. Highest: ${ex.shopName} (${ex.area} ${ex.pincode}) listing ${ex.productName} at Rs.${ex.effectiveSellingPrice} vs MRP Rs.${ex.mrp} (+${ex.priceDiffPct.toFixed(1)}%).`,
      ['pricing', 'mrp', 'overcharge', 'compliance'],
      { aboveMrpPairs: overPairs },
    );
  }

  if (snapshot.stockInRatePct !== undefined && (snapshot.stockOosCount || 0) + (snapshot.stockLowCount || 0) >= 0) {
    push(
      'Retailer Shelf Stock Health',
      `Current in-stock rate is ${snapshot.stockInRatePct.toFixed(1)}% with ${snapshot.stockOosCount || 0} out-of-stock and ${snapshot.stockLowCount || 0} low-stock store-SKU alerts.`,
      ['stock', 'oos', 'inventory'],
      {
        inStockRatePct: Number(snapshot.stockInRatePct.toFixed(1)),
        oosCount: snapshot.stockOosCount || 0,
        lowCount: snapshot.stockLowCount || 0,
      },
    );
  }

  if (snapshot.topOosHotspot) {
    push(
      `OOS Hotspot: ${snapshot.topOosHotspot.area}`,
      `${snapshot.topOosHotspot.productName} is out of stock across ${snapshot.topOosHotspot.oosStores} store(s) in ${snapshot.topOosHotspot.area} (${snapshot.topOosHotspot.pincode}).`,
      ['oos', 'hotspot', 'pincode', snapshot.topOosHotspot.pincode],
      { oosStores: snapshot.topOosHotspot.oosStores },
    );
  }

  if (snapshot.peerSignals && snapshot.peerSignals.length > 0) {
    for (const peer of snapshot.peerSignals.slice(0, 6)) {
      const territoryText = peer.densityGatePassed
        ? `Shelf availability: ${peer.shelfAvailabilitySignal}; Momentum: ${peer.marketMomentumSignal}.`
        : 'Territory store density below k-anonymity gate (catalog pricing only).';
      push(
        `Peer Signal: ${peer.companyName}`,
        `Price positioning vs your portfolio: ${peer.pricePositioningSignal}. ${territoryText}`,
        ['peer', 'competitive', peer.companyName.toLowerCase()],
      );
    }
  }

  return signals.slice(0, AI_MEMORY_MAX_AUTO_SIGNALS);
}

export function formatMemoryForPrompt(entries: AiMemoryEntry[]): string {
  if (entries.length === 0) return 'No historical learned memory entries yet.';
  return entries
    .map((e, idx) => {
      const tag = e.confidence === 'user_provided' ? 'USER_NOTE' : 'VERIFIED_MEMORY';
      const date = (e.updatedAt || e.createdAt || '').slice(0, 10);
      const geo = e.geoScope ? ` | geo=${e.geoScope}` : '';
      return `${idx + 1}. [${tag} | ${e.type}${geo} | ${date}] ${e.title}: ${e.summary}`;
    })
    .join('\n');
}
