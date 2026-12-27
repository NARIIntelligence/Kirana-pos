import { useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Boxes,
  Database,
  FileSpreadsheet,
  Lock,
  Package,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { PublicCatalogSummary } from '../utils/publicCatalogSanitizer';
import { formatINR } from '../utils/format';

interface ManufacturerScreenGlimpseProps {
  summary: PublicCatalogSummary;
  onRequestAccess: () => void;
  dark?: boolean;
}

type GlimpseTab = 'sales' | 'pricing' | 'stock' | 'catalog' | 'ai_excel';

const SIDEBAR_TABS: Array<{ id: GlimpseTab; label: string; icon: typeof BarChart3 }> = [
  { id: 'sales', label: 'Sales & Pincode Universe', icon: BarChart3 },
  { id: 'pricing', label: 'Pricing & MRP Compliance', icon: Tag },
  { id: 'stock', label: 'Live Stock & OOS Monitor', icon: Boxes },
  { id: 'catalog', label: 'My Global Catalog (Live)', icon: Database },
  { id: 'ai_excel', label: 'AI Analyst & Excel Export', icon: Sparkles },
];

const SAMPLE_PINCODE_SERIES = [
  { label: 'UP · 226010', units: 420 },
  { label: 'MH · 400053', units: 365 },
  { label: 'DL · 110017', units: 310 },
  { label: 'KA · 560038', units: 275 },
  { label: 'GJ · 380015', units: 228 },
  { label: 'RJ · 302017', units: 194 },
];

const SAMPLE_PRICING_ROWS = [
  {
    sku: 'Sample Pack A · 200 g',
    store: 'Sample Store #104 · 226010',
    mrp: 60,
    listed: 50,
    billed: 50,
    status: 'Below MRP',
    tone: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  {
    sku: 'Sample Pack B · 1 kg',
    store: 'Sample Store #218 · 400053',
    mrp: 240,
    listed: 240,
    billed: 240,
    status: 'At MRP',
    tone: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  {
    sku: 'Sample Pack C · 500 ml',
    store: 'Sample Store #312 · 110017',
    mrp: 150,
    listed: 158,
    billed: 155,
    status: 'Above MRP',
    tone: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  {
    sku: 'Sample Pack D · 100 g',
    store: 'Sample Store #409 · 560038',
    mrp: 45,
    listed: 42,
    billed: 42,
    status: 'Below MRP',
    tone: 'bg-amber-50 text-amber-800 border-amber-200',
  },
];

const SAMPLE_STOCK_ROWS = [
  { area: 'Gomti Nagar, Lucknow', pincode: '226010', stores: 14, onHand: 642, doi: '18 days', status: 'Healthy' },
  { area: 'Andheri West, Mumbai', pincode: '400053', stores: 11, onHand: 184, doi: '6 days', status: 'Low Stock' },
  { area: 'Saket, New Delhi', pincode: '110017', stores: 9, onHand: 0, doi: '0 days', status: 'Out of Stock' },
  { area: 'Indiranagar, Bengaluru', pincode: '560038', stores: 12, onHand: 490, doi: '15 days', status: 'Healthy' },
];

const EXCEL_SHEETS = [
  'Executive_Summary',
  'Sales_By_Retailer',
  'Pricing_MRP_Compliance',
  'Price_Dispersion_By_Geo',
  'Retailer_Stock_Inventory',
  'OOS_Low_Stock_Alerts',
  'Catalog_Adoption_Matrix',
  'Dormant_SKUs',
  'White_Space_Territories',
  'Peer_Insights_NonSales',
];

function GlimpseThumb({ src, alt }: { src: string; alt: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return (
      <div className="w-8 h-8 rounded bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
        <Package className="w-4 h-4" />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className="w-8 h-8 rounded object-contain bg-white border border-slate-200 p-0.5 shrink-0"
    />
  );
}

export function ManufacturerScreenGlimpse({
  summary,
  onRequestAccess,
  dark = false,
}: ManufacturerScreenGlimpseProps) {
  const [activeTab, setActiveTab] = useState<GlimpseTab>('sales');
  const [catalogFilterKey, setCatalogFilterKey] = useState<string>('all');

  const flagshipHouses = summary.fmcgHouses.filter((h) => h.isFlagship).slice(0, 6);
  const liveCatalogRows = (
    catalogFilterKey === 'all'
      ? summary.fmcgHouses.flatMap((h) =>
          h.sampleProducts.slice(0, 3).map((p) => ({ ...p, houseName: h.displayName })),
        )
      : (summary.fmcgHouses.find((h) => h.key === catalogFilterKey)?.sampleProducts ?? []).map(
          (p) => ({
            ...p,
            houseName: summary.fmcgHouses.find((h) => h.key === catalogFilterKey)?.displayName ?? '',
          }),
        )
  ).slice(0, 8);

  return (
    <section
      id="platform-glimpse"
      className={`scroll-mt-20 py-14 sm:py-18 border-b ${
        dark ? 'bg-[#0B1220] border-slate-800' : 'bg-white border-slate-200'
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <div
            className={`text-xs font-semibold uppercase tracking-wider ${
              dark ? 'text-emerald-400' : 'text-emerald-700'
            }`}
          >
            Platform Preview
          </div>
          <h2
            className={`mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-balance ${
              dark ? 'text-white' : 'text-slate-900'
            }`}
          >
            Glimpse of the Manufacturer Intelligence Screen
          </h2>
          <p
            className={`mt-3 text-sm sm:text-base leading-relaxed ${
              dark ? 'text-slate-300' : 'text-slate-600'
            }`}
          >
            Explore how verified brands monitor own-brand sell-out, retailer selling price vs. MRP,
            store stock, live catalog listings, and AI analysis inside one desktop command center.
          </p>
        </div>

        {/* Interactive App Window Frame */}
        <div className="mt-8 rounded-2xl border border-slate-300 bg-white shadow-xl overflow-hidden text-slate-900">
          {/* Window Top Bar */}
          <div className="bg-[#0F172A] text-white px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800">
            <div className="flex items-center gap-3 min-w-0">
              <div className="hidden sm:flex items-center gap-1.5" aria-hidden="true">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-600" />
                <span className="w-2.5 h-2.5 rounded-full bg-slate-600" />
                <span className="w-2.5 h-2.5 rounded-full bg-slate-600" />
              </div>
              <span className="text-xs sm:text-sm font-semibold truncate">
                QuickBill Manufacturer Intelligence Universe
              </span>
              <span className="text-[11px] font-medium text-emerald-300 border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 rounded-md whitespace-nowrap">
                Interactive Platform Glimpse (Sample Preview Metrics)
              </span>
            </div>

            <button
              type="button"
              onClick={onRequestAccess}
              className="h-8 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Request Brand Portal Access
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[420px]">
            {/* Dark Slate Sidebar */}
            <nav
              aria-label="Manufacturer preview tabs"
              className="lg:col-span-3 bg-[#0B1220] text-slate-300 p-3 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-x-visible border-b lg:border-b-0 lg:border-r border-slate-800"
            >
              {SIDEBAR_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'text-slate-300 hover:bg-slate-800/80 hover:text-white border border-transparent'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}

              <div className="hidden lg:block mt-auto pt-4 px-2">
                <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 text-[11px] text-slate-400 leading-relaxed">
                  <div className="flex items-center gap-1.5 text-emerald-400 font-semibold mb-1">
                    <Lock className="w-3.5 h-3.5" />
                    <span>k-Anonymity Active</span>
                  </div>
                  Only approved keywords unlock granular store rows. Peer data stays anonymized.
                </div>
              </div>
            </nav>

            {/* White Analytics Canvas */}
            <div className="lg:col-span-9 p-5 sm:p-6 bg-slate-50 flex flex-col justify-between gap-5">
              {activeTab === 'sales' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {[
                      { label: 'Own Sell-Out (30d)', value: '₹14.8L', delta: '+11.2% vs prior' },
                      { label: 'Units Sold', value: '18,420', delta: 'Approved SKUs' },
                      { label: 'Active Selling Stores', value: '146', delta: 'Across 18 pincodes' },
                      { label: 'MRP Realization', value: '96.4%', delta: '3.6% avg discount' },
                    ].map((kpi) => (
                      <div
                        key={kpi.label}
                        className="bg-white border border-slate-200 rounded-xl p-3.5"
                      >
                        <div className="text-[11px] text-slate-500 font-medium">{kpi.label}</div>
                        <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                          {kpi.value}
                        </div>
                        <div className="text-[11px] text-emerald-700 mt-0.5">{kpi.delta}</div>
                      </div>
                    ))}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          State → District → Pincode Sell-Out Units (Sample Preview)
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Verified India Post hierarchy mapped on every POS checkout
                        </div>
                      </div>
                      <span className="text-[11px] font-medium text-slate-600 inline-flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                        k-Anonymity Firewall Active
                      </span>
                    </div>
                    <div className="h-48 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={SAMPLE_PINCODE_SERIES} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                          <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} axisLine={false} tickLine={false} />
                          <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                          <Tooltip
                            formatter={(val) => [`${val} units`, 'Sample Sell-Out']}
                            contentStyle={{ borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                          />
                          <Bar dataKey="units" fill="#047857" radius={[6, 6, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Privacy-Locked Category Share Bar */}
                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        Privacy-Locked Category Share (% ACV)
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                        <Lock className="w-3 h-3 text-emerald-700" />
                        3+ Companies &amp; 3+ Stores Gate Passed
                      </span>
                    </div>
                    <div className="w-full h-6 rounded-lg overflow-hidden flex border border-slate-200">
                      <div
                        className="bg-emerald-700 text-white text-[11px] font-semibold flex items-center justify-center tabular-nums"
                        style={{ width: '34%' }}
                      >
                        Your Brand 34%
                      </div>
                      <div
                        className="bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center justify-center tabular-nums"
                        style={{ width: '66%' }}
                      >
                        Rest of Market — Anonymized 66%
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'pricing' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                      <div className="text-[11px] text-slate-500">Avg Realization vs MRP</div>
                      <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">94.8%</div>
                    </div>
                    <div className="bg-white border border-amber-200 rounded-xl p-3.5">
                      <div className="text-[11px] text-amber-800">Estimated Price Leakage</div>
                      <div className="mt-1 font-mono text-lg font-bold text-amber-900 tabular-nums">₹42,600</div>
                    </div>
                    <div className="bg-white border border-rose-200 rounded-xl p-3.5">
                      <div className="text-[11px] text-rose-800">Above-MRP Overcharge Flags</div>
                      <div className="mt-1 font-mono text-lg font-bold text-rose-900 tabular-nums">3 SKUs</div>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
                      Store × SKU Price vs. MRP Compliance (Sample View)
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <th className="px-4 py-2.5 font-semibold">SKU &amp; Store</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Official MRP</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Listed</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Avg Billed</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Variance</th>
                            <th className="px-4 py-2.5 font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {SAMPLE_PRICING_ROWS.map((row) => {
                            const diff = row.billed - row.mrp;
                            const pct = ((diff / row.mrp) * 100).toFixed(1);
                            return (
                              <tr key={row.sku}>
                                <td className="px-4 py-2.5">
                                  <div className="font-medium text-slate-900">{row.sku}</div>
                                  <div className="text-[11px] text-slate-500">{row.store}</div>
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums">₹{row.mrp}</td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums">₹{row.listed}</td>
                                <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">₹{row.billed}</td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                  {diff === 0 ? '₹0 (0.0%)' : `${diff > 0 ? '+' : '-'}₹${Math.abs(diff)} (${pct}%)`}
                                </td>
                                <td className="px-4 py-2.5">
                                  <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${row.tone}`}>
                                    {row.status}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'stock' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {[
                      { label: 'In-Stock Rate', value: '86.5%', note: 'Across active stores' },
                      { label: 'Low-Stock Alerts', value: '19', note: 'Under 7 days supply' },
                      { label: 'Out-of-Stock Alerts', value: '7', note: 'Immediate replenishment' },
                      { label: 'Avg Days of Supply', value: '14.2d', note: 'Estimated DOI' },
                    ].map((s) => (
                      <div key={s.label} className="bg-white border border-slate-200 rounded-xl p-3.5">
                        <div className="text-[11px] text-slate-500">{s.label}</div>
                        <div className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">{s.value}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{s.note}</div>
                      </div>
                    ))}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
                      Area / Pincode Stock Health &amp; DOI Monitor (Sample View)
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                            <th className="px-4 py-2.5 font-semibold">Area / Locality</th>
                            <th className="px-3 py-2.5 font-semibold">Pincode</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Stores</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Units On Hand</th>
                            <th className="px-3 py-2.5 font-semibold text-right">Est. DOI</th>
                            <th className="px-4 py-2.5 font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {SAMPLE_STOCK_ROWS.map((row) => (
                            <tr key={row.pincode}>
                              <td className="px-4 py-2.5 font-medium text-slate-900">{row.area}</td>
                              <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600">{row.pincode}</td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums">{row.stores}</td>
                              <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">{row.onHand}</td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums">{row.doi}</td>
                              <td className="px-4 py-2.5">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${
                                    row.status === 'Healthy'
                                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                      : row.status === 'Low Stock'
                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                        : 'bg-rose-50 text-rose-800 border-rose-200'
                                  }`}
                                >
                                  {row.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'catalog' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCatalogFilterKey('all')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        catalogFilterKey === 'all'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      All Houses
                    </button>
                    {flagshipHouses.map((h) => (
                      <button
                        key={h.key}
                        type="button"
                        onClick={() => setCatalogFilterKey(h.key)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          catalogFilterKey === h.key
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {h.monogram}
                      </button>
                    ))}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900">
                        Live Global Catalog Rows (Real Public Metadata)
                      </span>
                      <span className="text-[11px] text-emerald-700 font-medium">
                        First-party image proxy
                      </span>
                    </div>
                    {liveCatalogRows.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                              <th className="px-4 py-2 font-semibold">Product</th>
                              <th className="px-3 py-2 font-semibold">Brand</th>
                              <th className="px-3 py-2 font-semibold">Pack Size</th>
                              <th className="px-4 py-2 font-semibold text-right">Official MRP</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {liveCatalogRows.map((p) => (
                              <tr key={p.barcode}>
                                <td className="px-4 py-2">
                                  <div className="flex items-center gap-2.5">
                                    <GlimpseThumb src={p.imageProxyUrl} alt={p.name} />
                                    <div className="min-w-0">
                                      <div className="font-medium text-slate-900 truncate max-w-[260px]">
                                        {p.name}
                                      </div>
                                      <div className="text-[11px] text-slate-500">{p.category}</div>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-slate-700">{p.brand || p.houseName}</td>
                                <td className="px-3 py-2 text-slate-600 font-mono">{p.unit}</td>
                                <td className="px-4 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                                  {p.mrp > 0 ? formatINR(p.mrp, true) : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="p-6 text-xs text-slate-500">
                        Live public catalog listings for this filter are currently syncing.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'ai_excel' && (
                <div className="space-y-4">
                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        AI Market Analyst Preview (Sample Query)
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Tool-Audited · Approved Scope Only
                      </span>
                    </div>
                    <div className="rounded-lg bg-slate-900 text-slate-100 px-3.5 py-2 text-xs">
                      “Which pincodes show below-MRP discounting and low stock risk this month?”
                    </div>
                    <div className="rounded-lg bg-emerald-50/70 border border-emerald-200 p-3.5 text-xs text-slate-800 leading-relaxed space-y-1.5">
                      <p>
                        In the illustrative 30-day sample, <strong>2 pincodes</strong> show
                        below-MRP discounting averaging <strong>-11.4%</strong>, while{' '}
                        <strong>400053</strong> and <strong>110017</strong> carry less than 7 days
                        of estimated supply.
                      </p>
                      <div className="text-[11px] text-slate-600 font-mono">
                        Audit: get_pricing_compliance · get_stock_intelligence · k-anonymity passed
                      </div>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                        <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                        <span>10-Sheet Executive Intelligence Workbook (.xlsx)</span>
                      </div>
                      <span className="text-[11px] text-slate-500">One-click download inside portal</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {EXCEL_SHEETS.map((sheet) => (
                        <span
                          key={sheet}
                          className="px-2.5 py-1 text-[11px] font-mono bg-slate-100 border border-slate-200 rounded text-slate-700"
                        >
                          {sheet}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Explicit Honesty Caption */}
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5 pt-2 border-t border-slate-200">
                <Lock className="w-3 h-3 shrink-0" />
                <span>
                  {activeTab === 'catalog'
                    ? 'Showing live public non-sales catalog metadata from the QuickBill Global Catalog.'
                    : 'Illustrative sample figures — real retailer sales are private & require verified Manufacturer login.'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
