import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalCompanyKey,
  companiesMatchExactly,
  extractKeywordSuggestions,
  getEffectiveApprovedKeywords,
  isActiveManufacturerProfile,
  isBrandAssignedToManufacturer,
  isProductOwnedByManufacturer,
  matchesApprovedKeywords,
  normalizeBrandList,
  normalizeKeywordList,
} from './manufacturerScope';

test('normalizeBrandList trims, collapses spaces, and deduplicates case-insensitively', () => {
  assert.deepEqual(normalizeBrandList([' Dove ', 'dove', 'Surf   Excel', '', 'LUX']), [
    'Dove',
    'Surf Excel',
    'LUX',
  ]);
});

test('normalizeKeywordList drops single-char noise and deduplicates case-insensitively', () => {
  assert.deepEqual(normalizeKeywordList([' Rin ', 'a', 'rin', 'Surf  Excel', '', 'Lux']), [
    'Rin',
    'Surf Excel',
    'Lux',
  ]);
});

test('companiesMatchExactly normalizes legal suffixes without leaking unrelated companies', () => {
  assert.equal(
    companiesMatchExactly('Hindustan Unilever Limited', 'Hindustan Unilever Pvt. Ltd.'),
    true,
  );
  assert.equal(companiesMatchExactly('ITC Limited', 'ITC'), true);
  assert.equal(companiesMatchExactly('ITC Limited', 'Hindustan Unilever Limited'), false);
  assert.equal(companiesMatchExactly('Unilever Global Foods', 'Hindustan Unilever Limited'), false);
});

test('isProductOwnedByManufacturer enforces strict own-company or assigned-brand isolation', () => {
  const hulProfile = {
    role: 'manufacturer',
    manufacturerStatus: 'active',
    assignedCompanyName: 'Hindustan Unilever Limited',
    assignedBrands: ['Dove', 'Surf Excel', 'Lux'],
  };

  assert.equal(isActiveManufacturerProfile(hulProfile), true);
  assert.equal(
    isProductOwnedByManufacturer(
      { companyName: 'Hindustan Unilever Ltd.', brand: 'Lifebuoy' },
      hulProfile,
    ),
    true,
  );
  assert.equal(
    isProductOwnedByManufacturer({ companyName: '', brand: 'dove' }, hulProfile),
    true,
  );
  assert.equal(
    isProductOwnedByManufacturer(
      { companyName: 'ITC Limited', brand: 'Aashirvaad' },
      hulProfile,
    ),
    false,
  );
  assert.equal(
    isProductOwnedByManufacturer(
      { companyName: 'Nestle India Ltd.', brand: 'Maggi' },
      hulProfile,
    ),
    false,
  );
  assert.equal(isBrandAssignedToManufacturer('Surf Excel', hulProfile.assignedBrands), true);
  assert.equal(isBrandAssignedToManufacturer('Sunfeast', hulProfile.assignedBrands), false);
});

test('matchesApprovedKeywords enforces word boundaries for short FMCG keywords and multi-word phrases', () => {
  const profile = {
    role: 'manufacturer',
    manufacturerStatus: 'active',
    approvedKeywords: ['Rin', 'Lux', 'Hit', 'Surf Excel', 'Vim'],
    excludedKeywords: ['Rinex', 'White Hitters'],
  };

  assert.equal(isActiveManufacturerProfile(profile), true);

  // Short words MUST NOT false-match longer words
  assert.deepEqual(
    matchesApprovedKeywords({ name: 'Energy Drink Mango 250ml', brand: 'Frooti' }, profile),
    { matched: false, matchedKeyword: null },
  );
  assert.deepEqual(
    matchesApprovedKeywords({ name: 'Deluxe Bath Towel', brand: 'HomeCo' }, profile),
    { matched: false, matchedKeyword: null },
  );
  assert.deepEqual(
    matchesApprovedKeywords({ name: 'White Chocolate Bar 50g', brand: 'SweetCo' }, profile),
    { matched: false, matchedKeyword: null },
  );

  // True word-boundary matches succeed
  assert.deepEqual(
    matchesApprovedKeywords({ name: 'Rin Detergent Bar 250g', brand: 'Unknown' }, profile),
    { matched: true, matchedKeyword: 'Rin' },
  );
  assert.deepEqual(
    matchesApprovedKeywords({ name: 'Surf   Excel Easy Wash 1kg', brand: '' }, profile),
    { matched: true, matchedKeyword: 'Surf Excel' },
  );
  assert.deepEqual(
    matchesApprovedKeywords({ name: 'Liquid Dishwash', brand: 'Vim' }, profile),
    { matched: true, matchedKeyword: 'Vim' },
  );
  assert.deepEqual(
    matchesApprovedKeywords({ name: 'Cockroach Killer', brand: 'HIT' }, profile),
    { matched: true, matchedKeyword: 'Hit' },
  );

  // Exclusions override matches
  assert.deepEqual(
    matchesApprovedKeywords({ name: 'Rinex Plus Tablet', brand: 'Rin' }, profile),
    { matched: false, matchedKeyword: null },
  );
});

test('matchesApprovedKeywords checks manufacturer and marketed-by attributes', () => {
  const profile = {
    role: 'manufacturer',
    manufacturerStatus: 'active',
    approvedKeywords: ['Marico'],
  };

  const res = matchesApprovedKeywords(
    {
      name: 'Parachute Advansed Hair Oil 200ml',
      brand: 'Parachute',
      attributes: { "Manufacturer's Name and Address": 'Marico Limited, Mumbai 400098' },
    },
    profile,
  );
  assert.deepEqual(res, { matched: true, matchedKeyword: 'Marico' });

  // Non-manufacturer attribute should not trigger false match
  const noRes = matchesApprovedKeywords(
    {
      name: 'Organic Honey 500g',
      brand: 'PureBee',
      attributes: { Description: 'Distributed near Marico road' },
    },
    profile,
  );
  assert.deepEqual(noRes, { matched: false, matchedKeyword: null });
});

test('getEffectiveApprovedKeywords unions approvedKeywords, assignedBrands, and assignedCompanyName', () => {
  const profile = {
    assignedCompanyName: 'ITC Limited',
    assignedBrands: ['Aashirvaad', 'Sunfeast'],
    approvedKeywords: ['aashirvaad', 'Bingo'],
  };
  assert.deepEqual(getEffectiveApprovedKeywords(profile), [
    'aashirvaad',
    'Bingo',
    'Sunfeast',
    'ITC Limited',
  ]);
});

test('extractKeywordSuggestions returns dynamic brand suggestions without hardcoded lists', () => {
  const suggestions = extractKeywordSuggestions(
    [
      { name: 'Dove Bar', brand: 'Dove', companyName: 'Hindustan Unilever Ltd.' },
      { name: 'Dove Shampoo', brand: 'Dove', companyName: 'Hindustan Unilever Ltd.' },
      { name: 'Rin Bar', brand: 'Rin', companyName: 'Hindustan Unilever Ltd.' },
      { name: 'Maggi', brand: 'Maggi', companyName: 'Nestle India Ltd.' },
    ],
    'Hindustan Unilever',
  );
  assert.deepEqual(suggestions, ['Dove', 'Rin']);
});

test('isActiveManufacturerProfile rejects pending or unassigned accounts', () => {
  assert.equal(
    isActiveManufacturerProfile({
      role: 'manufacturer',
      manufacturerStatus: 'pending_approval',
      assignedCompanyName: 'ITC Limited',
      assignedBrands: ['Aashirvaad'],
    }),
    false,
  );
  assert.equal(
    isActiveManufacturerProfile({
      role: 'manufacturer',
      manufacturerStatus: 'active',
      assignedCompanyName: '',
      assignedBrands: [],
      approvedKeywords: [],
    }),
    false,
  );
});

test('canonicalCompanyKey groups suffix variants together for k-anonymity counts', () => {
  assert.equal(
    canonicalCompanyKey('ITC Limited', 'Aashirvaad'),
    canonicalCompanyKey('ITC Pvt. Ltd.', 'Sunfeast'),
  );
  assert.notEqual(
    canonicalCompanyKey('ITC Limited', 'Aashirvaad'),
    canonicalCompanyKey('Hindustan Unilever Limited', 'Dove'),
  );
});

test('matchesApprovedKeywords and companiesMatchExactly ignore diacritics across company, brand, and title', () => {
  assert.equal(companiesMatchExactly('Nestlé India Limited', 'Nestle India Limited'), true);
  assert.equal(companiesMatchExactly('Nestlé India Ltd.', 'Nestle India Limited'), true);

  const nestleProfile = {
    role: 'manufacturer',
    manufacturerStatus: 'active',
    assignedCompanyName: 'Nestle India Limited',
    approvedKeywords: ['Nestle', 'Maggi'],
  };

  assert.deepEqual(
    matchesApprovedKeywords(
      {
        name: 'Maggi Nutrilicious Masala Oats Noodles (Nestlé India Limited)',
        brand: 'Maggi',
        companyName: 'Nestlé India Limited',
      },
      nestleProfile,
    ),
    { matched: true, matchedKeyword: 'Nestle India Limited' },
  );

  const keywordOnlyProfile = {
    role: 'manufacturer',
    manufacturerStatus: 'active',
    approvedKeywords: ['Nestle', "L'Oreal"],
  };

  assert.deepEqual(
    matchesApprovedKeywords(
      {
        name: 'Everyday Dairy Whitener 400g',
        brand: 'Everyday',
        companyName: 'Nestlé India Limited',
      },
      keywordOnlyProfile,
    ),
    { matched: true, matchedKeyword: 'Nestle' },
  );

  assert.deepEqual(
    matchesApprovedKeywords(
      {
        name: 'Maggi Nutrilicious (Nestlé India Limited)',
        brand: 'Specials',
        companyName: '',
      },
      keywordOnlyProfile,
    ),
    { matched: true, matchedKeyword: 'Nestle' },
  );

  assert.deepEqual(
    matchesApprovedKeywords(
      {
        name: "L'Oréal Paris Glycolic Bright Serum 30ml",
        brand: "L'Oréal Paris",
        companyName: "L'Oréal India Pvt. Ltd.",
      },
      keywordOnlyProfile,
    ),
    { matched: true, matchedKeyword: "L'Oreal" },
  );
});

