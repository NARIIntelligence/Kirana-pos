import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addOrIncrementCartItem,
  addOrIncrementLooseCartItem,
  buildAdHocCartItem,
  buildLooseBarcode,
  buildWhatsAppBillUrl,
  buildWhatsAppShareUrl,
  calculateWeightPrice,
  computeProfitAndLoss,
  computeSalesBillsSummary,
  computeSalesTotals,
  computeWholesaleStockDeltas,
  detectUnmatchedWeightShorthand,
  findExistingLooseProduct,
  formatReceiptQty,
  formatReceiptWeightCalculation,
  formatWhatsAppBillText,
  isLooseProduct,
  normalizeIndianMobile,
  parseQuickAdditionalItems,
  updateCartItemPrice,
  updateCartItemQty,
  validateOptionalIndianMobile,
} from './billing';
import { applyPosSaleToQueue, createEmptyTelemetryQueueState } from './telemetryFlushQueue';
import { FIELD_LIMITS, MergedProduct, SalesBill, WholesaleBill } from '../types/models';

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

test('parseQuickAdditionalItems parses shorthand comma/newline/qtyxprice entries accurately', () => {
  const parsed = parseQuickAdditionalItems('atta 100, maida 50\nSugar 2kg 90, Loose Oil - 140, Atta 2x50');
  assert.equal(parsed.length, 5);
  assert.deepEqual(parsed[0], { name: 'Atta', qty: 1, sellingPrice: 100, lineTotal: 100 });
  assert.deepEqual(parsed[1], { name: 'Maida', qty: 1, sellingPrice: 50, lineTotal: 50 });
  assert.deepEqual(parsed[2], { name: 'Sugar 2kg', qty: 1, sellingPrice: 90, lineTotal: 90 });
  assert.deepEqual(parsed[3], { name: 'Loose Oil', qty: 1, sellingPrice: 140, lineTotal: 140 });
  assert.deepEqual(parsed[4], { name: 'Atta', qty: 2, sellingPrice: 50, lineTotal: 100 });

  // Gracefully ignores invalid or zero-price fragments
  assert.deepEqual(parseQuickAdditionalItems('justtext, , item 0, Rice 1.5 x 60'), [
    { name: 'Rice', qty: 1.5, sellingPrice: 60, lineTotal: 90 },
  ]);
});

test('parseQuickAdditionalItems handles Indian kirana currency and unit shorthand', () => {
  assert.deepEqual(parseQuickAdditionalItems('Maida 50 rs, Rava 50 rs'), [
    { name: 'Maida', qty: 1, sellingPrice: 50, lineTotal: 50 },
    { name: 'Rava', qty: 1, sellingPrice: 50, lineTotal: 50 },
  ]);

  assert.deepEqual(parseQuickAdditionalItems('Atta 100, Maida 50'), [
    { name: 'Atta', qty: 1, sellingPrice: 100, lineTotal: 100 },
    { name: 'Maida', qty: 1, sellingPrice: 50, lineTotal: 50 },
  ]);

  assert.deepEqual(parseQuickAdditionalItems('Maida ₹50, Rava 50/-, Besan Rs. 80 rupees'), [
    { name: 'Maida', qty: 1, sellingPrice: 50, lineTotal: 50 },
    { name: 'Rava', qty: 1, sellingPrice: 50, lineTotal: 50 },
    { name: 'Besan', qty: 1, sellingPrice: 80, lineTotal: 80 },
  ]);

  assert.deepEqual(parseQuickAdditionalItems('Sugar 2x45, Loose Atta 2 kg @ 60, Oil 2 ltr x 120 rs'), [
    { name: 'Sugar', qty: 2, sellingPrice: 45, lineTotal: 90 },
    { name: 'Loose Atta', qty: 2, sellingPrice: 60, lineTotal: 120 },
    { name: 'Oil', qty: 2, sellingPrice: 120, lineTotal: 240 },
  ]);

  assert.deepEqual(parseQuickAdditionalItems('Dal 120 rs/kg, Poha 45 inr'), [
    { name: 'Dal', qty: 1, sellingPrice: 120, lineTotal: 120 },
    { name: 'Poha', qty: 1, sellingPrice: 45, lineTotal: 45 },
  ]);
});

test('isLooseProduct, buildLooseBarcode, findExistingLooseProduct, and addOrIncrementLooseCartItem work consistently', () => {
  assert.equal(isLooseProduct({ itemKind: 'loose' }), true);
  assert.equal(isLooseProduct({ barcode: 'LOOSE_MAIDA' }), true);
  assert.equal(isLooseProduct({ category: 'Loose' }), true);
  assert.equal(isLooseProduct({ barcode: '8901234567890', category: 'Grocery' }), false);

  assert.equal(buildLooseBarcode('Maida'), 'LOOSE_MAIDA');
  assert.equal(buildLooseBarcode('  Rava  '), 'LOOSE_RAVA');
  assert.equal(buildLooseBarcode('Loose Sugar (Fine)'), 'LOOSE_LOOSE_SUGAR_FINE');
  assert.ok(buildLooseBarcode('A'.repeat(120)).length <= FIELD_LIMITS.BARCODE_MAX);
  assert.equal(FIELD_LIMITS.BARCODE_REGEX.test(buildLooseBarcode('A'.repeat(120))), true);

  const taken = new Set(['LOOSE_MAIDA']);
  assert.equal(buildLooseBarcode('Maida', taken), 'LOOSE_MAIDA_2');
  assert.equal(buildLooseBarcode('Rava', taken), 'LOOSE_RAVA');

  const existingMaida: MergedProduct = {
    barcode: 'LOOSE_MAIDA',
    source: 'custom',
    itemKind: 'loose',
    name: 'Maida',
    brand: 'Loose',
    category: 'Loose',
    mrp: 50,
    basePrice: 40,
    sellingPrice: 50,
    wholesaleCost: 40,
    stockQty: 12,
    mfgDate: '',
    expiryDate: '',
    unit: 'kg',
    hasOverride: false,
    updatedAtMs: 1,
  };
  const map = new Map<string, MergedProduct>([
    [itemA.barcode, itemA],
    [existingMaida.barcode, existingMaida],
  ]);

  assert.equal(findExistingLooseProduct(map, 'maida')?.barcode, 'LOOSE_MAIDA');
  assert.equal(findExistingLooseProduct(map, 'Rava'), undefined);

  const line1 = buildAdHocCartItem({ barcode: 'LOOSE_MAIDA', name: 'Maida', sellingPrice: 50, qty: 1 });
  const line2 = buildAdHocCartItem({ barcode: 'LOOSE_MAIDA', name: 'Maida', sellingPrice: 55, qty: 2 });
  let cart = addOrIncrementLooseCartItem([], line1);
  cart = addOrIncrementLooseCartItem(cart, line2);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].barcode, 'LOOSE_MAIDA');
  assert.equal(cart[0].qty, 3);
  assert.equal(cart[0].sellingPrice, 55);
  assert.equal(cart[0].lineTotal, 165);
  assert.equal(cart[0].itemKind, 'loose');
});

test('buildAdHocCartItem produces valid synthetic barcode and contributes to bill totals', () => {
  const loose1 = buildAdHocCartItem({ name: 'Loose Atta 5kg', sellingPrice: 100 }, 1);
  const loose2 = buildAdHocCartItem({ name: 'Maida', sellingPrice: 50, costPrice: 40 }, 2);

  assert.equal(loose1.isAdHoc, true);
  assert.equal(FIELD_LIMITS.BARCODE_REGEX.test(loose1.barcode), true);
  assert.ok(loose1.barcode.startsWith('LOOSE_'));
  assert.ok(loose1.barcode.length <= FIELD_LIMITS.BARCODE_MAX);

  const cart = [loose1, loose2, ...addOrIncrementCartItem([], itemA)];
  const totals = computeSalesTotals(cart);
  assert.equal(totals.grandTotal, 195); // 100 + 50 + 45
  assert.equal(totals.totalCost, 70); // 0 + 40 + 30
  assert.equal(totals.profit, 125);
});

test('validateOptionalIndianMobile and buildWhatsAppBillUrl handle empty and formatted Indian numbers', () => {
  assert.deepEqual(validateOptionalIndianMobile(''), { valid: true, normalized: '' });
  assert.deepEqual(validateOptionalIndianMobile('   '), { valid: true, normalized: '' });
  assert.equal(normalizeIndianMobile('+91 98765-43210'), '9876543210');
  assert.equal(normalizeIndianMobile('09876543210'), '9876543210');
  assert.deepEqual(validateOptionalIndianMobile('+91 98765-43210'), {
    valid: true,
    normalized: '9876543210',
  });
  assert.equal(validateOptionalIndianMobile('1234567890').valid, false);
  assert.equal(validateOptionalIndianMobile('98765').valid, false);

  const url = buildWhatsAppBillUrl('9876543210', 'Gupta Kirana', {
    billNo: 'INV-261228-0001',
    paymentMode: 'UPI',
    grandTotal: 150,
    items: [buildAdHocCartItem({ name: 'Atta', sellingPrice: 100 }, 1)],
  });
  assert.ok(url.startsWith('https://wa.me/919876543210?text='));
  const decoded = decodeURIComponent(url.split('?text=')[1]);
  assert.ok(decoded.includes('Gupta Kirana'));
  assert.ok(decoded.includes('INV-261228-0001'));
  assert.ok(decoded.includes('Atta x 1 = Rs.100.00'));
  assert.ok(decoded.includes('Grand Total: Rs.150.00'));
});

test('auto-calculates price for grams/ml shorthand against per-kg and per-litre loose items', () => {
  const maidaKg: MergedProduct = {
    barcode: 'LOOSE_MAIDA',
    source: 'custom',
    itemKind: 'loose',
    name: 'Maida',
    brand: 'Loose',
    category: 'Loose',
    mrp: 50,
    basePrice: 40,
    sellingPrice: 50,
    wholesaleCost: 40,
    stockQty: 10,
    mfgDate: '',
    expiryDate: '',
    unit: 'kg',
    hasOverride: false,
    updatedAtMs: 1,
  };
  const oilLtr: MergedProduct = {
    barcode: 'LOOSE_OIL',
    source: 'custom',
    itemKind: 'loose',
    name: 'Oil',
    brand: 'Loose',
    category: 'Loose',
    mrp: 80,
    basePrice: 70,
    sellingPrice: 80,
    wholesaleCost: 70,
    stockQty: 20,
    mfgDate: '',
    expiryDate: '',
    unit: 'ltr',
    hasOverride: false,
    updatedAtMs: 1,
  };
  const catalog = new Map<string, MergedProduct>([
    [maidaKg.barcode, maidaKg],
    [oilLtr.barcode, oilLtr],
  ]);

  // 250 g and 250 gm of ₹50/kg Maida -> 0.25 kg × ₹50 = ₹12.50
  const p250g = parseQuickAdditionalItems('Maida 250 g', catalog);
  assert.equal(p250g.length, 1);
  assert.equal(p250g[0].qty, 0.25);
  assert.equal(p250g[0].sellingPrice, 50);
  assert.equal(p250g[0].lineTotal, 12.5);
  assert.equal(p250g[0].matchedBarcode, 'LOOSE_MAIDA');
  assert.equal(p250g[0].fromCatalogWeight, true);
  assert.equal(p250g[0].unit, 'kg');

  const p250gm = parseQuickAdditionalItems('Maida 250 gm', catalog);
  assert.equal(p250gm.length, 1);
  assert.equal(p250gm[0].qty, 0.25);
  assert.equal(p250gm[0].sellingPrice, 50);
  assert.equal(p250gm[0].lineTotal, 12.5);

  // 500 g -> 0.5 kg = ₹25.00; 100 g -> 0.1 kg = ₹5.00; 1.5 kg -> ₹75.00
  const pMulti = parseQuickAdditionalItems('Maida 500g, Maida 100 g, Maida 1.5 kg', catalog);
  assert.equal(pMulti.length, 3);
  assert.equal(pMulti[0].qty, 0.5);
  assert.equal(pMulti[0].lineTotal, 25);
  assert.equal(pMulti[1].qty, 0.1);
  assert.equal(pMulti[1].lineTotal, 5);
  assert.equal(pMulti[2].qty, 1.5);
  assert.equal(pMulti[2].lineTotal, 75);

  // 250 ml of ₹80/ltr Oil -> 0.25 ltr × ₹80 = ₹20.00
  const pOil = parseQuickAdditionalItems('Oil 250 ml', catalog);
  assert.equal(pOil.length, 1);
  assert.equal(pOil[0].qty, 0.25);
  assert.equal(pOil[0].sellingPrice, 80);
  assert.equal(pOil[0].lineTotal, 20);
  assert.equal(pOil[0].matchedBarcode, 'LOOSE_OIL');
  assert.equal(pOil[0].fromCatalogWeight, true);
  assert.equal(pOil[0].unit, 'ltr');

  // Explicit rupee shorthand still uses explicit ₹ amount
  const pRupees = parseQuickAdditionalItems('Maida 50 rs', catalog);
  assert.equal(pRupees.length, 1);
  assert.equal(pRupees[0].qty, 1);
  assert.equal(pRupees[0].sellingPrice, 50);
  assert.equal(pRupees[0].lineTotal, 50);

  // Direct helper calculations & receipt formatting
  const calc = calculateWeightPrice(50, 250, 'g', 'kg');
  assert.ok(calc);
  assert.equal(calc.qty, 0.25);
  assert.equal(calc.sellingPrice, 50);
  assert.equal(calc.lineTotal, 12.5);
  assert.equal(formatReceiptQty(0.25, 'kg'), '0.25 kg (250 g)');
  assert.equal(formatReceiptQty(0.25, 'ltr'), '0.25 ltr (250 ml)');
  assert.equal(
    formatReceiptWeightCalculation({ qty: 0.25, sellingPrice: 50, lineTotal: 12.5, unit: 'kg' }),
    '0.25 kg (250 g) × ₹50.00 = ₹12.50',
  );

  // Unmatched weight item is detected cleanly so POS can guide the retailer
  const unmatched = detectUnmatchedWeightShorthand('Rava 250 g', catalog);
  assert.deepEqual(unmatched, ['Rava']);
  assert.deepEqual(detectUnmatchedWeightShorthand('Maida 250 g', catalog), []);

  // Fractional loose-item cart checkout deducts exact 0.25 kg private stock with ZERO market telemetry
  const cart = addOrIncrementCartItem([], maidaKg, 0.25);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].qty, 0.25);
  assert.equal(cart[0].lineTotal, 12.5);
  assert.equal(cart[0].unit, 'kg');

  const totals = computeSalesTotals(cart);
  assert.equal(totals.grandTotal, 12.5);
  assert.equal(totals.totalCost, 10);
  assert.equal(totals.profit, 2.5);

  const nextQueue = applyPosSaleToQueue(createEmptyTelemetryQueueState(), {
    retailer: {
      uid: 'ret-1',
      shopName: 'Test Kirana',
      state: 'Maharashtra',
      city: 'Pune',
      pincode: '411001',
    },
    dateKey: '2026-12-28',
    monthKey: '2026-12',
    paymentMode: 'Cash',
    grandTotal: totals.grandTotal,
    totalCost: totals.totalCost,
    profit: totals.profit,
    items: cart,
    mergedMap: catalog,
    nowMs: 1700000000000,
  });

  assert.equal(nextQueue.pendingCustomProducts['LOOSE_MAIDA']?.stockQty, 9.75);
  assert.equal(nextQueue.pendingDailyPnl['2026-12-28']?.salesRevenueDelta, 12.5);
  assert.equal(Object.keys(nextQueue.pendingMarketSales).length, 0);
  assert.equal(Object.keys(nextQueue.pendingMarketStock).length, 0);
});

test('formatWhatsAppBillText formats full shop profile, items, weight/volume, customer mobile, and share URL cleanly', () => {
  const createdAtMs = new Date(2026, 11, 28, 14, 30, 0).getTime();
  const bill: SalesBill = {
    id: 'b-101',
    billNo: 'INV-261228-0009',
    paymentMode: 'UPI',
    customerPhone: '+91 98765-43210',
    grandTotal: 102.5,
    totalCost: 70,
    profit: 32.5,
    createdAtMs,
    items: [
      {
        barcode: '890001',
        name: 'Soap Bar',
        qty: 2,
        mrp: 50,
        sellingPrice: 45,
        costPrice: 30,
        lineTotal: 90,
        unit: 'pcs',
      },
      {
        barcode: 'LOOSE_MAIDA',
        name: 'Maida',
        qty: 0.25,
        mrp: 50,
        sellingPrice: 50,
        costPrice: 40,
        lineTotal: 12.5,
        unit: 'kg',
        itemKind: 'loose',
      },
    ],
  };

  const fullText = formatWhatsAppBillText(bill, {
    shopName: 'Shree Ganesh Kirana',
    address: '12 Main Market',
    city: 'Pune',
    pincode: '411001',
    gstin: '27ABCDE1234F1Z5',
    phone: '9822001122',
  });

  assert.ok(fullText.includes('*Shree Ganesh Kirana*'));
  assert.ok(fullText.includes('12 Main Market, Pune, 411001'));
  assert.ok(fullText.includes('GSTIN: 27ABCDE1234F1Z5'));
  assert.ok(fullText.includes('Phone: 9822001122'));
  assert.ok(fullText.includes('Bill No: INV-261228-0009'));
  assert.ok(fullText.includes('Payment: UPI'));
  assert.ok(fullText.includes('Customer: +91 9876543210'));
  assert.ok(fullText.includes('Soap Bar\n  2 × ₹45.00 = ₹90.00'));
  assert.ok(fullText.includes('Maida\n  0.25 kg (250 g) × ₹50.00 = ₹12.50'));
  assert.ok(fullText.includes('*Grand Total: ₹102.50*'));
  assert.ok(fullText.includes('Thank you for shopping with us!'));

  const shareUrl = buildWhatsAppShareUrl(bill.customerPhone!, fullText);
  assert.ok(shareUrl.startsWith('https://wa.me/919876543210?text='));
  assert.equal(decodeURIComponent(shareUrl.split('?text=')[1]), fullText);

  // Minimal profile & no customer phone omits optional lines cleanly
  const minimalBill: SalesBill = {
    ...bill,
    customerPhone: undefined,
  };
  const minimalText = formatWhatsAppBillText(minimalBill, { shopName: 'Local Mart' });
  assert.ok(minimalText.includes('*Local Mart*'));
  assert.equal(minimalText.includes('GSTIN:'), false);
  assert.equal(minimalText.includes('Phone:'), false);
  assert.equal(minimalText.includes('Customer:'), false);
});

test('computeSalesBillsSummary computes totalSales, billCount, and avgBillValue accurately', () => {
  assert.deepEqual(computeSalesBillsSummary([]), {
    totalSales: 0,
    billCount: 0,
    avgBillValue: 0,
  });

  const bills: SalesBill[] = [
    {
      id: 's1',
      billNo: 'INV-1',
      items: [],
      grandTotal: 250.5,
      totalCost: 200,
      profit: 50.5,
      paymentMode: 'Cash',
      createdAtMs: 1,
    },
    {
      id: 's2',
      billNo: 'INV-2',
      items: [],
      grandTotal: 149.5,
      totalCost: 110,
      profit: 39.5,
      paymentMode: 'UPI',
      createdAtMs: 2,
    },
    {
      id: 's3',
      billNo: 'INV-3',
      items: [],
      grandTotal: 500,
      totalCost: 400,
      profit: 100,
      paymentMode: 'Card',
      createdAtMs: 3,
    },
  ];

  assert.deepEqual(computeSalesBillsSummary(bills), {
    totalSales: 900,
    billCount: 3,
    avgBillValue: 300,
  });
});

test('formatWhatsAppBillText supports Hindi (hi) and Hinglish (hinglish) labels alongside default English (en)', () => {
  const bill: SalesBill = {
    id: 'b-202',
    billNo: 'INV-261229-0011',
    paymentMode: 'Cash',
    customerPhone: '9876543210',
    grandTotal: 120,
    totalCost: 90,
    profit: 30,
    createdAtMs: new Date(2026, 11, 29, 11, 15, 0).getTime(),
    items: [
      {
        barcode: 'LOOSE_ATTA',
        name: 'Loose Atta',
        qty: 2,
        mrp: 60,
        sellingPrice: 60,
        costPrice: 45,
        lineTotal: 120,
        unit: 'kg',
        itemKind: 'loose',
      },
    ],
  };

  const hiText = formatWhatsAppBillText(bill, { shopName: 'Sharma Kirana', phone: '9811122233' }, 'hi');
  assert.ok(hiText.includes('*Sharma Kirana*'));
  assert.ok(hiText.includes('बिल नंबर: INV-261229-0011'));
  assert.ok(hiText.includes('भुगतान: नकद'));
  assert.ok(hiText.includes('ग्राहक: +91 9876543210'));
  assert.ok(hiText.includes('*कुल योग: ₹120.00*'));
  assert.ok(hiText.includes('खरीदारी के लिए धन्यवाद!'));

  const hinglishText = formatWhatsAppBillText(
    bill,
    { shopName: 'Sharma Kirana', phone: '9811122233' },
    'hinglish',
  );
  assert.ok(hinglishText.includes('*Sharma Kirana*'));
  assert.ok(hinglishText.includes('Bill No: INV-261229-0011'));
  assert.ok(hinglishText.includes('Payment: Cash'));
  assert.ok(hinglishText.includes('*Grand Total: ₹120.00*'));
  assert.ok(hinglishText.includes('Khareedari ke liye dhanyavaad!'));
});
