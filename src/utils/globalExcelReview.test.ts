import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import type { GlobalProduct } from '../types/models.ts';
import {
  buildGlobalPushPayload,
  extractUnitFromProductName,
  normalizeRawExcelBarcodeCell,
  parseExcelPriceCell,
  parseGlobalExcelForReview,
  recomputeDuplicateFlags,
  revalidateReviewRow,
} from './globalExcelReview.ts';

function buildXlsxBuffer(sheets: Record<string, unknown[][]>): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array | ArrayBuffer;
  if (out instanceof ArrayBuffer) return out;
  const copy = new Uint8Array(out.byteLength);
  copy.set(out);
  return copy.buffer;
}

function makeExistingProduct(overrides: Partial<GlobalProduct> = {}): GlobalProduct {
  return {
    barcode: '8906055440087',
    name: 'Existing Aashirvaad Atta (500 g)',
    brand: 'Aashirvaad',
    companyName: 'ITC Limited',
    category: 'Staples',
    mrp: 40,
    basePrice: 34,
    mfgDate: '2026-01',
    expiryDate: '2026-12',
    unit: '500 g',
    imageUrl: 'https://cdn.example.com/atta.jpg',
    images: ['https://cdn.example.com/atta.jpg'],
    description: 'Rich product description that must be preserved on merge update.',
    highlights: ['100% Whole Wheat'],
    attributes: { ShelfLife: '6 months' },
    source: 'blinkit_datablue',
    barcodeStatus: 'verified_ean',
    updatedAtMs: 1700000000000,
    ...overrides,
  };
}

test('parses Barcode (Document ID), Product name, MRP (₹), and Company without scientific notation on 13-digit EANs', () => {
  const buffer = buildXlsxBuffer({
    Catalog: [
      ['Barcode (Document ID)', 'Product name', 'MRP (₹)', 'Company'],
      [8906055440087, 'Aashirvaad Select Atta (500 g)', '₹45.50', 'ITC Limited'],
      ['8901058851427.0', 'Maggi Masala Noodles (1 kg)', '₹1,250', 'Nestle India'],
      ['8.901725121112E+12', 'Parle-G Gold Biscuits', 20, 'Parle Products'],
    ],
  });

  const result = parseGlobalExcelForReview(buffer, new Map());

  assert.deepEqual(result.sheetNames, ['Catalog']);
  assert.equal(result.activeSheetName, 'Catalog');
  assert.deepEqual(result.missingRequiredColumns, []);
  assert.equal(result.rows.length, 3);

  // Verify auto-detected column mapping chips
  const mapByField = new Map(result.detectedColumns.map((c) => [c.field, c.header]));
  assert.equal(mapByField.get('barcode'), 'Barcode (Document ID)');
  assert.equal(mapByField.get('name'), 'Product name');
  assert.equal(mapByField.get('mrp'), 'MRP (₹)');
  assert.equal(mapByField.get('companyName'), 'Company');

  // Row 1: numeric 13-digit EAN, currency symbol MRP, extracted (500 g) unit, brand defaults to companyName
  assert.equal(result.rows[0].barcode, '8906055440087');
  assert.equal(result.rows[0].name, 'Aashirvaad Select Atta (500 g)');
  assert.equal(result.rows[0].mrp, 45.5);
  assert.equal(result.rows[0].companyName, 'ITC Limited');
  assert.equal(result.rows[0].brand, 'ITC Limited');
  assert.equal(result.rows[0].unit, '500 g');
  assert.equal(result.rows[0].rowStatus, 'new');
  assert.equal(result.rows[0].selected, true);

  // Row 2: trailing .0 stripped, comma currency stripped, (1 kg) extracted
  assert.equal(result.rows[1].barcode, '8901058851427');
  assert.equal(result.rows[1].mrp, 1250);
  assert.equal(result.rows[1].unit, '1 kg');

  // Row 3: scientific notation expanded without loss, defaults to pcs
  assert.equal(result.rows[2].barcode, '8901725121112');
  assert.equal(result.rows[2].mrp, 20);
  assert.equal(result.rows[2].unit, 'pcs');
});

test('classifies new, update, and invalid rows against existingCatalog and detects in-file duplicates', () => {
  const existing = makeExistingProduct();
  const existingCatalog = new Map<string, GlobalProduct>([[existing.barcode, existing]]);

  const buffer = buildXlsxBuffer({
    Sheet1: [
      ['Barcode (Document ID)', 'Product name', 'MRP (₹)', 'Company'],
      [8906055440087, 'Aashirvaad Atta Revised (500 g)', '₹48', 'ITC Limited'], // update + dup
      [8906055440087, 'Aashirvaad Atta Duplicate (500 g)', '₹50', 'ITC Limited'], // update + dup
      [8901491101837, 'Lays Classic Salted (50 g)', '₹20', 'PepsiCo'], // new
      ['', 'Missing Barcode Item', '₹30', 'Acme'], // invalid: missing barcode
      ['BAD/CODE@123', 'Bad Barcode Chars', '₹30', 'Acme'], // invalid: bad chars
      [8901234567890, '', '₹30', 'Acme'], // invalid: missing name
      [8901234567891, 'Zero MRP Item', '₹0', 'Acme'], // invalid: mrp <= 0
    ],
    SecondSheet: [
      ['Barcode', 'Name', 'MRP', 'Company', 'Brand', 'Category', 'Unit', 'Base Price'],
      [8909999000001, 'Tata Salt', 28, 'Tata Consumer', 'Tata', 'Staples', '1 kg', 24],
    ],
  });

  const res1 = parseGlobalExcelForReview(buffer, existingCatalog);
  assert.deepEqual(res1.sheetNames, ['Sheet1', 'SecondSheet']);
  assert.equal(res1.rows.length, 7);

  // Update rows with existing diff metadata and duplicate detection
  assert.equal(res1.rows[0].rowStatus, 'update');
  assert.equal(res1.rows[0].selected, true);
  assert.equal(res1.rows[0].existingMrp, 40);
  assert.equal(res1.rows[0].existingName, 'Existing Aashirvaad Atta (500 g)');
  assert.equal(res1.rows[0].category, 'Staples'); // inherited from existing when absent in Excel
  assert.equal(res1.rows[0].isDuplicateInFile, true);
  assert.equal(res1.rows[0].duplicateCountInFile, 2);
  assert.deepEqual(res1.duplicateBarcodes, ['8906055440087']);

  // New row
  assert.equal(res1.rows[2].rowStatus, 'new');
  assert.equal(res1.rows[2].selected, true);
  assert.equal(res1.rows[2].isDuplicateInFile, false);

  // Invalid rows
  for (const idx of [3, 4, 5, 6]) {
    assert.equal(res1.rows[idx].rowStatus, 'invalid');
    assert.equal(res1.rows[idx].selected, false);
    assert.ok(res1.rows[idx].invalidReasons.length > 0);
  }
  assert.match(res1.rows[3].invalidReasons[0], /Missing barcode/i);
  assert.match(res1.rows[4].invalidReasons[0], /Invalid barcode/i);
  assert.match(res1.rows[5].invalidReasons[0], /Missing product name/i);
  assert.match(res1.rows[6].invalidReasons[0], /MRP must be greater than 0/i);

  // Removing one duplicate clears duplicate flag
  const afterRemove = recomputeDuplicateFlags(res1.rows.filter((_, idx) => idx !== 1));
  assert.deepEqual(afterRemove.duplicateBarcodes, []);
  assert.equal(afterRemove.rows[0].isDuplicateInFile, false);

  // Inline editing an invalid row's MRP flips it to valid and selects it
  const fixedZeroMrp = revalidateReviewRow({ ...res1.rows[6], mrp: 55 }, existingCatalog);
  assert.equal(fixedZeroMrp.rowStatus, 'new');
  assert.equal(fixedZeroMrp.selected, true);
  assert.deepEqual(fixedZeroMrp.invalidReasons, []);

  // Switching to SecondSheet parses separate Brand, Category, Unit, Base Price columns
  const res2 = parseGlobalExcelForReview(buffer, existingCatalog, { sheetName: 'SecondSheet' });
  assert.equal(res2.activeSheetName, 'SecondSheet');
  assert.equal(res2.rows.length, 1);
  assert.equal(res2.rows[0].companyName, 'Tata Consumer');
  assert.equal(res2.rows[0].brand, 'Tata');
  assert.equal(res2.rows[0].category, 'Staples');
  assert.equal(res2.rows[0].unit, '1 kg');
  assert.equal(res2.rows[0].basePrice, 24);
});

test('unit extraction, currency parsing, barcode normalization, and push payload builder preserve rich fields on update', () => {
  assert.equal(extractUnitFromProductName('Atta (500 g)'), '500 g');
  assert.equal(extractUnitFromProductName('Basmati Rice (1 kg)'), '1 kg');
  assert.equal(extractUnitFromProductName('Olive Oil (250ml)'), '250 ml');
  assert.equal(extractUnitFromProductName('Mineral Water 1.5L'), '1.5 L');
  assert.equal(extractUnitFromProductName('Detergent Soap'), '');

  assert.equal(parseExcelPriceCell('₹1,499.95'), 1499.95);
  assert.equal(parseExcelPriceCell('Rs. 85'), 85);
  assert.ok(Number.isNaN(parseExcelPriceCell('')));

  assert.equal(normalizeRawExcelBarcodeCell(8906055440087), '8906055440087');
  assert.equal(normalizeRawExcelBarcodeCell('890 6055 440087'), '8906055440087');
  assert.equal(normalizeRawExcelBarcodeCell("'8906055440087"), '8906055440087');

  const existing = makeExistingProduct();
  const existingCatalog = new Map<string, GlobalProduct>([[existing.barcode, existing]]);

  // Update payload omits rich fields (so merge:true preserves them) and keeps existing basePrice/mfg/expiry
  const updatePayload = buildGlobalPushPayload(
    {
      rowId: 'r1',
      excelRowNumber: 2,
      barcode: existing.barcode,
      rawBarcode: existing.barcode,
      name: 'Aashirvaad Atta Updated (500 g)',
      companyName: 'ITC Limited',
      brand: 'Aashirvaad',
      category: 'Staples',
      subCategory: '',
      unit: '500 g',
      mrp: 48,
      basePrice: null,
      shelfLife: '',
      rowStatus: 'update',
      invalidReasons: [],
      selected: true,
      isDuplicateInFile: false,
      duplicateCountInFile: 1,
      existingName: existing.name,
      existingMrp: existing.mrp,
    },
    existingCatalog,
  );

  assert.equal(updatePayload.mrp, 48);
  assert.equal(updatePayload.basePrice, 34); // preserved existing basePrice
  assert.equal(updatePayload.mfgDate, '2026-01');
  assert.equal(updatePayload.expiryDate, '2026-12');
  assert.equal('images' in updatePayload, false);
  assert.equal('description' in updatePayload, false);
  assert.equal('highlights' in updatePayload, false);
  assert.equal('attributes' in updatePayload, false);
  assert.equal('inlineVariants' in updatePayload, false);

  // New row defaults basePrice = mrp, source = 'excel', barcodeStatus based on 8-14 digit check
  const newEanPayload = buildGlobalPushPayload(
    {
      rowId: 'r2',
      excelRowNumber: 3,
      barcode: '8901491101837',
      rawBarcode: '8901491101837',
      name: 'Lays Classic (50 g)',
      companyName: 'PepsiCo',
      brand: 'PepsiCo',
      category: '',
      subCategory: '',
      unit: '50 g',
      mrp: 20,
      basePrice: null,
      shelfLife: '',
      rowStatus: 'new',
      invalidReasons: [],
      selected: true,
      isDuplicateInFile: false,
      duplicateCountInFile: 1,
    },
    existingCatalog,
  );

  assert.equal(newEanPayload.basePrice, 20);
  assert.equal(newEanPayload.source, 'excel');
  assert.equal(newEanPayload.barcodeStatus, 'verified_ean');

  const newManualPayload = buildGlobalPushPayload(
    {
      ...{
        rowId: 'r3',
        excelRowNumber: 4,
        barcode: 'SKU-LOCAL-01',
        rawBarcode: 'SKU-LOCAL-01',
        name: 'Custom Pack',
        companyName: 'LocalCo',
        brand: 'LocalCo',
        category: '',
        subCategory: '',
        unit: 'pcs',
        mrp: 99,
        basePrice: null,
        shelfLife: '',
        rowStatus: 'new' as const,
        invalidReasons: [],
        selected: true,
        isDuplicateInFile: false,
        duplicateCountInFile: 1,
      },
    },
    existingCatalog,
  );

  assert.equal(newManualPayload.barcodeStatus, 'manual');
});
