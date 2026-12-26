import { safeTimestampToIso, safeTimestampToMillis } from './timestamp.ts';

export type StockStatus = 'Healthy' | 'Low' | 'Out of Stock';
export type StockFilterStatus = 'all' | 'oos' | 'low' | 'healthy';

export const DEFAULT_LOW_STOCK_THRESHOLD = 5;
export const STOCK_VELOCITY_WINDOW_DAYS = 30;

export interface StockRecordInput {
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
  subCategory: string;
  unit: string;
  mrp: number;
  sellingPrice?: number | null;
  stockQty: number;
  lowStockThreshold?: number;
  updatedAtMs: number;
}

export interface StockSkuDetailRow {
  barcode: string;
  productName: string;
  brand: string;
  companyName: string;
  category: string;
  unit: string;
  mrp: number;
  listedSellingPrice: number | null;
  stockQty: number;
  stockMrpValue: number;
  stockSellingValue: number;
  avgDailySales: number;
  daysOfSupply: number | null;
  status: StockStatus;
  updatedAtMs: number;
  updatedAt: string | null;
}

export interface StockBreakdownRow {
  key: string;
  label: string;
  sublabel: string;
  state: string;
  city: string;
  area: string;
  pincode: string;
  storeCount: number;
  skuCount: number;
  totalStockUnits: number;
  totalStockMrpValue: number;
  totalStockSellingValue: number;
  healthyCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  inStockRatePct: number;
  avgDaysOfInventory: number | null;
}

export interface StockStoreRow {
  retailerUid: string;
  shopName: string;
  shopCategory: string;
  state: string;
  city: string;
  area: string;
  pincode: string;
  skuCount: number;
  totalStockUnits: number;
  totalStockMrpValue: number;
  totalStockSellingValue: number;
  healthyCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  inStockRatePct: number;
  avgDaysOfInventory: number | null;
  lastUpdatedMs: number;
  lastStockUpdate: string | null;
  skus: StockSkuDetailRow[];
}

export interface StockSummaryKpis {
  totalStockUnits: number;
  totalStockMrpValue: number;
  totalStockSellingValue: number;
  inStockStores: number;
  totalStoresTracked: number;
  trackedSkuRecords: number;
  healthySkuCount: number;
  lowStockSkuCount: number;
  outOfStockSkuCount: number;
  inStockRatePct: number;
  avgDaysOfInventory: number | null;
}

export interface StockIntelligenceResponse {
  generatedAt: string;
  lastStockUpdate: string | null;
  source: 'market_stock_current' | 'overrides_fallback' | 'hybrid';
  velocityWindowDays: number;
  stockStatusFilter: StockFilterStatus;
  kpis: StockSummaryKpis;
  byArea: StockBreakdownRow[];
  byCity: StockBreakdownRow[];
  byPincode: StockBreakdownRow[];
  byStore: StockStoreRow[];
  topHotspots: Array<{
    barcode: string;
    productName: string;
    brand: string;
    area: string;
    city: string;
    pincode: string;
    oosStores: number;
    lowStores: number;
    totalStockUnits: number;
  }>;
  dataNote: string;
}

function round1(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function classifyStockStatus(
  stockQty: number,
  lowStockThreshold: number = DEFAULT_LOW_STOCK_THRESHOLD,
): StockStatus {
  const qty = Number.isFinite(stockQty) ? stockQty : 0;
  const threshold =
    Number.isFinite(lowStockThreshold) && lowStockThreshold > 0
      ? lowStockThreshold
      : DEFAULT_LOW_STOCK_THRESHOLD;
  if (qty <= 0) return 'Out of Stock';
  if (qty <= threshold) return 'Low';
  return 'Healthy';
}

export function computeDaysOfInventory(
  totalStockUnits: number,
  avgDailyUnitsSold: number,
): number | null {
  const daily = Number.isFinite(avgDailyUnitsSold) ? avgDailyUnitsSold : 0;
  if (daily <= 0) return null;
  const stock = Number.isFinite(totalStockUnits) ? totalStockUnits : 0;
  if (stock <= 0) return 0;
  return round1(stock / daily);
}

function matchesStatusFilter(status: StockStatus, filter: StockFilterStatus): boolean {
  if (filter === 'all') return true;
  if (filter === 'oos') return status === 'Out of Stock';
  if (filter === 'low') return status === 'Low';
  return status === 'Healthy';
}

const STATUS_SEVERITY: Record<StockStatus, number> = {
  'Out of Stock': 0,
  Low: 1,
  Healthy: 2,
};

export interface ComputeStockIntelligenceInput {
  records: StockRecordInput[];
  /** Map keyed by `${retailerUid}__${barcode}` -> total units sold in velocity window. */
  storeSkuUnitsSold: Map<string, number>;
  /** Optional map keyed by `${barcode}` -> total units sold in velocity window (fallback if store has no sales). */
  velocityWindowDays?: number;
  stockStatusFilter?: StockFilterStatus;
  source?: 'market_stock_current' | 'overrides_fallback' | 'hybrid';
}

interface BucketAcc {
  key: string;
  label: string;
  sublabel: string;
  state: string;
  city: string;
  area: string;
  pincode: string;
  stores: Set<string>;
  skus: Set<string>;
  totalStockUnits: number;
  totalStockMrpValue: number;
  totalStockSellingValue: number;
  totalDailySales: number;
  healthyCount: number;
  lowStockCount: number;
  outOfStockCount: number;
}

function finalizeBucket(acc: BucketAcc): StockBreakdownRow {
  const recordTotal = acc.healthyCount + acc.lowStockCount + acc.outOfStockCount;
  const inStockCount = acc.healthyCount + acc.lowStockCount;
  return {
    key: acc.key,
    label: acc.label,
    sublabel: acc.sublabel,
    state: acc.state,
    city: acc.city,
    area: acc.area,
    pincode: acc.pincode,
    storeCount: acc.stores.size,
    skuCount: acc.skus.size,
    totalStockUnits: round2(acc.totalStockUnits),
    totalStockMrpValue: round2(acc.totalStockMrpValue),
    totalStockSellingValue: round2(acc.totalStockSellingValue),
    healthyCount: acc.healthyCount,
    lowStockCount: acc.lowStockCount,
    outOfStockCount: acc.outOfStockCount,
    inStockRatePct: recordTotal > 0 ? round1((inStockCount / recordTotal) * 100) : 0,
    avgDaysOfInventory: computeDaysOfInventory(acc.totalStockUnits, acc.totalDailySales),
  };
}

function addToBucket(
  map: Map<string, BucketAcc>,
  key: string,
  meta: Pick<BucketAcc, 'label' | 'sublabel' | 'state' | 'city' | 'area' | 'pincode'>,
  rec: StockRecordInput,
  status: StockStatus,
  mrpValue: number,
  sellingValue: number,
  dailySales: number,
): void {
  let acc = map.get(key);
  if (!acc) {
    acc = {
      key,
      label: meta.label,
      sublabel: meta.sublabel,
      state: meta.state,
      city: meta.city,
      area: meta.area,
      pincode: meta.pincode,
      stores: new Set(),
      skus: new Set(),
      totalStockUnits: 0,
      totalStockMrpValue: 0,
      totalStockSellingValue: 0,
      totalDailySales: 0,
      healthyCount: 0,
      lowStockCount: 0,
      outOfStockCount: 0,
    };
    map.set(key, acc);
  }
  acc.stores.add(rec.retailerUid);
  acc.skus.add(rec.barcode);
  acc.totalStockUnits += Math.max(0, rec.stockQty);
  acc.totalStockMrpValue += mrpValue;
  acc.totalStockSellingValue += sellingValue;
  acc.totalDailySales += dailySales;
  if (status === 'Out of Stock') acc.outOfStockCount += 1;
  else if (status === 'Low') acc.lowStockCount += 1;
  else acc.healthyCount += 1;
}

export function computeStockIntelligence(
  input: ComputeStockIntelligenceInput,
): StockIntelligenceResponse {
  const windowDays = Math.max(1, input.velocityWindowDays || STOCK_VELOCITY_WINDOW_DAYS);
  const statusFilter: StockFilterStatus = input.stockStatusFilter || 'all';

  const areaMap = new Map<string, BucketAcc>();
  const cityMap = new Map<string, BucketAcc>();
  const pincodeMap = new Map<string, BucketAcc>();
  const storeMap = new Map<
    string,
    {
      retailerUid: string;
      shopName: string;
      shopCategory: string;
      state: string;
      city: string;
      area: string;
      pincode: string;
      totalStockUnits: number;
      totalStockMrpValue: number;
      totalStockSellingValue: number;
      totalDailySales: number;
      healthyCount: number;
      lowStockCount: number;
      outOfStockCount: number;
      lastUpdatedMs: number;
      skus: StockSkuDetailRow[];
    }
  >();

  const hotspotMap = new Map<
    string,
    {
      barcode: string;
      productName: string;
      brand: string;
      area: string;
      city: string;
      pincode: string;
      oosStores: number;
      lowStores: number;
      totalStockUnits: number;
    }
  >();

  const inStockStoresSet = new Set<string>();
  const allStoresSet = new Set<string>();

  let totalStockUnits = 0;
  let totalStockMrpValue = 0;
  let totalStockSellingValue = 0;
  let totalDailySales = 0;
  let healthySkuCount = 0;
  let lowStockSkuCount = 0;
  let outOfStockSkuCount = 0;
  let trackedSkuRecords = 0;

  for (const rec of input.records) {
    const stockQty = Number.isFinite(rec.stockQty) ? round2(rec.stockQty) : 0;
    const clampedStock = Math.max(0, stockQty);
    const mrp = Number.isFinite(rec.mrp) ? Math.max(0, rec.mrp) : 0;
    const mrpValue = round2(clampedStock * mrp);
    const listedSellingPrice =
      rec.sellingPrice !== undefined &&
      rec.sellingPrice !== null &&
      Number.isFinite(rec.sellingPrice) &&
      rec.sellingPrice > 0
        ? round2(rec.sellingPrice)
        : null;
    const sellingUnitPrice = listedSellingPrice ?? mrp;
    const sellingValue = round2(clampedStock * sellingUnitPrice);
    const status = classifyStockStatus(stockQty, rec.lowStockThreshold);

    if (!matchesStatusFilter(status, statusFilter)) {
      continue;
    }

    const soldKey = `${rec.retailerUid}__${rec.barcode}`;
    const soldInWindow = Math.max(0, input.storeSkuUnitsSold.get(soldKey) || 0);
    const avgDailySales = round2(soldInWindow / windowDays);
    const daysOfSupply = computeDaysOfInventory(clampedStock, avgDailySales);

    trackedSkuRecords += 1;
    allStoresSet.add(rec.retailerUid);
    if (stockQty > 0) inStockStoresSet.add(rec.retailerUid);

    totalStockUnits += clampedStock;
    totalStockMrpValue += mrpValue;
    totalStockSellingValue += sellingValue;
    totalDailySales += avgDailySales;
    if (status === 'Out of Stock') outOfStockSkuCount += 1;
    else if (status === 'Low') lowStockSkuCount += 1;
    else healthySkuCount += 1;

    const cleanState = rec.state.trim() || 'Unassigned State';
    const cleanCity = rec.city.trim() || 'Unassigned District';
    const cleanPin = rec.pincode.trim() || 'No Pincode';
    const cleanArea =
      rec.area.trim() || (cleanPin !== 'No Pincode' ? `${cleanCity} (${cleanPin})` : cleanCity);

    addToBucket(
      areaMap,
      `${cleanPin}::${cleanArea.toLowerCase()}`,
      {
        label: cleanArea,
        sublabel: `${cleanCity}, ${cleanState}${cleanPin !== 'No Pincode' ? ` · ${cleanPin}` : ''}`,
        state: cleanState,
        city: cleanCity,
        area: cleanArea,
        pincode: cleanPin,
      },
      { ...rec, stockQty: clampedStock },
      status,
      mrpValue,
      sellingValue,
      avgDailySales,
    );

    addToBucket(
      cityMap,
      `${cleanState.toLowerCase()}::${cleanCity.toLowerCase()}`,
      {
        label: cleanCity,
        sublabel: cleanState,
        state: cleanState,
        city: cleanCity,
        area: '',
        pincode: '',
      },
      { ...rec, stockQty: clampedStock },
      status,
      mrpValue,
      sellingValue,
      avgDailySales,
    );

    addToBucket(
      pincodeMap,
      cleanPin,
      {
        label: cleanPin,
        sublabel: cleanArea !== cleanPin ? `${cleanArea} · ${cleanCity}, ${cleanState}` : `${cleanCity}, ${cleanState}`,
        state: cleanState,
        city: cleanCity,
        area: cleanArea,
        pincode: cleanPin,
      },
      { ...rec, stockQty: clampedStock },
      status,
      mrpValue,
      sellingValue,
      avgDailySales,
    );

    const safeRecUpdatedMs = safeTimestampToMillis(rec.updatedAtMs);
    let store = storeMap.get(rec.retailerUid);
    if (!store) {
      store = {
        retailerUid: rec.retailerUid,
        shopName: rec.shopName || 'Retail Store',
        shopCategory: rec.shopCategory || 'Kirana / General',
        state: cleanState,
        city: cleanCity,
        area: cleanArea,
        pincode: cleanPin,
        totalStockUnits: 0,
        totalStockMrpValue: 0,
        totalStockSellingValue: 0,
        totalDailySales: 0,
        healthyCount: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
        lastUpdatedMs: safeRecUpdatedMs,
        skus: [],
      };
      storeMap.set(rec.retailerUid, store);
    }
    store.totalStockUnits += clampedStock;
    store.totalStockMrpValue += mrpValue;
    store.totalStockSellingValue += sellingValue;
    store.totalDailySales += avgDailySales;
    if (safeRecUpdatedMs > store.lastUpdatedMs) store.lastUpdatedMs = safeRecUpdatedMs;
    if (status === 'Out of Stock') store.outOfStockCount += 1;
    else if (status === 'Low') store.lowStockCount += 1;
    else store.healthyCount += 1;

    store.skus.push({
      barcode: rec.barcode,
      productName: rec.productName,
      brand: rec.brand,
      companyName: rec.companyName,
      category: rec.category,
      unit: rec.unit || 'pcs',
      mrp,
      listedSellingPrice,
      stockQty,
      stockMrpValue: mrpValue,
      stockSellingValue: sellingValue,
      avgDailySales,
      daysOfSupply,
      status,
      updatedAtMs: safeRecUpdatedMs,
      updatedAt: safeTimestampToIso(safeRecUpdatedMs),
    });

    if (status === 'Out of Stock' || status === 'Low') {
      const hKey = `${rec.barcode}::${cleanPin}`;
      const existing = hotspotMap.get(hKey) || {
        barcode: rec.barcode,
        productName: rec.productName,
        brand: rec.brand,
        area: cleanArea,
        city: cleanCity,
        pincode: cleanPin,
        oosStores: 0,
        lowStores: 0,
        totalStockUnits: 0,
      };
      if (status === 'Out of Stock') existing.oosStores += 1;
      else existing.lowStores += 1;
      existing.totalStockUnits = round2(existing.totalStockUnits + clampedStock);
      hotspotMap.set(hKey, existing);
    }
  }

  const byArea = Array.from(areaMap.values())
    .map(finalizeBucket)
    .sort((a, b) => b.outOfStockCount - a.outOfStockCount || b.lowStockCount - a.lowStockCount || b.totalStockUnits - a.totalStockUnits);

  const byCity = Array.from(cityMap.values())
    .map(finalizeBucket)
    .sort((a, b) => b.outOfStockCount - a.outOfStockCount || b.lowStockCount - a.lowStockCount || b.totalStockUnits - a.totalStockUnits);

  const byPincode = Array.from(pincodeMap.values())
    .map(finalizeBucket)
    .sort((a, b) => b.outOfStockCount - a.outOfStockCount || b.lowStockCount - a.lowStockCount || b.totalStockUnits - a.totalStockUnits);

  const byStore: StockStoreRow[] = Array.from(storeMap.values())
    .map((s) => {
      const count = s.healthyCount + s.lowStockCount + s.outOfStockCount;
      const inStock = s.healthyCount + s.lowStockCount;
      s.skus.sort(
        (a, b) =>
          STATUS_SEVERITY[a.status] - STATUS_SEVERITY[b.status] ||
          a.stockQty - b.stockQty ||
          a.productName.localeCompare(b.productName),
      );
      return {
        retailerUid: s.retailerUid,
        shopName: s.shopName,
        shopCategory: s.shopCategory,
        state: s.state,
        city: s.city,
        area: s.area,
        pincode: s.pincode,
        skuCount: s.skus.length,
        totalStockUnits: round2(s.totalStockUnits),
        totalStockMrpValue: round2(s.totalStockMrpValue),
        totalStockSellingValue: round2(s.totalStockSellingValue),
        healthyCount: s.healthyCount,
        lowStockCount: s.lowStockCount,
        outOfStockCount: s.outOfStockCount,
        inStockRatePct: count > 0 ? round1((inStock / count) * 100) : 0,
        avgDaysOfInventory: computeDaysOfInventory(s.totalStockUnits, s.totalDailySales),
        lastUpdatedMs: s.lastUpdatedMs,
        lastStockUpdate: safeTimestampToIso(s.lastUpdatedMs),
        skus: s.skus,
      };
    })
    .sort(
      (a, b) =>
        b.outOfStockCount - a.outOfStockCount ||
        b.lowStockCount - a.lowStockCount ||
        b.totalStockUnits - a.totalStockUnits,
    );

  const topHotspots = Array.from(hotspotMap.values())
    .sort((a, b) => b.oosStores - a.oosStores || b.lowStores - a.lowStores || a.totalStockUnits - b.totalStockUnits)
    .slice(0, 15);

  const inStockCountTotal = healthySkuCount + lowStockSkuCount;
  const src = input.source || 'market_stock_current';
  const maxStoreUpdatedMs = byStore.reduce((mx, s) => Math.max(mx, s.lastUpdatedMs || 0), 0);

  return {
    generatedAt: safeTimestampToIso(Date.now()) || new Date().toISOString(),
    lastStockUpdate: safeTimestampToIso(maxStoreUpdatedMs),
    source: src,
    velocityWindowDays: windowDays,
    stockStatusFilter: statusFilter,
    kpis: {
      totalStockUnits: round2(totalStockUnits),
      totalStockMrpValue: round2(totalStockMrpValue),
      totalStockSellingValue: round2(totalStockSellingValue),
      inStockStores: inStockStoresSet.size,
      totalStoresTracked: allStoresSet.size,
      trackedSkuRecords,
      healthySkuCount,
      lowStockSkuCount,
      outOfStockSkuCount,
      inStockRatePct: trackedSkuRecords > 0 ? round1((inStockCountTotal / trackedSkuRecords) * 100) : 0,
      avgDaysOfInventory: computeDaysOfInventory(totalStockUnits, totalDailySales),
    },
    byArea,
    byCity,
    byPincode,
    byStore,
    topHotspots,
    dataNote:
      src === 'overrides_fallback'
        ? 'Showing live stock from retailer inventory overrides (updates automatically as stores bill or restock).'
        : src === 'hybrid'
          ? 'Combined live stock rollup with legacy retailer inventory overrides.'
          : 'Live retailer stock units synchronized across POS billing, inventory edits, and wholesale purchases.',
  };
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildStockIntelligenceCsv(
  data: StockIntelligenceResponse,
  level: 'area' | 'city' | 'pincode' | 'store',
): string {
  if (level === 'store') {
    const header = [
      'Store Name',
      'Category',
      'Area / Locality',
      'City / District',
      'State',
      'Pincode',
      'Tracked SKUs',
      'Stock Units',
      'Stock MRP Value (INR)',
      'Stock Selling Value (INR)',
      'Healthy SKUs',
      'Low Stock SKUs',
      'Out of Stock SKUs',
      'In-Stock Rate (%)',
      'Avg DOI (Days)',
    ];
    const rows = data.byStore.map((s) => [
      s.shopName,
      s.shopCategory,
      s.area,
      s.city,
      s.state,
      s.pincode,
      s.skuCount,
      s.totalStockUnits,
      s.totalStockMrpValue,
      s.totalStockSellingValue,
      s.healthyCount,
      s.lowStockCount,
      s.outOfStockCount,
      s.inStockRatePct,
      s.avgDaysOfInventory ?? '',
    ]);
    return [header.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))].join('\n');
  }

  const list = level === 'area' ? data.byArea : level === 'city' ? data.byCity : data.byPincode;
  const labelHeader = level === 'area' ? 'Area / Locality' : level === 'city' ? 'City / District' : 'Pincode';
  const header = [
    labelHeader,
    'City / District',
    'State',
    'Pincode',
    'Active Stores',
    'Tracked SKUs',
    'Stock Units',
    'Stock MRP Value (INR)',
    'Stock Selling Value (INR)',
    'Healthy SKUs',
    'Low Stock SKUs',
    'Out of Stock SKUs',
    'In-Stock Rate (%)',
    'Avg DOI (Days)',
  ];
  const rows = list.map((b) => [
    b.label,
    b.city,
    b.state,
    b.pincode,
    b.storeCount,
    b.skuCount,
    b.totalStockUnits,
    b.totalStockMrpValue,
    b.totalStockSellingValue,
    b.healthyCount,
    b.lowStockCount,
    b.outOfStockCount,
    b.inStockRatePct,
    b.avgDaysOfInventory ?? '',
  ]);
  return [header.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))].join('\n');
}
