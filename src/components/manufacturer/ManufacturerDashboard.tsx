import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import {
  BadgePercent,
  Boxes,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  FileSpreadsheet,
  LayoutDashboard,
  LineChart,
  Loader2,
  LogOut,
  Menu,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { UserProfile } from '../../types/models';
import type { ManufacturerExportBundle } from '../../utils/manufacturerExcelExport';
import {
  getEffectiveApprovedKeywords,
  isActiveManufacturerProfile,
  normalizeKeywordList,
} from '../../utils/manufacturerScope';
import { TabSkeleton } from '../PageSkeleton';
import { PWAInstallButton } from '../PWAInstallButton';
import type { ActiveIntelligenceFiltersContext } from './ManufacturerAiAnalyst';
import type { IntelligenceViewMode, SuggestedFiltersPatch } from './MarketIntelligenceTab';

const ManufacturerAiAnalyst = lazy(() =>
  import('./ManufacturerAiAnalyst').then((m) => ({ default: m.ManufacturerAiAnalyst })),
);
const MarketIntelligenceTab = lazy(() =>
  import('./MarketIntelligenceTab').then((m) => ({ default: m.MarketIntelligenceTab })),
);
const MyBrandsCatalogTab = lazy(() =>
  import('./MyBrandsCatalogTab').then((m) => ({ default: m.MyBrandsCatalogTab })),
);
const PeerInsightsView = lazy(() =>
  import('./PeerInsightsView').then((m) => ({ default: m.PeerInsightsView })),
);
const PricingComplianceView = lazy(() =>
  import('./PricingComplianceView').then((m) => ({ default: m.PricingComplianceView })),
);
const StockMonitorView = lazy(() =>
  import('./StockMonitorView').then((m) => ({ default: m.StockMonitorView })),
);

type ManufacturerView =
  | 'overview'
  | 'intelligence'
  | 'drilldown'
  | 'pricing'
  | 'stock'
  | 'catalog'
  | 'peers'
  | 'territories';

interface ManufacturerDashboardProps {
  profile: UserProfile;
  onLogout: () => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

const NAV_ITEMS: Array<{
  id: ManufacturerView;
  label: string;
  subtitle: string;
  icon: typeof LayoutDashboard;
}> = [
  {
    id: 'overview',
    label: 'Command Universe',
    subtitle: 'Executive KPIs, pricing & stock alerts, top movers',
    icon: LayoutDashboard,
  },
  {
    id: 'intelligence',
    label: 'Sales Universe',
    subtitle: 'Market trends, share % & store-SKU sales drilldown',
    icon: LineChart,
  },
  {
    id: 'pricing',
    label: 'Pricing & MRP Compliance',
    subtitle: 'Retailer selling vs. MRP, discounts & overcharging',
    icon: BadgePercent,
  },
  {
    id: 'stock',
    label: 'Stock & Inventory',
    subtitle: 'Live shelf units, selling value, OOS & DOI monitor',
    icon: Boxes,
  },
  {
    id: 'catalog',
    label: 'Catalog & SKU Adoption',
    subtitle: 'Keyword-scoped catalog, shelf reach & dormant SKUs',
    icon: Package,
  },
  {
    id: 'peers',
    label: 'Peers & Territory Gaps',
    subtitle: 'Privacy-safe peer benchmarks & Indian pincode clusters',
    icon: Compass,
  },
];

export function ManufacturerDashboard({
  profile,
  onLogout,
  onNotify,
}: ManufacturerDashboardProps) {
  const [activeView, setActiveView] = useState<ManufacturerView>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [exportingBundle, setExportingBundle] = useState(false);
  const [syncMeta, setSyncMeta] = useState<{ version: number; syncedAtMs: number; count: number } | null>(
    null,
  );
  const [externalFilterPatch, setExternalFilterPatch] = useState<{
    version: number;
    patch: SuggestedFiltersPatch;
  } | null>(null);

  const [sharedFilters, setSharedFilters] = useState<ActiveIntelligenceFiltersContext>({
    dateRange: '30d',
    geoLevel: 'all',
    states: [],
    cities: [],
    districts: [],
    pincodes: [],
  });

  const handleFiltersChange = useCallback((next: ActiveIntelligenceFiltersContext) => {
    setSharedFilters(next);
  }, []);

  const handleSyncMetaChange = useCallback(
    (meta: { version: number; syncedAtMs: number; count: number }) => {
      setSyncMeta(meta);
    },
    [],
  );

  const handleApplySuggestedFilters = useCallback(
    (patch: SuggestedFiltersPatch) => {
      setExternalFilterPatch({ version: Date.now(), patch });
      setSharedFilters((prev) => ({
        ...prev,
        ...(patch.dateRange ? { dateRange: patch.dateRange } : {}),
        ...(Array.isArray(patch.states) ? { states: patch.states } : {}),
        ...(Array.isArray(patch.cities) ? { cities: patch.cities } : {}),
        ...(Array.isArray(patch.districts) ? { districts: patch.districts } : {}),
        ...(Array.isArray(patch.pincodes) ? { pincodes: patch.pincodes } : {}),
        ...(typeof patch.brand === 'string' ? { brand: patch.brand || undefined } : {}),
        ...(typeof patch.category === 'string' ? { category: patch.category || undefined } : {}),
        ...(typeof patch.approvedKeyword === 'string'
          ? { approvedKeyword: patch.approvedKeyword || undefined }
          : {}),
      }));
      if (activeView === 'catalog' || activeView === 'territories') {
        setActiveView('intelligence');
      }
      onNotify('info', 'Dashboard filters updated from AI Market Analyst.');
    },
    [activeView, onNotify],
  );

  const handleSwitchIntelligenceMode = useCallback((mode: IntelligenceViewMode) => {
    setActiveView(mode);
  }, []);

  const handleOpenDomain = useCallback((domain: 'pricing' | 'stock' | 'catalog' | 'peers') => {
    setActiveView(domain);
  }, []);

  const handleExportFullIntelligence = useCallback(async () => {
    setExportingBundle(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Session expired. Please sign in again.');

      const resp = await fetch('/api/manufacturer/intelligence/export-bundle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          dateRange: sharedFilters.dateRange,
          startDate: sharedFilters.startDate,
          endDate: sharedFilters.endDate,
          geoLevel: sharedFilters.geoLevel,
          states: sharedFilters.states,
          cities: sharedFilters.cities,
          districts: sharedFilters.districts,
          pincodes: sharedFilters.pincodes,
          brand: sharedFilters.brand,
          category: sharedFilters.category,
          approvedKeyword: sharedFilters.approvedKeyword,
        }),
      });

      const json = (await resp.json().catch(() => ({}))) as ManufacturerExportBundle & {
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(json.error || `Failed to export intelligence (${resp.status}).`);
      }

      const { downloadExecutiveIntelligenceWorkbook } = await import(
        '../../utils/manufacturerExcelExport'
      );
      const fileName = downloadExecutiveIntelligenceWorkbook(json);
      onNotify('success', `Downloaded 10-sheet executive workbook: ${fileName}`);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Unable to generate executive Excel workbook.',
      );
    } finally {
      setExportingBundle(false);
    }
  }, [onNotify, sharedFilters]);

  const approvedKeywords = useMemo(() => getEffectiveApprovedKeywords(profile), [profile]);
  const excludedKeywords = useMemo(
    () => normalizeKeywordList(profile.excludedKeywords),
    [profile.excludedKeywords],
  );

  const isActive = isActiveManufacturerProfile(profile);
  const status = profile.manufacturerStatus || 'pending_approval';
  const scopeLabel =
    profile.assignedCompanyName ||
    (profile.assignedBrands && profile.assignedBrands.length > 0
      ? profile.assignedBrands.join(', ')
      : approvedKeywords.length > 0
        ? approvedKeywords[0]
        : profile.shopName || profile.email);

  const normalizedNavId: ManufacturerView =
    activeView === 'drilldown'
      ? 'intelligence'
      : activeView === 'territories'
        ? 'peers'
        : activeView;
  const currentNav = NAV_ITEMS.find((n) => n.id === normalizedNavId) || NAV_ITEMS[0];

  if (!isActive) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between">
          <span className="text-base font-bold tracking-tight text-slate-900">
            QuickBill Brand Portal
          </span>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3">
            {status === 'suspended' ? (
              <>
                <ShieldAlert className="w-9 h-9 text-rose-600 mx-auto" />
                <h1 className="text-lg font-bold text-slate-900">Account Suspended</h1>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Manufacturer portal access for <strong>{profile.email}</strong> is currently
                  suspended. Contact QuickBill Super Admin to restore access.
                </p>
              </>
            ) : (
              <>
                <Clock className="w-9 h-9 text-amber-600 mx-auto" />
                <h1 className="text-lg font-bold text-slate-900">Pending Super Admin Approval</h1>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Your request for <strong>{profile.shopName || profile.email}</strong> is under
                  review. Once Super Admin verifies your company and assigns your approved keywords
                  or brands, your Catalog and Market Intelligence workspace will unlock
                  automatically.
                </p>
              </>
            )}
          </div>
        </main>
      </div>
    );
  }

  const sidebarContent = (isMobile: boolean) => (
    <div className="flex flex-col h-full bg-slate-950 text-slate-200">
      {/* Company Identity Header */}
      <div className="p-3 border-b border-slate-800/80">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </span>
            {(!sidebarCollapsed || isMobile) && (
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">{scopeLabel}</div>
                <div className="text-[10px] text-emerald-400 font-semibold flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                  Verified Brand
                </div>
              </div>
            )}
          </div>
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Expandable Approved Keywords Scope Card */}
        {(!sidebarCollapsed || isMobile) && (
          <div className="mt-2.5">
            <button
              type="button"
              onClick={() => setScopeOpen((prev) => !prev)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800/90 border border-slate-800 text-[11px] flex items-center justify-between gap-2 transition-colors"
            >
              <span className="text-slate-300 font-medium truncate">
                {approvedKeywords.length} Approved Scope Key{approvedKeywords.length === 1 ? '' : 's'}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform ${scopeOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {scopeOpen && (
              <div className="mt-2 p-2.5 rounded-lg bg-slate-900 border border-slate-800 space-y-2 text-[10px]">
                <div>
                  <div className="uppercase tracking-wider font-semibold text-emerald-400 mb-1">
                    Approved Keywords
                  </div>
                  <div className="text-slate-200 leading-relaxed">
                    {approvedKeywords.join(' · ') || 'Company Assigned'}
                  </div>
                </div>
                {excludedKeywords.length > 0 && (
                  <div>
                    <div className="uppercase tracking-wider font-semibold text-rose-400 mb-1">
                      Excluded Terms
                    </div>
                    <div className="text-rose-200 leading-relaxed">
                      {excludedKeywords.join(' · ')}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Unified 6-Domain Navigation Links */}
      <nav aria-label="Manufacturer workspace navigation" className="flex-1 p-2.5 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = normalizedNavId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={sidebarCollapsed && !isMobile ? item.label : undefined}
              onClick={() => {
                setActiveView(item.id);
                if (isMobile) setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded-lg text-left transition-colors ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-slate-900 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {(!sidebarCollapsed || isMobile) && (
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">{item.label}</div>
                </div>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Collapse Toggle + User */}
      <div className="p-2.5 border-t border-slate-800/80 space-y-2">
        {!isMobile && (
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="w-full h-8 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white text-[11px] font-medium flex items-center justify-center gap-1.5"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <>
                <ChevronLeft className="w-3.5 h-3.5" />
                Collapse Sidebar
              </>
            )}
          </button>
        )}
        {(!sidebarCollapsed || isMobile) && (
          <div className="px-2 py-1 text-[10px] text-slate-500 truncate">{profile.email}</div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Left Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-all duration-200 border-r border-slate-800 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {sidebarContent(false)}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex bg-slate-950/60 backdrop-blur-[1px]">
          <div className="w-64 h-full shadow-2xl">{sidebarContent(true)}</div>
          <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content + Dockable Right AI Split Panel */}
      <div className="flex-1 flex min-w-0">
        <div className="flex-1 flex flex-col min-w-0">
          {/* Persistent Top Utility Bar */}
          <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-3 sm:px-5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                aria-label="Open menu"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-sm font-bold text-slate-900 truncate leading-tight">
                  {currentNav.label}
                </h1>
                <p className="text-[11px] text-slate-500 truncate hidden sm:block">
                  {currentNav.subtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {syncMeta && (
                <span className="hidden 2xl:inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-800 tabular-nums whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  Synced v{syncMeta.version} · {syncMeta.count} SKUs
                </span>
              )}
              <button
                type="button"
                disabled={exportingBundle}
                onClick={() => void handleExportFullIntelligence()}
                title="Download 10-sheet Executive Intelligence Workbook (.xlsx)"
                className="h-8 px-3 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors"
              >
                {exportingBundle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                )}
                <span className="hidden md:inline">
                  {exportingBundle ? 'Building 10 Sheets...' : 'Export Full Intelligence (.xlsx)'}
                </span>
                <span className="md:hidden">Export .xlsx</span>
              </button>
              <button
                type="button"
                onClick={() => setRefreshSignal((n) => n + 1)}
                title="Refresh catalog, pricing, stock & sales"
                className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setAiOpen((prev) => !prev)}
                className={`h-8 px-3 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  aiOpen
                    ? 'bg-slate-900 text-white hover:bg-slate-800'
                    : 'bg-indigo-700 text-white hover:bg-indigo-800'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{aiOpen ? 'Hide AI Panel' : 'AI Analyst'}</span>
                <span className="sm:hidden">AI</span>
              </button>
              <div className="hidden sm:block shrink-0">
                <PWAInstallButton />
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          </header>

          {/* Workspace Body */}
          <main className="flex-1 p-3 sm:p-5 max-w-[1600px] w-full mx-auto space-y-4">
            <Suspense fallback={<TabSkeleton />}>
              {activeView === 'catalog' ? (
                <MyBrandsCatalogTab
                  profile={profile}
                  refreshSignal={refreshSignal}
                  onSyncMetaChange={handleSyncMetaChange}
                  onNotify={onNotify}
                />
              ) : activeView === 'pricing' ? (
                <PricingComplianceView
                  profile={profile}
                  refreshSignal={refreshSignal}
                  initialFilters={sharedFilters}
                  onFiltersChange={handleFiltersChange}
                  onOpenAiAnalyst={() => setAiOpen(true)}
                  onNotify={onNotify}
                />
              ) : activeView === 'stock' ? (
                <StockMonitorView
                  profile={profile}
                  refreshSignal={refreshSignal}
                  initialFilters={sharedFilters}
                  onFiltersChange={handleFiltersChange}
                  onOpenAiAnalyst={() => setAiOpen(true)}
                  onNotify={onNotify}
                />
              ) : activeView === 'peers' || activeView === 'territories' ? (
                <div className="space-y-4">
                  <div className="bg-white border border-slate-200 rounded-xl p-1.5 inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setActiveView('peers')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors ${
                        activeView === 'peers'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Privacy-Safe Peer Benchmarks
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveView('territories')}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors ${
                        activeView === 'territories'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Saved Pincode Territories
                    </button>
                  </div>

                  {activeView === 'peers' ? (
                    <PeerInsightsView
                      refreshSignal={refreshSignal}
                      initialFilters={sharedFilters}
                      onFiltersChange={handleFiltersChange}
                      onOpenAiAnalyst={() => setAiOpen(true)}
                      onNotify={onNotify}
                    />
                  ) : (
                    <MarketIntelligenceTab
                      profile={profile}
                      mode="territories"
                      refreshSignal={refreshSignal}
                      initialFilters={sharedFilters}
                      externalFilterPatch={externalFilterPatch}
                      onSwitchMode={handleSwitchIntelligenceMode}
                      onOpenDomain={handleOpenDomain}
                      onFiltersChange={handleFiltersChange}
                      onOpenAiAnalyst={() => setAiOpen(true)}
                      onNotify={onNotify}
                    />
                  )}
                </div>
              ) : (
                <MarketIntelligenceTab
                  profile={profile}
                  mode={activeView}
                  refreshSignal={refreshSignal}
                  initialFilters={sharedFilters}
                  externalFilterPatch={externalFilterPatch}
                  onSwitchMode={handleSwitchIntelligenceMode}
                  onOpenDomain={handleOpenDomain}
                  onFiltersChange={handleFiltersChange}
                  onOpenAiAnalyst={() => setAiOpen(true)}
                  onNotify={onNotify}
                />
              )}
            </Suspense>
          </main>
        </div>

        {/* Desktop Dockable 420px Right-Hand Split AI Panel */}
        {aiOpen && (
          <aside className="hidden xl:flex w-[420px] shrink-0 h-screen sticky top-0 border-l border-slate-200 bg-white flex-col">
            <Suspense fallback={<div className="p-4"><TabSkeleton /></div>}>
              <ManufacturerAiAnalyst
                open={aiOpen}
                mode="docked"
                onClose={() => setAiOpen(false)}
                profile={profile}
                filters={sharedFilters}
                onApplySuggestedFilters={handleApplySuggestedFilters}
              />
            </Suspense>
          </aside>
        )}
      </div>

      {/* Tablet / Mobile Drawer Overlay AI Panel */}
      {aiOpen && (
        <div className="xl:hidden">
          <Suspense fallback={null}>
            <ManufacturerAiAnalyst
              open={aiOpen}
              mode="drawer"
              onClose={() => setAiOpen(false)}
              profile={profile}
              filters={sharedFilters}
              onApplySuggestedFilters={handleApplySuggestedFilters}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}
