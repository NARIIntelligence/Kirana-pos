import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStockIntelligenceCsv,
  classifyStockStatus,
  computeDaysOfInventory,
  computeStockIntelligence,
} from './stockIntelligence';

test('classifyStockStatus marks zero/negative as Out of Stock, 1..threshold as Low, above as Healthy', () => {
  assert.equal(classifyStockStatus(0, 5), 'Out of Stock');
  assert.equal(classifyStockStatus(-2, 5), 'Out of Stock');
  assert.equal(classifyStockStatus(1, 5), 'Low');
  assert.equal(classifyStockStatus(5, 5), 'Low');
  assert.equal(classifyStockStatus(6, 5), 'Healthy');
});

test('computeDaysOfInventory handles zero sales safely', () => {
  assert.equal(computeDaysOfInventory(100, 0), null);
  assert.equal(computeDaysOfInventory(0, 4), 0);
  assert.equal(computeDaysOfInventory(30, 2), 15);
});

test('computeStockIntelligence computes KPIs, breakdowns, hotspots, and store drilldown accurately', () => {
  const soldMap = new Map<string, number>([
    ['s1__B1', 60], // 2/day over 30d
    ['s1__B2', 30], // 1/day over 30d
    ['s2__B1', 90], // 3/day over 30d
  ]);

  const res = computeStockIntelligence({
    velocityWindowDays: 30,
    records: [
      {
        retailerUid: 's1',
        shopName: 'Alpha Mart',
        shopCategory: 'Kirana',
        state: 'Maharashtra',
        city: 'Mumbai',
        area: 'Andheri West',
        pincode: '400053',
        barcode: 'B1',
        productName: 'Soap 100g',
        brand: 'Lux',
        companyName: 'HUL',
        category: 'Personal Care',
        subCategory: 'Soaps',
        unit: '100g',
        mrp: 40,
        sellingPrice: 36,
        stockQty: 20,
        updatedAtMs: 1000,
      },
      {
        retailerUid: 's1',
        shopName: 'Alpha Mart',
        shopCategory: 'Kirana',
        state: 'Maharashtra',
        city: 'Mumbai',
        area: 'Andheri West',
        pincode: '400053',
        barcode: 'B2',
        productName: 'Shampoo 180ml',
        brand: 'Dove',
        companyName: 'HUL',
        category: 'Personal Care',
        subCategory: 'Hair Care',
        unit: '180ml',
        mrp: 200,
        sellingPrice: 185,
        stockQty: 3,
        updatedAtMs: 2000,
      },
      {
        retailerUid: 's2',
        shopName: 'Beta Store',
        shopCategory: 'Supermarket',
        state: 'Maharashtra',
        city: 'Mumbai',
        area: 'Bandra West',
        pincode: '400050',
        barcode: 'B1',
        productName: 'Soap 100g',
        brand: 'Lux',
        companyName: 'HUL',
        category: 'Personal Care',
        subCategory: 'Soaps',
        unit: '100g',
        mrp: 40,
        stockQty: 0,
        updatedAtMs: 3000,
      },
    ],
    storeSkuUnitsSold: soldMap,
  });

  assert.equal(res.kpis.totalStockUnits, 23);
  assert.equal(res.kpis.totalStockMrpValue, 20 * 40 + 3 * 200);
  assert.equal(res.kpis.totalStockSellingValue, 20 * 36 + 3 * 185);
  assert.equal(res.kpis.healthySkuCount, 1);
  assert.equal(res.kpis.lowStockSkuCount, 1);
  assert.equal(res.kpis.outOfStockSkuCount, 1);
  assert.equal(res.kpis.inStockStores, 1);
  assert.equal(res.kpis.totalStoresTracked, 2);
  assert.equal(res.kpis.inStockRatePct, 66.7);
  // 23 units / (6 units/day) = 3.8 days
  assert.equal(res.kpis.avgDaysOfInventory, 3.8);

  assert.equal(res.byArea.length, 2);
  assert.equal(res.byArea[0].label, 'Bandra West'); // OOS sorted first
  assert.equal(res.byCity.length, 1);
  assert.equal(res.byPincode.length, 2);
  assert.equal(res.byStore[0].shopName, 'Beta Store');
  assert.equal(res.byStore[1].skus[0].status, 'Low'); // Low before Healthy in s1
  assert.equal(res.topHotspots[0].barcode, 'B1');
  assert.equal(res.topHotspots[0].oosStores, 1);

  const csv = buildStockIntelligenceCsv(res, 'store');
  assert.match(csv, /Stock Selling Value \(INR\)/);
  assert.match(csv, /Alpha Mart/);
  assert.match(csv, /Beta Store/);
});

test('computeStockIntelligence supports stockStatusFilter', () => {
  const res = computeStockIntelligence({
    stockStatusFilter: 'oos',
    storeSkuUnitsSold: new Map(),
    records: [
      {
        retailerUid: 's1',
        shopName: 'Alpha',
        shopCategory: '',
        state: 'Delhi',
        city: 'New Delhi',
        area: 'Saket',
        pincode: '110017',
        barcode: 'B1',
        productName: 'A',
        brand: 'X',
        companyName: 'C',
        category: 'Cat',
        subCategory: '',
        unit: 'pcs',
        mrp: 50,
        stockQty: 12,
        updatedAtMs: 1,
      },
      {
        retailerUid: 's2',
        shopName: 'Beta',
        shopCategory: '',
        state: 'Delhi',
        city: 'New Delhi',
        area: 'Saket',
        pincode: '110017',
        barcode: 'B1',
        productName: 'A',
        brand: 'X',
        companyName: 'C',
        category: 'Cat',
        subCategory: '',
        unit: 'pcs',
        mrp: 50,
        stockQty: 0,
        updatedAtMs: 1,
      },
    ],
  });
  assert.equal(res.kpis.trackedSkuRecords, 1);
  assert.equal(res.kpis.outOfStockSkuCount, 1);
  assert.equal(res.byStore[0].shopName, 'Beta');
});

test('computeStockIntelligence preserves stores with blank geo using Unassigned labels and keeps 0-stock OOS rows', () => {
  const res = computeStockIntelligence({
    storeSkuUnitsSold: new Map(),
    records: [
      {
        retailerUid: 'prabu-uid',
        shopName: 'Prabu store',
        shopCategory: '',
        state: '',
        city: '',
        area: '',
        pincode: '',
        barcode: '8901058001122',
        productName: 'Maggi 2-Minute Noodles 70g',
        brand: 'Maggi',
        companyName: 'Nestlé India Limited',
        category: 'Noodles',
        subCategory: '',
        unit: '70g',
        mrp: 14,
        stockQty: 0,
        updatedAtMs: 5000,
      },
    ],
  });

  assert.equal(res.kpis.trackedSkuRecords, 1);
  assert.equal(res.kpis.outOfStockSkuCount, 1);
  assert.equal(res.kpis.totalStoresTracked, 1);
  assert.equal(res.byStore[0].shopName, 'Prabu store');
  assert.equal(res.byStore[0].state, 'Unassigned State');
  assert.equal(res.byStore[0].city, 'Unassigned District');
  assert.equal(res.byStore[0].pincode, 'No Pincode');
  assert.equal(res.byStore[0].skus[0].status, 'Out of Stock');
});

