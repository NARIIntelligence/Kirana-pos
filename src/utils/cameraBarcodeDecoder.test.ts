import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BarcodeCooldownTracker,
  DEFAULT_SCAN_COOLDOWN_MS,
  validateCameraBarcode,
} from './cameraBarcodeDecoder';

test('validateCameraBarcode accepts valid EAN-13, EAN-8, UPC-A, and alphanumeric Code128', () => {
  // Valid GS1 India EAN-13
  assert.deepEqual(validateCameraBarcode(' 8901030865275 ', 'ean_13'), {
    valid: true,
    code: '8901030865275',
    format: 'ean_13',
  });
  // Valid spaced EAN-13 read
  assert.equal(validateCameraBarcode('890 1030 865275').valid, true);
  assert.equal(validateCameraBarcode('890 1030 865275').code, '8901030865275');

  // Valid EAN-8 (96385074 has valid check digit 4)
  assert.equal(validateCameraBarcode('96385074', 'ean_8').valid, true);

  // Valid UPC-A (036000291452 has valid check digit 2)
  assert.equal(validateCameraBarcode('036000291452', 'upc_a').valid, true);

  // Valid alphanumeric custom shop CODE_128 / CODE_39
  assert.deepEqual(validateCameraBarcode('STORE-001', 'code_128'), {
    valid: true,
    code: 'STORE-001',
    format: 'code_128',
  });
  assert.equal(validateCameraBarcode('SHOP/A-42', 'code_39').valid, true);
});

test('validateCameraBarcode rejects corrupted EAN-13, EAN-8, UPC-A, and empty/short strings', () => {
  // Corrupted last digit on EAN-13
  const badEan13 = validateCameraBarcode('8901030865274', 'ean_13');
  assert.equal(badEan13.valid, false);
  assert.equal(badEan13.reason, 'invalid_check_digit');

  // Corrupted EAN-8
  const badEan8 = validateCameraBarcode('96385075', 'ean_8');
  assert.equal(badEan8.valid, false);
  assert.equal(badEan8.reason, 'invalid_check_digit');

  // Corrupted UPC-A
  const badUpcA = validateCameraBarcode('036000291453', 'upc_a');
  assert.equal(badUpcA.valid, false);
  assert.equal(badUpcA.reason, 'invalid_check_digit');

  // Empty / whitespace / too short
  assert.equal(validateCameraBarcode('').valid, false);
  assert.equal(validateCameraBarcode('   ').reason, 'empty');
  assert.equal(validateCameraBarcode('12').reason, 'too_short');
  assert.equal(validateCameraBarcode('AB').reason, 'too_short');
});

test('validateCameraBarcode skips GTIN check for explicit UPC-E, ITF, and QR formats', () => {
  assert.equal(validateCameraBarcode('01234565', 'upc_e').valid, true);
  assert.equal(validateCameraBarcode('12345678', 'itf').valid, true);
  assert.equal(validateCameraBarcode('12345678', 'qr_code').valid, true);
});

test('BarcodeCooldownTracker enforces 1500ms per-barcode duplicate cooldown', () => {
  assert.equal(DEFAULT_SCAN_COOLDOWN_MS, 1500);
  const tracker = new BarcodeCooldownTracker(1500);

  assert.equal(tracker.shouldAccept('8901030865275', 1000), true);
  // Same barcode inside 1500ms window rejected
  assert.equal(tracker.shouldAccept('8901030865275', 1400), false);
  assert.equal(tracker.shouldAccept('8901030865275', 2499), false);

  // Different barcode accepted immediately
  assert.equal(tracker.shouldAccept('STORE-001', 1500), true);

  // Same barcode accepted again once 1500ms elapsed
  assert.equal(tracker.shouldAccept('8901030865275', 2500), true);

  // Reset clears cooldowns
  tracker.reset();
  assert.equal(tracker.shouldAccept('8901030865275', 2550), true);
});
