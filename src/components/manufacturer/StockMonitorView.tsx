import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  Loader2,
  MapPin,
  PackageX,
  RefreshCw,
  Search,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { UserProfile } from '../../types/models';
import { formatINR } from '../../utils/format';
import { normalizePincode } from '../../utils/indianGeo';
import { exportSingleSheetXlsx } from '../../utils/manufacturerExcelExport';
import { getEffectiveApprovedKeywords } from '../../utils/manufacturerScope';
import {
  fetchAllStates,
  fetchDistrictPincodes,
  fetchStateDistricts,
  slugifyGeoName,
  type IndiaDistrictItem,
  type IndiaPincodeSummary,
  type IndiaStateItem,
} from '../../utils/pincodeApi';
import {
  type StockBreakdownRow,
  type StockFilterStatus,
  type StockIntelligenceResponse,
  type StockStatus,
  type StockStoreRow,
} from '../../utils/stockIntelligence';
import type { ActiveIntelligenceFiltersContext } from './ManufacturerAiAnalyst';

interface StockMonitorViewProps {
  profile: UserProfile;
  refreshSignal?: number;
  initialFilters?: ActiveIntelligenceFiltersContext;
  onFiltersChange: (filters: ActiveIntelligenceFiltersContext) => void;
  onOpenAiAnalyst: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

type StockLevelTab = 'area' | 'city' | 'pincode' | 'store';

function statusBadgeClass(status: StockStatus): string {
  if (status === 'Out of Stock') return 'bg-rose-50 text-rose-700 border-rose-200';
  if (status === 'Low') return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-emerald-50 text-emerald-700 border-emerald-200';
}

function formatDoi(days: number | null): string {
  if (days === null || !Number.isFinite(days)) return '—';
  if (days === 0) return '0 d';
  return `${days.toFixed(1)} d`;
}

export function StockMonitorView({
  profile,
  refreshSignal = 0,
  initialFilters,
  onFiltersChange,
  onOpenAiAnalyst,
  onNotify,
}: StockMonitorViewProps) {
  const [selectedState, setSelectedState] = useState(initialFilters?.states[0] || '');
  const [selectedDistrictSlug, setSelectedDistrictSlug] = useState(
    initialFilters?.districts?.[0]?.districtSlug || '',
  );
  const [selectedDistrictName, setSelectedDistrictName] = useState(
    initialFilters?.districts?.[0]?.name || initialFilters?.cities[0] || '',
  );
  const [selectedPincode, setSelectedPincode] = useState(initialFilters?.pincodes[0] || '');
  const [approvedKeyword, setApprovedKeyword] = useState(initialFilters?.approvedKeyword || '');
  const [stockStatus, setStockStatus] = useState<StockFilterStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<StockLevelTab>('store');

  const [statesList, setStatesList] = useState<IndiaStateItem[]>([]);
  const [districtsList, setDistrictsList] = useState<IndiaDistrictItem[]>([]);
  const [pincodesList, setPincodesList] = useState<IndiaPincodeSummary[]>([]);

  const [data, setData] = useState<StockIntelligenceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedStore, setSelectedStore] = useState<StockStoreRow | null>(null);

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

  const loadStock = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setErrorMsg('');
      try {
        const token = await getToken();
        if (!token) throw new Error('Session expired. Please sign in again.');
        const cleanPin = normalizePincode(selectedPincode);
        const districts =
          activeStateSlug && selectedDistrictSlug
            ? [{ stateSlug: activeStateSlug, districtSlug: selectedDistrictSlug, name: selectedDistrictName }]
            : [];

        const resp = await fetch('/api/manufacturer/intelligence/stock', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            states: selectedState ? [selectedState] : [],
            districts,
            pincodes: cleanPin ? [cleanPin] : [],
            approvedKeyword: approvedKeyword || undefined,
            stockStatus,
            forceRefresh,
          }),
        });
        const json = (await resp.json().catch(() => ({}))) as StockIntelligenceResponse & { error?: string };
        if (!resp.ok) {
          throw new Error(json.error || `Request failed (${resp.status}).`);
        }
        setData(json);

        onFiltersChange({
          dateRange: '30d',
          geoLevel: cleanPin ? 'pincode' : selectedDistrictSlug ? 'city' : selectedState ? 'state' : 'all',
          states: selectedState ? [selectedState] : [],
          cities: selectedDistrictName ? [selectedDistrictName] : [],
          districts,
          pincodes: cleanPin ? [cleanPin] : [],
          approvedKeyword: approvedKeyword || undefined,
        });
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load retailer stock telemetry.');
      } finally {
        setLoading(false);
      }
    },
    [
      activeStateSlug,
      approvedKeyword,
      getToken,
      onFiltersChange,
      selectedDistrictName,
      selectedDistrictSlug,
      selectedPincode,
      selectedState,
      stockStatus,
    ],
  );

  useEffect(() => {
    void loadStock(refreshSignal > 0);
  }, [loadStock, refreshSignal]);

  const handleExportXlsx = () => {
    if (!data) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (activeTab === 'store') {
      const rows: Array<Array<string | number | null>> = [];
      for (const store of filteredStores) {
        for (const sku of store.skus) {
          rows.push([
            store.shopName,
            store.area,
            store.city,
            store.state,
            store.pincode,
            sku.barcode,
            sku.productName,
            sku.brand,
            sku.unit,
            sku.mrp,
            sku.listedSellingPrice,
            sku.stockQty,
            sku.stockMrpValue,
            sku.stockSellingValue,
            sku.avgDailySales,
            sku.daysOfSupply ?? 'No 30D velocity',
            sku.status,
          ]);
        }
      }
      exportSingleSheetXlsx(
        'Retailer_Stock_Inventory',
        [
          'Store Name',
          'Area / Locality',
          'District / City',
          'State',
          'Pincode',
          'Barcode',
          'Product Name',
          'Brand',
          'Unit',
          'MRP (INR)',
          'Listed Price (INR)',
          'Stock Units',
          'Stock MRP Value (INR)',
          'Stock Selling Value (INR)',
          '30D Avg Daily Sales',
          'DOI (Days)',
          'Status',
        ],
        rows,
        `quickbill_stock_store_${dateStamp}.xlsx`,
      );
    } else {
      exportSingleSheetXlsx(
        `Stock_By_${activeTab}`,
        [
          activeTab === 'area' ? 'Area / Locality' : activeTab === 'city' ? 'City / District' : 'Pincode',
          'Context',
          'Active Stores',
          'Tracked SKU Rows',
          'Total Stock Units',
          'Stock MRP Value (INR)',
          'Stock Selling Value (INR)',
          'In-Stock Rate (%)',
          'Low Stock Rows',
          'Out of Stock Rows',
          'Avg DOI (Days)',
        ],
        filteredBuckets.map((b) => [
          b.label,
          b.sublabel,
          b.storeCount,
          b.skuCount,
          b.totalStockUnits,
          b.totalStockMrpValue,
          b.totalStockSellingValue,
          b.inStockRatePct,
          b.lowStockCount,
          b.outOfStockCount,
          b.avgDaysOfInventory ?? 'No 30D velocity',
        ]),
        `quickbill_stock_${activeTab}_${dateStamp}.xlsx`,
      );
    }
    onNotify('success', `Exported ${activeTab}-level stock workbook (.xlsx).`);
  };

  const q = searchQuery.trim().toLowerCase();

  const filteredBuckets: StockBreakdownRow[] = useMemo(() => {
    if (!data) return [];
    const list =
      activeTab === 'area' ? data.byArea : activeTab === 'city' ? data.byCity : data.byPincode;
    if (!q) return list;
    return list.filter(
      (b) =>
        b.label.toLowerCase().includes(q) ||
        b.sublabel.toLowerCase().includes(q) ||
        b.pincode.toLowerCase().includes(q),
    );
  }, [activeTab, data, q]);

  const filteredStores: StockStoreRow[] = useMemo(() => {
    if (!data) return [];
    if (!q) return data.byStore;
    return data.byStore.filter(
      (s) =>
        s.shopName.toLowerCase().includes(q) ||
        s.area.toLowerCase().includes(q) ||
        s.city.toLowerCase().includes(q) ||
        s.pincode.toLowerCase().includes(q),
    );
  }, [data, q]);

  const kpis = data?.kpis;

  return (
    <div className="space-y-4">
      {/* Filter Ribbon */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
            <Boxes className="w-4 h-4 text-indigo-700" />
            Live Retailer Stock Units &amp; OOS Monitor
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenAiAnalyst}
              className="h-8 px-3 text-[11px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Ask AI About Stock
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
              onClick={() => void loadStock(true)}
              disabled={loading}
              className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg"
              aria-label="Refresh stock"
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
            list="stock-pin-options"
            value={selectedPincode}
            onChange={(e) => setSelectedPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="6-digit Pincode"
            className="h-9 px-2.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
          />
          <datalist id="stock-pin-options">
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
            value={stockStatus}
            onChange={(e) => setStockStatus(e.target.value as StockFilterStatus)}
            className="h-9 px-2.5 text-xs bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
          >
            <option value="all">All Stock Statuses</option>
            <option value="oos">Out of Stock Only</option>
            <option value="low">Low Stock Only (≤ 5 units)</option>
            <option value="healthy">Healthy Stock Only</option>
          </select>
        </div>

        {data?.dataNote && (
          <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>{data.dataNote}</span>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard
          label="Stock Units On Hand"
          value={kpis ? kpis.totalStockUnits.toLocaleString('en-IN') : '—'}
          sub={kpis ? `${kpis.trackedSkuRecords} store-SKU rows` : 'Approved scope'}
          icon={Boxes}
          tone="indigo"
        />
        <KpiCard
          label="Stock MRP / Selling"
          value={kpis ? formatINR(kpis.totalStockMrpValue) : '—'}
          sub={kpis ? `Selling shelf: ${formatINR(kpis.totalStockSellingValue)}` : 'Retailer shelf value'}
          icon={CheckCircle2}
          tone="slate"
        />
        <KpiCard
          label="In-Stock Stores"
          value={kpis ? `${kpis.inStockStores} / ${kpis.totalStoresTracked}` : '—'}
          sub="Carrying > 0 units"
          icon={Store}
          tone="emerald"
        />
        <KpiCard
          label="In-Stock Rate"
          value={kpis ? `${kpis.inStockRatePct.toFixed(1)}%` : '—'}
          sub={kpis ? `Avg DOI: ${formatDoi(kpis.avgDaysOfInventory)}` : '—'}
          icon={Clock}
          tone="emerald"
        />
        <KpiCard
          label="Low-Stock Alerts"
          value={kpis ? String(kpis.lowStockSkuCount) : '—'}
          sub="1–5 units remaining"
          icon={AlertTriangle}
          tone="amber"
        />
        <KpiCard
          label="Out-of-Stock (OOS)"
          value={kpis ? String(kpis.outOfStockSkuCount) : '—'}
          sub="Urgent replenishment"
          icon={PackageX}
          tone="rose"
        />
      </div>

      {/* Top OOS / Low-Stock Hotspots */}
      {data && data.topHotspots.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-rose-600" />
            Priority Replenishment Hotspots
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
            {data.topHotspots.slice(0, 6).map((h) => (
              <div
                key={`${h.barcode}-${h.pincode}`}
                className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{h.productName}</div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {h.area} · {h.city} ({h.pincode})
                  </div>
                </div>
                <div className="flex flex-col items-end gap-0.5 shrink-0 text-[10px] font-semibold">
                  {h.oosStores > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800">
                      {h.oosStores} OOS
                    </span>
                  )}
                  {h.lowStores > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                      {h.lowStores} Low
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Breakdown Tabs + Search */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {(
              [
                { id: 'store', label: 'Store-wise' },
                { id: 'area', label: 'Area / Locality' },
                { id: 'city', label: 'City / District' },
                { id: 'pincode', label: 'Pincode' },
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

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search area, city, store, pincode..."
              className="w-full h-8 pl-8 pr-2.5 text-xs bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
            Loading live retailer stock...
          </div>
        ) : activeTab === 'store' ? (
          filteredStores.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 space-y-3">
              <p>
                No retailer stock records match your approved scope and filters yet. Stock appears live as
                retailers edit inventory, bill sales, or enter wholesale purchases.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
                <span className="text-slate-400 font-medium">Active approved keywords:</span>
                {keywordOptions.length > 0 ? (
                  keywordOptions.map((kw) => (
                    <span
                      key={kw}
                      className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold"
                    >
                      {kw}
                    </span>
                  ))
                ) : (
                  <span className="text-amber-700 font-medium">
                    None assigned yet — ask Super Admin to add your company/brand keywords.
                  </span>
                )}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                    <th className="py-2.5 px-4">Store</th>
                    <th className="py-2.5 px-3">Area / City / Pincode</th>
                    <th className="py-2.5 px-3 text-right">SKUs</th>
                    <th className="py-2.5 px-3 text-right">Stock Units</th>
                    <th className="py-2.5 px-3 text-right">MRP / Selling Value</th>
                    <th className="py-2.5 px-3 text-right">In-Stock %</th>
                    <th className="py-2.5 px-3 text-right">Low / OOS</th>
                    <th className="py-2.5 px-3 text-right">DOI</th>
                    <th className="py-2.5 px-3 w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStores.map((store) => (
                    <tr
                      key={store.retailerUid}
                      onClick={() => setSelectedStore(store)}
                      className="hover:bg-indigo-50/40 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">{store.shopName}</div>
                        <div className="text-[11px] text-slate-500">{store.shopCategory}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        <div>{store.area}</div>
                        <div className="text-[11px] text-slate-400">
                          {store.city}, {store.state} · <span className="font-mono">{store.pincode}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{store.skuCount}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                        {store.totalStockUnits.toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div>{formatINR(store.totalStockMrpValue)}</div>
                        <div className="text-[10px] text-slate-500">
                          Sell {formatINR(store.totalStockSellingValue)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {store.inStockRatePct.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold">
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                            {store.lowStockCount} Low
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                            {store.outOfStockCount} OOS
                          </span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {formatDoi(store.avgDaysOfInventory)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-400">
                        <ChevronRight className="w-4 h-4" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredBuckets.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 space-y-3">
            <p>No {activeTab} stock records match your current filters.</p>
            {keywordOptions.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
                <span className="text-slate-400 font-medium">Active approved keywords:</span>
                {keywordOptions.map((kw) => (
                  <span
                    key={kw}
                    className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                  <th className="py-2.5 px-4">
                    {activeTab === 'area' ? 'Area / Locality' : activeTab === 'city' ? 'City / District' : 'Pincode'}
                  </th>
                  <th className="py-2.5 px-3 text-right">Stores</th>
                  <th className="py-2.5 px-3 text-right">SKUs</th>
                  <th className="py-2.5 px-3 text-right">Stock Units</th>
                  <th className="py-2.5 px-3 text-right">MRP / Selling Value</th>
                  <th className="py-2.5 px-3 text-right">In-Stock %</th>
                  <th className="py-2.5 px-3 text-right">Low / OOS</th>
                  <th className="py-2.5 px-3 text-right">Avg DOI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredBuckets.map((row) => (
                  <tr key={row.key} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{row.label}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 pl-5">{row.sublabel}</div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.storeCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.skuCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                      {row.totalStockUnits.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      <div>{formatINR(row.totalStockMrpValue)}</div>
                      <div className="text-[10px] text-slate-500">
                        Sell {formatINR(row.totalStockSellingValue)}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {row.inStockRatePct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold">
                        <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                          {row.lowStockCount} Low
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                          {row.outOfStockCount} OOS
                        </span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {formatDoi(row.avgDaysOfInventory)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Store Stock Drilldown Drawer */}
      {selectedStore && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
          <div className="w-full max-w-xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
            <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-950 text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-bold truncate">{selectedStore.shopName}</div>
                <div className="text-[11px] text-slate-300 truncate">
                  {selectedStore.area} · {selectedStore.city}, {selectedStore.state} · {selectedStore.pincode}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStore(null)}
                aria-label="Close store drawer"
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-3 gap-2 text-center">
              <div className="bg-white border border-slate-200 rounded-lg p-2">
                <div className="text-[10px] text-slate-500">Stock Units</div>
                <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                  {selectedStore.totalStockUnits.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-2">
                <div className="text-[10px] text-slate-500">In-Stock Rate</div>
                <div className="text-sm font-bold font-mono tabular-nums text-emerald-700">
                  {selectedStore.inStockRatePct.toFixed(1)}%
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-2">
                <div className="text-[10px] text-slate-500">Avg DOI</div>
                <div className="text-sm font-bold font-mono tabular-nums text-indigo-700">
                  {formatDoi(selectedStore.avgDaysOfInventory)}
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {selectedStore.skus.map((sku) => (
                <div
                  key={sku.barcode}
                  className="p-3 rounded-lg border border-slate-200 bg-white flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">{sku.productName}</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {sku.brand} · {sku.unit} · MRP {formatINR(sku.mrp)} · Listed{' '}
                      {sku.listedSellingPrice !== null ? formatINR(sku.listedSellingPrice) : '—'}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                      30D avg: {sku.avgDailySales.toFixed(2)}/day · DOI: {formatDoi(sku.daysOfSupply)}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      {sku.stockQty} units
                    </div>
                    <span
                      className={`inline-block px-2 py-0.5 text-[10px] font-semibold border rounded ${statusBadgeClass(
                        sku.status,
                      )}`}
                    >
                      {sku.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  icon: typeof Boxes;
  tone: 'indigo' | 'emerald' | 'amber' | 'rose' | 'slate';
}) {
  const toneMap = {
    indigo: 'text-indigo-700 bg-indigo-50 border-indigo-200',
    emerald: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    amber: 'text-amber-800 bg-amber-50 border-amber-200',
    rose: 'text-rose-700 bg-rose-50 border-rose-200',
    slate: 'text-slate-700 bg-slate-100 border-slate-200',
  };
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-500 truncate">{label}</span>
        <span className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 ${toneMap[tone]}`}>
          <Icon className="w-3.5 h-3.5" />
        </span>
      </div>
      <div className="text-base font-bold font-mono tabular-nums text-slate-900 truncate">{value}</div>
      <div className="text-[10px] text-slate-400 truncate">{sub}</div>
    </div>
  );
}
