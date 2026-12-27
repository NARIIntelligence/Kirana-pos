import crypto from 'node:crypto';
import type { AuthenticatedManufacturer } from './authGuard.ts';
import {
  getAdminDb,
  getDormantCatalogSkus,
  ManufacturerServiceError,
  queryManufacturerIntelligence,
  queryManufacturerPricingIntelligence,
  queryManufacturerStockIntelligence,
  queryPeerCompanyInsights,
} from './manufacturerService.ts';
import {
  AI_MEMORY_MAX_ENTRIES,
  AI_MEMORY_TOP_K,
  buildAutoSignalsFromSnapshot,
  buildMemoryDedupKey,
  capMemoryEntries,
  retrieveRelevantMemoryEntries,
  sanitizeMemoryText,
  type AiMemoryEntry,
  type AiMemoryEntryType,
  type MemoryRetrievalContext,
} from '../src/utils/aiMemory.ts';
import { KeyedTtlCache } from './ttlCache.ts';

const REFRESH_THROTTLE_MS = 15 * 60 * 1000;
const MEMORY_CACHE_TTL_MS = 2 * 60 * 1000;
const refreshLastRunByUid = new Map<string, number>();
const memoryByUidCache = new KeyedTtlCache<AiMemoryEntry[]>(MEMORY_CACHE_TTL_MS, 200);

export function computeGeneratedInsightDocId(input: {
  title: string;
  geoScope?: string;
  keyword?: string;
}): string {
  const title = sanitizeMemoryText(input.title, 100);
  const dedupKey = buildMemoryDedupKey({
    type: 'generated_insight',
    title,
    geoScope: input.geoScope,
    keyword: input.keyword,
  });
  return `ins_${crypto.createHash('sha1').update(dedupKey).digest('hex').slice(0, 14)}`;
}

function getEntriesCol(uid: string) {
  return getAdminDb().collection('manufacturer_ai_memory').doc(uid).collection('entries');
}

function normalizeEntryDoc(id: string, data: Record<string, unknown>): AiMemoryEntry {
  const nowIso = new Date().toISOString();
  const rawType = String(data.type ?? 'auto_signal');
  const type: AiMemoryEntryType =
    rawType === 'generated_insight' ||
    rawType === 'user_note' ||
    rawType === 'feedback_correction'
      ? rawType
      : 'auto_signal';
  return {
    id,
    type,
    title: sanitizeMemoryText(String(data.title ?? 'Learned Insight'), 120),
    summary: sanitizeMemoryText(String(data.summary ?? ''), 500),
    tags: Array.isArray(data.tags)
      ? data.tags.map((t) => sanitizeMemoryText(String(t), 40)).filter(Boolean).slice(0, 8)
      : [],
    geoScope: typeof data.geoScope === 'string' && data.geoScope.trim() ? sanitizeMemoryText(data.geoScope, 80) : undefined,
    keyword: typeof data.keyword === 'string' && data.keyword.trim() ? sanitizeMemoryText(data.keyword, 80) : undefined,
    metricsSnapshot:
      data.metricsSnapshot && typeof data.metricsSnapshot === 'object'
        ? (data.metricsSnapshot as Record<string, string | number>)
        : undefined,
    confidence: data.confidence === 'user_provided' ? 'user_provided' : 'verified_data',
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : nowIso,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : nowIso,
    lastUsedAt: typeof data.lastUsedAt === 'string' ? data.lastUsedAt : nowIso,
    rating: data.rating === 'up' || data.rating === 'down' ? data.rating : undefined,
    pinned: Boolean(data.pinned),
    dedupKey: typeof data.dedupKey === 'string' ? data.dedupKey : undefined,
  };
}

export async function listManufacturerMemory(uid: string): Promise<AiMemoryEntry[]> {
  const cached = memoryByUidCache.get(uid);
  if (cached) return [...cached];
  try {
    const snap = await getEntriesCol(uid).limit(100).get();
    const entries = snap.docs
      .map((d) => normalizeEntryDoc(d.id, d.data() as Record<string, unknown>))
      .sort(
        (a, b) =>
          (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
          Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt),
      );
    memoryByUidCache.set(uid, entries);
    return [...entries];
  } catch {
    return [];
  }
}

async function enforceMemoryCap(uid: string): Promise<void> {
  memoryByUidCache.delete(uid);
  const entries = await listManufacturerMemory(uid);
  if (entries.length <= AI_MEMORY_MAX_ENTRIES) return;
  const { evictedIds } = capMemoryEntries(entries, AI_MEMORY_MAX_ENTRIES);
  if (evictedIds.length === 0) return;
  const db = getAdminDb();
  const batch = db.batch();
  const col = getEntriesCol(uid);
  for (const id of evictedIds) {
    batch.delete(col.doc(id));
  }
  await batch.commit();
  memoryByUidCache.delete(uid);
}

export async function refreshManufacturerMemory(
  manufacturer: AuthenticatedManufacturer,
  force = false,
): Promise<{ refreshed: boolean; count: number; entries: AiMemoryEntry[] }> {
  const uid = manufacturer.uid;
  const lastRun = refreshLastRunByUid.get(uid) || 0;
  if (!force && Date.now() - lastRun < REFRESH_THROTTLE_MS) {
    const existing = await listManufacturerMemory(uid);
    return { refreshed: false, count: existing.length, entries: existing };
  }

  try {
    const [intel, stock, dormant, peers, pricing] = await Promise.all([
      queryManufacturerIntelligence(manufacturer, { dateRange: '30d' }).catch(() => null),
      queryManufacturerStockIntelligence(manufacturer, {}).catch(() => null),
      getDormantCatalogSkus(manufacturer, '30d').catch(() => []),
      queryPeerCompanyInsights(manufacturer, {}).catch(() => null),
      queryManufacturerPricingIntelligence(manufacturer, { dateRange: '30d' }).catch(() => null),
    ]);

    const mrpLeakageCount = Math.max(
      intel ? intel.skuLeaderboard.filter((s) => s.priceAlert === 'below_mrp_heavy').length : 0,
      pricing?.kpis.storeSkuBelowMrpCount ?? 0,
    );
    const topSku = intel?.skuLeaderboard?.[0];
    const topHotspot = stock?.topHotspots?.[0];
    const topDiscountRow = pricing?.storeSkuPricing.find((r) => r.pricingStatus === 'below_mrp');
    const topOverchargeRow = [...(pricing?.storeSkuPricing || [])]
      .filter((r) => r.pricingStatus === 'above_mrp')
      .sort((a, b) => b.priceDiffPct - a.priceDiffPct)[0];

    const autoSignals = buildAutoSignalsFromSnapshot({
      ownRevenue: intel?.summary.ownRevenue || 0,
      ownUnitsSold: intel?.summary.ownUnits || 0,
      ownGrowthPct: intel?.summary.ownRevenueGrowthPct ?? null,
      topSkuName: topSku?.productName,
      topSkuRevenue: topSku?.revenue,
      dormantSkuCount: dormant.length,
      mrpLeakageCount,
      pricingRealizationPct: pricing?.kpis.avgPriceRealizationPct,
      pricingTotalLeakageRs: pricing?.kpis.totalPriceLeakageRs,
      pricingBelowMrpPairs: pricing?.kpis.storeSkuBelowMrpCount,
      pricingAboveMrpPairs: pricing?.kpis.storeSkuAboveMrpCount,
      topDiscountStoreSku: topDiscountRow
        ? {
            shopName: topDiscountRow.shopName,
            productName: topDiscountRow.productName,
            mrp: topDiscountRow.mrp,
            effectiveSellingPrice: topDiscountRow.effectiveSellingPrice,
            priceDiffPct: topDiscountRow.priceDiffPct,
            area: topDiscountRow.area,
            pincode: topDiscountRow.pincode,
          }
        : undefined,
      topOverchargeStoreSku: topOverchargeRow
        ? {
            shopName: topOverchargeRow.shopName,
            productName: topOverchargeRow.productName,
            mrp: topOverchargeRow.mrp,
            effectiveSellingPrice: topOverchargeRow.effectiveSellingPrice,
            priceDiffPct: topOverchargeRow.priceDiffPct,
            area: topOverchargeRow.area,
            pincode: topOverchargeRow.pincode,
          }
        : undefined,
      stockInRatePct: stock?.kpis.inStockRatePct,
      stockOosCount: stock?.kpis.outOfStockSkuCount,
      stockLowCount: stock?.kpis.lowStockSkuCount,
      topOosHotspot: topHotspot
        ? {
            productName: topHotspot.productName,
            area: topHotspot.area,
            pincode: topHotspot.pincode,
            oosStores: topHotspot.oosStores,
          }
        : undefined,
      peerSignals: peers?.peers.slice(0, 6).map((p) => ({
        companyName: p.companyName,
        pricePositioningSignal: p.pricePositioningSignal,
        shelfAvailabilitySignal: p.shelfAvailabilitySignal,
        marketMomentumSignal: p.marketMomentumSignal,
        densityGatePassed: p.densityGatePassed,
      })),
      geoScopeLabel: 'All India',
    });

    if (autoSignals.length > 0) {
      const col = getEntriesCol(uid);
      const existing = await listManufacturerMemory(uid);
      const existingByDedup = new Map<string, AiMemoryEntry>();
      for (const e of existing) {
        if (e.dedupKey) existingByDedup.set(e.dedupKey, e);
      }

      const db = getAdminDb();
      const batch = db.batch();
      for (const sig of autoSignals) {
        const key = sig.dedupKey || buildMemoryDedupKey(sig);
        const match = existingByDedup.get(key);
        const docId = match
          ? match.id
          : `sig_${crypto.createHash('sha1').update(key).digest('hex').slice(0, 14)}`;
        const payload: Omit<AiMemoryEntry, 'id'> = {
          ...sig,
          dedupKey: key,
          createdAt: match?.createdAt || sig.createdAt,
          pinned: match?.pinned || false,
          rating: match?.rating,
        };
        batch.set(col.doc(docId), stripUndefined(payload));
      }
      await batch.commit();
      memoryByUidCache.delete(uid);
      await enforceMemoryCap(uid);
    }

    refreshLastRunByUid.set(uid, Date.now());
    const updated = await listManufacturerMemory(uid);
    return { refreshed: true, count: updated.length, entries: updated };
  } catch (err) {
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Failed to refresh AI memory.',
    );
  }
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export async function saveGeneratedInsight(
  uid: string,
  input: {
    title: string;
    summary: string;
    tags?: string[];
    geoScope?: string;
    keyword?: string;
  },
): Promise<string | null> {
  const title = sanitizeMemoryText(input.title, 100);
  const summary = sanitizeMemoryText(input.summary, 380);
  if (!title || !summary) return null;

  const nowIso = new Date().toISOString();
  const dedupKey = buildMemoryDedupKey({
    type: 'generated_insight',
    title,
    geoScope: input.geoScope,
    keyword: input.keyword,
  });
  const docId = computeGeneratedInsightDocId({
    title,
    geoScope: input.geoScope,
    keyword: input.keyword,
  });

  try {
    const col = getEntriesCol(uid);
    const existingSnap = await col.doc(docId).get();
    const existingData = existingSnap.exists ? (existingSnap.data() as Record<string, unknown>) : null;
    await col.doc(docId).set(
      stripUndefined({
        type: 'generated_insight',
        title,
        summary,
        tags: Array.from(new Set((input.tags || []).map((t) => sanitizeMemoryText(t, 32).toLowerCase()).filter(Boolean))).slice(0, 6),
        geoScope: input.geoScope ? sanitizeMemoryText(input.geoScope, 80) : undefined,
        keyword: input.keyword ? sanitizeMemoryText(input.keyword, 80) : undefined,
        confidence: 'verified_data',
        createdAt: typeof existingData?.createdAt === 'string' ? existingData.createdAt : nowIso,
        updatedAt: nowIso,
        lastUsedAt: nowIso,
        pinned: Boolean(existingData?.pinned),
        rating: existingData?.rating === 'up' || existingData?.rating === 'down' ? existingData.rating : undefined,
        dedupKey,
      }),
    );
    memoryByUidCache.delete(uid);
    await enforceMemoryCap(uid);
    return docId;
  } catch {
    return null;
  }
}

export async function saveUserMemoryNote(
  uid: string,
  rawBody: Record<string, unknown>,
): Promise<AiMemoryEntry> {
  const title = sanitizeMemoryText(String(rawBody.title ?? ''), 100);
  const summary = sanitizeMemoryText(String(rawBody.summary ?? ''), 450);
  if (!title || !summary) {
    throw new ManufacturerServiceError(400, 'Both title and note details are required.');
  }
  const nowIso = new Date().toISOString();
  const geoScope =
    typeof rawBody.geoScope === 'string' && rawBody.geoScope.trim()
      ? sanitizeMemoryText(rawBody.geoScope, 80)
      : undefined;
  const keyword =
    typeof rawBody.keyword === 'string' && rawBody.keyword.trim()
      ? sanitizeMemoryText(rawBody.keyword, 80)
      : undefined;
  const tags = Array.isArray(rawBody.tags)
    ? rawBody.tags.map((t) => sanitizeMemoryText(String(t), 32).toLowerCase()).filter(Boolean).slice(0, 6)
    : ['note'];

  const entryId = `note_${crypto.randomBytes(6).toString('hex')}`;
  const dedupKey = buildMemoryDedupKey({ type: 'user_note', title, geoScope, keyword });
  const payload = stripUndefined({
    type: 'user_note',
    title,
    summary,
    tags,
    geoScope,
    keyword,
    confidence: 'user_provided',
    createdAt: nowIso,
    updatedAt: nowIso,
    lastUsedAt: nowIso,
    pinned: Boolean(rawBody.pinned ?? true),
    dedupKey,
  });

  await getEntriesCol(uid).doc(entryId).set(payload);
  memoryByUidCache.delete(uid);
  await enforceMemoryCap(uid);
  return normalizeEntryDoc(entryId, payload);
}

export async function deleteManufacturerMemoryEntry(
  uid: string,
  entryId: string,
): Promise<void> {
  const cleanId = String(entryId || '').trim();
  if (!cleanId || !/^[a-zA-Z0-9_\-]{1,128}$/.test(cleanId)) {
    throw new ManufacturerServiceError(400, 'Invalid memory entry ID.');
  }
  await getEntriesCol(uid).doc(cleanId).delete();
  memoryByUidCache.delete(uid);
}

export async function recordManufacturerMemoryFeedback(
  uid: string,
  rawBody: Record<string, unknown>,
): Promise<{ entryId: string; saved: boolean }> {
  const nowIso = new Date().toISOString();
  const entryIdRaw = typeof rawBody.entryId === 'string' ? rawBody.entryId.trim() : '';
  const rating = rawBody.rating === 'up' || rawBody.rating === 'down' ? rawBody.rating : undefined;
  const pin = Boolean(rawBody.pin);
  const correctionNote =
    typeof rawBody.correctionNote === 'string' ? sanitizeMemoryText(rawBody.correctionNote, 400) : '';
  const titleRaw =
    typeof rawBody.title === 'string' ? sanitizeMemoryText(rawBody.title, 100) : '';
  const summaryRaw =
    typeof rawBody.summary === 'string' ? sanitizeMemoryText(rawBody.summary, 380) : '';

  const col = getEntriesCol(uid);

  // If updating an existing entry
  if (entryIdRaw && /^[a-zA-Z0-9_\-]{1,128}$/.test(entryIdRaw)) {
    const snap = await col.doc(entryIdRaw).get();
    if (snap.exists) {
      const patch: Record<string, unknown> = { updatedAt: nowIso };
      if (rating) patch.rating = rating;
      if (rawBody.pin !== undefined) patch.pinned = pin;
      if (correctionNote) {
        patch.summary = correctionNote;
        patch.type = 'feedback_correction';
        patch.confidence = 'user_provided';
      }
      await col.doc(entryIdRaw).set(patch, { merge: true });
      memoryByUidCache.delete(uid);
      return { entryId: entryIdRaw, saved: true };
    }
  }

  // Otherwise save a new feedback / pinned insight entry
  if (titleRaw && (summaryRaw || correctionNote)) {
    const newId = `${correctionNote ? 'fbk' : 'pin'}_${crypto.randomBytes(6).toString('hex')}`;
    const payload = stripUndefined({
      type: correctionNote ? 'feedback_correction' : 'generated_insight',
      title: titleRaw,
      summary: correctionNote || summaryRaw,
      tags: correctionNote ? ['feedback', 'correction'] : ['pinned', 'insight'],
      confidence: correctionNote ? 'user_provided' : 'verified_data',
      createdAt: nowIso,
      updatedAt: nowIso,
      lastUsedAt: nowIso,
      rating,
      pinned: pin || Boolean(correctionNote),
      dedupKey: buildMemoryDedupKey({
        type: correctionNote ? 'feedback_correction' : 'generated_insight',
        title: titleRaw,
      }),
    });
    await col.doc(newId).set(payload);
    memoryByUidCache.delete(uid);
    await enforceMemoryCap(uid);
    return { entryId: newId, saved: true };
  }

  throw new ManufacturerServiceError(400, 'Provide an existing entryId or insight title/summary.');
}

export async function getRelevantMemoryForPrompt(
  uid: string,
  context: MemoryRetrievalContext,
  topK: number = AI_MEMORY_TOP_K,
): Promise<{ relevant: AiMemoryEntry[]; totalCount: number }> {
  const all = await listManufacturerMemory(uid);
  const relevant = retrieveRelevantMemoryEntries(all, context, topK);
  return { relevant, totalCount: all.length };
}
