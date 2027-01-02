import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicCatalogSummary,
  findForbiddenPublicPayloadIssues,
  isPrivateSalesOrStockQuery,
  resolveFmcgHouse,
  sanitizePublicChatInput,
  sanitizePublicSearchMatch,
  type PublicCatalogRawDoc,
} from './publicCatalogSanitizer';

test('resolveFmcgHouse merges legal variants for flagship Indian FMCG houses', () => {
  assert.equal(resolveFmcgHouse({ companyName: 'Hindustan Unilever Limited' })?.key, 'hul');
  assert.equal(resolveFmcgHouse({ companyName: 'HUL' })?.key, 'hul');
  assert.equal(resolveFmcgHouse({ brand: 'Dove', name: 'Dove Cream Beauty Bathing Bar' })?.key, 'hul');

  assert.equal(resolveFmcgHouse({ companyName: 'ITC Limited' })?.key, 'itc');
  assert.equal(resolveFmcgHouse({ brand: 'Aashirvaad', name: 'Aashirvaad Shudh Chakki Atta' })?.key, 'itc');

  assert.equal(resolveFmcgHouse({ companyName: 'Dabur India Limited' })?.key, 'dabur');
  assert.equal(resolveFmcgHouse({ brand: 'Hajmola' })?.key, 'dabur');

  assert.equal(resolveFmcgHouse({ companyName: 'Procter & Gamble Hygiene and Health Care Ltd' })?.key, 'pg');
  assert.equal(resolveFmcgHouse({ companyName: 'P&G' })?.key, 'pg');

  assert.equal(resolveFmcgHouse({ companyName: 'Colgate-Palmolive (India) Limited' })?.key, 'colgate');
  assert.equal(resolveFmcgHouse({ brand: 'Colgate' })?.key, 'colgate');

  assert.equal(resolveFmcgHouse({ companyName: 'AWL Agri Business Limited' })?.key, 'fortune');
  assert.equal(resolveFmcgHouse({ companyName: 'Adani Wilmar Limited' })?.key, 'fortune');
  assert.equal(resolveFmcgHouse({ companyName: 'Fortune Foods', brand: 'Fortune' })?.key, 'fortune');

  // Regression guards from live catalog audit
  assert.equal(resolveFmcgHouse({ companyName: 'Unilever Industries Pvt Ltd' })?.key, 'hul');
  assert.notEqual(
    resolveFmcgHouse({ brand: 'Amul', name: 'Amul Taaza Toned Milk' })?.key,
    'hul',
  );
  assert.equal(resolveFmcgHouse({ companyName: 'Old Khandsa Road' }), null);
  assert.equal(resolveFmcgHouse({ companyName: 'SAMP – 11 Biswa' }), null);
});

test('buildPublicCatalogSummary strips forbidden sales/store fields and masks third-party CDN URLs', () => {
  const docs: PublicCatalogRawDoc[] = [
    {
      barcode: '8901030801234',
      name: 'Dove Soap Bar',
      brand: 'Dove',
      companyName: 'Hindustan Unilever Limited',
      category: 'Personal Care',
      unit: '100 g',
      mrp: 65,
      imageUrl: 'https://cdn.grofers.com/app/images/dove.png',
      images: ['https://cdn.grofers.com/app/images/dove.png'],
      // Sensitive fields that MUST NEVER leak into public output:
      revenue: 50000,
      unitsSold: 1200,
      stockQty: 40,
      sellingPrice: 60,
      basePrice: 52,
      retailerUid: 'ret_secret_1',
      shopName: 'Secret Kirana Store',
      sourceUrl: 'https://blinkit.com/prn/dove-soap/prid/123',
    },
    {
      barcode: '8901725123456',
      name: 'Aashirvaad Atta',
      brand: 'Aashirvaad',
      companyName: 'ITC Limited',
      category: 'Staples',
      unit: '5 kg',
      mrp: 280,
      imageUrl: 'https://blinkit.com/assets/atta.jpg',
      revenue: 92000,
      stockQty: 18,
    },
    {
      barcode: '8901207000123',
      name: 'Dabur Honey',
      brand: 'Dabur',
      companyName: 'Dabur India Limited',
      category: 'Health & Wellness',
      unit: '500 g',
      mrp: 215,
    },
    {
      barcode: '8906007281111',
      name: 'Fortune Sunlite Oil',
      brand: 'Fortune',
      companyName: 'Adani Wilmar Limited',
      category: 'Edible Oil',
      unit: '1 L',
      mrp: 155,
    },
  ];

  const summary = buildPublicCatalogSummary(docs, '2026-12-26T00:00:00.000Z');
  assert.equal(summary.totalSkus, 4);

  const hul = summary.fmcgHouses.find((h) => h.key === 'hul');
  assert.ok(hul);
  assert.equal(hul.skuCount, 1);
  assert.equal(hul.sampleProducts[0]?.imageProxyUrl, '/api/media/product-image/8901030801234/0');

  const fortune = summary.fmcgHouses.find((h) => h.key === 'fortune');
  assert.ok(fortune);
  assert.equal(fortune.skuCount, 1);

  const leaks = findForbiddenPublicPayloadIssues(summary);
  assert.deepEqual(leaks, []);

  const serialized = JSON.stringify(summary).toLowerCase();
  assert.equal(serialized.includes('grofers.com'), false);
  assert.equal(serialized.includes('blinkit.com'), false);
  assert.equal(serialized.includes('secret kirana'), false);
  assert.equal(serialized.includes('ret_secret_1'), false);
});

test('sanitizePublicSearchMatch removes all non-public fields and third-party URLs', () => {
  const match = sanitizePublicSearchMatch({
    barcode: '8901030000001',
    name: 'Surf Excel Matic https://cdn.grofers.com/img.png',
    brand: 'Surf Excel',
    companyName: 'Hindustan Unilever Limited',
    category: 'Home Care',
    unit: '1 kg',
    mrp: 245,
    shelfLife: '24 months',
    revenue: 12345,
    unitsSold: 99,
    stockQty: 12,
    sellingPrice: 230,
    retailerUid: 'u1',
    shopName: 'Private Mart',
    sourceUrl: 'https://blinkit.com/prn/surf',
  });

  assert.deepEqual(findForbiddenPublicPayloadIssues(match), []);
  assert.equal(match.name, 'Surf Excel Matic');
  assert.equal(match.mrp, 245);
  assert.equal(match.shelfLife, '24 months');
});

test('sanitizePublicChatInput clamps length and history turns strictly', () => {
  const parsed = sanitizePublicChatInput({
    message: `  ${'a'.repeat(800)}  `,
    history: Array.from({ length: 10 }, (_, idx) => ({
      role: idx % 2 === 0 ? 'user' : 'assistant',
      content: `Turn ${idx} ${'x'.repeat(700)}`,
    })),
  });
  assert.ok(parsed);
  assert.equal(parsed.message.length, 600);
  assert.equal(parsed.history.length, 6);
  assert.equal(parsed.history[0]?.content.length, 600);
  assert.equal(parsed.audience, 'retailer');
  assert.equal(sanitizePublicChatInput({ message: 'hi', audience: 'manufacturer' })?.audience, 'manufacturer');
  assert.equal(sanitizePublicChatInput({ message: 'hi', audience: 'invalid' })?.audience, 'retailer');
  assert.equal(sanitizePublicChatInput({ message: '   ' }), null);
});

test('isPrivateSalesOrStockQuery catches sales/store probing while allowing educational questions', () => {
  assert.equal(isPrivateSalesOrStockQuery('How much did HUL sell in Lucknow?'), true);
  assert.equal(isPrivateSalesOrStockQuery('Which shop is selling Maggi at ₹50?'), true);
  assert.equal(isPrivateSalesOrStockQuery('Show ITC sales data'), true);
  assert.equal(isPrivateSalesOrStockQuery('How much stock does Dabur have right now?'), true);
  assert.equal(isPrivateSalesOrStockQuery('Kitna bika Surf Excel Delhi me?'), true);

  assert.equal(
    isPrivateSalesOrStockQuery('How do FMCG brands get pincode-wise sales & MRP compliance data?'),
    false,
  );
  assert.equal(
    isPrivateSalesOrStockQuery('Which HUL, ITC, Dabur & Fortune Foods items are on the Global Catalog?'),
    false,
  );
  assert.equal(isPrivateSalesOrStockQuery('How is competitor data kept private between HUL and ITC?'), false);
});
