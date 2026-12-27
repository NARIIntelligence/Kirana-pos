import assert from 'node:assert/strict';
import test from 'node:test';
import type { MergedProduct } from '../types/models';
import {
  countPendingQueueItems,
  createTelemetryFlushQueueManager,
  type QueueStorageAdapter,
  type TelemetryQueueState,
} from './telemetryFlushQueue';

function createMemoryStorage(): {
  adapter: QueueStorageAdapter;
  syncStore: Map<string, string>;
  idbStore: Map<string, TelemetryQueueState>;
} {
  const syncStore = new Map<string, string>();
  const idbStore = new Map<string, TelemetryQueueState>();
  return {
    syncStore,
    idbStore,
    adapter: {
      readSync: (key) => syncStore.get(key) ?? null,
      writeSync: (key, value) => {
        syncStore.set(key, value);
      },
      readAsync: async (key) => {
        const val = idbStore.get(key);
        return val ? (JSON.parse(JSON.stringify(val)) as TelemetryQueueState) : null;
      },
      writeAsync: async (key, state) => {
        idbStore.set(key, JSON.parse(JSON.stringify(state)) as TelemetryQueueState);
      },
    },
  };
}

function makeProduct(overrides: Partial<MergedProduct> = {}): MergedProduct {
  return {
    barcode: '8901058851234',
    source: 'global',
    name: 'Maggi 2-Minute Masala Noodles 70g',
    brand: 'Maggi',
    companyName: 'Nestle',
    category: 'Noodles & Pasta',
    mrp: 60,
    basePrice: 55,
    sellingPrice: 55,
    wholesaleCost: 48,
    stockQty: 100,
    mfgDate: '',
    expiryDate: '',
    unit: '70g',
    hasOverride: true,
    updatedAtMs: 1700000000000,
    ...overrides,
  };
}

const RETAILER = {
  uid: 'ret_test_1',
  shopName: 'Sharma Kirana',
  state: 'Delhi',
  city: 'New Delhi',
  pincode: '110001',
};

test('10 separate POS bills for the same barcode coalesce into 1 override, 1 market_stock_current, and 1 market_sales_daily write', () => {
  const { adapter } = createMemoryStorage();
  const queue = createTelemetryFlushQueueManager(adapter);
  const product = makeProduct({ stockQty: 100, sellingPrice: 55, mrp: 60, wholesaleCost: 48 });
  const mergedMap = new Map<string, MergedProduct>([[product.barcode, product]]);

  for (let i = 0; i < 10; i++) {
    queue.enqueuePosSale({
      retailer: RETAILER,
      dateKey: '2026-04-12',
      monthKey: '2026-04',
      paymentMode: i % 2 === 0 ? 'Cash' : 'UPI',
      grandTotal: 55,
      totalCost: 48,
      profit: 7,
      items: [
        {
          barcode: product.barcode,
          name: product.name,
          qty: 1,
          mrp: 60,
          sellingPrice: 55,
          costPrice: 48,
          lineTotal: 55,
        },
      ],
      mergedMap,
      nowMs: 1700000000000 + i * 1000,
    });
  }

  const state = queue.getState(RETAILER.uid);
  assert.equal(Object.keys(state.pendingOverrides).length, 1);
  assert.equal(Object.keys(state.pendingMarketStock).length, 1);
  assert.equal(Object.keys(state.pendingMarketSales).length, 1);
  assert.equal(Object.keys(state.pendingDailyPnl).length, 1);

  // Stock deducted sequentially from 100 -> 90 across 10 bills
  assert.equal(state.pendingOverrides[product.barcode].stockQty, 90);
  assert.equal(state.pendingMarketStock[product.barcode].stockQty, 90);

  // Coalesced additive sales deltas
  const salesKey = `2026-04-12_${product.barcode}`;
  const sales = state.pendingMarketSales[salesKey];
  assert.equal(sales.unitsSoldDelta, 10);
  assert.equal(sales.revenueDelta, 550);
  assert.equal(sales.mrpValueDelta, 600);
  assert.equal(sales.priceDiscountDelta, 50);
  assert.equal(sales.billCountDelta, 10);
  assert.equal(sales.minSellingPrice, 55);
  assert.equal(sales.maxSellingPrice, 55);
  assert.equal(sales.avgSellingPrice, 55);

  // Coalesced daily_pnl deltas
  const pnl = state.pendingDailyPnl['2026-04-12'];
  assert.equal(pnl.billCountDelta, 10);
  assert.equal(pnl.salesRevenueDelta, 550);
  assert.equal(pnl.salesCostDelta, 480);
  assert.equal(pnl.salesProfitDelta, 70);
  assert.equal(pnl.cashDelta, 275);
  assert.equal(pnl.upiDelta, 275);
  assert.equal(pnl.cardDelta, 0);

  const summary = countPendingQueueItems(state);
  assert.equal(summary.uniqueSkuCount, 1);
  assert.equal(summary.totalWriteOps, 4); // 1 override + 1 stock + 1 sales + 1 daily_pnl
});

test('computes exact minSellingPrice, maxSellingPrice, and weighted avgSellingPrice across mixed-price bills with zero Firestore reads', () => {
  const { adapter } = createMemoryStorage();
  const queue = createTelemetryFlushQueueManager(adapter);
  const product = makeProduct({ stockQty: 50, sellingPrice: 60, mrp: 60, wholesaleCost: 45 });
  const mergedMap = new Map<string, MergedProduct>([[product.barcode, product]]);

  // Bill 1: 2 units @ ₹60
  queue.enqueuePosSale({
    retailer: RETAILER,
    dateKey: '2026-04-12',
    monthKey: '2026-04',
    paymentMode: 'Cash',
    grandTotal: 120,
    totalCost: 90,
    profit: 30,
    items: [
      {
        barcode: product.barcode,
        name: product.name,
        qty: 2,
        mrp: 60,
        sellingPrice: 60,
        costPrice: 45,
        lineTotal: 120,
      },
    ],
    mergedMap,
    nowMs: 1700000001000,
  });

  // Simulate flushing Bill 1 before Bill 2 happens later the same day
  const beforeFlush = queue.getState(RETAILER.uid);
  const salesKey = `2026-04-12_${product.barcode}`;
  const b1Sales = beforeFlush.pendingMarketSales[salesKey];
  queue.markCommitted(RETAILER.uid, {
    overrides: [{ barcode: product.barcode, updatedAtMs: beforeFlush.pendingOverrides[product.barcode].updatedAtMs }],
    marketStock: [{ barcode: product.barcode, updatedAtMs: beforeFlush.pendingMarketStock[product.barcode].updatedAtMs }],
    marketSales: [
      {
        key: salesKey,
        unitsSoldDelta: b1Sales.unitsSoldDelta,
        revenueDelta: b1Sales.revenueDelta,
        mrpValueDelta: b1Sales.mrpValueDelta,
        priceDiscountDelta: b1Sales.priceDiscountDelta,
        billCountDelta: b1Sales.billCountDelta,
      },
    ],
    dailyPnl: [
      {
        dateKey: '2026-04-12',
        salesRevenueDelta: 120,
        salesCostDelta: 90,
        salesProfitDelta: 30,
        billCountDelta: 1,
        cashDelta: 120,
        upiDelta: 0,
        cardDelta: 0,
      },
    ],
  });

  // Bill 2 later same day: 3 units @ ₹50
  // Combined day total: 2 @ ₹60 + 3 @ ₹50 = 5 units, ₹270 revenue -> min=50, max=60, avg=54.00
  queue.enqueuePosSale({
    retailer: RETAILER,
    dateKey: '2026-04-12',
    monthKey: '2026-04',
    paymentMode: 'UPI',
    grandTotal: 150,
    totalCost: 135,
    profit: 15,
    items: [
      {
        barcode: product.barcode,
        name: product.name,
        qty: 3,
        mrp: 60,
        sellingPrice: 50,
        costPrice: 45,
        lineTotal: 150,
      },
    ],
    mergedMap,
    nowMs: 1700000002000,
  });

  const afterBill2 = queue.getState(RETAILER.uid);
  const s2 = afterBill2.pendingMarketSales[salesKey];
  assert.equal(s2.unitsSoldDelta, 3);
  assert.equal(s2.revenueDelta, 150);
  assert.equal(s2.minSellingPrice, 50);
  assert.equal(s2.maxSellingPrice, 60);
  assert.equal(s2.avgSellingPrice, 54);
});

test('persists queue across app reload and clears ONLY committed keys on partial batch failure', async () => {
  const storage = createMemoryStorage();
  const queueBeforeReload = createTelemetryFlushQueueManager(storage.adapter);
  const p1 = makeProduct({ barcode: 'SKU001', name: 'Item One', stockQty: 20, sellingPrice: 40, mrp: 40 });
  const p2 = makeProduct({ barcode: 'SKU002', name: 'Item Two', stockQty: 30, sellingPrice: 100, mrp: 100 });
  const mergedMap = new Map<string, MergedProduct>([
    [p1.barcode, p1],
    [p2.barcode, p2],
  ]);

  queueBeforeReload.enqueuePosSale({
    retailer: RETAILER,
    dateKey: '2026-04-12',
    monthKey: '2026-04',
    paymentMode: 'Card',
    grandTotal: 140,
    totalCost: 100,
    profit: 40,
    items: [
      { barcode: p1.barcode, name: p1.name, qty: 1, mrp: 40, sellingPrice: 40, costPrice: 30, lineTotal: 40 },
      { barcode: p2.barcode, name: p2.name, qty: 1, mrp: 100, sellingPrice: 100, costPrice: 70, lineTotal: 100 },
    ],
    mergedMap,
    nowMs: 1700000010000,
  });

  // Simulate abrupt browser close + fresh reload with a brand-new manager instance
  const queueAfterReload = createTelemetryFlushQueueManager(storage.adapter);
  const recovered = await queueAfterReload.hydrateFromIndexedDb(RETAILER.uid);

  assert.equal(Object.keys(recovered.pendingOverrides).length, 2);
  assert.equal(recovered.pendingOverrides.SKU001.stockQty, 19);
  assert.equal(recovered.pendingOverrides.SKU002.stockQty, 29);

  // Simulate partial batch failure: Chunk 1 (SKU001) commits, Chunk 2 (SKU002 + daily_pnl) fails
  const s1Key = '2026-04-12_SKU001';
  const s1 = recovered.pendingMarketSales[s1Key];
  queueAfterReload.markCommitted(RETAILER.uid, {
    overrides: [{ barcode: 'SKU001', updatedAtMs: recovered.pendingOverrides.SKU001.updatedAtMs }],
    marketStock: [{ barcode: 'SKU001', updatedAtMs: recovered.pendingMarketStock.SKU001.updatedAtMs }],
    marketSales: [
      {
        key: s1Key,
        unitsSoldDelta: s1.unitsSoldDelta,
        revenueDelta: s1.revenueDelta,
        mrpValueDelta: s1.mrpValueDelta,
        priceDiscountDelta: s1.priceDiscountDelta,
        billCountDelta: s1.billCountDelta,
      },
    ],
  });

  // Verify SKU001 was cleared, while SKU002 and daily_pnl remain durably queued
  const remaining = queueAfterReload.getState(RETAILER.uid);
  assert.equal(remaining.pendingOverrides.SKU001, undefined);
  assert.equal(remaining.pendingMarketStock.SKU001, undefined);
  assert.equal(remaining.pendingMarketSales[s1Key], undefined);

  assert.equal(remaining.pendingOverrides.SKU002.stockQty, 29);
  assert.equal(remaining.pendingMarketStock.SKU002.stockQty, 29);
  assert.equal(remaining.pendingMarketSales['2026-04-12_SKU002'].unitsSoldDelta, 1);
  assert.equal(remaining.pendingDailyPnl['2026-04-12'].cardDelta, 140);

  // Also verify manual override clears only overlapping queued stock without touching sales deltas
  queueAfterReload.clearQueuedStockBarcodes(RETAILER.uid, ['SKU002']);
  const afterManualEdit = queueAfterReload.getState(RETAILER.uid);
  assert.equal(afterManualEdit.pendingOverrides.SKU002, undefined);
  assert.equal(afterManualEdit.pendingMarketStock.SKU002, undefined);
  assert.equal(afterManualEdit.pendingMarketSales['2026-04-12_SKU002'].unitsSoldDelta, 1);
});
