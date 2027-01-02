import type { MergedProduct, PaymentMode, SalesBillItem } from '../types/models';
import { isLooseProduct, roundQty } from './billing';
import { round2 } from './format';
import { idbGet, idbSet, telemetryQueueCacheKey } from './localCatalogCache';

export interface PendingOverrideDelta {
  barcode: string;
  sellingPrice: number;
  wholesaleCost: number;
  stockQty: number;
  updatedAtMs: number;
}

export interface PendingCustomProductDelta {
  barcode: string;
  stockQty: number;
  sellingPrice: number;
  wholesaleCost: number;
  updatedAtMs: number;
}

export interface PendingMarketStockDelta {
  docId: string;
  retailerUid: string;
  shopName: string;
  shopCategory: string;
  state: string;
  city: string;
  pincode: string;
  barcode: string;
  productName: string;
  brand: string;
  companyName: string;
  category: string;
  subCategory: string;
  unit: string;
  mrp: number;
  sellingPrice: number;
  stockQty: number;
  updatedAtMs: number;
}

export interface PendingMarketSalesDelta {
  docId: string;
  dateKey: string;
  monthKey: string;
  retailerUid: string;
  shopName: string;
  shopCategory: string;
  state: string;
  city: string;
  pincode: string;
  barcode: string;
  productName: string;
  brand: string;
  companyName: string;
  category: string;
  subCategory: string;
  unit: string;
  mrp: number;
  unitsSoldDelta: number;
  revenueDelta: number;
  mrpValueDelta: number;
  priceDiscountDelta: number;
  billCountDelta: number;
  minSellingPrice: number;
  maxSellingPrice: number;
  avgSellingPrice: number;
  updatedAtMs: number;
}

export interface PendingDailyPnlDelta {
  dateKey: string;
  salesRevenueDelta: number;
  salesCostDelta: number;
  salesProfitDelta: number;
  billCountDelta: number;
  cashDelta: number;
  upiDelta: number;
  cardDelta: number;
  updatedAtMs: number;
}

export interface LocalDailyPriceStat {
  dateKey: string;
  units: number;
  revenue: number;
  minPrice: number;
  maxPrice: number;
}

export interface TelemetryQueueState {
  version: 1;
  pendingOverrides: Record<string, PendingOverrideDelta>;
  pendingCustomProducts: Record<string, PendingCustomProductDelta>;
  pendingMarketStock: Record<string, PendingMarketStockDelta>;
  pendingMarketSales: Record<string, PendingMarketSalesDelta>;
  pendingDailyPnl: Record<string, PendingDailyPnlDelta>;
  todayPriceStats: Record<string, LocalDailyPriceStat>;
}

export interface PosSaleRetailerContext {
  uid: string;
  shopName: string;
  shopCategory?: string;
  state: string;
  city: string;
  pincode: string;
}

export interface EnqueuePosSaleInput {
  retailer: PosSaleRetailerContext;
  dateKey: string; // YYYY-MM-DD (UTC for market_sales_daily)
  monthKey: string; // YYYY-MM
  pnlDateKey?: string; // YYYY-MM-DD (local date for daily_pnl; defaults to dateKey)
  paymentMode: PaymentMode;
  grandTotal: number;
  totalCost: number;
  profit: number;
  items: SalesBillItem[];
  mergedMap: Map<string, MergedProduct>;
  nowMs?: number;
}

export interface CommittedTelemetryKeys {
  overrides?: Array<{ barcode: string; updatedAtMs: number }>;
  customProducts?: Array<{ barcode: string; updatedAtMs: number }>;
  marketStock?: Array<{ barcode: string; updatedAtMs: number }>;
  marketSales?: Array<{
    key: string;
    unitsSoldDelta: number;
    revenueDelta: number;
    mrpValueDelta: number;
    priceDiscountDelta: number;
    billCountDelta: number;
  }>;
  dailyPnl?: Array<{
    dateKey: string;
    salesRevenueDelta: number;
    salesCostDelta: number;
    salesProfitDelta: number;
    billCountDelta: number;
    cashDelta: number;
    upiDelta: number;
    cardDelta: number;
  }>;
}

export interface QueueStorageAdapter {
  readSync(key: string): string | null;
  writeSync(key: string, value: string): void;
  readAsync?: (key: string) => Promise<TelemetryQueueState | null>;
  writeAsync?: (key: string, state: TelemetryQueueState) => Promise<void>;
}

export const TELEMETRY_FLUSH_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
export const TELEMETRY_FLUSH_SKU_THRESHOLD = 25;

export function createEmptyTelemetryQueueState(): TelemetryQueueState {
  return {
    version: 1,
    pendingOverrides: {},
    pendingCustomProducts: {},
    pendingMarketStock: {},
    pendingMarketSales: {},
    pendingDailyPnl: {},
    todayPriceStats: {},
  };
}

function normalizeQueueState(raw: unknown): TelemetryQueueState {
  const empty = createEmptyTelemetryQueueState();
  if (!raw || typeof raw !== 'object') return empty;
  const obj = raw as Partial<TelemetryQueueState>;
  return {
    version: 1,
    pendingOverrides:
      obj.pendingOverrides && typeof obj.pendingOverrides === 'object' ? { ...obj.pendingOverrides } : {},
    pendingCustomProducts:
      obj.pendingCustomProducts && typeof obj.pendingCustomProducts === 'object'
        ? { ...obj.pendingCustomProducts }
        : {},
    pendingMarketStock:
      obj.pendingMarketStock && typeof obj.pendingMarketStock === 'object'
        ? { ...obj.pendingMarketStock }
        : {},
    pendingMarketSales:
      obj.pendingMarketSales && typeof obj.pendingMarketSales === 'object'
        ? { ...obj.pendingMarketSales }
        : {},
    pendingDailyPnl:
      obj.pendingDailyPnl && typeof obj.pendingDailyPnl === 'object' ? { ...obj.pendingDailyPnl } : {},
    todayPriceStats:
      obj.todayPriceStats && typeof obj.todayPriceStats === 'object' ? { ...obj.todayPriceStats } : {},
  };
}

export function cloneTelemetryQueueState(state: TelemetryQueueState): TelemetryQueueState {
  return JSON.parse(JSON.stringify(state)) as TelemetryQueueState;
}

/**
 * Counts unique pending SKUs + pending daily P&L rollups awaiting flush.
 */
export function countPendingQueueItems(state: TelemetryQueueState): {
  uniqueSkuCount: number;
  totalWriteOps: number;
  pendingSalesBills: number;
} {
  const skus = new Set<string>();
  for (const b of Object.keys(state.pendingOverrides)) skus.add(b);
  for (const b of Object.keys(state.pendingCustomProducts)) skus.add(b);
  for (const b of Object.keys(state.pendingMarketStock)) skus.add(b);
  for (const s of Object.values(state.pendingMarketSales)) skus.add(s.barcode);

  const totalWriteOps =
    Object.keys(state.pendingOverrides).length +
    Object.keys(state.pendingCustomProducts).length +
    Object.keys(state.pendingMarketStock).length +
    Object.keys(state.pendingMarketSales).length +
    Object.keys(state.pendingDailyPnl).length;

  let pendingSalesBills = 0;
  for (const p of Object.values(state.pendingDailyPnl)) {
    pendingSalesBills += p.billCountDelta;
  }

  return {
    uniqueSkuCount: skus.size,
    totalWriteOps,
    pendingSalesBills,
  };
}

/**
 * Pure reducer: enqueues all stock, market_stock_current, market_sales_daily, and daily_pnl
 * deltas for a completed POS sale with ZERO Firestore reads.
 */
export function applyPosSaleToQueue(
  prevState: TelemetryQueueState,
  input: EnqueuePosSaleInput,
): TelemetryQueueState {
  const nowMs = input.nowMs ?? Date.now();
  const next: TelemetryQueueState = {
    version: 1,
    pendingOverrides: { ...prevState.pendingOverrides },
    pendingCustomProducts: { ...prevState.pendingCustomProducts },
    pendingMarketStock: { ...prevState.pendingMarketStock },
    pendingMarketSales: { ...prevState.pendingMarketSales },
    pendingDailyPnl: { ...prevState.pendingDailyPnl },
    todayPriceStats: {},
  };

  // Prune stale price stats from prior days while preserving current day stats
  for (const [k, stat] of Object.entries(prevState.todayPriceStats)) {
    if (stat && stat.dateKey === input.dateKey) {
      next.todayPriceStats[k] = { ...stat };
    }
  }

  // Group duplicate barcodes within the same bill safely
  const groupedItems = new Map<
    string,
    {
      barcode: string;
      name: string;
      qty: number;
      mrp: number;
      revenue: number;
      minUnitPrice: number;
      maxUnitPrice: number;
      lastSellingPrice: number;
      lastCostPrice: number;
    }
  >();

  for (const item of input.items) {
    if (item.isAdHoc) continue;
    const qty = roundQty(Math.max(0, Number(item.qty) || 0));
    if (!item.barcode || qty <= 0) continue;
    const sellingPrice = round2(Math.max(0, Number(item.sellingPrice) || 0));
    const mrp = round2(Math.max(0, Number(item.mrp) || 0));
    const costPrice = round2(Math.max(0, Number(item.costPrice) || 0));
    const lineRev = round2(qty * sellingPrice);

    const existing = groupedItems.get(item.barcode);
    if (existing) {
      existing.qty = roundQty(existing.qty + qty);
      existing.revenue = round2(existing.revenue + lineRev);
      existing.minUnitPrice = Math.min(existing.minUnitPrice, sellingPrice);
      existing.maxUnitPrice = Math.max(existing.maxUnitPrice, sellingPrice);
      existing.lastSellingPrice = sellingPrice;
      existing.lastCostPrice = costPrice;
      if (mrp > 0) existing.mrp = mrp;
    } else {
      groupedItems.set(item.barcode, {
        barcode: item.barcode,
        name: item.name,
        qty,
        mrp,
        revenue: lineRev,
        minUnitPrice: sellingPrice,
        maxUnitPrice: sellingPrice,
        lastSellingPrice: sellingPrice,
        lastCostPrice: costPrice,
      });
    }
  }

  const { retailer, dateKey, monthKey } = input;

  for (const entry of groupedItems.values()) {
    const product = input.mergedMap.get(entry.barcode);
    if (!product) continue;
    const isCustom = product.source === 'custom';

    // Determine current stock baseline (prefer already-queued stock if multiple rapid sales occurred)
    const prevQueuedStock = isCustom
      ? next.pendingCustomProducts[entry.barcode]?.stockQty
      : next.pendingOverrides[entry.barcode]?.stockQty;
    const baselineStock =
      prevQueuedStock !== undefined ? prevQueuedStock : Number(product?.stockQty ?? 0);
    const nextStock = roundQty(Math.max(0, baselineStock - entry.qty));

    const effectiveSellingPrice =
      product?.sellingPrice !== undefined && product.sellingPrice >= 0
        ? round2(product.sellingPrice)
        : entry.lastSellingPrice;
    const effectiveWholesaleCost =
      product?.wholesaleCost !== undefined && product.wholesaleCost >= 0
        ? round2(product.wholesaleCost)
        : entry.lastCostPrice;

    if (isCustom) {
      next.pendingCustomProducts[entry.barcode] = {
        barcode: entry.barcode,
        stockQty: nextStock,
        sellingPrice: effectiveSellingPrice,
        wholesaleCost: effectiveWholesaleCost,
        updatedAtMs: nowMs,
      };
    } else if (product) {
      next.pendingOverrides[entry.barcode] = {
        barcode: entry.barcode,
        sellingPrice: effectiveSellingPrice,
        wholesaleCost: effectiveWholesaleCost,
        stockQty: nextStock,
        updatedAtMs: nowMs,
      };
    }

    // Queue manufacturer stock & sales telemetry strictly for Global non-loose products
    const isGlobal = product ? product.source === 'global' && !isLooseProduct(product) : false;
    if (isGlobal && product) {
      const effectiveMrp = round2(Math.max(0, entry.mrp > 0 ? entry.mrp : product.mrp));
      const companyName = (product.companyName || product.brand || '').trim();
      const brand = (product.brand || '').trim();
      const category = (product.category || '').trim();
      const subCategory = (product.subCategory || '').trim();
      const unit = (product.unit || 'pcs').trim();
      const productName = (product.name || entry.name || '').trim();

      // 1. Latest stock snapshot for market_stock_current
      next.pendingMarketStock[entry.barcode] = {
        docId: `${retailer.uid}_${entry.barcode}`.slice(0, 128),
        retailerUid: retailer.uid,
        shopName: retailer.shopName,
        shopCategory: retailer.shopCategory ?? '',
        state: retailer.state,
        city: retailer.city,
        pincode: retailer.pincode,
        barcode: entry.barcode,
        productName,
        brand,
        companyName,
        category,
        subCategory,
        unit,
        mrp: effectiveMrp,
        sellingPrice: effectiveSellingPrice,
        stockQty: nextStock,
        updatedAtMs: nowMs,
      };

      // 2. Local daily price tracker (persists across flushes for the same day)
      const salesKey = `${dateKey}_${entry.barcode}`;
      const prevStat = next.todayPriceStats[salesKey];
      const nextTotalUnits = round2((prevStat?.units ?? 0) + entry.qty);
      const nextTotalRevenue = round2((prevStat?.revenue ?? 0) + entry.revenue);
      const nextMinPrice = prevStat
        ? round2(Math.min(prevStat.minPrice, entry.minUnitPrice))
        : round2(entry.minUnitPrice);
      const nextMaxPrice = prevStat
        ? round2(Math.max(prevStat.maxPrice, entry.maxUnitPrice))
        : round2(entry.maxUnitPrice);
      const nextAvgPrice = nextTotalUnits > 0 ? round2(nextTotalRevenue / nextTotalUnits) : entry.lastSellingPrice;

      next.todayPriceStats[salesKey] = {
        dateKey,
        units: nextTotalUnits,
        revenue: nextTotalRevenue,
        minPrice: nextMinPrice,
        maxPrice: nextMaxPrice,
      };

      // 3. Coalesced additive delta for market_sales_daily
      const lineMrpValue = round2(entry.qty * effectiveMrp);
      const lineDiscount = round2(lineMrpValue - entry.revenue);
      const prevSales = next.pendingMarketSales[salesKey];

      next.pendingMarketSales[salesKey] = {
        docId: `${dateKey}_${retailer.uid}_${entry.barcode}`.slice(0, 128),
        dateKey,
        monthKey,
        retailerUid: retailer.uid,
        shopName: retailer.shopName,
        shopCategory: retailer.shopCategory ?? '',
        state: retailer.state,
        city: retailer.city,
        pincode: retailer.pincode,
        barcode: entry.barcode,
        productName,
        brand,
        companyName,
        category,
        subCategory,
        unit,
        mrp: effectiveMrp,
        unitsSoldDelta: round2((prevSales?.unitsSoldDelta ?? 0) + entry.qty),
        revenueDelta: round2((prevSales?.revenueDelta ?? 0) + entry.revenue),
        mrpValueDelta: round2((prevSales?.mrpValueDelta ?? 0) + lineMrpValue),
        priceDiscountDelta: round2((prevSales?.priceDiscountDelta ?? 0) + lineDiscount),
        billCountDelta: (prevSales?.billCountDelta ?? 0) + 1,
        minSellingPrice: nextMinPrice,
        maxSellingPrice: nextMaxPrice,
        avgSellingPrice: nextAvgPrice,
        updatedAtMs: nowMs,
      };
    }
  }

  // 4. Coalesced daily_pnl delta
  const pnlKey = input.pnlDateKey || dateKey;
  const prevPnl = next.pendingDailyPnl[pnlKey];
  const cashAdd = input.paymentMode === 'Cash' ? input.grandTotal : 0;
  const upiAdd = input.paymentMode === 'UPI' ? input.grandTotal : 0;
  const cardAdd = input.paymentMode === 'Card' ? input.grandTotal : 0;

  next.pendingDailyPnl[pnlKey] = {
    dateKey: pnlKey,
    salesRevenueDelta: round2((prevPnl?.salesRevenueDelta ?? 0) + input.grandTotal),
    salesCostDelta: round2((prevPnl?.salesCostDelta ?? 0) + input.totalCost),
    salesProfitDelta: round2((prevPnl?.salesProfitDelta ?? 0) + input.profit),
    billCountDelta: (prevPnl?.billCountDelta ?? 0) + 1,
    cashDelta: round2((prevPnl?.cashDelta ?? 0) + cashAdd),
    upiDelta: round2((prevPnl?.upiDelta ?? 0) + upiAdd),
    cardDelta: round2((prevPnl?.cardDelta ?? 0) + cardAdd),
    updatedAtMs: nowMs,
  };

  return next;
}

/**
 * Pure reducer: removes ONLY the keys that were successfully committed in a flush batch,
 * safely preserving any uncommitted keys OR newer deltas added concurrently during flush.
 */
export function applyCommittedTelemetryKeys(
  currentState: TelemetryQueueState,
  committed: CommittedTelemetryKeys,
): TelemetryQueueState {
  const next: TelemetryQueueState = {
    version: 1,
    pendingOverrides: { ...currentState.pendingOverrides },
    pendingCustomProducts: { ...currentState.pendingCustomProducts },
    pendingMarketStock: { ...currentState.pendingMarketStock },
    pendingMarketSales: { ...currentState.pendingMarketSales },
    pendingDailyPnl: { ...currentState.pendingDailyPnl },
    todayPriceStats: { ...currentState.todayPriceStats },
  };

  for (const item of committed.overrides ?? []) {
    const cur = next.pendingOverrides[item.barcode];
    if (cur && cur.updatedAtMs <= item.updatedAtMs) {
      delete next.pendingOverrides[item.barcode];
    }
  }

  for (const item of committed.customProducts ?? []) {
    const cur = next.pendingCustomProducts[item.barcode];
    if (cur && cur.updatedAtMs <= item.updatedAtMs) {
      delete next.pendingCustomProducts[item.barcode];
    }
  }

  for (const item of committed.marketStock ?? []) {
    const cur = next.pendingMarketStock[item.barcode];
    if (cur && cur.updatedAtMs <= item.updatedAtMs) {
      delete next.pendingMarketStock[item.barcode];
    }
  }

  for (const item of committed.marketSales ?? []) {
    const cur = next.pendingMarketSales[item.key];
    if (!cur) continue;
    const remUnits = round2(cur.unitsSoldDelta - item.unitsSoldDelta);
    const remRev = round2(cur.revenueDelta - item.revenueDelta);
    const remMrp = round2(cur.mrpValueDelta - item.mrpValueDelta);
    const remDisc = round2(cur.priceDiscountDelta - item.priceDiscountDelta);
    const remBills = cur.billCountDelta - item.billCountDelta;
    if (remBills <= 0 && remUnits <= 0 && Math.abs(remRev) < 0.005) {
      delete next.pendingMarketSales[item.key];
    } else {
      next.pendingMarketSales[item.key] = {
        ...cur,
        unitsSoldDelta: Math.max(0, remUnits),
        revenueDelta: Math.max(0, remRev),
        mrpValueDelta: Math.max(0, remMrp),
        priceDiscountDelta: Math.max(0, remDisc),
        billCountDelta: Math.max(0, remBills),
      };
    }
  }

  for (const item of committed.dailyPnl ?? []) {
    const cur = next.pendingDailyPnl[item.dateKey];
    if (!cur) continue;
    const remBills = cur.billCountDelta - item.billCountDelta;
    const remRev = round2(cur.salesRevenueDelta - item.salesRevenueDelta);
    const remCost = round2(cur.salesCostDelta - item.salesCostDelta);
    const remProfit = round2(cur.salesProfitDelta - item.salesProfitDelta);
    const remCash = round2(cur.cashDelta - item.cashDelta);
    const remUpi = round2(cur.upiDelta - item.upiDelta);
    const remCard = round2(cur.cardDelta - item.cardDelta);
    if (remBills <= 0 && Math.abs(remRev) < 0.005 && Math.abs(remCost) < 0.005) {
      delete next.pendingDailyPnl[item.dateKey];
    } else {
      next.pendingDailyPnl[item.dateKey] = {
        ...cur,
        salesRevenueDelta: remRev,
        salesCostDelta: remCost,
        salesProfitDelta: remProfit,
        billCountDelta: Math.max(0, remBills),
        cashDelta: remCash,
        upiDelta: remUpi,
        cardDelta: remCard,
      };
    }
  }

  return next;
}

/**
 * Pure reducer: removes stale queued stock/override entries when a retailer manually saves
 * an override, custom product, or wholesale bill immediately to Firestore.
 */
export function clearQueuedStockBarcodesFromState(
  currentState: TelemetryQueueState,
  barcodes: string[],
): TelemetryQueueState {
  if (barcodes.length === 0) return currentState;
  const next: TelemetryQueueState = {
    version: 1,
    pendingOverrides: { ...currentState.pendingOverrides },
    pendingCustomProducts: { ...currentState.pendingCustomProducts },
    pendingMarketStock: { ...currentState.pendingMarketStock },
    pendingMarketSales: { ...currentState.pendingMarketSales },
    pendingDailyPnl: { ...currentState.pendingDailyPnl },
    todayPriceStats: { ...currentState.todayPriceStats },
  };
  for (const barcode of barcodes) {
    delete next.pendingOverrides[barcode];
    delete next.pendingCustomProducts[barcode];
    delete next.pendingMarketStock[barcode];
  }
  return next;
}

function createBrowserStorageAdapter(): QueueStorageAdapter {
  return {
    readSync(key: string): string | null {
      if (typeof window === 'undefined') return null;
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    writeSync(key: string, value: string): void {
      if (typeof window === 'undefined') return;
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // Ignore storage quota / private mode errors (IndexedDB still writes asynchronously)
      }
    },
    async readAsync(key: string): Promise<TelemetryQueueState | null> {
      return idbGet<TelemetryQueueState>(key);
    },
    async writeAsync(key: string, state: TelemetryQueueState): Promise<void> {
      await idbSet(key, state);
    },
  };
}

export interface TelemetryFlushQueueManager {
  getState(uid: string): TelemetryQueueState;
  hydrateFromIndexedDb(uid: string): Promise<TelemetryQueueState>;
  enqueuePosSale(input: EnqueuePosSaleInput): TelemetryQueueState;
  clearQueuedStockBarcodes(uid: string, barcodes: string[]): TelemetryQueueState;
  markCommitted(uid: string, committed: CommittedTelemetryKeys): TelemetryQueueState;
  getPendingSummary(uid: string): {
    uniqueSkuCount: number;
    totalWriteOps: number;
    pendingSalesBills: number;
  };
  subscribe(uid: string, listener: (state: TelemetryQueueState) => void): () => void;
}

export function createTelemetryFlushQueueManager(
  adapter: QueueStorageAdapter = createBrowserStorageAdapter(),
): TelemetryFlushQueueManager {
  const memStates = new Map<string, TelemetryQueueState>();
  const listeners = new Map<string, Set<(state: TelemetryQueueState) => void>>();

  const loadSync = (uid: string): TelemetryQueueState => {
    const cached = memStates.get(uid);
    if (cached) return cached;
    const key = telemetryQueueCacheKey(uid);
    const raw = adapter.readSync(key);
    if (raw) {
      try {
        const parsed = normalizeQueueState(JSON.parse(raw));
        memStates.set(uid, parsed);
        return parsed;
      } catch {
        // Fall back to empty state
      }
    }
    const empty = createEmptyTelemetryQueueState();
    memStates.set(uid, empty);
    return empty;
  };

  const persist = (uid: string, nextState: TelemetryQueueState): void => {
    memStates.set(uid, nextState);
    const key = telemetryQueueCacheKey(uid);
    try {
      adapter.writeSync(key, JSON.stringify(nextState));
    } catch {
      // Non-fatal
    }
    if (adapter.writeAsync) {
      void adapter.writeAsync(key, nextState).catch(() => {
        // Non-fatal
      });
    }
    const subs = listeners.get(uid);
    if (subs) {
      for (const cb of subs) {
        try {
          cb(nextState);
        } catch {
          // Non-fatal
        }
      }
    }
  };

  return {
    getState(uid: string): TelemetryQueueState {
      return loadSync(uid);
    },

    async hydrateFromIndexedDb(uid: string): Promise<TelemetryQueueState> {
      const current = loadSync(uid);
      if (!adapter.readAsync) return current;
      const key = telemetryQueueCacheKey(uid);
      const idbState = await adapter.readAsync(key);
      if (!idbState) return current;
      const normalized = normalizeQueueState(idbState);
      const curCount = countPendingQueueItems(current).totalWriteOps;
      const idbCount = countPendingQueueItems(normalized).totalWriteOps;
      const curPriceKeys = Object.keys(current.todayPriceStats).length;
      const idbPriceKeys = Object.keys(normalized.todayPriceStats).length;
      // Prefer whichever store has queued items (e.g., if localStorage was cleared or IDB has more data)
      if (idbCount > curCount || (idbCount === curCount && idbPriceKeys > curPriceKeys)) {
        persist(uid, normalized);
        return normalized;
      }
      return current;
    },

    enqueuePosSale(input: EnqueuePosSaleInput): TelemetryQueueState {
      const current = loadSync(input.retailer.uid);
      const next = applyPosSaleToQueue(current, input);
      persist(input.retailer.uid, next);
      return next;
    },

    clearQueuedStockBarcodes(uid: string, barcodes: string[]): TelemetryQueueState {
      const current = loadSync(uid);
      const next = clearQueuedStockBarcodesFromState(current, barcodes);
      if (next !== current) {
        persist(uid, next);
      }
      return next;
    },

    markCommitted(uid: string, committed: CommittedTelemetryKeys): TelemetryQueueState {
      const current = loadSync(uid);
      const next = applyCommittedTelemetryKeys(current, committed);
      persist(uid, next);
      return next;
    },

    getPendingSummary(uid: string) {
      return countPendingQueueItems(loadSync(uid));
    },

    subscribe(uid: string, listener: (state: TelemetryQueueState) => void): () => void {
      let set = listeners.get(uid);
      if (!set) {
        set = new Set();
        listeners.set(uid, set);
      }
      set.add(listener);
      return () => {
        set?.delete(listener);
      };
    },
  };
}

export const telemetryFlushQueue = createTelemetryFlushQueueManager();
