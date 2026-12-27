import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildContextualLoadingText,
  detectManufacturerAiIntents,
  detectPublicTopics,
  extractPublicSearchKeywords,
  extractSixDigitPincodes,
  shouldAttachPublicCatalogCards,
  stableFilterCacheKey,
} from './aiIntent.ts';

test('extractSixDigitPincodes extracts unique valid Indian pincodes only', () => {
  assert.deepEqual(extractSixDigitPincodes('Check 284003 and 226010 vs 284003 and 012345 and 9999999'), [
    '284003',
    '226010',
  ]);
  assert.deepEqual(extractSixDigitPincodes('no pincodes here'), []);
});

test('detectManufacturerAiIntents routes pricing, stock, peer, dormant, and sales cleanly', () => {
  const pricing = detectManufacturerAiIntents('Which retailers are selling below MRP?');
  assert.equal(pricing.pricing, true);
  assert.equal(pricing.stock, false);
  assert.equal(pricing.peer, false);
  assert.equal(pricing.needsGeoTool, false);

  const stock = detectManufacturerAiIntents('Check out of stock alerts and DOI in 284003');
  assert.equal(stock.stock, true);
  assert.equal(stock.pricing, false);
  assert.deepEqual(stock.pincodes, ['284003']);
  assert.equal(stock.needsGeoTool, false);

  const peer = detectManufacturerAiIntents('Compare my pack-size assortment vs ITC and HUL');
  assert.equal(peer.peer, true);
  assert.equal(peer.sales, false);

  const dormant = detectManufacturerAiIntents('Which SKUs are dormant with zero sales?');
  assert.equal(dormant.dormant, true);
  assert.equal(dormant.sales, true);

  const defaultSales = detectManufacturerAiIntents('Give me a quick overview');
  assert.equal(defaultSales.sales, true);
});

test('detectManufacturerAiIntents enables geo tool only for different states or official directory requests', () => {
  const sameState = detectManufacturerAiIntents('Show sales in Uttar Pradesh', {
    states: ['Uttar Pradesh'],
  });
  assert.equal(sameState.needsGeoTool, false);

  const otherState = detectManufacturerAiIntents('Show sales in Maharashtra', {
    states: ['Uttar Pradesh'],
  });
  assert.equal(otherState.needsGeoTool, true);

  const uncovered = detectManufacturerAiIntents('List all uncovered pincodes in Lucknow district');
  assert.equal(uncovered.needsGeoTool, true);
});

test('extractPublicSearchKeywords removes stopwords and keeps FMCG terms', () => {
  const kw = extractPublicSearchKeywords('Which HUL, ITC, Dabur & Fortune Foods items are on the Global Catalog?');
  assert.ok(kw.includes('hul'));
  assert.ok(kw.includes('itc'));
  assert.ok(kw.includes('dabur'));
  assert.ok(kw.includes('fortune'));
  assert.ok(!kw.includes('which'));
  assert.ok(!kw.includes('catalog'));
});

test('detectPublicTopics identifies platform topics accurately', () => {
  assert.ok(detectPublicTopics('What is the monthly and yearly subscription cost?').includes('pricing_plans'));
  assert.ok(detectPublicTopics('How does the reseller commission work?').includes('reseller_partner'));
  assert.ok(detectPublicTopics('How is competitor data kept private between HUL and ITC?').includes('privacy_firewall'));
  assert.ok(detectPublicTopics('How does a kirana shop start billing?').includes('retailer_pos'));
});

test('shouldAttachPublicCatalogCards only triggers on catalog/brand/product queries', () => {
  assert.equal(shouldAttachPublicCatalogCards('Which HUL and ITC items are listed?'), true);
  assert.equal(shouldAttachPublicCatalogCards('How does the reseller program work?'), false);
});

test('stableFilterCacheKey ignores key order, empty fields, and forceRefresh', () => {
  const k1 = stableFilterCacheKey('u1', 'intel', {
    dateRange: '30d',
    states: ['UP'],
    forceRefresh: true,
    emptyArr: [],
  });
  const k2 = stableFilterCacheKey('u1', 'intel', {
    states: ['UP'],
    dateRange: '30d',
    forceRefresh: false,
    brand: '',
  });
  assert.equal(k1, k2);

  const k3 = stableFilterCacheKey('u2', 'intel', {
    states: ['UP'],
    dateRange: '30d',
  });
  assert.notEqual(k1, k3);
});

test('buildContextualLoadingText returns concise domain-aware messages', () => {
  assert.equal(buildContextualLoadingText('Check 284003 MRP and stock', 'manufacturer'), 'Reading 284003 pricing & stock...');
  assert.equal(buildContextualLoadingText('Which HUL SKUs are listed?', 'public'), 'Checking live catalog & MRPs...');
});
