import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCatalogRows } from './excel';

test('parseCatalogRows normalizes headers, skips invalid rows, and deduplicates barcodes', () => {
  const result = parseCatalogRows([
    {
      barcode: '890111',
      name: 'Lip Balm v1',
      brand: 'Glow',
      category: 'Cosmetics',
      mrp: '₹120',
      price: '80',
      mfgDate: '2026-02',
      expiryDate: '2028-02',
      unit: 'pcs',
    },
    {
      barcode: '890111',
      name: 'Lip Balm v2',
      brand: 'Glow',
      category: 'Cosmetics',
      mrp: '130',
      price: '85',
      mfgDate: '2026-03',
      expiryDate: '2028-03',
      unit: 'pcs',
    },
    {
      barcode: '',
      name: 'Missing Barcode',
      mrp: '50',
    },
  ]);

  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].name, 'Lip Balm v2');
  assert.equal(result.rows[0].mrp, 130);
  assert.equal(result.rows[0].basePrice, 85);
  assert.equal(result.duplicateOverwrites, 1);
  assert.equal(result.skippedCount, 1);
});

test('parseCatalogRows returns empty array on empty sheet', () => {
  const result = parseCatalogRows([]);
  assert.equal(result.rows.length, 0);
  assert.equal(result.skippedCount, 0);
  assert.equal(result.errors.length, 0);
});

test('parseCatalogRows extracts optional companyName from company or manufacturer columns', () => {
  const result = parseCatalogRows([
    {
      barcode: '890222',
      name: 'Dove Cream Bar',
      brand: 'Dove',
      companyName: 'Hindustan Unilever Limited',
      category: 'Personal Care',
      mrp: '60',
      price: '48',
    },
    {
      barcode: '890333',
      name: 'Parachute Oil',
      brand: 'Parachute',
      Manufacturer: 'Marico Limited',
      category: 'Hair Care',
      mrp: '99',
      price: '80',
    },
  ]);

  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].companyName, 'Hindustan Unilever Limited');
  assert.equal(result.rows[1].companyName, 'Marico Limited');
});
