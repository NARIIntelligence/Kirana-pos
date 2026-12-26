import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgePercent,
  CheckCircle2,
  ChevronRight,
  Download,
  IndianRupee,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Sparkles,
  Store,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { UserProfile } from '../../types/models';
import { formatINR } from '../../utils/format';
import { normalizePincode } from '../../utils/indianGeo';
import { exportSingleSheetXlsx } from '../../utils/manufacturerExcelExport';
import { getEffectiveApprovedKeywords } from '../../utils/manufacturerScope';
import type { IntelligenceDateRange } from '../../utils/marketIntelligence';
import {
  fetchAllStates,
  fetchDistrictPincodes,
  fetchStateDistricts,
  slugifyGeoName,
  type IndiaDistrictItem,
  type IndiaPincodeSummary,
  type IndiaStateItem,
} from '../../utils/pincodeApi';
import type {
  GeoPricingSummaryRow,
  PricingComplianceResponse,
  PricingFilterStatus,
  PricingStatus,
  SkuPricingSummaryRow,
  StoreSkuPricingRow,
} from '../../utils/pricingIntelligence';
import { safeTimestampToMillis } from '../../utils/timestamp';
import type { ActiveIntelligenceFiltersContext } from './ManufacturerAiAnalyst';

interface PricingComplianceViewProps {
  profile: UserProfile;
  refreshSignal?: number;
  initialFilters?: ActiveIntelligenceFiltersContext;
  onFiltersChange: (filters: ActiveIntelligenceFiltersContext) => void;
  onOpenAiAnalyst: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

type PricingSubTab = 'store_sku' | 'sku_summary' | 'geo_index';

const DATE_OPTIONS: Array<{ id: IntelligenceDateRange; label: string }> = [
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
];

function statusLabel(status: PricingStatus): { text: string; cls: string } {
  if (status === 'below_mrp') {
    return { text: 'Below MRP', cls: 'bg-rose-50 text-rose-800 border-rose-200' };
  }
  if (status === 'above_mrp') {
    return { text: 'Above MRP', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  return { text: 'At MRP', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
}

function fmtSignedINR(diff: number): string {
  if (!Number.isFinite(diff) || Math.abs(diff) < 0.01) return '₹0';
  return `${diff > 0 ? '+' : '-'}${formatINR(Math.abs(diff))}`;
}

function fmtSignedPct(pct: number): string {
  if (!Number.isFinite(pct) || Math.abs(pct) < 0.05) return '0.0%';
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

export function PricingComplianceView({
  profile,
  refreshSignal = 0,
  initialFilters,
  onFiltersChange,
  onOpenAiAnalyst,
  onNotify,
}: PricingComplianceViewProps) {
  const [dateRange, setDateRange] = useState<IntelligenceDateRange>(
    initialFilters?.dateRange || '30d',
  );
  const [selectedState, setSelectedState] = useState(initialFilters?.states[0] || '');
  const [selectedDistrictSlug, setSelectedDistrictSlug] = useState(
    initialFilters?.districts?.[0]?.districtSlug || '',
  );
  const [selectedDistrictName, setSelectedDistrictName] = useState(
    initialFilters?.districts?.[0]?.name || initialFilters?.cities[0] || '',
  );
  const [selectedPincode, setSelectedPincode] = useState(initialFilters?.pincodes[0] || '');
  const [approvedKeyword, setApprovedKeyword] = useState(initialFilters?.approvedKeyword || '');
  const [pricingStatus, setPricingStatus] = useState<PricingFilterStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<PricingSubTab>('store_sku');

  const [statesList, setStatesList] = useState<IndiaStateItem[]>([]);
  const [districtsList, setDistrictsList] = useState<IndiaDistrictItem[]>([]);
  const [pincodesList, setPincodesList] = useState<IndiaPincodeSummary[]>([]);

  const [data, setData] = useState<PricingComplianceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [drawerRow, setDrawerRow] = useState<StoreSkuPricingRow | null>(null);

  const keywordOptions = useMemo(() => getEffectiveApprovedKeywords(profile), [profile]);

  const getToken = useCallback(async () => {
    try {
      return (await auth.currentUser?.getIdToken()) || null;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const token = await getToken();
      const states = await fetchAllStates(token);
      if (!cancelled) setStatesList(states);
    })();
    return () => {
      cancelled = true;
    };
  }, [getToken]);

  const activeStateSlug = useMemo(() => {
    if (!selectedState) return '';
    const match = statesList.find((s) => s.name.toLowerCase() === selectedState.toLowerCase());
    return match ? match.slug : slugifyGeoName(selectedState);
  }, [selectedState, statesList]);

  useEffect(() => {
    if (!activeStateSlug) {
      setDistrictsList([]);
      setSelectedDistrictSlug('');
      setSelectedDistrictName('');
      return;
    }
    let cancelled = false;
    void (async () => {
      const token = await getToken();
      const dists = await fetchStateDistricts(activeStateSlug, token);
      if (!cancelled) setDistrictsList(dists);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeStateSlug, getToken]);

  useEffect(() => {
    if (!activeStateSlug || !selectedDistrictSlug) {
      setPincodesList([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const token = await getToken();
      const pins = await fetchDistrictPincodes(activeStateSlug, selectedDistrictSlug, token);
      if (!cancelled) setPincodesList(pins);
    })();
    return () => {
      cancelled = true;
    };
  }, [activeStateSlug, selectedDistrictSlug, getToken]);

  const loadPricing = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setErrorMsg('');
      try {
        const token = await getToken();
        if (!token) throw new Error('Session expired. Please sign in again.');
        const cleanPin = normalizePincode(selectedPincode);
        const districts =
          activeStateSlug && selectedDistrictSlug
            ? [
                {
                  stateSlug: activeStateSlug,
                  districtSlug: selectedDistrictSlug,
                  name: selectedDistrictName,
                },
              ]
            : [];

        const resp = await fetch('/api/manufacturer/intelligence/pricing', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            dateRange,
            states: selectedState ? [selectedState] : [],
            districts,
            pincodes: cleanPin ? [cleanPin] : [],
            approvedKeyword: approvedKeyword || undefined,
            pricingStatus,
            forceRefresh,
          }),
        });
        const json = (await resp.json().catch(() => ({}))) as PricingComplianceResponse & {
          error?: string;
        };
        if (!resp.ok) {
          throw new Error(json.error || `Request failed (${resp.status}).`);
        }
        setData(json);

        onFiltersChange({
          dateRange,
          geoLevel: cleanPin
            ? 'pincode'
            : selectedDistrictSlug
              ? 'city'
              : selectedState
                ? 'state'
                : 'all',
          states: selectedState ? [selectedState] : [],
          cities: selectedDistrictName ? [selectedDistrictName] : [],
          districts,
          pincodes: cleanPin ? [cleanPin] : [],
          approvedKeyword: approvedKeyword || undefined,
        });
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load pricing compliance data.');
      } finally {
        setLoading(false);
      }
    },
    [
      activeStateSlug,
      approvedKeyword,
      dateRange,
      getToken,
      onFiltersChange,
      pricingStatus,
      selectedDistrictName,
      selectedDistrictSlug,
      selectedPincode,
      selectedState,
    ],
  );

  useEffect(() => {
    void loadPricing(refreshSignal > 0);
  }, [loadPricing, refreshSignal]);

  const q = searchQuery.trim().toLowerCase();

  const filteredStoreSku: StoreSkuPricingRow[] = useMemo(() => {
    if (!data) return [];
    if (!q) return data.storeSkuPricing;
    return data.storeSkuPricing.filter(
      (r) =>
        r.shopName.toLowerCase().includes(q) ||
        r.productName.toLowerCase().includes(q) ||
        r.brand.toLowerCase().includes(q) ||
        r.barcode.toLowerCase().includes(q) ||
        r.area.toLowerCase().includes(q) ||
        r.city.toLowerCase().includes(q) ||
        r.pincode.toLowerCase().includes(q),
    );
  }, [data, q]);

  const filteredSkuSummary: SkuPricingSummaryRow[] = useMemo(() => {
    if (!data) return [];
    if (!q) return data.skuPricing;
    return data.skuPricing.filter(
      (r) =>
        r.productName.toLowerCase().includes(q) ||
        r.brand.toLowerCase().includes(q) ||
        r.barcode.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q),
    );
  }, [data, q]);

  const filteredGeoPricing: GeoPricingSummaryRow[] = useMemo(() => {
    if (!data) return [];
    if (!q) return data.geoPricing;
    return data.geoPricing.filter(
      (g) =>
        g.area.toLowerCase().includes(q) ||
        g.city.toLowerCase().includes(q) ||
        g.state.toLowerCase().includes(q) ||
        g.pincode.toLowerCase().includes(q),
    );
  }, [data, q]);

  const drawerStorePeers = useMemo(() => {
    if (!drawerRow || !data) return [];
    return data.storeSkuPricing.filter((r) => r.retailerUid === drawerRow.retailerUid);
  }, [data, drawerRow]);

  const handleExportXlsx = () => {
    if (!data) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (activeTab === 'sku_summary') {
      exportSingleSheetXlsx(
        'SKU_Price_Summary',
        [
          'Barcode',
          'Product Name',
          'Brand',
          'Category',
          'Unit',
          'MRP (INR)',
          'Stores Tracked',
          'Below MRP',
          'At MRP',
          'Above MRP',
          'Avg Listed Price (INR)',
          'Avg Billed Price (INR)',
          'Effective Avg Price (INR)',
          'Variance (INR)',
          'Variance (%)',
          'Price Realization (%)',
          'Billed Units',
          'Revenue (INR)',
          'Leakage / Exposure (INR)',
        ],
        filteredSkuSummary.map((r) => [
          r.barcode,
          r.productName,
          r.brand,
          r.category,
          r.unit,
          r.mrp,
          r.storeCount,
          r.storesBelowMrp,
          r.storesAtMrp,
          r.storesAboveMrp,
          r.avgListedPrice ?? '',
          r.avgBilledPrice ?? '',
          r.effectiveAvgPrice,
          r.avgDiffRs,
          r.avgDiffPct,
          r.priceRealizationPct,
          r.totalUnitsSold,
          r.totalRevenue,
          r.totalPriceLeakageRs,
        ]),
        `quickbill_sku_pricing_${dateStamp}.xlsx`,
      );
    } else if (activeTab === 'geo_index') {
      exportSingleSheetXlsx(
        'Area_Pincode_Price_Index',
        [
          'State',
          'District / City',
          'Area / Locality',
          'Pincode',
          'Stores',
          'SKUs',
          'Avg Realization (%)',
          'Avg Discount (%)',
          'Below MRP Pairs',
          'At MRP Pairs',
          'Above MRP Pairs',
          'Units Sold',
          'Revenue (INR)',
          'Leakage / Exposure (INR)',
        ],
        filteredGeoPricing.map((g) => [
          g.state,
          g.city,
          g.area,
          g.pincode,
          g.storeCount,
          g.skuCount,
          g.avgPriceRealizationPct,
          g.avgDiscountPct,
          g.belowMrpCount,
          g.atMrpCount,
          g.aboveMrpCount,
          g.totalUnitsSold,
          g.totalRevenue,
          g.totalPriceLeakageRs,
        ]),
        `quickbill_area_price_index_${dateStamp}.xlsx`,
      );
    } else {
      exportSingleSheetXlsx(
        'Pricing_MRP_Compliance',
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
          'MRP (INR)',
          'Listed Price (INR)',
          'Avg Billed Price (INR)',
          'Min Billed (INR)',
          'Max Billed (INR)',
          'Effective Price (INR)',
          'Variance (INR)',
          'Variance (%)',
          'Price Realization (%)',
          'Units Sold',
          'Revenue (INR)',
          'Leakage / Exposure (INR)',
          'Status',
        ],
        filteredStoreSku.map((r) => [
          r.shopName,
          r.area,
          r.city,
          r.state,
          r.pincode,
          r.barcode,
          r.productName,
          r.brand,
          r.category,
          r.mrp,
          r.listedSellingPrice ?? '',
          r.avgBilledPrice ?? '',
          r.minBilledPrice ?? '',
          r.maxBilledPrice ?? '',
          r.effectiveSellingPrice,
          r.priceDiffRs,
          r.priceDiffPct,
          r.priceRealizationPct,
          r.unitsSold,
          r.revenue,
          r.totalPriceLeakageRs,
          statusLabel(r.pricingStatus).text,
        ]),
        `quickbill_pricing_mrp_${dateStamp}.xlsx`,
      );
    }
    onNotify('success', 'Exported Pricing & MRP Compliance sheet (.xlsx).');
  };

  const kpis = data?.kpis;

  return (
    <div className="space-y-4">
      {/* Filter Ribbon */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <BadgePercent className="w-4 h-4 text-indigo-700" />
            <span className="text-xs font-bold text-slate-900">
              Retailer Selling Price vs. MRP Compliance
            </span>
            <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
              {DATE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateRange(opt.id)}
                  className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                    dateRange === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAiAnalyst}
              className="h-8 px-3 text-[11px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Ask AI About Pricing
            </button>
            <button
              type="button"
              onClick={handleExportXlsx}
              disabled={!data || loading}
              className="h-8 px-3 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => void loadPricing(true)}
              disabled={loading}
              aria-label="Refresh pricing compliance"
              className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <select
            value={selectedState}
            onChange={(e) => {
              setSelectedState(e.target.value);
              setSelectedDistrictSlug('');
              setSelectedDistrictName('');
              setSelectedPincode('');
            }}
            className="h-9 px-2.5 text-xs bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
          >
            <option value="">All States</option>
            {statesList.map((s) => (
              <option key={s.slug} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={selectedDistrictSlug}
            disabled={!selectedState}
            onChange={(e) => {
              const slug = e.target.value;
              setSelectedDistrictSlug(slug);
              const found = districtsList.find((d) => d.slug === slug);
              setSelectedDistrictName(found?.name || '');
              setSelectedPincode('');
            }}
            className="h-9 px-2.5 text-xs bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-indigo-700 disabled:opacity-50"
          >
            <option value="">All Districts</option>
            {districtsList.map((d) => (
              <option key={d.slug} value={d.slug}>
                {d.name}
              </option>
            ))}
          </select>

          <input
            type="text"
            list="pricing-pin-options"
            value={selectedPincode}
            onChange={(e) => setSelectedPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="6-digit Pincode"
            className="h-9 px-2.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
          />
          <datalist id="pricing-pin-options">
            {pincodesList.map((p) => (
              <option key={p.pincode} value={p.pincode}>
                {p.locality}
              </option>
            ))}
          </datalist>

          <select
            value={approvedKeyword}
            onChange={(e) => setApprovedKeyword(e.target.value)}
            className="h-9 px-2.5 text-xs bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
          >
            <option value="">All Approved Keywords</option>
            {keywordOptions.map((kw) => (
              <option key={kw} value={kw}>
                {kw}
              </option>
            ))}
          </select>

          <select
            value={pricingStatus}
            onChange={(e) => setPricingStatus(e.target.value as PricingFilterStatus)}
            className="h-9 px-2.5 text-xs bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
          >
            <option value="all">All Pricing Statuses</option>
            <option value="below_mrp">Below MRP (Discounting)</option>
            <option value="at_mrp">At MRP (Compliant)</option>
            <option value="above_mrp">Above MRP (Overcharging)</option>
          </select>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 5 Executive Pricing KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <PricingKpiCard
          label="Avg Price vs. MRP"
          value={kpis ? `${kpis.avgPriceRealizationPct.toFixed(1)}%` : '—'}
          sub={
            kpis
              ? kpis.avgDiscountPct > 0
                ? `${kpis.avgDiscountPct.toFixed(1)}% avg discount`
                : `${Math.abs(kpis.avgDiscountPct).toFixed(1)}% above MRP`
              : 'Realization vs MRP'
          }
          icon={IndianRupee}
          tone="indigo"
        />
        <PricingKpiCard
          label="Price Leakage / Exposure"
          value={kpis ? formatINR(kpis.totalPriceLeakageRs) : '—'}
          sub={
            kpis
              ? kpis.leakageBasis === 'billed_sales'
                ? `Billed POS leakage · Shelf ${formatINR(kpis.shelfExposureRs)}`
                : 'Unrealized shelf discount exposure'
              : 'Total MRP gap'
          }
          icon={TrendingDown}
          tone="rose"
        />
        <PricingKpiCard
          label="Discounted Store-SKUs"
          value={kpis ? String(kpis.storeSkuBelowMrpCount) : '—'}
          sub={kpis ? `Across ${kpis.storesDiscountingCount} stores` : 'Selling < MRP'}
          icon={BadgePercent}
          tone="rose"
        />
        <PricingKpiCard
          label="Overcharging Alerts"
          value={kpis ? String(kpis.storeSkuAboveMrpCount) : '—'}
          sub={kpis ? `Across ${kpis.storesOverchargingCount} stores` : 'Selling > MRP'}
          icon={TrendingUp}
          tone="amber"
        />
        <PricingKpiCard
          label="Compliant (At MRP)"
          value={kpis ? String(kpis.storeSkuAtMrpCount) : '—'}
          sub={kpis ? `${kpis.totalTrackedPairs} store-SKU rows` : 'Within ±0.5% MRP'}
          icon={CheckCircle2}
          tone="emerald"
        />
      </div>

      {/* Sub-Tabs + Search */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {(
              [
                { id: 'store_sku', label: 'Store × Product Pricing' },
                { id: 'sku_summary', label: 'SKU Price Summary' },
                { id: 'geo_index', label: 'Area & Pincode Index' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors ${
                  activeTab === t.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search store, SKU, barcode, pincode..."
              className="w-full h-8 pl-8 pr-2.5 text-xs bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
            Analyzing retailer listed &amp; billed prices vs. MRP...
          </div>
        ) : activeTab === 'store_sku' ? (
          filteredStoreSku.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No Store × SKU pricing records match your active filters yet. Pricing updates appear
              as retailers configure inventory prices or bill POS sales.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                    <th className="py-2.5 px-4">Store &amp; Location</th>
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3 text-right">MRP</th>
                    <th className="py-2.5 px-3 text-right">Listed Price</th>
                    <th className="py-2.5 px-3 text-right">Avg Billed</th>
                    <th className="py-2.5 px-3 text-right">Variance</th>
                    <th className="py-2.5 px-3 text-right">Leakage / Exp</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                    <th className="py-2.5 px-3 w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStoreSku.map((row) => {
                    const badge = statusLabel(row.pricingStatus);
                    const hasRange =
                      row.minBilledPrice !== null &&
                      row.maxBilledPrice !== null &&
                      Math.abs(row.maxBilledPrice - row.minBilledPrice) >= 0.05;
                    return (
                      <tr
                        key={row.key}
                        onClick={() => setDrawerRow(row)}
                        className="hover:bg-indigo-50/40 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900">{row.shopName}</div>
                          <div className="text-[11px] text-slate-500">
                            {row.area} · {row.city} · <span className="font-mono">{row.pincode}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900 max-w-[230px] truncate">
                            {row.productName}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {row.brand} · {row.unit} · {row.barcode}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {formatINR(row.mrp)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                          {row.listedSellingPrice !== null
                            ? formatINR(row.listedSellingPrice)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          <div className="font-semibold text-slate-900">
                            {row.avgBilledPrice !== null ? formatINR(row.avgBilledPrice) : '—'}
                          </div>
                          {hasRange && (
                            <div className="text-[10px] text-slate-500">
                              {formatINR(row.minBilledPrice!)}–{formatINR(row.maxBilledPrice!)}
                            </div>
                          )}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                            row.pricingStatus === 'below_mrp'
                              ? 'text-rose-700'
                              : row.pricingStatus === 'above_mrp'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          <div>{fmtSignedINR(row.priceDiffRs)}</div>
                          <div className="text-[10px]">{fmtSignedPct(row.priceDiffPct)}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          <div>{formatINR(row.totalPriceLeakageRs)}</div>
                          <div className="text-[10px] text-slate-400">
                            {row.unitsSold > 0
                              ? `${row.unitsSold} sold`
                              : `${row.stockQty ?? 0} shelf`}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className={`inline-block px-2 py-0.5 text-[10px] font-semibold border rounded whitespace-nowrap ${badge.cls}`}
                          >
                            {badge.text}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-400">
                          <ChevronRight className="w-4 h-4" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : activeTab === 'sku_summary' ? (
          filteredSkuSummary.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No SKU pricing summaries match your filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                    <th className="py-2.5 px-4">SKU</th>
                    <th className="py-2.5 px-3 text-right">MRP</th>
                    <th className="py-2.5 px-3 text-right">Listed Range</th>
                    <th className="py-2.5 px-3 text-right">Avg Billed</th>
                    <th className="py-2.5 px-3 text-right">Realization</th>
                    <th className="py-2.5 px-3 text-right">Stores (&lt; / = / &gt; MRP)</th>
                    <th className="py-2.5 px-4 text-right">Leakage / Exp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSkuSummary.map((sku) => (
                    <tr key={sku.barcode} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">{sku.productName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {sku.brand} · {sku.unit} · {sku.barcode}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatINR(sku.mrp)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {sku.minListedPrice !== null && sku.maxListedPrice !== null
                          ? sku.minListedPrice === sku.maxListedPrice
                            ? formatINR(sku.minListedPrice)
                            : `${formatINR(sku.minListedPrice)}–${formatINR(sku.maxListedPrice)}`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                        {sku.avgBilledPrice !== null ? formatINR(sku.avgBilledPrice) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span
                          className={`font-semibold ${
                            sku.dominantStatus === 'below_mrp'
                              ? 'text-rose-700'
                              : sku.dominantStatus === 'above_mrp'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {sku.priceRealizationPct.toFixed(1)}%
                        </span>
                        <div className="text-[10px] text-slate-500">
                          {fmtSignedINR(sku.avgDiffRs)} ({fmtSignedPct(sku.avgDiffPct)})
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span className="text-rose-700 font-semibold">{sku.storesBelowMrp}</span>
                        <span className="text-slate-400"> / </span>
                        <span className="text-emerald-700 font-semibold">{sku.storesAtMrp}</span>
                        <span className="text-slate-400"> / </span>
                        <span className="text-amber-700 font-semibold">{sku.storesAboveMrp}</span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {formatINR(sku.totalPriceLeakageRs)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredGeoPricing.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No area or pincode pricing benchmarks match your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                  <th className="py-2.5 px-4">Area / Pincode</th>
                  <th className="py-2.5 px-3 text-right">Stores</th>
                  <th className="py-2.5 px-3 text-right">SKUs</th>
                  <th className="py-2.5 px-3 text-right">Avg Realization</th>
                  <th className="py-2.5 px-3 text-right">Below / At / Above MRP</th>
                  <th className="py-2.5 px-3 text-right">Revenue</th>
                  <th className="py-2.5 px-4 text-right">Leakage / Exp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredGeoPricing.map((geo) => (
                  <tr key={geo.key} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{geo.area}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 pl-5">
                        {geo.city}, {geo.state} · <span className="font-mono">{geo.pincode}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{geo.storeCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{geo.skuCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {geo.avgPriceRealizationPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      <span className="text-rose-700 font-semibold">{geo.belowMrpCount}</span>
                      <span className="text-slate-400"> / </span>
                      <span className="text-emerald-700 font-semibold">{geo.atMrpCount}</span>
                      <span className="text-slate-400"> / </span>
                      <span className="text-amber-700 font-semibold">{geo.aboveMrpCount}</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatINR(geo.totalRevenue)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-rose-700">
                      {formatINR(geo.totalPriceLeakageRs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Store Pricing & Sales Detail Drawer */}
      {drawerRow && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
          <div className="w-full max-w-xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-950 text-white flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
                  Store Pricing &amp; MRP Audit
                </div>
                <div className="text-base font-bold truncate mt-0.5 flex items-center gap-1.5">
                  <Store className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{drawerRow.shopName}</span>
                </div>
                <div className="text-[11px] text-slate-300 truncate">
                  {drawerRow.area} · {drawerRow.city}, {drawerRow.state} · {drawerRow.pincode}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerRow(null)}
                aria-label="Close pricing detail drawer"
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-2">
              <div className="text-xs font-bold text-slate-900">{drawerRow.productName}</div>
              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="bg-white border border-slate-200 rounded-lg p-2">
                  <div className="text-[10px] text-slate-500">MRP</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                    {formatINR(drawerRow.mrp)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-2">
                  <div className="text-[10px] text-slate-500">Listed Shelf</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-indigo-700">
                    {drawerRow.listedSellingPrice !== null
                      ? formatINR(drawerRow.listedSellingPrice)
                      : '—'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-2">
                  <div className="text-[10px] text-slate-500">Avg Billed</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                    {drawerRow.avgBilledPrice !== null ? formatINR(drawerRow.avgBilledPrice) : '—'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-2">
                  <div className="text-[10px] text-slate-500">Leakage / Exp</div>
                  <div className="text-sm font-bold font-mono tabular-nums text-rose-700">
                    {formatINR(drawerRow.totalPriceLeakageRs)}
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-slate-500 flex items-center justify-between">
                <span>
                  Billed: <strong className="font-mono">{drawerRow.unitsSold}</strong> units ({formatINR(drawerRow.revenue)})
                </span>
                <span>
                  Updated:{' '}
                  {safeTimestampToMillis(drawerRow.updatedAt || drawerRow.lastUpdatedMs) > 0
                    ? new Date(
                        safeTimestampToMillis(drawerRow.updatedAt || drawerRow.lastUpdatedMs),
                      ).toLocaleDateString('en-IN')
                    : '—'}
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                All Approved-Keyword SKUs at {drawerRow.shopName} ({drawerStorePeers.length})
              </div>
              {drawerStorePeers.map((item) => {
                const badge = statusLabel(item.pricingStatus);
                return (
                  <div
                    key={item.key}
                    onClick={() => setDrawerRow(item)}
                    className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                      item.key === drawerRow.key
                        ? 'border-indigo-400 bg-indigo-50/40'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {item.productName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          MRP {formatINR(item.mrp)} · Listed{' '}
                          {item.listedSellingPrice !== null
                            ? formatINR(item.listedSellingPrice)
                            : '—'}{' '}
                          · Billed{' '}
                          {item.avgBilledPrice !== null ? formatINR(item.avgBilledPrice) : '—'}
                        </div>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <span
                          className={`inline-block px-2 py-0.5 text-[10px] font-semibold border rounded ${badge.cls}`}
                        >
                          {fmtSignedPct(item.priceDiffPct)} · {badge.text}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PricingKpiCard({
  label,
  value,
  sub,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  icon: typeof IndianRupee;
  tone: 'indigo' | 'emerald' | 'amber' | 'rose';
}) {
  const toneMap = {
    indigo: 'text-indigo-700 bg-indigo-50 border-indigo-200',
    emerald: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    amber: 'text-amber-800 bg-amber-50 border-amber-200',
    rose: 'text-rose-700 bg-rose-50 border-rose-200',
  };
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-500 truncate">{label}</span>
        <span
          className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 ${toneMap[tone]}`}
        >
          <Icon className="w-3.5 h-3.5" />
        </span>
      </div>
      <div className="text-base font-bold font-mono tabular-nums text-slate-900 truncate">
        {value}
      </div>
      <div className="text-[10px] text-slate-400 truncate">{sub}</div>
    </div>
  );
}
