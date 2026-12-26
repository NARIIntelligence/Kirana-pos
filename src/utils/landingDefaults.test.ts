import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LANDING_CONFIG,
  formatWhatsappDigits,
  mergeLandingConfig,
  validateLandingConfig,
} from './landingDefaults';

test('mergeLandingConfig returns identical defaults when input is empty or undefined', () => {
  const mergedUndefined = mergeLandingConfig(undefined);
  assert.equal(mergedUndefined.brand.appName, DEFAULT_LANDING_CONFIG.brand.appName);
  assert.equal(mergedUndefined.retailers.items.length, 6);
  assert.equal(mergedUndefined.manufacturers.items.length, 4);
  assert.equal(mergedUndefined.manufacturers.excelColumns.length, 9);
  assert.equal(mergedUndefined.howItWorks.steps.length, 3);
  assert.equal(mergedUndefined.announcement.enabled, false);
});

test('mergeLandingConfig merges partial overrides while filling missing sections safely', () => {
  const merged = mergeLandingConfig({
    brand: {
      appName: 'BharatPOS',
      tagline: 'Fast POS',
      supportEmail: 'help@bharatpos.in',
      supportWhatsapp: '+91 99999 88888',
      footerText: 'Made for Retail',
    },
    announcement: {
      enabled: true,
      text: 'New Diwali FMCG catalog live!',
    },
    retailers: {
      visible: false,
      badge: 'Retailers',
      title: 'Retail Title',
      subtitle: '',
      items: [{ id: 'r1', title: 'Fast Billing', description: 'Scan in 1 second' }],
    },
  });

  assert.equal(merged.brand.appName, 'BharatPOS');
  assert.equal(merged.announcement.enabled, true);
  assert.equal(merged.announcement.text, 'New Diwali FMCG catalog live!');
  assert.equal(merged.retailers.visible, false);
  assert.equal(merged.retailers.items.length, 1);
  // Missing sections fall back cleanly to defaults
  assert.equal(merged.hero.headline, DEFAULT_LANDING_CONFIG.hero.headline);
  assert.equal(merged.manufacturers.visible, true);
  assert.equal(merged.howItWorks.steps.length, 3);
});

test('validateLandingConfig enforces required fields and normalizes values', () => {
  const invalidEmail = validateLandingConfig({
    ...DEFAULT_LANDING_CONFIG,
    brand: { ...DEFAULT_LANDING_CONFIG.brand, supportEmail: 'not-an-email' },
  });
  assert.equal(invalidEmail.ok, false);

  const emptyAnnouncement = validateLandingConfig({
    ...DEFAULT_LANDING_CONFIG,
    announcement: { enabled: true, text: '   ' },
  });
  assert.equal(emptyAnnouncement.ok, false);

  const valid = validateLandingConfig(DEFAULT_LANDING_CONFIG);
  assert.equal(valid.ok, true);
});

test('formatWhatsappDigits strips punctuation and prepends 91 for 10-digit numbers', () => {
  assert.equal(formatWhatsappDigits('+91 98765 43210'), '919876543210');
  assert.equal(formatWhatsappDigits('9876543210'), '919876543210');
});
