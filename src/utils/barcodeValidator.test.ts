import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeGtinCheckDigit,
  expandUpcEToUpcA,
  extractOcrBarcodeCandidates,
  isRetailGtinBarcode,
  normalizeDecodedBarcode,
  validateGtinCheckDigit,
} from './barcodeValidator.ts';

test('validates EAN-13, EAN-8, and UPC-A check digits accurately', () => {
  // Indian GS1 prefix 890 example: 890105885242 + check digit (4)
  const ean13Check = computeGtinCheckDigit('890105885242');
  assert.equal(ean13Check, 4);
  assert.equal(validateGtinCheckDigit('8901058852424'), true);
  assert.equal(validateGtinCheckDigit('8901058852428'), false);

  // Classic 12-digit UPC-A
  assert.equal(validateGtinCheckDigit('036000291452'), true);
  assert.equal(validateGtinCheckDigit('036000291453'), false);

  // 8-digit EAN-8
  assert.equal(validateGtinCheckDigit('96385074'), true);
  assert.equal(validateGtinCheckDigit('96385075'), false);
});

test('expands and validates 8-digit UPC-E barcodes', () => {
  // 04252614 -> 042100005264 (valid UPC-A)
  assert.equal(expandUpcEToUpcA('04252614'), '042100005264');
  assert.equal(normalizeDecodedBarcode('04252614', 'UPCE'), '04252614');
  assert.equal(normalizeDecodedBarcode('04252615', 'UPCE'), null);
});

test('rejects malformed or non-GTIN values', () => {
  assert.equal(normalizeDecodedBarcode('BLK-12345'), null);
  assert.equal(normalizeDecodedBarcode('123456'), null);
  assert.equal(normalizeDecodedBarcode('8901058852424', 'EAN13'), '8901058852424');
  assert.equal(isRetailGtinBarcode('8901058852424'), true);
  assert.equal(isRetailGtinBarcode('8901058852420'), false);
});

test('extractOcrBarcodeCandidates handles spaced prints and rejects FSSAI/phones/pincodes', () => {
  // Spaced GS1 India EAN-13 (8901262200028: check digit check)
  const check = computeGtinCheckDigit('890126220002');
  const spaced = `8 901262 20002${check}`;
  const full = `890126220002${check}`;
  assert.deepEqual(extractOcrBarcodeCandidates(`MRP 31\n${spaced}\n10014021001010`), [full]);

  // Spaced 14-digit FSSAI must be rejected even if a 13-digit prefix/suffix passes check digit
  assert.deepEqual(extractOcrBarcodeCandidates('Lic 10014 02100 1010\n12726070000120'), []);

  // Phone numbers, toll-free, and 6-digit pincodes are rejected
  assert.deepEqual(extractOcrBarcodeCandidates('180012345678\n9876543210\n400001'), []);

  // Priority order: 890* EAN-13 -> other EAN-13 -> UPC-A -> EAN-8
  const mixed = [
    '96385074',         // EAN-8
    '036000291452',     // UPC-A
    '4006381333931',    // German EAN-13
    '890 1058 852424',  // Indian 890 EAN-13
  ].join('\n');
  assert.deepEqual(extractOcrBarcodeCandidates(mixed), [
    '8901058852424',
    '4006381333931',
    '036000291452',
  ]);
});

