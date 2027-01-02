import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCatalog, normalizeCustomProduct, normalizeGlobalProduct, sanitizeBarcode, searchMergedProducts } from './inventory';
import { CustomProduct, GlobalProduct, RetailerOverride } from '../types/models';

test('sanitizeBarcode strips invalid characters and trims whitespace', () => {
  assert.equal(sanitizeBarcode('  8901234567890  '), '8901234567890');
  assert.equal(sanitizeBarcode('SKU/102 #A'), 'SKU102A');
  assert.equal(sanitizeBarcode('ITEM-99_X'), 'ITEM-99_X');
});

test('mergeCatalog preserves retailer override sellingPrice and stock when global product updates', () => {
  const globals: GlobalProduct[] = [
    {
      barcode: '8901001',
      name: 'Serum Updated',
      brand: 'BrandA',
      companyName: 'Hindustan Unilever Limited',
      category: 'Skincare',
      mrp: 350,
      basePrice: 220,
      mfgDate: '2026-01',
      expiryDate: '2028-01',
      unit: '30ml',
      updatedAtMs: 2000,
    },
    {
      barcode: '8901002',
      name: 'Face Wash',
      brand: 'BrandB',
      category: 'Skincare',
      attributes: {
        "Manufacturer's Name and Address": 'Marico Limited, Grande Palladium, Mumbai',
      },
      mrp: 199,
      basePrice: 120,
      mfgDate: '',
      expiryDate: '',
      unit: '100ml',
      updatedAtMs: 1000,
    },
  ];

  const overrides: RetailerOverride[] = [
    {
      barcode: '8901001',
      sellingPrice: 315,
      wholesaleCost: 210,
      stockQty: 14,
      updatedAtMs: 1500,
    },
  ];

  const customs: CustomProduct[] = [
    {
      barcode: 'LOC-01',
      name: 'Local Comb',
      brand: 'House',
      category: 'Accessories',
      mrp: 40,
      sellingPrice: 35,
      wholesaleCost: 20,
      mfgDate: '',
      expiryDate: '',
      stockQty: 25,
      unit: 'pcs',
      updatedAtMs: 1200,
    },
  ];

  const map = mergeCatalog(globals, overrides, customs);
  assert.equal(map.size, 3);

  const overridden = map.get('8901001')!;
  assert.equal(overridden.source, 'global');
  assert.equal(overridden.name, 'Serum Updated');
  assert.equal(overridden.companyName, 'Hindustan Unilever Limited');
  assert.equal(overridden.mrp, 350);
  assert.equal(overridden.sellingPrice, 315);
  assert.equal(overridden.wholesaleCost, 210);
  assert.equal(overridden.stockQty, 14);
  assert.equal(overridden.hasOverride, true);

  const unset = map.get('8901002')!;
  assert.equal(unset.sellingPrice, 199);
  assert.equal(unset.wholesaleCost, 120);
  assert.equal(unset.stockQty, 0);
  assert.equal(unset.hasOverride, false);

  const custom = map.get('LOC-01')!;
  assert.equal(custom.source, 'custom');
  assert.equal(custom.sellingPrice, 35);
  assert.equal(custom.stockQty, 25);

  const found = searchMergedProducts(map, '8901001', 'all');
  assert.equal(found.length, 1);
  assert.equal(found[0].barcode, '8901001');

  assert.equal(searchMergedProducts(map, 'hindustan unilever', 'all').length, 1);
  assert.equal(searchMergedProducts(map, 'marico limited', 'all')[0]?.barcode, '8901002');
});

test('normalizeGlobalProduct rejects invalid barcodes or negative prices', () => {
  const badBarcode = normalizeGlobalProduct({ barcode: '   ', name: 'Test', mrp: 100 });
  assert.equal(badBarcode.ok, false);

  const badMrp = normalizeGlobalProduct({ barcode: '1234', name: 'Test', mrp: -5 });
  assert.equal(badMrp.ok, false);

  const valid = normalizeGlobalProduct({ barcode: '1234', name: 'Oil', mrp: '145.50', basePrice: '100' });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.mrp, 145.5);
    assert.equal(valid.data.basePrice, 100);
    assert.equal(valid.data.unit, 'pcs');
  }
});

test('normalizeCustomProduct validates fields cleanly', () => {
  const res = normalizeCustomProduct({
    barcode: 'C-10',
    name: 'Bindi Pack',
    mrp: 30,
    sellingPrice: 25,
    wholesaleCost: 14,
    stockQty: 50,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.sellingPrice, 25);
    assert.equal(res.data.stockQty, 50);
  }
});

test('searchMergedProducts syncs loose items into all and loose filters while keeping custom separate', () => {
  const globals: GlobalProduct[] = [
    {
      barcode: '8901001',
      name: 'Tea Pack',
      brand: 'Tata',
      category: 'Beverages',
      mrp: 120,
      basePrice: 100,
      mfgDate: '',
      expiryDate: '',
      unit: 'pcs',
      updatedAtMs: 1000,
    },
  ];
  const customs: CustomProduct[] = [
    {
      barcode: 'LOC-01',
      name: 'Local Comb',
      brand: 'House',
      category: 'Accessories',
      mrp: 40,
      sellingPrice: 35,
      wholesaleCost: 20,
      mfgDate: '',
      expiryDate: '',
      stockQty: 25,
      unit: 'pcs',
      itemKind: 'standard',
      updatedAtMs: 1100,
    },
    {
      barcode: 'LOOSE_MAIDA',
      name: 'Maida',
      brand: 'Loose',
      category: 'Loose',
      mrp: 50,
      sellingPrice: 50,
      wholesaleCost: 40,
      mfgDate: '',
      expiryDate: '',
      stockQty: 9.75,
      unit: 'kg',
      itemKind: 'loose',
      updatedAtMs: 1200,
    },
  ];

  const map = mergeCatalog(globals, [], customs);
  assert.equal(map.get('LOOSE_MAIDA')?.stockQty, 9.75);
  assert.equal(map.get('LOOSE_MAIDA')?.itemKind, 'loose');

  assert.equal(searchMergedProducts(map, '', 'all').length, 3);
  assert.equal(searchMergedProducts(map, '', 'global').map((p) => p.barcode).join(','), '8901001');
  assert.equal(searchMergedProducts(map, '', 'custom').map((p) => p.barcode).join(','), 'LOC-01');
  assert.equal(searchMergedProducts(map, '', 'loose').map((p) => p.barcode).join(','), 'LOOSE_MAIDA');
  assert.equal(searchMergedProducts(map, 'maida', 'all')[0]?.barcode, 'LOOSE_MAIDA');
  assert.equal(searchMergedProducts(map, 'loose', 'all')[0]?.barcode, 'LOOSE_MAIDA');
});

