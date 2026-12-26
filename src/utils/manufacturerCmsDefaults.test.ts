import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MANUFACTURER_CMS_CONFIG,
  mergeManufacturerCmsConfig,
  stripManufacturerCmsForCompare,
  validateManufacturerCmsConfig,
} from './manufacturerCmsDefaults';

test('mergeManufacturerCmsConfig falls back cleanly for legacy docs missing new sections', () => {
  const legacyPartial = {
    hero: {
      ...DEFAULT_MANUFACTURER_CMS_CONFIG.hero,
      headline: 'Custom Brand Headline',
    },
  };

  const merged = mergeManufacturerCmsConfig(legacyPartial);
  assert.equal(merged.hero.headline, 'Custom Brand Headline');
  assert.equal(merged.retailerOnboarding.visible, true);
  assert.equal(merged.retailerOnboarding.pillars.length, 4);
  assert.equal(merged.salesDataFlow.visible, true);
  assert.equal(merged.salesDataFlow.steps.length, 4);
  assert.equal(merged.salesDataFlow.privacyPoints.length, 3);
});

test('mergeManufacturerCmsConfig handles null/empty payloads and preserves custom new sections', () => {
  const fromNull = mergeManufacturerCmsConfig(null);
  assert.deepEqual(
    stripManufacturerCmsForCompare(fromNull),
    stripManufacturerCmsForCompare(DEFAULT_MANUFACTURER_CMS_CONFIG),
  );

  const custom = mergeManufacturerCmsConfig({
    retailerOnboarding: {
      visible: false,
      badge: 'Scale',
      title: 'Custom Retail Flywheel',
      subtitle: 'Custom subtitle',
      pillars: [{ id: 'p1', title: 'Pillar 1', description: 'Desc 1' }],
    },
    salesDataFlow: {
      visible: true,
      badge: 'Pipeline',
      title: 'Custom Data Flow',
      subtitle: 'Step-by-step',
      steps: [{ id: 's1', title: 'Scan', description: 'Retailer scans SKU' }],
      privacyTitle: 'Isolation',
      privacyPoints: [{ id: 'pr1', title: 'Strict', description: 'No leaks' }],
    },
  });

  assert.equal(custom.retailerOnboarding.visible, false);
  assert.equal(custom.retailerOnboarding.pillars.length, 1);
  assert.equal(custom.salesDataFlow.steps.length, 1);
  assert.equal(custom.salesDataFlow.privacyPoints[0].title, 'Strict');
});

test('validateManufacturerCmsConfig accepts defaults and rejects empty hero headline', () => {
  const valid = validateManufacturerCmsConfig(DEFAULT_MANUFACTURER_CMS_CONFIG);
  assert.equal(valid.ok, true);

  const invalid = validateManufacturerCmsConfig({
    ...DEFAULT_MANUFACTURER_CMS_CONFIG,
    hero: { ...DEFAULT_MANUFACTURER_CMS_CONFIG.hero, headline: '   ' },
  });
  assert.equal(invalid.ok, false);
});
