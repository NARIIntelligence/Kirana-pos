import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSafeIntelligenceCsv,
  computeDistrictCoverage,
  computeMarketIntelligence,
  computeOwnSkuDrilldown,
  MarketSalesDailyRecord,
  resolveDateWindows,
} from './marketIntelligence';

const HUL = {
  role: 'manufacturer',
  manufacturerStatus: 'active',
  assignedCompanyName: 'Hindustan Unilever Limited',
  assignedBrands: ['Dove', 'Surf Excel'],
};

function makeRec(overrides: Partial<MarketSalesDailyRecord>): MarketSalesDailyRecord {
  return {
    dateKey: '2026-12-20',
    monthKey: '2026-12',
    retailerUid: 'r1',
    shopName: 'Store One',
    shopCategory: 'Kirana / Grocery',
    state: 'Uttar Pradesh',
    city: 'Lucknow',
    pincode: '226001',
    barcode: '8901001',
    productName: 'Dove Bathing Bar 100g',
    brand: 'Dove',
    companyName: 'Hindustan Unilever Limited',
    category: 'Bathing Soap',
    subCategory: 'Soap',
    unit: '100 g',
    mrp: 60,
    unitsSold: 10,
    revenue: 570,
    mrpValue: 600,
    billCount: 4,
    avgSellingPrice: 57,
    ...overrides,
  };
}

test('k-anonymity firewall suppresses benchmarks when < 3 companies or < 3 stores', () => {
  const records: MarketSalesDailyRecord[] = [
    makeRec({ retailerUid: 'r1', companyName: 'Hindustan Unilever Limited', brand: 'Dove', revenue: 500, unitsSold: 10 }),
    makeRec({ retailerUid: 'r2', companyName: 'ITC Limited', brand: 'Fiama', barcode: '8902001', productName: 'Fiama Soap', revenue: 300, unitsSold: 6 }),
  ];

  const result = computeMarketIntelligence(
    records,
    HUL,
    { dateRange: '30d', geoLevel: 'all' },
    { now: new Date('2026-12-26T00:00:00Z') },
  );

  assert.equal(result.summary.overallBenchmarkAvailable, false);
  assert.equal(result.summary.overallValueSharePct, undefined);
  assert.equal(result.categoryBenchmarks[0].benchmarkAvailable, false);
  assert.equal(result.categoryBenchmarks[0].categoryTotalRevenue, undefined);
  assert.equal(result.categoryBenchmarks[0].restOfMarketRevenue, undefined);

  const json = JSON.stringify(result);
  assert.equal(json.includes('ITC'), false);
  assert.equal(json.includes('Fiama'), false);
  assert.equal(json.includes('8902001'), false);
});

test('computes anonymized benchmarks, rank, ACV, and white-space with zero competitor leakage', () => {
  const records: MarketSalesDailyRecord[] = [
    // Own company in r1 & r2 (NOT r3 -> r3 is white space)
    makeRec({ retailerUid: 'r1', shopName: 'Gupta Mart', companyName: 'Hindustan Unilever Limited', brand: 'Dove', revenue: 600, mrpValue: 600, unitsSold: 10 }),
    makeRec({ retailerUid: 'r2', shopName: 'Verma Kirana', companyName: 'Hindustan Unilever Limited', brand: 'Dove', revenue: 400, mrpValue: 450, unitsSold: 8 }),
    // Competitor A (ITC) in r1, r2, r3
    makeRec({ retailerUid: 'r1', shopName: 'Gupta Mart', companyName: 'ITC Limited', brand: 'Vivel', barcode: '8902001', productName: 'Secret Competitor A', revenue: 500, unitsSold: 10 }),
    makeRec({ retailerUid: 'r3', shopName: 'Sharma Super', companyName: 'ITC Limited', brand: 'Vivel', barcode: '8902001', productName: 'Secret Competitor A', revenue: 700, unitsSold: 14 }),
    // Competitor B (Godrej) in r2, r3
    makeRec({ retailerUid: 'r2', shopName: 'Verma Kirana', companyName: 'Godrej Consumer Products', brand: 'Cinthol', barcode: '8903001', productName: 'Secret Competitor B', revenue: 300, unitsSold: 6 }),
    makeRec({ retailerUid: 'r3', shopName: 'Sharma Super', companyName: 'Godrej Consumer Products', brand: 'Cinthol', barcode: '8903001', productName: 'Secret Competitor B', revenue: 500, unitsSold: 10 }),
  ];

  const result = computeMarketIntelligence(
    records,
    HUL,
    { dateRange: '30d', geoLevel: 'state', states: ['Uttar Pradesh'] },
    { now: new Date('2026-12-26T00:00:00Z') },
  );

  // Total category = 600 + 400 + 500 + 700 + 300 + 500 = 3000; Own = 1000
  assert.equal(result.summary.ownRevenue, 1000);
  assert.equal(result.summary.activeSellingStores, 2);
  assert.equal(result.summary.overallBenchmarkAvailable, true);
  assert.equal(result.summary.overallCompaniesCount, 3);
  assert.equal(result.summary.overallCategoryRank, 2); // ITC=1200 (#1), HUL=1000 (#2), Godrej=800 (#3)
  assert.equal(result.summary.overallValueSharePct, 33.33);
  // ACV: own stores (r1+r2) cat rev = (600+500) + (400+300) = 1800 / 3000 = 60%
  assert.equal(result.summary.overallWeightedAcvPct, 60);
  assert.equal(result.summary.overallNumericDistributionPct, 66.67);

  // White space: r3 only (Sharma Super) with ZERO competitor names or revenues
  assert.equal(result.whiteSpaceStores.length, 1);
  assert.equal(result.whiteSpaceStores[0].shopName, 'Sharma Super');

  // Retailer breakdown shows ONLY own revenue (Gupta Mart = 600, NOT 1100!)
  const gupta = result.retailerBreakdown.find((r) => r.shopName === 'Gupta Mart');
  assert.ok(gupta);
  assert.equal(gupta.ownRevenue, 600);

  // Hard leakage audit across ENTIRE payload AND CSV export
  const payloadStr = JSON.stringify(result);
  const csvStr = buildSafeIntelligenceCsv(result);
  for (const secret of ['ITC', 'Vivel', 'Godrej', 'Cinthol', 'Secret Competitor', '8902001', '8903001', '1200']) {
    assert.equal(payloadStr.includes(secret), false, `Payload leaked "${secret}"`);
    assert.equal(csvStr.includes(secret), false, `CSV leaked "${secret}"`);
  }
});

test('brand filter ignores unauthorized competitor brands', () => {
  const records: MarketSalesDailyRecord[] = [
    makeRec({ companyName: 'Hindustan Unilever Limited', brand: 'Dove', revenue: 500 }),
    makeRec({ companyName: 'ITC Limited', brand: 'Aashirvaad', category: 'Atta', revenue: 800 }),
  ];

  const result = computeMarketIntelligence(
    records,
    HUL,
    { dateRange: '30d', geoLevel: 'all', brand: 'Aashirvaad', category: 'Atta' },
    { now: new Date('2026-12-26T00:00:00Z') },
  );

  assert.equal(result.scope.brandFilter, '');
  assert.equal(result.scope.categoryFilter, '');
  assert.equal(result.availableCategories.includes('Atta'), false);
});

test('resolveDateWindows builds contiguous current and previous windows', () => {
  const w = resolveDateWindows('7d', undefined, undefined, new Date('2026-12-26T00:00:00Z'));
  assert.equal(w.startDate, '2026-12-20');
  assert.equal(w.endDate, '2026-12-26');
  assert.equal(w.prevStartDate, '2026-12-13');
  assert.equal(w.prevEndDate, '2026-12-19');
});

test('approvedKeywords match POS sales by word boundary and respect excludedKeywords', () => {
  const profile = {
    role: 'manufacturer',
    manufacturerStatus: 'active',
    assignedCompanyName: '',
    assignedBrands: [],
    approvedKeywords: ['Rin', 'Surf Excel'],
    excludedKeywords: ['Rinex'],
  };

  const records: MarketSalesDailyRecord[] = [
    makeRec({ barcode: '101', productName: 'Rin Detergent Bar 250g', brand: '', companyName: '', revenue: 400, unitsSold: 10, category: 'Detergents' }),
    makeRec({ barcode: '102', productName: 'Surf Excel Easy Wash 1kg', brand: '', companyName: '', revenue: 600, unitsSold: 5, category: 'Detergents' }),
    makeRec({ barcode: '103', productName: 'Energy Drink Mango', brand: 'DrinkCo', companyName: 'DrinkCo Pvt Ltd', revenue: 900, unitsSold: 30, category: 'Detergents' }),
    makeRec({ barcode: '104', productName: 'Rinex Plus Cleaner', brand: 'Rin', companyName: '', revenue: 500, unitsSold: 10, category: 'Detergents' }),
  ];

  const all = computeMarketIntelligence(
    records,
    profile,
    { dateRange: '30d', geoLevel: 'all' },
    { now: new Date('2026-12-26T00:00:00Z') },
  );
  assert.equal(all.summary.ownRevenue, 1000);
  assert.equal(all.skuLeaderboard.length, 2);
  assert.ok(all.skuLeaderboard.every((s) => s.matchedKeyword === 'Rin' || s.matchedKeyword === 'Surf Excel'));

  const filtered = computeMarketIntelligence(
    records,
    profile,
    { dateRange: '30d', geoLevel: 'all', approvedKeyword: 'Rin' },
    { now: new Date('2026-12-26T00:00:00Z') },
  );
  assert.equal(filtered.scope.approvedKeywordFilter, 'Rin');
  assert.equal(filtered.summary.ownRevenue, 400);
  assert.equal(filtered.skuLeaderboard.length, 1);

  const drill = computeOwnSkuDrilldown(records, profile, {
    startDate: '2026-12-01',
    endDate: '2026-12-26',
    retailerUid: 'r1',
  });
  assert.equal(drill.length, 2);
  assert.equal(JSON.stringify(drill).includes('DrinkCo'), false);
  assert.equal(JSON.stringify(drill).includes('Rinex'), false);
});

test('computeDistrictCoverage computes official coverage and exposes boolean-only demand with zero competitor leakage', () => {
  const official = [
    { pincode: '226001', locality: 'Hazratganj', district: 'Lucknow', state: 'Uttar Pradesh' },
    { pincode: '226010', locality: 'Gomti Nagar', district: 'Lucknow', state: 'Uttar Pradesh' },
    { pincode: '226016', locality: 'Indira Nagar', district: 'Lucknow', state: 'Uttar Pradesh' },
    { pincode: '226020', locality: 'Aliganj', district: 'Lucknow', state: 'Uttar Pradesh' },
    // Duplicate should be deduplicated
    { pincode: '226010', locality: 'Gomti Nagar Ext', district: 'Lucknow', state: 'Uttar Pradesh' },
  ];

  const records: MarketSalesDailyRecord[] = [
    // Own sale in 226001
    makeRec({ pincode: '226001', companyName: 'Hindustan Unilever Limited', brand: 'Dove', revenue: 500, unitsSold: 10 }),
    // Competitor-only sale in 226010 -> should flag hasCategoryStores: true WITHOUT leaking ITC/Vivel/revenue
    makeRec({
      pincode: '226010',
      retailerUid: 'r9',
      companyName: 'ITC Limited',
      brand: 'Vivel',
      barcode: '8909999',
      productName: 'Secret Rival Soap',
      revenue: 12345,
      unitsSold: 42,
    }),
  ];

  const coverage = computeDistrictCoverage(official, records, HUL, {
    startDate: '2026-12-01',
    endDate: '2026-12-26',
  });

  assert.equal(coverage.totalOfficialPincodes, 4);
  assert.equal(coverage.activeSellingPincodes, 1);
  assert.equal(coverage.uncoveredPincodesCount, 3);
  assert.equal(coverage.pincodeCoveragePct, 25);

  // Uncovered pincode with category demand must be sorted first
  assert.equal(coverage.uncoveredPincodes[0].pincode, '226010');
  assert.equal(coverage.uncoveredPincodes[0].locality, 'Gomti Nagar');
  assert.equal(coverage.uncoveredPincodes[0].hasCategoryStores, true);
  assert.equal(coverage.uncoveredPincodes[1].hasCategoryStores, false);
  assert.equal(coverage.uncoveredPincodes[2].hasCategoryStores, false);

  // Hard privacy check: zero competitor names, SKUs, or sales numbers anywhere in output
  const json = JSON.stringify(coverage);
  for (const secret of ['ITC', 'Vivel', 'Secret Rival', '8909999', '12345', '42']) {
    assert.equal(json.includes(secret), false, `District coverage leaked "${secret}"`);
  }
});
