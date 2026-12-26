import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeProductAttributes,
  isBlockedProductAttribute,
  stripPackSizeFromTitle,
  extractVariantGroupSlug,
} from './productSanitizer.ts';

test('sanitizeProductAttributes strips seller, return policy, disclaimer, and marketplace keys', () => {
  const raw = {
    'Shelf Life': '6 months',
    'Country of Origin': 'India',
    'Manufacturer Name': 'Amul Dairy',
    'FSSAI License': '10014021001010',
    'Return Policy': 'This item is non-returnable.',
    'Seller': 'Supermart Retail Pvt Ltd',
    'Seller Name': 'ABC Sellers',
    'Seller FSSAI': '11223344556677',
    'Seller Address': 'Sector 18, Gurugram',
    'Marketed By Seller': 'XYZ Retail',
    'Disclaimer': 'Every effort is made to maintain accuracy of all information. Blinkit does not assume liability.',
    'Blinkit ID': '12345',
    'Zomato Hyperpure Note': 'B2B supply',
    'Catalog Source': 'Blinkit DataBlue',
    'Source URL': 'https://blinkit.com/prn/test/prid/12345',
    'Customer Care Details': 'Email: info@blinkit.com | https://blinkit.com/support',
    'Customer Care': 'Toll Free: 1800-102-2221 | lever.care@unilever.com',
    "Manufacturer's Name and Address": 'Hindustan Unilever Limited, Mumbai - 400099',
    'Key Features': 'Fresh toned milk',
  };

  const cleaned = sanitizeProductAttributes(raw);
  assert.deepEqual(cleaned, {
    'Shelf Life': '6 months',
    'Country of Origin': 'India',
    'Manufacturer Name': 'Amul Dairy',
    'FSSAI License': '10014021001010',
    'Customer Care': 'Toll Free: 1800-102-2221 | lever.care@unilever.com',
    "Manufacturer's Name and Address": 'Hindustan Unilever Limited, Mumbai - 400099',
    'Key Features': 'Fresh toned milk',
  });
});

test('isBlockedProductAttribute handles underscore/hyphen variations and empty keys', () => {
  assert.equal(isBlockedProductAttribute('return_policy', '7 days'), true);
  assert.equal(isBlockedProductAttribute('seller-fssai', '12345678901234'), true);
  assert.equal(isBlockedProductAttribute('disclaimer', 'For representation only'), true);
  assert.equal(isBlockedProductAttribute('blinkit_url', 'https://example.com'), true);
  assert.equal(isBlockedProductAttribute('', 'value'), true);
  assert.equal(isBlockedProductAttribute('Ingredients', 'Milk solids, water'), false);
  assert.equal(isBlockedProductAttribute('Pack Type', 'Tetra Pak'), false);
});

test('stripPackSizeFromTitle and extractVariantGroupSlug group sibling sizes consistently', () => {
  assert.equal(stripPackSizeFromTitle('Amul Taaza Toned Fresh Milk 500 ml'), 'Amul Taaza Toned Fresh Milk');
  assert.equal(stripPackSizeFromTitle('Amul Taaza Toned Fresh Milk 1 ltr'), 'Amul Taaza Toned Fresh Milk');
  assert.equal(stripPackSizeFromTitle('Maggi Masala Noodles (Pack of 4)'), 'Maggi Masala Noodles');

  const g1 = extractVariantGroupSlug('Amul', 'Amul Taaza Toned Fresh Milk 500 ml');
  const g2 = extractVariantGroupSlug('Amul', 'Amul Taaza Toned Fresh Milk 1 ltr');
  assert.equal(g1, g2);
  assert.equal(g1, 'amul-taaza-toned-fresh-milk');

  const gExplicit = extractVariantGroupSlug('Amul', 'Something', 'Parent_Group_99');
  assert.equal(gExplicit, 'grp-parent-group-99');
});
