import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addOrIncrementCartItem,
  computeProfitAndLoss,
  computeSalesTotals,
  computeWholesaleStockDeltas,
  updateCartItemPrice,
  updateCartItemQty,
} from './billing';
import { MergedProduct, SalesBill, WholesaleBill } from '../types/models';

const itemA: MergedProduct = {
  barcode: '890001',
  source: 'global',
  name: 'Soap Bar',
  brand: 'Lux',
  category: 'FMCG',
  mrp: 50,
  basePrice: 32,
  sellingPrice: 45,
  wholesaleCost: 30,
  stockQty: 10,
  mfgDate: '',
  expiryDate: '',
  unit: 'pcs',
  hasOverride: true,
  updatedAtMs: 1,
};

test('POS cart increments quantity on repeat scans and computes profit accurately', () => {
  let cart = addOrIncrementCartItem([], itemA);
  cart = addOrIncrementCartItem(cart, itemA);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].qty, 2);
  assert.equal(cart[0].lineTotal, 90);

  cart = updateCartItemPrice(cart, '890001', 42);
  assert.equal(cart[0].lineTotal, 84);

  const totals = computeSalesTotals(cart);
  assert.equal(totals.grandTotal, 84);
  assert.equal(totals.totalCost, 60);
  assert.equal(totals.profit, 24);
  assert.equal(totals.mrpSavings, 16);

  cart = updateCartItemQty(cart, '890001', 0);
  assert.equal(cart.length, 0);
});

test('computeWholesaleStockDeltas calculates create, edit, and delete stock adjustments', () => {
  const createDeltas = computeWholesaleStockDeltas([], [
    { barcode: 'A', name: 'Item A', qty: 10, unitCost: 22, lineTotal: 220 },
  ]);
  assert.deepEqual(createDeltas, [{ barcode: 'A', qtyDelta: 10, latestUnitCost: 22 }]);

  const editDeltas = computeWholesaleStockDeltas(
    [
      { barcode: 'A', name: 'Item A', qty: 10, unitCost: 22, lineTotal: 220 },
      { barcode: 'B', name: 'Item B', qty: 5, unitCost: 10, lineTotal: 50 },
    ],
    [{ barcode: 'A', name: 'Item A', qty: 14, unitCost: 24, lineTotal: 336 }],
  );
  const deltaA = editDeltas.find((d) => d.barcode === 'A')!;
  const deltaB = editDeltas.find((d) => d.barcode === 'B')!;
  assert.equal(deltaA.qtyDelta, 4);
  assert.equal(deltaA.latestUnitCost, 24);
  assert.equal(deltaB.qtyDelta, -5);

  const deleteDeltas = computeWholesaleStockDeltas(
    [{ barcode: 'A', name: 'Item A', qty: 14, unitCost: 24, lineTotal: 336 }],
    [],
  );
  assert.deepEqual(deleteDeltas, [{ barcode: 'A', qtyDelta: -14 }]);
});

test('computeProfitAndLoss filters by date range and computes margin percent', () => {
  const inRangeMs = new Date(2026, 11, 25, 10, 0, 0).getTime();
  const outRangeMs = new Date(2026, 10, 10, 10, 0, 0).getTime();

  const sales: SalesBill[] = [
    {
      id: 's1',
      billNo: 'INV-1',
      items: [],
      grandTotal: 1000,
      totalCost: 750,
      profit: 250,
      paymentMode: 'UPI',
      createdAtMs: inRangeMs,
    },
    {
      id: 's2',
      billNo: 'INV-2',
      items: [],
      grandTotal: 500,
      totalCost: 400,
      profit: 100,
      paymentMode: 'Cash',
      createdAtMs: outRangeMs,
    },
  ];

  const wholesale: WholesaleBill[] = [
    {
      id: 'w1',
      supplierName: 'Dist Co',
      invoiceNo: 'D-1',
      date: '2026-12-25',
      items: [],
      totalAmount: 1800,
      createdAtMs: inRangeMs,
      updatedAtMs: inRangeMs,
    },
  ];

  const summary = computeProfitAndLoss(sales, wholesale, '2026-12-25', '2026-12-25');
  assert.equal(summary.totalSales, 1000);
  assert.equal(summary.totalCOGS, 750);
  assert.equal(summary.totalWholesale, 1800);
  assert.equal(summary.netProfit, 250);
  assert.equal(summary.marginPercent, 25);
});
