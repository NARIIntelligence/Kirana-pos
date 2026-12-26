import * as XLSX from 'xlsx';
import type { MarketIntelligenceResponse } from './marketIntelligence.ts';
import type { PricingComplianceResponse } from './pricingIntelligence.ts';
import type { StockIntelligenceResponse } from './stockIntelligence.ts';
import { findForbiddenPeerFields, type PeerInsightsResponse } from './peerInsights.ts';
import { safeTimestampToIso } from './timestamp.ts';

export interface CatalogExportItem {
  barcode: string;
  name: string;
  brand: string;
  companyName?: string;
  category: string;
  subCategory?: string;
  unit: string;
  mrp: number;
  basePrice: number;
  matchedKeyword: string;
  storesStocking?: number;
  totalUnitsOnShelf?: number;
  avgRetailPrice?: number | null;
  mrpRealizationPct?: number | null;
  unitsSold30d?: number;
  revenue30d?: number;
  isDormant?: boolean;
  updatedAt?: string | null;
}

export interface ManufacturerExportBundle {
  generatedAt: string;
  companyName: string;
  approvedKeywords: string[];
  intelligence: MarketIntelligenceResponse;
  pricing: PricingComplianceResponse;
  stock: StockIntelligenceResponse;
  catalog: {
    items: CatalogExportItem[];
    syncedAt?: string;
  };
  peerInsights: PeerInsightsResponse;
}

export const EXECUTIVE_WORKBOOK_SHEET_NAMES = [
  'Executive_Summary',
  'Sales_By_Retailer',
  'Sales_By_SKU',
  'Sales_By_Geography',
  'Pricing_MRP_Compliance',
  'Retailer_Stock_Inventory',
  'Stock_By_Area_Pincode',
  'Global_Catalog_SKUs',
  'Territory_Gaps_WhiteSpace',
  'Peer_Insights_NonSales',
] as const;

type CellValue = string | number | boolean | null | undefined;

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function numOrBlank(v: number | null | undefined): number | '' {
  return typeof v === 'number' && Number.isFinite(v) ? round2(v) : '';
}

function safeIsoDate(val: unknown): string {
  const iso = safeTimestampToIso(val);
  return iso ? iso.slice(0, 10) : '';
}

function buildWorksheet(headers: string[], rows: CellValue[][], emptyMessage = 'No records for selected filters'): XLSX.WorkSheet {
  const bodyRows: CellValue[][] =
    rows.length > 0
      ? rows.map((r) => headers.map((_, idx) => (r[idx] === undefined || r[idx] === null ? '' : r[idx])))
      : [[emptyMessage, ...headers.slice(1).map(() => '')]];

  const aoa: CellValue[][] = [headers, ...bodyRows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);

  const colWidths = headers.map((h, colIdx) => {
    let maxLen = h.length;
    for (let r = 0; r < bodyRows.length; r++) {
      const cell = bodyRows[r]?.[colIdx];
      const len = cell === null || cell === undefined ? 0 : String(cell).length;
      if (len > maxLen) maxLen = len;
    }
    return { wch: Math.min(48, Math.max(12, maxLen + 3)) };
  });

  ws['!cols'] = colWidths;
  (ws as Record<string, unknown>)['!views'] = [{ state: 'frozen', ySplit: 1 }];
  return ws;
}

export function exportSingleSheetXlsx(
  sheetName: string,
  headers: string[],
  rows: CellValue[][],
  filename: string,
): void {
  const wb = XLSX.utils.book_new();
  const safeSheet = sheetName.replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Sheet1';
  const ws = buildWorksheet(headers, rows);
  XLSX.utils.book_append_sheet(wb, ws, safeSheet);
  const safeFile = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  XLSX.writeFile(wb, safeFile);
}

export function buildExecutiveIntelligenceWorkbook(bundle: ManufacturerExportBundle): XLSX.WorkBook {
  const leaks = findForbiddenPeerFields(bundle.peerInsights);
  if (leaks.length > 0) {
    throw new Error(`Privacy firewall blocked export: forbidden peer fields (${leaks.join(', ')})`);
  }

  const wb = XLSX.utils.book_new();
  const intel = bundle.intelligence;
  const pricing = bundle.pricing;
  const stock = bundle.stock;
  const catalogItems = bundle.catalog?.items || [];
  const peers = bundle.peerInsights?.peers || [];

  // 1. Executive_Summary
  const geoScopeLabel = [
    intel.scope.states.length > 0 ? `States: ${intel.scope.states.join(', ')}` : 'States: All India',
    intel.scope.cities.length > 0 ? `Districts/Cities: ${intel.scope.cities.join(', ')}` : '',
    intel.scope.pincodes.length > 0 ? `Pincodes (${intel.scope.pincodes.length}): ${intel.scope.pincodes.slice(0, 6).join(', ')}${intel.scope.pincodes.length > 6 ? '...' : ''}` : '',
    intel.scope.approvedKeywordFilter ? `Keyword: ${intel.scope.approvedKeywordFilter}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const summaryRows: CellValue[][] = [
    ['REPORT METADATA', 'Company Name', bundle.companyName || intel.scope.assignedCompanyName || 'Manufacturer', 'QuickBill Global Retail POS'],
    ['REPORT METADATA', 'Approved Scope Keywords', bundle.approvedKeywords.join(', ') || intel.scope.approvedKeywords.join(', ') || 'Assigned Company/Brand', 'Super Admin Verified'],
    ['REPORT METADATA', 'Date Window', `${intel.scope.startDate} to ${intel.scope.endDate}`, `Range: ${intel.scope.dateRange}`],
    ['REPORT METADATA', 'Active Geography & Filter Context', geoScopeLabel, 'Applied across all worksheets'],
    ['REPORT METADATA', 'Generated At (UTC)', bundle.generatedAt || new Date().toISOString(), intel.dataSourceNote],
    ['SALES KPI', 'Own-Brand Revenue (INR)', round2(intel.summary.ownRevenue), intel.summary.ownRevenueGrowthPct !== null ? `Growth: ${intel.summary.ownRevenueGrowthPct}% vs prior` : 'No prior period baseline'],
    ['SALES KPI', 'Own-Brand Units Sold', round2(intel.summary.ownUnits), `Bills: ${intel.summary.ownBills}`],
    ['SALES KPI', 'Active Selling Stores', intel.summary.activeSellingStores, `Category Universe Stores: ${intel.summary.totalCategoryStores}`],
    ['SALES KPI', 'Numeric Distribution (%)', round2(intel.summary.overallNumericDistributionPct), 'Own stores / category active stores'],
    ['SALES KPI', 'Revenue Velocity per Store (INR)', round2(intel.summary.velocityRevenuePerStore), `Units/store: ${round2(intel.summary.velocityUnitsPerStore)}`],
    ['SALES KPI', 'Category Value Share (%)', intel.summary.overallBenchmarkAvailable ? numOrBlank(intel.summary.overallValueSharePct) : 'GATED', intel.summary.overallBenchmarkAvailable ? `Rank #${intel.summary.overallCategoryRank ?? '-'} of ${intel.summary.overallCompaniesCount ?? '-'}` : (intel.summary.overallSuppressionReason || 'k-anonymity gate (< 3 companies / < 3 stores)')],
    ['PRICING & MRP KPI', 'Weighted Avg Price Realization vs MRP (%)', pricing.kpis.avgPriceRealizationPct, `Avg Discount vs MRP: ${pricing.kpis.avgDiscountPct}%`],
    ['PRICING & MRP KPI', 'Price Leakage / Exposure (INR)', pricing.kpis.totalPriceLeakageRs, pricing.kpis.leakageBasis === 'billed_sales' ? `Billed POS leakage: INR ${pricing.kpis.billedLeakageRs}` : `Listed shelf exposure: INR ${pricing.kpis.shelfExposureRs}`],
    ['PRICING & MRP KPI', 'Discounted Store-SKU Pairs (< MRP)', pricing.kpis.storeSkuBelowMrpCount, `Stores discounting: ${pricing.kpis.storesDiscountingCount}`],
    ['PRICING & MRP KPI', 'Overcharging Store-SKU Pairs (> MRP)', pricing.kpis.storeSkuAboveMrpCount, `Stores overcharging: ${pricing.kpis.storesOverchargingCount}`],
    ['PRICING & MRP KPI', 'MRP Compliant Store-SKU Pairs (= MRP)', pricing.kpis.storeSkuAtMrpCount, `Total tracked pairs: ${pricing.kpis.totalTrackedPairs}`],
    ['STOCK KPI', 'Total Live Stock Units', stock.kpis.totalStockUnits, `In-Stock Rate: ${stock.kpis.inStockRatePct}%`],
    ['STOCK KPI', 'Stock Value at MRP (INR)', stock.kpis.totalStockMrpValue, `Stores tracked: ${stock.kpis.totalStoresTracked}`],
    ['STOCK KPI', 'Stock Value at Retailer Selling Price (INR)', stock.kpis.totalStockSellingValue, 'Live retailer shelf valuation'],
    ['STOCK KPI', 'Out-of-Stock (OOS) Store-SKUs', stock.kpis.outOfStockSkuCount, `Low stock (<=5 units): ${stock.kpis.lowStockSkuCount}`],
    ['STOCK KPI', 'Average Days of Inventory (DOI)', stock.kpis.avgDaysOfInventory !== null ? stock.kpis.avgDaysOfInventory : 'No 30D velocity', 'Stock units / 30-day daily run rate'],
  ];

  // Top 10 Critical Price & OOS Alerts inside Executive Summary
  const discountedAlerts = pricing.storeSkuPricing
    .filter((r) => r.pricingStatus !== 'at_mrp')
    .slice(0, 5);
  for (const row of discountedAlerts) {
    summaryRows.push([
      row.pricingStatus === 'below_mrp' ? 'ALERT: PRICE DISCOUNTING' : 'ALERT: ABOVE MRP',
      `${row.productName} @ ${row.shopName} (${row.pincode})`,
      row.effectiveSellingPrice,
      `MRP ${row.mrp} | Diff ${row.priceDiffRs >= 0 ? '+' : ''}${row.priceDiffRs} (${row.priceDiffPct}%) | Leakage INR ${row.totalPriceLeakageRs}`,
    ]);
  }
  const oosAlerts = stock.topHotspots.filter((h) => h.oosStores > 0).slice(0, 5);
  for (const h of oosAlerts) {
    summaryRows.push([
      'ALERT: OOS HOTSPOT',
      `${h.productName} (${h.brand})`,
      h.oosStores,
      `${h.oosStores} stores OOS, ${h.lowStores} low stock in ${h.area} (${h.pincode})`,
    ]);
  }

  XLSX.utils.book_append_sheet(
    wb,
    buildWorksheet(['Section', 'Metric / Alert', 'Value', 'Context & Notes'], summaryRows),
    'Executive_Summary',
  );

  // 2. Sales_By_Retailer
  const pricingByRetailer = new Map<string, number>();
  for (const row of pricing.storeSkuPricing) {
    pricingByRetailer.set(
      row.retailerUid,
      (pricingByRetailer.get(row.retailerUid) || 0) + row.totalPriceLeakageRs,
    );
  }
  const salesByRetailerRows: CellValue[][] = intel.retailerBreakdown.map((r) => [
    r.shopName,
    r.shopCategory || 'Kirana / General',
    r.locality || r.city || r.pincode || 'Unassigned Area',
    r.district || r.city || 'Unassigned District',
    r.state || 'Unassigned State',
    r.pincode || 'No Pincode',
    r.ownSkusCarried,
    round2(r.ownUnitsSold),
    round2(r.ownRevenue),
    round2(r.avgPriceVsMrpPct),
    r.belowMrpFlag ? 'Yes (Below MRP)' : 'No',
    round2(pricingByRetailer.get(r.retailerUid) || 0),
    safeIsoDate(r.lastSaleDate),
    r.topOwnBrand || '',
  ]);
  XLSX.utils.book_append_sheet(
    wb,
    buildWorksheet(
      [
        'Retailer Name',
        'Store Category',
        'Area / Locality',
        'District / City',
        'State',
        'Pincode',
        'Own SKUs Sold',
        'Units Sold',
        'Revenue (INR)',
        'Avg Price vs MRP (%)',
        'Below MRP Flag',
        'Price Leakage / Exposure (INR)',
        'Last Sale Date',
        'Top Brand',
      ],
      salesByRetailerRows,
    ),
    'Sales_By_Retailer',
  );

  // 3. Sales_By_SKU
  const salesBySkuRows: CellValue[][] = intel.skuLeaderboard.map((s) => [
    s.barcode,
    s.productName,
    s.brand,
    s.category,
    s.unit,
    s.matchedKeyword || '',
    s.storeReach,
    round2(s.units),
    round2(s.revenue),
    round2(s.avgSellingPrice),
    round2(s.mrp),
    round2(s.priceRealizationPct),
    round2(s.avgDiscountPct),
    s.priceAlert === 'below_mrp_heavy'
      ? 'Heavy Discounting'
      : s.priceAlert === 'above_mrp'
        ? 'Above MRP'
        : 'Normal',
  ]);
  XLSX.utils.book_append_sheet(
    wb,
    buildWorksheet(
      [
        'Barcode',
        'Product Name',
        'Brand',
        'Category',
        'Pack Size / Unit',
        'Matched Keyword',
        'Stores Selling',
        'Units Sold',
        'Revenue (INR)',
        'Avg Selling Price (INR)',
        'MRP (INR)',
        'Price Realization (%)',
        'Avg Discount (%)',
        'Price Alert',
      ],
      salesBySkuRows,
    ),
    'Sales_By_SKU',
  );

  // 4. Sales_By_Geography
  const geoRows: CellValue[][] = [
    ...intel.geoBreakdown.states.map((g) => [
      'State',
      g.state,
      '',
      '',
      '',
      round2(g.ownRevenue),
      round2(g.ownUnits),
      g.activeRetailers,
      round2(g.velocityPerStore),
      g.benchmarkAvailable ? round2(g.categoryValueSharePct ?? 0) : 'Gated (<3 companies/stores)',
    ]),
    ...intel.geoBreakdown.cities.map((g) => [
      'City / District',
      g.state,
      g.district || g.city,
      '',
      '',
      round2(g.ownRevenue),
      round2(g.ownUnits),
      g.activeRetailers,
      round2(g.velocityPerStore),
      g.benchmarkAvailable ? round2(g.categoryValueSharePct ?? 0) : 'Gated (<3 companies/stores)',
    ]),
    ...intel.geoBreakdown.pincodes.map((g) => [
      'Pincode',
      g.state,
      g.district || g.city,
      g.locality || '',
      g.pincode,
      round2(g.ownRevenue),
      round2(g.ownUnits),
      g.activeRetailers,
      round2(g.velocityPerStore),
      g.benchmarkAvailable ? round2(g.categoryValueSharePct ?? 0) : 'Gated (<3 companies/stores)',
    ]),
  ];
  XLSX.utils.book_append_sheet(
    wb,
    buildWorksheet(
      [
        'Geography Level',
        'State',
        'District / City',
        'Locality / Post Office',
        'Pincode',
        'Own Revenue (INR)',
        'Own Units Sold',
        'Active Stores',
        'INR / Store Velocity',
        'Category Share (%)',
      ],
      geoRows,
    ),
    'Sales_By_Geography',
  );

  // 5. Pricing_MRP_Compliance
  const pricingRows: CellValue[][] = pricing.storeSkuPricing.map((r) => [
    r.shopName,
    r.area,
    r.city,
    r.state,
    r.pincode,
    r.barcode,
    r.productName,
    r.brand,
    r.category,
    r.unit,
    round2(r.mrp),
    numOrBlank(r.listedSellingPrice),
    numOrBlank(r.avgBilledPrice),
    numOrBlank(r.minBilledPrice),
    numOrBlank(r.maxBilledPrice),
    round2(r.effectiveSellingPrice),
    round2(r.priceDiffRs),
    round2(r.priceDiffPct),
    round2(r.priceRealizationPct),
    round2(r.unitsSold),
    round2(r.revenue),
    round2(r.totalPriceLeakageRs),
    r.pricingStatus === 'below_mrp'
      ? 'Below MRP'
      : r.pricingStatus === 'above_mrp'
        ? 'Above MRP'
        : 'At MRP',
    safeIsoDate(r.updatedAt),
  ]);
  XLSX.utils.book_append_sheet(
    wb,
    buildWorksheet(
      [
        'Store Name',
        'Area / Locality',
        'District / City',
        'State',
        'Pincode',
        'Barcode',
        'Product Name',
        'Brand',
        'Category',
        'Pack Size / Unit',
        'MRP (INR)',
        'Listed Price (INR)',
        'Avg Billed Price (INR)',
        'Min Billed Price (INR)',
        'Max Billed Price (INR)',
        'Effective Price (INR)',
        'Variance (INR)',
        'Variance (%)',
        'Price Realization (%)',
        'Billed Units',
        'Billed Revenue (INR)',
        'Price Leakage / Exposure (INR)',
        'Compliance Status',
        'Updated At',
      ],
      pricingRows,
    ),
    'Pricing_MRP_Compliance',
  );

  // 6. Retailer_Stock_Inventory
  const stockDetailRows: CellValue[][] = [];
  for (const store of stock.byStore) {
    for (const sku of store.skus) {
      stockDetailRows.push([
        store.shopName,
        store.shopCategory,
        store.area,
        store.city,
        store.state,
        store.pincode,
        sku.barcode,
        sku.productName,
        sku.brand,
        sku.category,
        sku.unit,
        round2(sku.mrp),
        numOrBlank(sku.listedSellingPrice),
        round2(sku.stockQty),
        round2(sku.stockMrpValue),
        round2(sku.stockSellingValue),
        round2(sku.avgDailySales),
        sku.daysOfSupply !== null ? round2(sku.daysOfSupply) : 'No 30D velocity',
        sku.status,
        safeIsoDate(sku.updatedAt),
      ]);
    }
  }
  XLSX.utils.book_append_sheet(
    wb,
    buildWorksheet(
      [
        'Store Name',
        'Store Category',
        'Area / Locality',
        'District / City',
        'State',
        'Pincode',
        'Barcode',
        'Product Name',
        'Brand',
        'Category',
        'Pack Size / Unit',
        'MRP (INR)',
        'Listed Selling Price (INR)',
        'Stock Units',
        'Stock Value at MRP (INR)',
        'Stock Value at Selling Price (INR)',
        '30D Avg Daily Sales',
        'Days of Inventory (DOI)',
        'Stock Status',
        'Last Updated',
      ],
      stockDetailRows,
    ),
    'Retailer_Stock_Inventory',
  );

  // 7. Stock_By_Area_Pincode
  const stockGeoRows: CellValue[][] = [
    ...stock.byArea.map((g) => [
      'Area / Locality',
      g.label,
      g.city,
      g.state,
      g.pincode,
      g.storeCount,
      g.skuCount,
      round2(g.totalStockUnits),
      round2(g.totalStockMrpValue),
      round2(g.totalStockSellingValue),
      round2(g.inStockRatePct),
      g.healthyCount,
      g.lowStockCount,
      g.outOfStockCount,
      g.avgDaysOfInventory !== null ? round2(g.avgDaysOfInventory) : 'No 30D velocity',
    ]),
    ...stock.byCity.map((g) => [
      'City / District',
      g.label,
      g.city,
      g.state,
      g.pincode,
      g.storeCount,
      g.skuCount,
      round2(g.totalStockUnits),
      round2(g.totalStockMrpValue),
      round2(g.totalStockSellingValue),
      round2(g.inStockRatePct),
      g.healthyCount,
      g.lowStockCount,
      g.outOfStockCount,
      g.avgDaysOfInventory !== null ? round2(g.avgDaysOfInventory) : 'No 30D velocity',
    ]),
    ...stock.byPincode.map((g) => [
      'Pincode',
      g.area || g.label,
      g.city,
      g.state,
      g.pincode,
      g.storeCount,
      g.skuCount,
      round2(g.totalStockUnits),
      round2(g.totalStockMrpValue),
      round2(g.totalStockSellingValue),
      round2(g.inStockRatePct),
      g.healthyCount,
      g.lowStockCount,
      g.outOfStockCount,
      g.avgDaysOfInventory !== null ? round2(g.avgDaysOfInventory) : 'No 30D velocity',
    ]),
  ];
  XLSX.utils.book_append_sheet(
    wb,
    buildWorksheet(
      [
        'Breakdown Level',
        'Area / Label',
        'District / City',
        'State',
        'Pincode',
        'Active Stores',
        'Tracked SKU Rows',
        'Total Stock Units',
        'Stock MRP Value (INR)',
        'Stock Selling Value (INR)',
        'In-Stock Rate (%)',
        'Healthy Rows',
        'Low Stock Rows',
        'Out of Stock Rows',
        'Avg DOI (Days)',
      ],
      stockGeoRows,
    ),
    'Stock_By_Area_Pincode',
  );

  // 8. Global_Catalog_SKUs
  const catalogRows: CellValue[][] = catalogItems.map((c) => [
    c.barcode,
    c.name,
    c.brand,
    c.companyName || '',
    c.category,
    c.subCategory || '',
    c.unit,
    c.matchedKeyword,
    round2(c.mrp),
    round2(c.basePrice),
    c.storesStocking ?? 0,
    round2(c.totalUnitsOnShelf ?? 0),
    numOrBlank(c.avgRetailPrice),
    numOrBlank(c.mrpRealizationPct),
    round2(c.unitsSold30d ?? 0),
    c.isDormant ? 'Dormant (0 Sales 30D)' : 'Active',
    safeIsoDate(c.updatedAt),
  ]);
  XLSX.utils.book_append_sheet(
    wb,
    buildWorksheet(
      [
        'Barcode',
        'Product Name',
        'Brand',
        'Company',
        'Category',
        'Sub-Category',
        'Pack Size / Unit',
        'Approved Keyword',
        'MRP (INR)',
        'Base Price (INR)',
        'Stores Stocking',
        'Units on Shelf',
        'Avg Retail Price (INR)',
        'Price vs MRP (%)',
        '30D Units Sold',
        'Adoption Status',
        'Last Updated',
      ],
      catalogRows,
    ),
    'Global_Catalog_SKUs',
  );

  // 9. Territory_Gaps_WhiteSpace
  const territoryGapRows: CellValue[][] = [
    ...(intel.districtCoverage?.uncoveredPincodes || []).map((u) => [
      'Uncovered Official Pincode',
      u.locality || u.pincode,
      '',
      u.district,
      u.state,
      u.pincode,
      u.hasCategoryStores ? 'Category Stores Active — Zero Own Sales' : 'No Own Sales in District Pincode',
    ]),
    ...intel.whiteSpaceStores.map((w) => [
      'White-Space Store',
      w.shopName,
      w.shopCategory || w.category,
      w.district || w.city,
      w.state,
      w.pincode,
      `${w.storeTier} (${w.category})`,
    ]),
  ];
  XLSX.utils.book_append_sheet(
    wb,
    buildWorksheet(
      [
        'Opportunity Type',
        'Store Name / Locality',
        'Category',
        'District / City',
        'State',
        'Pincode',
        'Opportunity Signal',
      ],
      territoryGapRows,
      'No uncovered pincodes or white-space stores for selected filters',
    ),
    'Territory_Gaps_WhiteSpace',
  );

  // 10. Peer_Insights_NonSales (STRICT ZERO COMPETITOR SALES DATA)
  const peerRows: CellValue[][] = peers.map((p) => [
    p.companyName,
    p.brandsList.join(', '),
    p.overlappingCategories.join(', '),
    p.activeSkuCount,
    round2(p.avgMrp),
    p.mrpIndexVsOwn !== null ? round2(p.mrpIndexVsOwn) : 'N/A',
    p.pricePositioningSignal,
    p.packSizeTiers.entryLe30,
    p.packSizeTiers.mid31To150,
    p.packSizeTiers.premiumGt150,
    p.geographicFootprint.presenceLevel,
    p.shelfAvailabilitySignal,
    p.marketMomentumSignal,
    p.densityGatePassed ? 'Passed (>=3 stores)' : `Gated (${p.densityNote || 'Below k-threshold'})`,
    p.strategicGapNote,
  ]);
  XLSX.utils.book_append_sheet(
    wb,
    buildWorksheet(
      [
        'Peer Company',
        'Brands',
        'Overlapping Categories',
        'Catalog SKUs',
        'Avg Catalog MRP (INR)',
        'MRP Index vs Own',
        'Price Positioning Tier',
        'Pack Ladder <= INR 30',
        'Pack Ladder INR 31-150',
        'Pack Ladder > INR 150',
        'Geographic Presence Tier',
        'Shelf Availability Tier',
        'Category Momentum Tier',
        'Privacy Density Gate',
        'Strategic Gap Note',
      ],
      peerRows,
      'No qualifying peer companies available for current filters',
    ),
    'Peer_Insights_NonSales',
  );

  return wb;
}

export function downloadExecutiveIntelligenceWorkbook(bundle: ManufacturerExportBundle): string {
  const wb = buildExecutiveIntelligenceWorkbook(bundle);
  const safeCompany = (bundle.companyName || 'Manufacturer')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'Manufacturer';
  const datePart = (safeTimestampToIso(bundle.generatedAt) || new Date().toISOString()).slice(0, 10);
  const filename = `QuickBill_${safeCompany}_Intelligence_${datePart}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}
