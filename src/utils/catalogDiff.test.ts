import assert from 'node:assert/strict';
import test from 'node:test';
import type { GlobalProduct } from '../types/models.ts';
import {
  buildCatalogLookupIndex,
  diffGlobalProduct,
  findMatchingGlobalProduct,
  normalizeWeightUnit,
} from './catalogDiff.ts';

const SAMPLE_EXISTING: GlobalProduct = {
  barcode: '8901725121414',
  name: 'Aashirvaad Shudh Chakki Atta',
  brand: 'Aashirvaad',
  companyName: 'ITC Limited',
  category: 'Atta, Rice & Dal',
  subCategory: 'Atta',
  mrp: 250,
  basePrice: 232,
  mfgDate: '2025-01',
  expiryDate: '2025-06',
  unit: '5 kg',
  shelfLife: '4 months',
  imageUrl: 'https://cdn.example.com/aashirvaad-5kg.jpg',
  images: ['https://cdn.example.com/aashirvaad-5kg.jpg'],
  description: 'Whole wheat flour made from MP grains.',
  highlights: ['0% Maida', 'High Fiber'],
  attributes: {
    'Shelf Life': '4 months',
    'Country of Origin': 'India',
    'Return Policy': 'Non-returnable',
  },
  source: 'blinkit_datablue',
  sourceProductId: '101',
  sourceVariantId: 'v1',
  updatedAtMs: 1000,
};

test('normalizeWeightUnit treats cosmetic spacing and unit aliases as equivalent', () => {
  assert.equal(normalizeWeightUnit('200 g'), normalizeWeightUnit('200g'));
  assert.equal(normalizeWeightUnit('200 gm'), normalizeWeightUnit('200 grams'));
  assert.equal(normalizeWeightUnit('1 L'), normalizeWeightUnit('1 ltr'));
  assert.equal(normalizeWeightUnit('1 litre'), normalizeWeightUnit('1l'));
  assert.equal(normalizeWeightUnit('500 ml'), normalizeWeightUnit('500ml'));
  assert.notEqual(normalizeWeightUnit('200 g'), normalizeWeightUnit('180 g'));
});

test('findMatchingGlobalProduct respects barcode -> sourceProductId -> soft match priority', () => {
  const index = buildCatalogLookupIndex([SAMPLE_EXISTING]);

  assert.equal(
    findMatchingGlobalProduct(index, { barcode: '8901725121414', name: 'Other' })?.barcode,
    '8901725121414',
  );
  assert.equal(
    findMatchingGlobalProduct(index, { sourceProductId: '101', sourceVariantId: 'v1' })?.barcode,
    '8901725121414',
  );
  assert.equal(
    findMatchingGlobalProduct(index, {
      brand: 'aashirvaad',
      name: '  Aashirvaad Shudh Chakki Atta ',
      unit: '5kg',
    })?.barcode,
    '8901725121414',
  );
  assert.equal(
    findMatchingGlobalProduct(index, {
      brand: 'Aashirvaad',
      name: 'Aashirvaad Multigrain Atta',
      unit: '5 kg',
    }),
    null,
  );
});

test('diffGlobalProduct ignores missing detail fields in Step 1 search mode and detects real changes', () => {
  // Lightweight Step 1 row matching price, unit (spaced differently), name
  const unchangedSearch = diffGlobalProduct(SAMPLE_EXISTING, {
    sourceProductId: '101',
    name: 'Aashirvaad Shudh Chakki Atta',
    brand: 'Aashirvaad',
    unit: '5kg',
    mrp: 250.0,
    basePrice: 232.0,
    imageUrl: 'https://cdn.example.com/aashirvaad-5kg.jpg',
    isEnriched: false,
  });
  assert.equal(unchangedSearch.status, 'unchanged');
  assert.equal(unchangedSearch.changes.length, 0);

  // Price and weight changed
  const changed = diffGlobalProduct(SAMPLE_EXISTING, {
    sourceProductId: '101',
    name: 'Aashirvaad Shudh Chakki Atta',
    brand: 'Aashirvaad',
    unit: '4.5 kg',
    mrp: 265,
    basePrice: 245,
    isEnriched: false,
  });
  assert.equal(changed.status, 'changed');
  assert.deepEqual(
    changed.changes.map((c) => c.field),
    ['mrp', 'basePrice', 'unit'],
  );

  // Enriched attributes differing only by stripped Return Policy / Seller MUST be unchanged
  const strippedSame = diffGlobalProduct(SAMPLE_EXISTING, {
    barcode: '8901725121414',
    name: 'Aashirvaad Shudh Chakki Atta',
    brand: 'Aashirvaad',
    companyName: 'ITC Limited',
    category: 'Atta, Rice & Dal',
    subCategory: 'Atta',
    unit: '5 kg',
    mrp: 250,
    basePrice: 232,
    shelfLife: '4 months',
    imageUrl: 'https://cdn.example.com/aashirvaad-5kg.jpg',
    images: ['https://cdn.example.com/aashirvaad-5kg.jpg'],
    description: 'Whole wheat flour made from MP grains.',
    highlights: ['0% Maida', 'High Fiber'],
    attributes: {
      'Shelf Life': '4 months',
      'Country of Origin': 'India',
      Seller: 'Different Seller Pvt Ltd',
      'Return Policy': '7 days return',
    },
    isEnriched: true,
  });
  assert.equal(strippedSame.status, 'unchanged');

  // New item
  const newRes = diffGlobalProduct(null, { name: 'Brand New SKU', mrp: 50 });
  assert.equal(newRes.status, 'new');
});
