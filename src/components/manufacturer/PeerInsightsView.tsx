import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Compass,
  Download,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { auth } from '../../lib/firebase';
import { formatINR } from '../../utils/format';
import { normalizePincode } from '../../utils/indianGeo';
import { exportSingleSheetXlsx } from '../../utils/manufacturerExcelExport';
import type { PeerCompanyInsight, PeerInsightsResponse } from '../../utils/peerInsights';
import {
  fetchAllStates,
  fetchStateDistricts,
  slugifyGeoName,
  type IndiaDistrictItem,
  type IndiaStateItem,
} from '../../utils/pincodeApi';
import type { ActiveIntelligenceFiltersContext } from './ManufacturerAiAnalyst';

interface PeerInsightsViewProps {
  refreshSignal?: number;
  initialFilters?: ActiveIntelligenceFiltersContext;
  onFiltersChange: (filters: ActiveIntelligenceFiltersContext) => void;
  onOpenAiAnalyst: () => void;
  onNotify?: (kind: 'success' | 'error' | 'info', text: string) => void;
}

function bandBadge(val: string): string {
  if (val === 'Strong' || val === 'High Availability' || val === 'Accelerating') {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
  if (val === 'Moderate' || val === 'Steady' || val === 'Parity') {
    return 'bg-indigo-50 text-indigo-700 border-indigo-200';
  }
  if (val === 'Frequent Stock-Outs' || val === 'Softening') {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (val === 'Value-Led') return 'bg-sky-50 text-sky-700 border-sky-200';
  if (val === 'Premium') return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

export function PeerInsightsView({
  refreshSignal = 0,
  initialFilters,
  onFiltersChange,
  onOpenAiAnalyst,
  onNotify,
}: PeerInsightsViewProps) {
  const [selectedState, setSelectedState] = useState(initialFilters?.states[0] || '');
  const [selectedDistrictSlug, setSelectedDistrictSlug] = useState(
    initialFilters?.districts?.[0]?.districtSlug || '',
  );
  const [selectedDistrictName, setSelectedDistrictName] = useState(
    initialFilters?.districts?.[0]?.name || initialFilters?.cities[0] || '',
  );
  const [selectedPincode, setSelectedPincode] = useState(initialFilters?.pincodes[0] || '');
  const [selectedPeers, setSelectedPeers] = useState<string[]>([]);

  const [statesList, setStatesList] = useState<IndiaStateItem[]>([]);
  const [districtsList, setDistrictsList] = useState<IndiaDistrictItem[]>([]);

  const [data, setData] = useState<PeerInsightsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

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
    const found = statesList.find((s) => s.name.toLowerCase() === selectedState.toLowerCase());
    return found ? found.slug : slugifyGeoName(selectedState);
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

  const loadPeers = useCallback(async () => {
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

      const resp = await fetch('/api/manufacturer/intelligence/peer-insights', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          states: selectedState ? [selectedState] : [],
          districts,
          pincodes: cleanPin ? [cleanPin] : [],
          peerCompanies: selectedPeers,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as PeerInsightsResponse & { error?: string };
      if (!resp.ok) throw new Error(json.error || `Request failed (${resp.status}).`);
      setData(json);

      onFiltersChange({
        dateRange: '30d',
        geoLevel: cleanPin ? 'pincode' : selectedDistrictSlug ? 'city' : selectedState ? 'state' : 'all',
        states: selectedState ? [selectedState] : [],
        cities: selectedDistrictName ? [selectedDistrictName] : [],
        districts,
        pincodes: cleanPin ? [cleanPin] : [],
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load peer insights.');
    } finally {
      setLoading(false);
    }
  }, [
    activeStateSlug,
    getToken,
    onFiltersChange,
    selectedDistrictName,
    selectedDistrictSlug,
    selectedPeers,
    selectedPincode,
    selectedState,
  ]);

  useEffect(() => {
    void loadPeers();
  }, [loadPeers, refreshSignal]);

  const togglePeer = (name: string) => {
    setSelectedPeers((prev) =>
      prev.includes(name) ? prev.filter((p) => p !== name) : [...prev, name],
    );
  };

  const chartData = useMemo(() => {
    if (!data) return [];
    const rows = [
      {
        name: data.ownBaseline.companyName.slice(0, 18) + ' (You)',
        'Entry ≤₹30': data.ownBaseline.packSizeTiers.entryLe30,
        'Mid ₹31–150': data.ownBaseline.packSizeTiers.mid31To150,
        'Premium >₹150': data.ownBaseline.packSizeTiers.premiumGt150,
      },
      ...data.peers.slice(0, 6).map((p) => ({
        name: p.companyName.slice(0, 18),
        'Entry ≤₹30': p.packSizeTiers.entryLe30,
        'Mid ₹31–150': p.packSizeTiers.mid31To150,
        'Premium >₹150': p.packSizeTiers.premiumGt150,
      })),
    ];
    return rows;
  }, [data]);

  return (
    <div className="space-y-4">
      {/* Hard Privacy Firewall Banner */}
      <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-start gap-2.5 text-xs text-emerald-950">
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Privacy-Safe Non-Sales Competitive Intelligence</div>
            <div className="text-[11px] text-emerald-900/80">
              Competitor sales revenue, unit sales, bill counts, wholesale costs, exact stock counts,
              market share %, and store-level identities are strictly blocked. Territory bands require
              at least {data?.kAnonymityMinStores ?? 3} active stores (k-anonymity).
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenAiAnalyst}
          className="h-8 px-3 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Ask AI About Peers
        </button>
      </div>

      {/* Filters + Dynamic Peer Selector */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
            <Compass className="w-4 h-4 text-indigo-700" />
            Filter Territory &amp; Select Peer Companies
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!data || data.peers.length === 0 || loading}
              onClick={() => {
                if (!data) return;
                exportSingleSheetXlsx(
                  'Peer_Insights_NonSales',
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
                  data.peers.map((p) => [
                    p.companyName,
                    p.brandsList.join(', '),
                    p.overlappingCategories.join(', '),
                    p.activeSkuCount,
                    p.avgMrp,
                    p.mrpIndexVsOwn ?? 'N/A',
                    p.pricePositioningSignal,
                    p.packSizeTiers.entryLe30,
                    p.packSizeTiers.mid31To150,
                    p.packSizeTiers.premiumGt150,
                    p.geographicFootprint.presenceLevel,
                    p.shelfAvailabilitySignal,
                    p.marketMomentumSignal,
                    p.densityGatePassed ? 'Passed (>=3 stores)' : `Gated (${p.densityNote || 'Below k-threshold'})`,
                    p.strategicGapNote,
                  ]),
                  `quickbill_peer_insights_nonsales_${new Date().toISOString().slice(0, 10)}.xlsx`,
                );
                onNotify?.('success', 'Exported Non-Sales Peer Insights matrix (.xlsx).');
              }}
              className="h-8 px-3 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => void loadPeers()}
              disabled={loading}
              className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg"
              aria-label="Refresh peer insights"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <select
            value={selectedState}
            onChange={(e) => {
              setSelectedState(e.target.value);
              setSelectedDistrictSlug('');
              setSelectedDistrictName('');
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
            value={selectedPincode}
            onChange={(e) => setSelectedPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="Optional 6-digit Pincode"
            className="h-9 px-2.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
          />
        </div>

        {data && data.availablePeers.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 flex items-center justify-between">
              <span>Dynamically Discovered Overlapping Peers ({data.availablePeers.length})</span>
              {selectedPeers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedPeers([])}
                  className="text-indigo-700 hover:underline normal-case font-medium"
                >
                  Show all peers
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {data.availablePeers.map((peerName) => {
                const active = selectedPeers.includes(peerName);
                return (
                  <button
                    key={peerName}
                    type="button"
                    onClick={() => togglePeer(peerName)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                      active
                        ? 'bg-indigo-700 text-white border-indigo-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50'
                    }`}
                  >
                    {peerName}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
          Computing privacy-safe peer benchmarks...
        </div>
      ) : data ? (
        <>
          {/* Own Portfolio Baseline */}
          <div className="bg-slate-950 text-white rounded-xl p-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Your Baseline</div>
              <div className="text-sm font-bold truncate mt-0.5">{data.ownBaseline.companyName}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Active Catalog SKUs</div>
              <div className="text-base font-bold font-mono tabular-nums mt-0.5">
                {data.ownBaseline.activeSkuCount}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Avg MRP / Range</div>
              <div className="text-sm font-bold font-mono tabular-nums mt-0.5">
                {formatINR(data.ownBaseline.avgMrp)}{' '}
                <span className="text-[11px] font-normal text-slate-300">
                  ({formatINR(data.ownBaseline.mrpMin)}–{formatINR(data.ownBaseline.mrpMax)})
                </span>
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-400">Pack-Size Ladder</div>
              <div className="text-[11px] font-mono tabular-nums mt-1 text-slate-200">
                ≤₹30: {data.ownBaseline.packSizeTiers.entryLe30} · ₹31–150:{' '}
                {data.ownBaseline.packSizeTiers.mid31To150} · &gt;₹150:{' '}
                {data.ownBaseline.packSizeTiers.premiumGt150}
              </div>
            </div>
          </div>

          {/* Pack-Size Assortment Coverage Chart (Catalog SKUs Only) */}
          {chartData.length > 1 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-indigo-700" />
                Public Catalog Pack-Size Coverage Comparison (SKU Count — Non-Sales)
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#475569' }} allowDecimals={false} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="Entry ≤₹30" stackId="a" fill="#0ea5e9" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="Mid ₹31–150" stackId="a" fill="#4f46e5" />
                    <Bar dataKey="Premium >₹150" stackId="a" fill="#0f172a" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Peer Cards */}
          {data.peers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
              No overlapping peer companies found in the global catalog for your current categories yet.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.peers.map((peer: PeerCompanyInsight) => (
                  <div
                    key={peer.peerId}
                    className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                          <Building2 className="w-4 h-4 text-slate-500 shrink-0" />
                          <span className="truncate">{peer.companyName}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {peer.overlappingCategories.join(', ') || 'Overlapping catalog category'}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 text-[10px] font-semibold border rounded whitespace-nowrap ${bandBadge(
                          peer.pricePositioningSignal,
                        )}`}
                      >
                        {peer.pricePositioningSignal}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[10px] text-slate-500">Catalog SKUs</div>
                        <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                          {peer.activeSkuCount}
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[10px] text-slate-500">Avg MRP</div>
                        <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                          {formatINR(peer.avgMrp)}
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-[10px] text-slate-500">MRP Index</div>
                        <div className="text-sm font-bold font-mono tabular-nums text-indigo-700">
                          {peer.mrpIndexVsOwn !== null ? `${peer.mrpIndexVsOwn.toFixed(0)}` : '—'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
                      <span className={`px-2 py-0.5 rounded border ${bandBadge(peer.geographicFootprint.presenceLevel)}`}>
                        Presence: {peer.geographicFootprint.presenceLevel}
                      </span>
                      <span className={`px-2 py-0.5 rounded border ${bandBadge(peer.shelfAvailabilitySignal)}`}>
                        Shelf: {peer.shelfAvailabilitySignal}
                      </span>
                      <span className={`px-2 py-0.5 rounded border ${bandBadge(peer.marketMomentumSignal)}`}>
                        Momentum: {peer.marketMomentumSignal}
                      </span>
                    </div>

                    {!peer.densityGatePassed && (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        <span>{peer.densityNote || 'Insufficient store density for territory signal'}</span>
                      </div>
                    )}

                    <div className="text-[11px] text-slate-600 leading-relaxed border-t border-slate-100 pt-2">
                      {peer.strategicGapNote}
                    </div>
                  </div>
                ))}
              </div>

              {/* Matrix Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">
                  Comparative Matrix (Public Catalog &amp; k-Anonymized Signals)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                        <th className="py-2.5 px-4">Company</th>
                        <th className="py-2.5 px-3 text-right">SKUs</th>
                        <th className="py-2.5 px-3 text-right">MRP Range</th>
                        <th className="py-2.5 px-3 text-right">Index</th>
                        <th className="py-2.5 px-3">Pack Tiers (E/M/P)</th>
                        <th className="py-2.5 px-3">Presence</th>
                        <th className="py-2.5 px-3">Shelf Availability</th>
                        <th className="py-2.5 px-3">Momentum</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.peers.map((p) => (
                        <tr key={p.peerId} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-semibold text-slate-900">{p.companyName}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">{p.activeSkuCount}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatINR(p.mrpMin)}–{formatINR(p.mrpMax)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                            {p.mrpIndexVsOwn !== null ? p.mrpIndexVsOwn.toFixed(0) : '—'}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                            {p.packSizeTiers.entryLe30} / {p.packSizeTiers.mid31To150} / {p.packSizeTiers.premiumGt150}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded ${bandBadge(p.geographicFootprint.presenceLevel)}`}>
                              {p.geographicFootprint.presenceLevel}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded ${bandBadge(p.shelfAvailabilitySignal)}`}>
                              {p.shelfAvailabilitySignal}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <span className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded ${bandBadge(p.marketMomentumSignal)}`}>
                              {p.marketMomentumSignal}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
