import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractCompanyName,
  getManufacturerAttributeSearchText,
  matchesBrandFilterTerms,
  matchesCompanyName,
  normalizeCompanySearchTerms,
  stripCompanyLegalSuffix,
} from './companyExtractor.ts';

test('stripCompanyLegalSuffix removes corporate suffixes without dictionaries', () => {
  assert.equal(stripCompanyLegalSuffix('Hindustan Unilever Limited'), 'Hindustan Unilever');
  assert.equal(stripCompanyLegalSuffix('Marico Ltd.'), 'Marico');
  assert.equal(stripCompanyLegalSuffix('Parle Biscuits Pvt. Ltd.'), 'Parle Biscuits');
  assert.equal(stripCompanyLegalSuffix('Dabur India Private Limited'), 'Dabur India');
  assert.equal(stripCompanyLegalSuffix('Acme Foods LLP'), 'Acme Foods');
  assert.equal(stripCompanyLegalSuffix('ITC Limited'), 'ITC');
});

test('normalizeCompanySearchTerms splits multiple entries and deduplicates cleanly', () => {
  assert.deepEqual(
    normalizeCompanySearchTerms('Hindustan Unilever Limited, Marico Limited, marico ltd.'),
    ['Hindustan Unilever', 'Marico'],
  );
  assert.deepEqual(normalizeCompanySearchTerms('   '), []);
});

test('extractCompanyName parses clean legal company name before comma or address markers', () => {
  const attrs = {
    'Shelf Life': '24 months',
    "Manufacturer's Name and Address":
      'Hindustan Unilever Limited, Unilever House, B. D. Sawant Marg, Chakala, Mumbai - 400099',
    'Marketed By': 'Hindustan Unilever Ltd., Mumbai',
  };
  assert.equal(extractCompanyName(attrs), 'Hindustan Unilever Limited');

  assert.equal(
    extractCompanyName({
      'Marketed By': 'Mfd. by: Marico Ltd., 7th Floor, Grande Palladium, Mumbai',
    }),
    'Marico Ltd.',
  );

  assert.equal(
    extractCompanyName({
      Manufacturer: 'Britannia Industries Limited Plot No. 14 Industrial Estate Bengaluru 560001',
    }),
    'Britannia Industries Limited',
  );

  assert.equal(
    extractCompanyName({
      'Seller FSSAI': '1122334455',
      'Country of Origin': 'India',
    }),
    '',
  );
});

test('matchesCompanyName compares extracted company and manufacturer attributes case-insensitively', () => {
  const attrs = {
    "Manufacturer's Name and Address":
      'Hindustan Unilever Limited, Unilever House, Chakala, Mumbai 400099',
  };
  assert.equal(matchesCompanyName('Hindustan Unilever Limited', 'Hindustan Unilever Limited', attrs), true);
  assert.equal(matchesCompanyName('hindustan unilever', 'Hindustan Unilever Limited', attrs), true);
  assert.equal(matchesCompanyName('Hindustan Unilever Ltd.', '', attrs), true);
  assert.equal(matchesCompanyName('Marico Limited', 'Hindustan Unilever Limited', attrs), false);
});

test('getManufacturerAttributeSearchText collects manufacturer & marketer text safely', () => {
  const text = getManufacturerAttributeSearchText({
    "Manufacturer's Name and Address": 'Marico Limited, Mumbai',
    'Marketed By': 'Marico Consumer Care',
    'Shelf Life': '12 months',
  });
  assert.equal(text, 'Marico Limited, Mumbai Marico Consumer Care');
});

test('matchesBrandFilterTerms enforces boundary-safe matching for short brand names', () => {
  assert.equal(
    matchesBrandFilterTerms({ brand: 'Sunfeast', name: 'Dark Fantasy Choco' }, ['ITC', 'Sunfeast']),
    true,
  );
  assert.equal(
    matchesBrandFilterTerms({ brand: 'Godrej No. 1', name: 'Sandal Soap' }, ['Godrej No 1']),
    true,
  );
  assert.equal(matchesBrandFilterTerms({ brand: 'Surf', name: 'White Shirt Care' }, ['Hit']), false);
  assert.equal(matchesBrandFilterTerms({ brand: 'Real', name: 'Mango Drink' }, ['Rin']), false);
  assert.equal(matchesBrandFilterTerms({ brand: 'Rin', name: 'Detergent Bar' }, ['Rin']), true);
});
