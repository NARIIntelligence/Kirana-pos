import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {
  buildExecutiveIntelligenceWorkbook,
  EXECUTIVE_WORKBOOK_SHEET_NAMES,
  type ManufacturerExportBundle,
} from './manufacturerExcelExport.ts';
import { findForbiddenPeerFields } from './peerInsights.ts';
import { computePricingCompliance } from './pricingIntelligence.ts';
import { computeStockIntelligence } from './stockIntelligence.ts';

function buildFixtureBundle(): ManufacturerExportBundle {
  const pricing = computePricingCompliance([
    {
      retailerUid: 'r1',
      shopName: 'Prabu Store',
      shopCategory: 'Kirana',
      state: 'Tamil Nadu',
      city: 'Chennai',
      area: 'T Nagar',
      pincode: '600017',
      barcode: '8901058001122',
      productName: 'Maggi 2-Minute Noodles 70g',
      brand: 'Maggi',
      companyName: 'Nestle India',
      category: 'Noodles',
      unit: '70g',
      mrp: 60,
      listedSellingPrice: 50,
      stockQty: 15,
      unitsSold: 10,
      revenue: 500,
      avgBilledPrice: 50,
      minBilledPrice: 50,
      maxBilledPrice: 50,
      lastUpdatedMs: 1700000000000,
    },
  ]);

  const stock = computeStockIntelligence({
    velocityWindowDays: 30,
    records: [
      {
        retailerUid: 'r1',
        shopName: 'Prabu Store',
        shopCategory: 'Kirana',
        state: 'Tamil Nadu',
        city: 'Chennai',
        area: 'T Nagar',
        pincode: '600017',
        barcode: '8901058001122',
        productName: 'Maggi 2-Minute Noodles 70g',
        brand: 'Maggi',
        companyName: 'Nestle India',
        category: 'Noodles',
        subCategory: 'Instant Noodles',
        unit: '70g',
        mrp: 60,
        sellingPrice: 50,
        stockQty: 15,
        updatedAtMs: 1700000000000,
      },
    ],
    storeSkuUnitsSold: new Map([['r1__8901058001122', 10]]),
  });

  return {
    generatedAt: '2026-12-26T00:00:00.000Z',
    companyName: 'Nestle India',
    approvedKeywords: ['Maggi', 'Nestle'],
    intelligence: {
      scope: {
        assignedCompanyName: 'Nestle India',
        assignedBrands: ['Maggi'],
        approvedKeywords: ['Maggi', 'Nestle'],
        excludedKeywords: [],
        dateRange: '30d',
        startDate: '2026-11-27',
        endDate: '2026-12-26',
        prevStartDate: '2026-10-28',
        prevEndDate: '2026-11-26',
        geoLevel: 'all',
        states: [],
        cities: [],
        pincodes: [],
        brandFilter: '',
        categoryFilter: '',
        approvedKeywordFilter: '',
      },
      dataSourceNote: 'Live telemetry',
      availableGeo: { states: ['Tamil Nadu'], citiesByState: { 'Tamil Nadu': ['Chennai'] }, activePincodes: ['600017'] },
      availableCategories: ['Noodles'],
      summary: {
        ownRevenue: 500,
        ownRevenueGrowthPct: 12.5,
        ownUnits: 10,
        ownUnitsGrowthPct: 10,
        ownBills: 3,
        activeSellingStores: 1,
        totalCategoryStores: 4,
        velocityRevenuePerStore: 500,
        velocityUnitsPerStore: 10,
        avgSellingPrice: 50,
        avgMrp: 60,
        priceRealizationPct: 83.3,
        avgDiscountPct: 16.7,
        overallBenchmarkAvailable: false,
        overallSuppressionReason: 'Minimum 3 companies required.',
        overallNumericDistributionPct: 25,
        whiteSpaceCount: 1,
      },
      categoryBenchmarks: [],
      brandLeaderboard: [],
      skuLeaderboard: [
        {
          barcode: '8901058001122',
          productName: 'Maggi 2-Minute Noodles 70g',
          brand: 'Maggi',
          category: 'Noodles',
          unit: '70g',
          revenue: 500,
          units: 10,
          storeReach: 1,
          avgSellingPrice: 50,
          mrp: 60,
          priceRealizationPct: 83.3,
          avgDiscountPct: 16.7,
          priceAlert: 'below_mrp_heavy',
          growthPct: 10,
          matchedKeyword: 'Maggi',
        },
      ],
      retailerBreakdown: [
        {
          retailerUid: 'r1',
          shopName: 'Prabu Store',
          shopCategory: 'Kirana',
          city: 'Chennai',
          district: 'Chennai',
          locality: 'T Nagar',
          state: 'Tamil Nadu',
          pincode: '600017',
          ownUnitsSold: 10,
          ownRevenue: 500,
          ownSkusCarried: 1,
          avgPriceVsMrpPct: 83.3,
          lastSaleDate: '2026-12-26',
          topOwnBrand: 'Maggi',
          belowMrpFlag: true,
        },
      ],
      geoBreakdown: {
        states: [
          {
            key: 'Tamil Nadu',
            level: 'state',
            state: 'Tamil Nadu',
            city: '',
            pincode: '',
            ownRevenue: 500,
            ownUnits: 10,
            activeRetailers: 1,
            velocityPerStore: 500,
            benchmarkAvailable: false,
          },
        ],
        cities: [],
        pincodes: [],
      },
      dailyTrend: [],
      whiteSpaceStores: [
        {
          shopName: 'Metro Corner',
          shopCategory: 'Supermarket',
          city: 'Chennai',
          district: 'Chennai',
          locality: 'Adyar',
          state: 'Tamil Nadu',
          pincode: '600020',
          category: 'Noodles',
          storeTier: 'High-Volume',
        },
      ],
    },
    pricing,
    stock,
    catalog: {
      items: [
        {
          barcode: '8901058001122',
          name: 'Maggi 2-Minute Noodles 70g',
          brand: 'Maggi',
          companyName: 'Nestle India',
          category: 'Noodles',
          subCategory: 'Instant Noodles',
          unit: '70g',
          mrp: 60,
          basePrice: 54,
          matchedKeyword: 'Maggi',
          storesStocking: 1,
          totalUnitsOnShelf: 15,
          avgRetailPrice: 50,
          mrpRealizationPct: 83.3,
          unitsSold30d: 10,
          revenue30d: 500,
          isDormant: false,
          updatedAt: '2026-12-26T00:00:00.000Z',
        },
      ],
    },
    peerInsights: {
      generatedAt: '2026-12-26T00:00:00.000Z',
      privacyNotice: 'Non-sales directional intelligence only',
      kAnonymityMinStores: 3,
      ownBaseline: {
        companyName: 'Nestle India',
        activeSkuCount: 1,
        brandsList: ['Maggi'],
        categories: ['Noodles'],
        packSizeTiers: { entryLe30: 0, mid31To150: 1, premiumGt150: 0 },
        mrpMin: 60,
        mrpMax: 60,
        avgMrp: 60,
      },
      availablePeers: ['ITC Limited'],
      peers: [
        {
          peerId: 'itc-limited',
          companyName: 'ITC Limited',
          brandsList: ['YiPPee'],
          overlappingCategories: ['Noodles'],
          activeSkuCount: 4,
          packSizeTiers: { entryLe30: 2, mid31To150: 2, premiumGt150: 0 },
          mrpMin: 15,
          mrpMax: 80,
          avgMrp: 45,
          mrpIndexVsOwn: 75,
          pricePositioningSignal: 'Value-Led',
          geographicFootprint: {
            presenceLevel: 'Moderate',
            statesCoveredCount: 3,
            districtsCoveredCount: 5,
          },
          shelfAvailabilitySignal: 'High Availability',
          marketMomentumSignal: 'Accelerating',
          densityGatePassed: true,
          strategicGapNote: 'Stronger entry-pack coverage <= Rs.30',
        },
      ],
    },
  };
}

test('buildExecutiveIntelligenceWorkbook produces all 10 sheets with numeric types and peer privacy firewall', () => {
  const bundle = buildFixtureBundle();
  const wb = buildExecutiveIntelligenceWorkbook(bundle);

  assert.deepEqual(wb.SheetNames, [...EXECUTIVE_WORKBOOK_SHEET_NAMES]);

  // Verify numeric cells in Pricing_MRP_Compliance remain true numeric Excel cells
  const pricingSheet = wb.Sheets['Pricing_MRP_Compliance'];
  assert.equal(pricingSheet['K2']?.v, 60);
  assert.equal(pricingSheet['K2']?.t, 'n');
  assert.equal(pricingSheet['L2']?.v, 50);
  assert.equal(pricingSheet['L2']?.t, 'n');
  assert.equal(pricingSheet['V2']?.v, 100);
  assert.equal(pricingSheet['V2']?.t, 'n');

  // Verify Peer_Insights_NonSales headers and contents contain zero sales/revenue/units/store names
  const peerRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Peer_Insights_NonSales']);
  assert.equal(peerRows.length, 1);
  assert.equal(peerRows[0]['Peer Company'], 'ITC Limited');
  assert.equal(findForbiddenPeerFields(peerRows).length, 0);
  const serializedPeer = JSON.stringify(peerRows).toLowerCase();
  assert.equal(serializedPeer.includes('prabu'), false);
  assert.equal(serializedPeer.includes('units sold'), false);
  assert.equal(serializedPeer.includes('revenue'), false);
});

test('buildExecutiveIntelligenceWorkbook rejects bundles with forbidden peer sales fields and handles empty arrays', () => {
  const bundle = buildFixtureBundle();
  bundle.intelligence.retailerBreakdown = [];
  bundle.pricing.storeSkuPricing = [];
  bundle.stock.byStore = [];
  bundle.catalog.items = [];

  const emptyWb = buildExecutiveIntelligenceWorkbook(bundle);
  assert.deepEqual(emptyWb.SheetNames, [...EXECUTIVE_WORKBOOK_SHEET_NAMES]);
  const emptyPricingRows = XLSX.utils.sheet_to_json(emptyWb.Sheets['Pricing_MRP_Compliance']);
  assert.equal(emptyPricingRows.length, 1);

  const leakyBundle = buildFixtureBundle();
  (leakyBundle.peerInsights.peers[0] as unknown as Record<string, unknown>).revenue = 99999;
  assert.throws(() => buildExecutiveIntelligenceWorkbook(leakyBundle), /Privacy firewall blocked/);
});
