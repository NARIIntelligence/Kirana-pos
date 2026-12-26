import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { auth, db } from '../../lib/firebase';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import {
  deletePincodeCluster,
  mapPincodeClusterDoc,
  savePincodeCluster,
} from '../../lib/firestoreOps';
import { PincodeCluster, UserProfile } from '../../types/models';
import { formatINR } from '../../utils/format';
import { INDIAN_STATES, normalizePincode, parsePincodeList } from '../../utils/indianGeo';
import { getEffectiveApprovedKeywords } from '../../utils/manufacturerScope';
import { exportSingleSheetXlsx } from '../../utils/manufacturerExcelExport';
import { safeTimestampToMillis } from '../../utils/timestamp';
import {
  type DistrictFilterSelection,
  type IntelligenceDateRange,
  type IntelligenceGeoLevel,
  type MarketIntelligenceResponse,
  type RetailerSkuDrilldownRow,
} from '../../utils/marketIntelligence';
import {
  fetchAllStates,
  fetchDistrictPincodes,
  fetchPincodeDetails,
  fetchStateDistricts,
  formatPincodeLabel,
  isValidIndiaPincode,
  slugifyGeoName,
  type IndiaDistrictItem,
  type IndiaPincodeDetail,
  type IndiaPincodeSummary,
  type IndiaStateItem,
} from '../../utils/pincodeApi';
import type { ActiveIntelligenceFiltersContext } from './ManufacturerAiAnalyst';

export type IntelligenceViewMode = 'overview' | 'intelligence' | 'drilldown' | 'territories';

export interface SuggestedFiltersPatch {
  dateRange?: IntelligenceDateRange;
  states?: string[];
  cities?: string[];
  districts?: DistrictFilterSelection[];
  pincodes?: string[];
  brand?: string;
  category?: string;
  approvedKeyword?: string;
}

interface MarketIntelligenceTabProps {
  profile: UserProfile;
  mode: IntelligenceViewMode;
  refreshSignal?: number;
  initialFilters?: ActiveIntelligenceFiltersContext;
  externalFilterPatch?: { version: number; patch: SuggestedFiltersPatch } | null;
  onSwitchMode: (mode: IntelligenceViewMode) => void;
  onOpenDomain?: (domain: 'pricing' | 'stock' | 'catalog' | 'peers') => void;
  onFiltersChange: (filters: ActiveIntelligenceFiltersContext) => void;
  onOpenAiAnalyst: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

const DATE_PRESETS: { id: IntelligenceDateRange; label: string }[] = [
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'custom', label: 'Custom' },
];

type DrillTab = 'geography' | 'retailers' | 'whitespace' | 'skus';

interface DrawerTarget {
  kind: 'retailer' | 'pincode';
  title: string;
  subtitle: string;
  retailerUid?: string;
  pincode?: string;
  state?: string;
  city?: string;
}

function fmtPct(v: number | null | undefined, suffix = '%'): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(1)}${suffix}`;
}

function fmtGrowth(v: number | null | undefined): { text: string; cls: string } {
  if (v === null || v === undefined || !Number.isFinite(v)) {
    return { text: 'New / no prior base', cls: 'text-slate-400' };
  }
  if (v > 0) return { text: `+${v.toFixed(1)}% vs prior`, cls: 'text-emerald-700' };
  if (v < 0) return { text: `${v.toFixed(1)}% vs prior`, cls: 'text-rose-700' };
  return { text: '0.0% vs prior', cls: 'text-slate-500' };
}

function fmtSafeDate(value: unknown): string {
  const ms = safeTimestampToMillis(value);
  if (!ms) return '—';
  return new Date(ms).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function SortIcon({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  if (!active) return <ArrowUpDown className="w-3 h-3 text-slate-400" />;
  return dir === 'asc' ? (
    <ArrowUp className="w-3 h-3 text-indigo-700" />
  ) : (
    <ArrowDown className="w-3 h-3 text-indigo-700" />
  );
}

export function MarketIntelligenceTab({
  profile,
  mode,
  refreshSignal = 0,
  initialFilters,
  externalFilterPatch,
  onSwitchMode,
  onOpenDomain,
  onFiltersChange,
  onOpenAiAnalyst,
  onNotify,
}: MarketIntelligenceTabProps) {
  const [dateRange, setDateRange] = useState<IntelligenceDateRange>(
    initialFilters?.dateRange || '30d',
  );
  const [startDate, setStartDate] = useState(initialFilters?.startDate || '');
  const [endDate, setEndDate] = useState(initialFilters?.endDate || '');
  const [selectedStates, setSelectedStates] = useState<string[]>(initialFilters?.states || []);
  const [selectedCities, setSelectedCities] = useState<string[]>(initialFilters?.cities || []);
  const [selectedDistricts, setSelectedDistricts] = useState<DistrictFilterSelection[]>(
    initialFilters?.districts || [],
  );
  const [pincodeDraft, setPincodeDraft] = useState('');
  const [selectedPincodes, setSelectedPincodes] = useState<string[]>(
    initialFilters?.pincodes || [],
  );
  const [brandFilter, setBrandFilter] = useState(initialFilters?.brand || '');
  const [categoryFilter, setCategoryFilter] = useState(initialFilters?.category || '');
  const [approvedKeywordFilter, setApprovedKeywordFilter] = useState(
    initialFilters?.approvedKeyword || '',
  );

  // India Pincode API state (cascading State -> District -> Pincode/Locality)
  const [apiStates, setApiStates] = useState<IndiaStateItem[]>([]);
  const [apiDistricts, setApiDistricts] = useState<IndiaDistrictItem[]>([]);
  const [loadingDistricts, setLoadingDistricts] = useState(false);
  const [districtPincodes, setDistrictPincodes] = useState<IndiaPincodeSummary[]>([]);
  const [loadingDistrictPins, setLoadingDistrictPins] = useState(false);
  const [pinPickerOpen, setPinPickerOpen] = useState(false);
  const [pinPickerQuery, setPinPickerQuery] = useState('');
  const [pincodeMetaMap, setPincodeMetaMap] = useState<
    Record<string, { locality: string; district: string; state: string }>
  >({});

  // District coverage UI state
  const [uncoveredOpen, setUncoveredOpen] = useState(false);
  const [uncoveredQuery, setUncoveredQuery] = useState('');

  // Saved Territories builder state
  const [clusters, setClusters] = useState<PincodeCluster[]>([]);
  const [clusterName, setClusterName] = useState('');
  const [territoryPincodes, setTerritoryPincodes] = useState<string[]>([]);
  const [territoryManualPin, setTerritoryManualPin] = useState('');
  const [territoryPinVerify, setTerritoryPinVerify] = useState<{
    status: 'idle' | 'loading' | 'valid' | 'invalid';
    detail?: IndiaPincodeDetail | null;
    message?: string;
  }>({ status: 'idle' });
  const [territoryStateSlug, setTerritoryStateSlug] = useState('');
  const [territoryDistrictSlug, setTerritoryDistrictSlug] = useState('');
  const [territoryDistrictList, setTerritoryDistrictList] = useState<IndiaDistrictItem[]>([]);
  const [territoryDistrictPins, setTerritoryDistrictPins] = useState<IndiaPincodeSummary[]>([]);
  const [territoryPinSearch, setTerritoryPinSearch] = useState('');
  const [territoryLoadingDists, setTerritoryLoadingDists] = useState(false);
  const [territoryLoadingPins, setTerritoryLoadingPins] = useState(false);
  const [savingCluster, setSavingCluster] = useState(false);

  const [data, setData] = useState<MarketIntelligenceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [drillTab, setDrillTab] = useState<DrillTab>('retailers');
  const [geoLevelView, setGeoLevelView] = useState<'states' | 'cities' | 'pincodes'>('states');

  // Table sort state
  const [retSort, setRetSort] = useState<{ key: 'revenue' | 'units' | 'skus' | 'price'; dir: 'asc' | 'desc' }>({
    key: 'revenue',
    dir: 'desc',
  });
  const [skuSort, setSkuSort] = useState<{ key: 'revenue' | 'units' | 'stores' | 'price'; dir: 'asc' | 'desc' }>({
    key: 'revenue',
    dir: 'desc',
  });
  const [geoSort, setGeoSort] = useState<{ key: 'revenue' | 'units' | 'stores' | 'velocity'; dir: 'asc' | 'desc' }>({
    key: 'revenue',
    dir: 'desc',
  });

  // Right-hand Detail Drilldown Drawer state
  const [drawerTarget, setDrawerTarget] = useState<DrawerTarget | null>(null);
  const [drawerRows, setDrawerRows] = useState<RetailerSkuDrilldownRow[]>([]);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerError, setDrawerError] = useState('');
  const [drawerWindow, setDrawerWindow] = useState('');

  const assignedBrands = useMemo(() => profile.assignedBrands || [], [profile.assignedBrands]);
  const keywordOptions = useMemo(
    () =>
      data?.scope.approvedKeywords && data.scope.approvedKeywords.length > 0
        ? data.scope.approvedKeywords
        : getEffectiveApprovedKeywords(profile),
    [data?.scope.approvedKeywords, profile],
  );

  const getAuthToken = useCallback(async (): Promise<string | null> => {
    try {
      return (await auth.currentUser?.getIdToken()) || null;
    } catch {
      return null;
    }
  }, []);

  const mergePincodeMeta = useCallback(
    (
      entries: Array<{
        pincode: string;
        locality?: string;
        primaryLocality?: string;
        district?: string;
        state?: string;
      }>,
    ) => {
      if (entries.length === 0) return;
      setPincodeMetaMap((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const e of entries) {
          const pin = normalizePincode(e.pincode);
          if (!pin) continue;
          const loc = (e.primaryLocality || e.locality || '').trim();
          const dist = (e.district || '').trim();
          const st = (e.state || '').trim();
          const existing = next[pin];
          if (!existing || (loc && !existing.locality) || (dist && !existing.district)) {
            next[pin] = {
              locality: loc || existing?.locality || '',
              district: dist || existing?.district || '',
              state: st || existing?.state || '',
            };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    [],
  );

  // Load India States list (cached 24h in localStorage)
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const token = await getAuthToken();
      const states = await fetchAllStates(token);
      if (!cancelled && states.length > 0) {
        setApiStates(states);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getAuthToken]);

  // Load Districts when active State filter changes
  const activeStateName = selectedStates[0] || '';
  const activeStateSlug = useMemo(() => {
    if (!activeStateName) return '';
    const match = apiStates.find((s) => s.name.toLowerCase() === activeStateName.toLowerCase());
    return match ? match.slug : slugifyGeoName(activeStateName);
  }, [activeStateName, apiStates]);

  useEffect(() => {
    if (!activeStateSlug) {
      setApiDistricts([]);
      return;
    }
    let cancelled = false;
    setLoadingDistricts(true);
    void (async () => {
      const token = await getAuthToken();
      const list = await fetchStateDistricts(activeStateSlug, token);
      if (!cancelled) {
        setApiDistricts(list);
        setLoadingDistricts(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeStateSlug, getAuthToken]);

  // Load official pincodes whenever selectedDistricts changes
  useEffect(() => {
    if (selectedDistricts.length === 0) {
      setDistrictPincodes([]);
      return;
    }
    let cancelled = false;
    setLoadingDistrictPins(true);
    void (async () => {
      const token = await getAuthToken();
      const results = await Promise.all(
        selectedDistricts.map((d) => fetchDistrictPincodes(d.stateSlug, d.districtSlug, token)),
      );
      if (cancelled) return;
      const seen = new Set<string>();
      const combined: IndiaPincodeSummary[] = [];
      for (const batch of results) {
        for (const row of batch) {
          if (seen.has(row.pincode)) continue;
          seen.add(row.pincode);
          combined.push(row);
        }
      }
      combined.sort((a, b) => a.pincode.localeCompare(b.pincode));
      setDistrictPincodes(combined);
      mergePincodeMeta(combined);
      setLoadingDistrictPins(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [getAuthToken, mergePincodeMeta, selectedDistricts]);

  // Territory builder: load districts for chosen State
  useEffect(() => {
    if (!territoryStateSlug) {
      setTerritoryDistrictList([]);
      setTerritoryDistrictSlug('');
      setTerritoryDistrictPins([]);
      return;
    }
    let cancelled = false;
    setTerritoryLoadingDists(true);
    void (async () => {
      const token = await getAuthToken();
      const list = await fetchStateDistricts(territoryStateSlug, token);
      if (!cancelled) {
        setTerritoryDistrictList(list);
        setTerritoryDistrictSlug('');
        setTerritoryDistrictPins([]);
        setTerritoryLoadingDists(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getAuthToken, territoryStateSlug]);

  // Territory builder: load official pincodes for chosen District
  useEffect(() => {
    if (!territoryStateSlug || !territoryDistrictSlug) {
      setTerritoryDistrictPins([]);
      return;
    }
    let cancelled = false;
    setTerritoryLoadingPins(true);
    void (async () => {
      const token = await getAuthToken();
      const pins = await fetchDistrictPincodes(territoryStateSlug, territoryDistrictSlug, token);
      if (!cancelled) {
        setTerritoryDistrictPins(pins);
        mergePincodeMeta(pins);
        setTerritoryLoadingPins(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getAuthToken, mergePincodeMeta, territoryDistrictSlug, territoryStateSlug]);

  // Territory builder: live verification pill for manual 6-digit pincode entry
  useEffect(() => {
    const clean = normalizePincode(territoryManualPin);
    if (!clean) {
      setTerritoryPinVerify({ status: 'idle' });
      return;
    }
    if (clean.length < 6) {
      setTerritoryPinVerify({ status: 'idle' });
      return;
    }
    if (!isValidIndiaPincode(clean)) {
      setTerritoryPinVerify({ status: 'invalid', message: 'Enter a valid 6-digit Indian pincode.' });
      return;
    }
    let cancelled = false;
    setTerritoryPinVerify({ status: 'loading' });
    const timer = globalThis.setTimeout(() => {
      void (async () => {
        const token = await getAuthToken();
        const detail = await fetchPincodeDetails(clean, token);
        if (cancelled) return;
        if (detail && (detail.primaryLocality || detail.district || detail.state)) {
          mergePincodeMeta([detail]);
          setTerritoryPinVerify({ status: 'valid', detail });
        } else {
          setTerritoryPinVerify({
            status: 'invalid',
            message: 'Pincode not found in official postal directory.',
          });
        }
      })();
    }, 220);
    return () => {
      cancelled = true;
      globalThis.clearTimeout(timer);
    };
  }, [getAuthToken, mergePincodeMeta, territoryManualPin]);

  // Apply suggested filters coming from the AI Analyst "Apply Scope to Dashboard" button
  useEffect(() => {
    if (!externalFilterPatch) return;
    const { patch } = externalFilterPatch;
    if (patch.dateRange) setDateRange(patch.dateRange);
    if (Array.isArray(patch.states)) setSelectedStates(patch.states);
    if (Array.isArray(patch.cities)) setSelectedCities(patch.cities);
    if (Array.isArray(patch.districts)) setSelectedDistricts(patch.districts);
    if (Array.isArray(patch.pincodes)) setSelectedPincodes(patch.pincodes);
    if (typeof patch.brand === 'string') setBrandFilter(patch.brand);
    if (typeof patch.category === 'string') setCategoryFilter(patch.category);
    if (typeof patch.approvedKeyword === 'string') setApprovedKeywordFilter(patch.approvedKeyword);
  }, [externalFilterPatch]);

  const geoLevel: IntelligenceGeoLevel = useMemo(() => {
    if (selectedPincodes.length === 1) return 'pincode';
    if (selectedPincodes.length > 1) return 'pincode_cluster';
    if (selectedDistricts.length > 0 || selectedCities.length > 0) return 'city';
    if (selectedStates.length > 0) return 'state';
    return 'all';
  }, [selectedPincodes, selectedDistricts, selectedCities, selectedStates]);

  // Synchronize parent AI Analyst context
  useEffect(() => {
    onFiltersChange({
      dateRange,
      startDate: dateRange === 'custom' ? startDate : undefined,
      endDate: dateRange === 'custom' ? endDate : undefined,
      geoLevel,
      states: selectedStates,
      cities: selectedCities,
      districts: selectedDistricts,
      pincodes: selectedPincodes,
      brand: brandFilter || undefined,
      category: categoryFilter || undefined,
      approvedKeyword: approvedKeywordFilter || undefined,
    });
  }, [
    approvedKeywordFilter,
    brandFilter,
    categoryFilter,
    dateRange,
    endDate,
    geoLevel,
    onFiltersChange,
    selectedCities,
    selectedDistricts,
    selectedPincodes,
    selectedStates,
    startDate,
  ]);

  // Saved pincode clusters (`users/{uid}/pincode_clusters`)
  useEffect(() => {
    const q = query(collection(db, 'users', profile.uid, 'pincode_clusters'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => mapPincodeClusterDoc(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => a.name.localeCompare(b.name));
        setClusters(list);
      },
      () => setClusters([]),
    );
    return unsub;
  }, [profile.uid]);

  const fetchIntelligence = useCallback(
    async (forceRefresh = false) => {
      if (dateRange === 'custom' && (!startDate || !endDate)) return;
      setLoading(true);
      setErrorMsg('');
      try {
        const user = auth.currentUser;
        if (!user) throw new Error('Session expired. Please sign in again.');
        const token = await user.getIdToken();

        const resp = await fetch('/api/manufacturer/intelligence/query', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            dateRange,
            startDate: dateRange === 'custom' ? startDate : undefined,
            endDate: dateRange === 'custom' ? endDate : undefined,
            geoLevel,
            states: selectedStates,
            cities: selectedCities,
            districts: selectedDistricts,
            pincodes: selectedPincodes,
            brand: brandFilter || undefined,
            category: categoryFilter || undefined,
            approvedKeyword: approvedKeywordFilter || undefined,
            forceRefresh,
          }),
        });

        const payload = (await resp.json().catch(() => ({}))) as MarketIntelligenceResponse & {
          error?: string;
        };
        if (!resp.ok) {
          throw new Error(payload.error || `Failed to load analytics (${resp.status}).`);
        }
        setData(payload);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch market intelligence.');
      } finally {
        setLoading(false);
      }
    },
    [
      approvedKeywordFilter,
      brandFilter,
      categoryFilter,
      dateRange,
      endDate,
      geoLevel,
      selectedCities,
      selectedDistricts,
      selectedPincodes,
      selectedStates,
      startDate,
    ],
  );

  useEffect(() => {
    void fetchIntelligence(refreshSignal > 0);
  }, [fetchIntelligence, refreshSignal]);

  const openSkuDrilldown = async (target: DrawerTarget) => {
    setDrawerTarget(target);
    setDrawerRows([]);
    setDrawerError('');
    setDrawerLoading(true);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Session expired. Please sign in again.');
      const token = await user.getIdToken();

      const resp = await fetch('/api/manufacturer/intelligence/drilldown', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          dateRange,
          startDate: dateRange === 'custom' ? startDate : undefined,
          endDate: dateRange === 'custom' ? endDate : undefined,
          retailerUid: target.retailerUid,
          pincode: target.pincode,
          state: target.state,
          city: target.city,
        }),
      });

      const payload = (await resp.json().catch(() => ({}))) as {
        rows?: RetailerSkuDrilldownRow[];
        startDate?: string;
        endDate?: string;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(payload.error || `Drilldown failed (${resp.status}).`);
      }
      setDrawerRows(Array.isArray(payload.rows) ? payload.rows : []);
      if (payload.startDate && payload.endDate) {
        setDrawerWindow(`${payload.startDate} to ${payload.endDate}`);
      }
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : 'Unable to load SKU breakdown.');
    } finally {
      setDrawerLoading(false);
    }
  };

  const activeStateSet = useMemo(
    () => new Set((data?.availableGeo.states || []).map((s) => s.toLowerCase())),
    [data?.availableGeo.states],
  );

  const stateOptions = useMemo(() => {
    const names = new Set<string>([
      ...(apiStates.length > 0 ? apiStates.map((s) => s.name) : INDIAN_STATES),
      ...(data?.availableGeo.states || []),
    ]);
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [apiStates, data?.availableGeo.states]);

  const pinDisplayLabel = useCallback(
    (pin: string, locality?: string, district?: string, includeDistrict = false): string => {
      const clean = normalizePincode(pin);
      const meta = pincodeMetaMap[clean];
      return formatPincodeLabel(
        {
          pincode: clean,
          locality: locality || meta?.locality,
          district: district || meta?.district,
        },
        includeDistrict,
      );
    },
    [pincodeMetaMap],
  );

  const filteredDistrictPincodes = useMemo(() => {
    const q = pinPickerQuery.trim().toLowerCase();
    if (!q) return districtPincodes;
    return districtPincodes.filter(
      (p) =>
        p.pincode.includes(q) ||
        p.locality.toLowerCase().includes(q) ||
        p.district.toLowerCase().includes(q),
    );
  }, [districtPincodes, pinPickerQuery]);

  const filteredTerritoryDistrictPins = useMemo(() => {
    const q = territoryPinSearch.trim().toLowerCase();
    if (!q) return territoryDistrictPins;
    return territoryDistrictPins.filter(
      (p) =>
        p.pincode.includes(q) ||
        p.locality.toLowerCase().includes(q) ||
        p.offices.some((o) => o.toLowerCase().includes(q)),
    );
  }, [territoryDistrictPins, territoryPinSearch]);

  const filteredUncovered = useMemo(() => {
    const rows = data?.districtCoverage?.uncoveredPincodes || [];
    const q = uncoveredQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.pincode.includes(q) ||
        r.locality.toLowerCase().includes(q) ||
        r.district.toLowerCase().includes(q),
    );
  }, [data?.districtCoverage?.uncoveredPincodes, uncoveredQuery]);

  const handleAddPincodes = () => {
    const parsed = parsePincodeList(pincodeDraft);
    if (parsed.length === 0) {
      onNotify('error', 'Enter one or more valid 6-digit Indian pincodes.');
      return;
    }
    setSelectedPincodes((prev) => Array.from(new Set([...prev, ...parsed])));
    setPincodeDraft('');
    // Resolve locality names in background for crisp chips
    void (async () => {
      const token = await getAuthToken();
      const details = await Promise.all(
        parsed.slice(0, 12).map((p) => fetchPincodeDetails(p, token)),
      );
      mergePincodeMeta(details.filter((d): d is IndiaPincodeDetail => Boolean(d)));
    })();
  };

  const handleToggleDistrict = (dist: IndiaDistrictItem) => {
    setSelectedDistricts((prev) => {
      const exists = prev.some(
        (d) => d.stateSlug === dist.stateSlug && d.districtSlug === dist.slug,
      );
      if (exists) {
        return prev.filter(
          (d) => !(d.stateSlug === dist.stateSlug && d.districtSlug === dist.slug),
        );
      }
      return [...prev, { stateSlug: dist.stateSlug, districtSlug: dist.slug, name: dist.name }];
    });
    setSelectedCities([]);
  };

  const handleLoadAllDistrictPincodes = () => {
    if (districtPincodes.length === 0) return;
    const allPins = districtPincodes.map((p) => p.pincode);
    setSelectedPincodes(allPins);
    onNotify('info', `Loaded ${allPins.length} official pincodes from selected district(s).`);
  };

  const handleSaveCluster = async (nameInput: string, pins: string[]) => {
    if (!nameInput.trim()) {
      onNotify('error', 'Enter a name for this pincode cluster.');
      return;
    }
    if (pins.length === 0) {
      onNotify('error', 'Add at least one 6-digit pincode first.');
      return;
    }
    setSavingCluster(true);
    try {
      await savePincodeCluster(profile.uid, { name: nameInput.trim(), pincodes: pins });
      setClusterName('');
      setTerritoryPincodes([]);
      setTerritoryManualPin('');
      onNotify('success', `Territory "${nameInput.trim()}" saved (${pins.length} pincodes).`);
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingCluster(false);
    }
  };

  const handleSaveActiveDistrictAsCluster = async () => {
    if (districtPincodes.length === 0) return;
    const label = selectedDistricts.map((d) => d.name).join(' + ') || 'District Cluster';
    await handleSaveCluster(
      label,
      districtPincodes.map((p) => p.pincode),
    );
  };

  const handleDeleteCluster = async (clusterId: string) => {
    try {
      await deletePincodeCluster(profile.uid, clusterId);
      onNotify('info', 'Territory removed.');
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    }
  };

  const handleExportXlsx = () => {
    if (!data) return;
    exportSingleSheetXlsx(
      'Sales_By_Retailer',
      [
        'Retailer Name',
        'Store Category',
        'Locality',
        'District / City',
        'State',
        'Pincode',
        'Own SKUs Carried',
        'Units Sold',
        'Own Revenue (INR)',
        'Avg Price vs MRP (%)',
        'Below MRP Flag',
        'Last Sale Date',
        'Top Own Brand',
      ],
      data.retailerBreakdown.map((r) => [
        r.shopName,
        r.shopCategory || 'Kirana / General',
        r.locality || '',
        r.district || r.city || '',
        r.state || '',
        r.pincode || '',
        r.ownSkusCarried,
        r.ownUnitsSold,
        r.ownRevenue,
        r.avgPriceVsMrpPct,
        r.belowMrpFlag ? 'Yes' : 'No',
        r.lastSaleDate || '',
        r.topOwnBrand || '',
      ]),
      `market_intelligence_${data.scope.startDate}_${data.scope.endDate}.xlsx`,
    );
    onNotify('success', 'Exported Sales Intelligence workbook (.xlsx).');
  };

  const handleExportUncoveredXlsx = () => {
    const rows = data?.districtCoverage?.uncoveredPincodes || [];
    if (rows.length === 0) return;
    exportSingleSheetXlsx(
      'Uncovered_Pincodes',
      ['Pincode', 'Locality / Post Office', 'District', 'State', 'Category Activity'],
      rows.map((r) => [
        r.pincode,
        r.locality,
        r.district,
        r.state,
        r.hasCategoryStores ? 'Active Category Demand' : 'Untapped Area',
      ]),
      `uncovered_pincodes_${data?.scope.startDate || 'export'}.xlsx`,
    );
    onNotify('success', 'Exported Uncovered District Pincodes (.xlsx).');
  };

  const shareChartData = useMemo(() => {
    if (!data) return [];
    return data.categoryBenchmarks
      .filter((c) => c.benchmarkAvailable)
      .slice(0, 8)
      .map((c) => ({
        category: c.category || 'Uncategorized',
        ownShare: Number((c.ownValueSharePct ?? 0).toFixed(1)),
        restOfMarket: Number((c.restOfMarketSharePct ?? 0).toFixed(1)),
      }));
  }, [data]);

  const sortedGeoRows = useMemo(() => {
    if (!data) return [];
    const list = [...(data.geoBreakdown[geoLevelView] || [])];
    const m = geoSort.dir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (geoSort.key === 'units') return (a.ownUnits - b.ownUnits) * m;
      if (geoSort.key === 'stores') return (a.activeRetailers - b.activeRetailers) * m;
      if (geoSort.key === 'velocity') return (a.velocityPerStore - b.velocityPerStore) * m;
      return (a.ownRevenue - b.ownRevenue) * m;
    });
    return list;
  }, [data, geoLevelView, geoSort]);

  const maxGeoRev = useMemo(
    () => Math.max(1, ...sortedGeoRows.map((r) => r.ownRevenue)),
    [sortedGeoRows],
  );

  const sortedRetailers = useMemo(() => {
    if (!data) return [];
    const list = [...data.retailerBreakdown];
    const m = retSort.dir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (retSort.key === 'units') return (a.ownUnitsSold - b.ownUnitsSold) * m;
      if (retSort.key === 'skus') return (a.ownSkusCarried - b.ownSkusCarried) * m;
      if (retSort.key === 'price') return (a.avgPriceVsMrpPct - b.avgPriceVsMrpPct) * m;
      return (a.ownRevenue - b.ownRevenue) * m;
    });
    return list;
  }, [data, retSort]);

  const maxRetRev = useMemo(
    () => Math.max(1, ...sortedRetailers.map((r) => r.ownRevenue)),
    [sortedRetailers],
  );

  const sortedSkus = useMemo(() => {
    if (!data) return [];
    const list = [...data.skuLeaderboard];
    const m = skuSort.dir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (skuSort.key === 'units') return (a.units - b.units) * m;
      if (skuSort.key === 'stores') return (a.storeReach - b.storeReach) * m;
      if (skuSort.key === 'price') return (a.priceRealizationPct - b.priceRealizationPct) * m;
      return (a.revenue - b.revenue) * m;
    });
    return list;
  }, [data, skuSort]);

  const maxSkuRev = useMemo(
    () => Math.max(1, ...sortedSkus.map((s) => s.revenue)),
    [sortedSkus],
  );

  const summary = data?.summary;
  const revGrowth = fmtGrowth(summary?.ownRevenueGrowthPct);
  const unitGrowth = fmtGrowth(summary?.ownUnitsGrowthPct);

  // Dedicated Saved Territories View
  if (mode === 'territories') {
    const territoryStates =
      apiStates.length > 0
        ? apiStates
        : INDIAN_STATES.map((name) => ({ name, slug: slugifyGeoName(name) }));

    const addManualTerritoryPin = () => {
      const parsed = parsePincodeList(territoryManualPin);
      if (parsed.length === 0) {
        onNotify('error', 'Enter a valid 6-digit Indian pincode.');
        return;
      }
      setTerritoryPincodes((prev) => Array.from(new Set([...prev, ...parsed])));
      setTerritoryManualPin('');
      setTerritoryPinVerify({ status: 'idle' });
    };

    const toggleTerritoryPin = (pin: string) => {
      setTerritoryPincodes((prev) =>
        prev.includes(pin) ? prev.filter((p) => p !== pin) : [...prev, pin],
      );
    };

    const selectAllVisibleDistrictPins = () => {
      const visiblePins = filteredTerritoryDistrictPins.map((p) => p.pincode);
      setTerritoryPincodes((prev) => Array.from(new Set([...prev, ...visiblePins])));
    };

    const clearVisibleDistrictPins = () => {
      const visibleSet = new Set(filteredTerritoryDistrictPins.map((p) => p.pincode));
      setTerritoryPincodes((prev) => prev.filter((p) => !visibleSet.has(p)));
    };

    return (
      <div className="space-y-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Create Saved Territory</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Pick pincodes directly from any official Indian State &amp; District or enter
                6-digit pincodes with live postal verification.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-md tabular-nums">
                {territoryPincodes.length} selected
              </span>
              <button
                type="button"
                disabled={savingCluster || !clusterName.trim() || territoryPincodes.length === 0}
                onClick={() => void handleSaveCluster(clusterName, territoryPincodes)}
                className="h-9 px-4 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <BookmarkPlus className="w-4 h-4" />
                Save Territory
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <input
              type="text"
              value={clusterName}
              onChange={(e) => setClusterName(e.target.value)}
              placeholder="Territory name (e.g. Lucknow East & Gomti Nagar)"
              className="lg:col-span-5 h-9 px-3 text-xs border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
            />
            <div className="lg:col-span-7 flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={territoryManualPin}
                  onChange={(e) => setTerritoryManualPin(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addManualTerritoryPin();
                    }
                  }}
                  placeholder="Add 6-digit pincode (or paste comma-separated)"
                  className="flex-1 h-9 px-3 text-xs font-mono border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                />
                <button
                  type="button"
                  onClick={addManualTerritoryPin}
                  className="h-9 px-3.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg shrink-0"
                >
                  Add Pincode
                </button>
              </div>
              {territoryPinVerify.status === 'loading' && (
                <div className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                  <Loader2 className="w-3 h-3 animate-spin" /> Verifying postal locality...
                </div>
              )}
              {territoryPinVerify.status === 'valid' && territoryPinVerify.detail && (
                <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md w-fit">
                  <Check className="w-3 h-3 text-emerald-700" />
                  {[
                    territoryPinVerify.detail.primaryLocality,
                    territoryPinVerify.detail.district,
                    territoryPinVerify.detail.state,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </div>
              )}
              {territoryPinVerify.status === 'invalid' && territoryPinVerify.message && (
                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md w-fit">
                  {territoryPinVerify.message}
                </div>
              )}
            </div>
          </div>

          {/* Add by State -> District checkbox picker */}
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
              Add by State &rarr; District
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <select
                value={territoryStateSlug}
                onChange={(e) => setTerritoryStateSlug(e.target.value)}
                aria-label="Select state for territory"
                className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
              >
                <option value="">Choose Indian State / UT</option>
                {territoryStates.map((st) => (
                  <option key={st.slug} value={st.slug}>
                    {st.name}
                  </option>
                ))}
              </select>

              <select
                value={territoryDistrictSlug}
                onChange={(e) => setTerritoryDistrictSlug(e.target.value)}
                disabled={!territoryStateSlug || territoryLoadingDists}
                aria-label="Select district for territory"
                className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-700 disabled:bg-slate-100"
              >
                <option value="">
                  {territoryLoadingDists ? 'Loading districts...' : 'Choose District'}
                </option>
                {territoryDistrictList.map((d) => (
                  <option key={d.slug} value={d.slug}>
                    {d.name}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={territoryPinSearch}
                  onChange={(e) => setTerritoryPinSearch(e.target.value)}
                  disabled={territoryDistrictPins.length === 0}
                  placeholder="Filter locality or pincode..."
                  className="w-full h-9 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-700 disabled:bg-slate-100"
                />
              </div>
            </div>

            {territoryLoadingPins ? (
              <div className="py-6 text-center text-xs text-slate-500 inline-flex w-full items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-700" />
                Fetching official India Post pincodes...
              </div>
            ) : territoryDistrictPins.length > 0 ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-slate-600">
                    Showing {filteredTerritoryDistrictPins.length} of {territoryDistrictPins.length}{' '}
                    official pincodes
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={selectAllVisibleDistrictPins}
                      className="font-semibold text-indigo-700 hover:underline"
                    >
                      Select All
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={clearVisibleDistrictPins}
                      className="font-semibold text-slate-600 hover:text-rose-700"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-60 overflow-y-auto pr-1">
                  {filteredTerritoryDistrictPins.map((p) => {
                    const checked = territoryPincodes.includes(p.pincode);
                    return (
                      <label
                        key={p.pincode}
                        className={`flex items-start gap-2 px-2.5 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'bg-indigo-50 border-indigo-300 text-indigo-950'
                            : 'bg-white border-slate-200 hover:border-slate-300 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleTerritoryPin(p.pincode)}
                          className="mt-0.5 accent-indigo-700"
                        />
                        <div className="min-w-0 leading-tight">
                          <div className="font-mono font-semibold text-[11px]">{p.pincode}</div>
                          <div className="text-[11px] text-slate-500 truncate">{p.locality}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          {/* Selected draft pincodes preview */}
          {territoryPincodes.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-700">
                  Draft Cluster ({territoryPincodes.length} pincodes)
                </span>
                <button
                  type="button"
                  onClick={() => setTerritoryPincodes([])}
                  className="text-slate-500 hover:text-rose-700 underline"
                >
                  Clear all
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {territoryPincodes.map((pin) => (
                  <span
                    key={pin}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono bg-indigo-50 text-indigo-900 border border-indigo-200 rounded"
                  >
                    {pinDisplayLabel(pin)}
                    <button
                      type="button"
                      onClick={() => toggleTerritoryPin(pin)}
                      className="text-indigo-500 hover:text-indigo-950"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {clusters.length === 0 ? (
            <div className="md:col-span-2 xl:col-span-3 bg-white border border-dashed border-slate-300 rounded-xl py-16 text-center px-6">
              <MapPin className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="mt-2 text-sm font-semibold text-slate-800">No saved territories yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Save a pincode cluster above to jump straight into territory analytics anytime.
              </p>
            </div>
          ) : (
            clusters.map((cl) => (
              <div
                key={cl.id}
                className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-4 hover:border-indigo-300 transition-colors"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold text-sm text-slate-900">{cl.name}</div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCluster(cl.id)}
                      aria-label={`Delete territory ${cl.name}`}
                      className="p-1 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="mt-1 text-[11px] font-semibold text-slate-500 tabular-nums">
                    {cl.pincodes.length} pincode{cl.pincodes.length === 1 ? '' : 's'}
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {cl.pincodes.slice(0, 12).map((pin) => (
                      <span
                        key={pin}
                        className="px-2 py-0.5 text-[11px] font-mono bg-slate-100 text-slate-700 border border-slate-200 rounded"
                      >
                        {pinDisplayLabel(pin)}
                      </span>
                    ))}
                    {cl.pincodes.length > 12 && (
                      <span className="px-2 py-0.5 text-[11px] text-slate-500">
                        +{cl.pincodes.length - 12} more
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPincodes(cl.pincodes);
                    setSelectedDistricts([]);
                    setSelectedStates([]);
                    setSelectedCities([]);
                    onSwitchMode('intelligence');
                  }}
                  className="h-9 w-full text-xs font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg inline-flex items-center justify-center gap-1"
                >
                  Analyze Territory
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  const showOverviewKpis = mode === 'overview' || mode === 'intelligence';
  const showCharts = mode === 'overview' || mode === 'intelligence';
  const showDrilldownTable = mode === 'intelligence' || mode === 'drilldown';

  return (
    <div className="space-y-4">
      {/* Sticky Filter Ribbon */}
      <div className="sticky top-14 z-20 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl p-3.5 shadow-xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {DATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setDateRange(p.id)}
                className={`h-7 px-2.5 text-[11px] font-semibold rounded-md border transition-colors whitespace-nowrap ${
                  dateRange === p.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            ))}
            {dateRange === 'custom' && (
              <div className="flex items-center gap-1.5 ml-1">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-7 px-2 text-[11px] border border-slate-300 rounded-md"
                />
                <span className="text-[11px] text-slate-400">to</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-7 px-2 text-[11px] border border-slate-300 rounded-md"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void fetchIntelligence()}
              disabled={loading}
              className="h-7 px-2.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleExportXlsx}
              disabled={!data}
              className="h-7 px-2.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1 disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-3 h-3" />
              Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={onOpenAiAnalyst}
              className="h-7 px-2.5 text-[11px] font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md inline-flex items-center gap-1"
            >
              <Sparkles className="w-3 h-3" />
              Ask AI
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-2 border-t border-slate-100">
          <select
            value={selectedStates[0] || ''}
            onChange={(e) => {
              setSelectedStates(e.target.value ? [e.target.value] : []);
              setSelectedDistricts([]);
              setSelectedCities([]);
              setSelectedPincodes([]);
              setPinPickerOpen(false);
            }}
            aria-label="Filter by state"
            className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
          >
            <option value="">All India States</option>
            {stateOptions.map((st) => (
              <option key={st} value={st}>
                {activeStateSet.has(st.toLowerCase()) ? `● ${st}` : st}
              </option>
            ))}
          </select>

          <select
            value={selectedDistricts[0]?.districtSlug || ''}
            onChange={(e) => {
              const slug = e.target.value;
              if (!slug) {
                setSelectedDistricts([]);
                setPinPickerOpen(false);
                return;
              }
              const found = apiDistricts.find((d) => d.slug === slug);
              if (found) {
                setSelectedDistricts([
                  { stateSlug: found.stateSlug, districtSlug: found.slug, name: found.name },
                ]);
                setSelectedCities([]);
              }
            }}
            disabled={!activeStateSlug || loadingDistricts}
            aria-label="Filter by district"
            className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-700 disabled:bg-slate-100 disabled:text-slate-400"
          >
            <option value="">
              {!activeStateSlug
                ? 'Select State first'
                : loadingDistricts
                  ? 'Loading districts...'
                  : 'All Districts'}
            </option>
            {apiDistricts.map((d) => (
              <option key={d.slug} value={d.slug}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            value={approvedKeywordFilter}
            onChange={(e) => setApprovedKeywordFilter(e.target.value)}
            aria-label="Filter by approved keyword"
            className="h-8 px-2 text-xs bg-emerald-50/60 border border-emerald-300 text-emerald-950 font-medium rounded-lg outline-none focus:border-emerald-700"
          >
            <option value="">All Approved Keywords</option>
            {keywordOptions.map((kw) => (
              <option key={kw} value={kw}>
                Keyword: {kw}
              </option>
            ))}
          </select>

          <select
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
            aria-label="Filter by brand"
            className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
          >
            <option value="">All Brands</option>
            {assignedBrands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by category"
            className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
          >
            <option value="">All Categories</option>
            {(data?.availableCategories || []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1">
            <input
              type="text"
              value={pincodeDraft}
              onChange={(e) => setPincodeDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddPincodes();
                }
              }}
              placeholder="Paste pincode..."
              className="w-full h-8 px-2 text-xs font-mono border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
            />
            <button
              type="button"
              onClick={handleAddPincodes}
              className="h-8 px-2 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg shrink-0"
            >
              Add
            </button>
          </div>
        </div>

        {/* Multi-district chips & official District Pincode actions */}
        {(selectedDistricts.length > 0 || apiDistricts.length > 0) && activeStateSlug && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-100">
            {selectedDistricts.map((d) => (
              <span
                key={`${d.stateSlug}-${d.districtSlug}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-sky-50 text-sky-900 border border-sky-200 rounded-md"
              >
                <MapPin className="w-3 h-3" />
                {d.name}
                <button
                  type="button"
                  onClick={() =>
                    setSelectedDistricts((prev) =>
                      prev.filter(
                        (x) => !(x.stateSlug === d.stateSlug && x.districtSlug === d.districtSlug),
                      ),
                    )
                  }
                >
                  ×
                </button>
              </span>
            ))}

            {selectedDistricts.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setPinPickerOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-md"
                >
                  {loadingDistrictPins ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <ChevronDown className={`w-3 h-3 ${pinPickerOpen ? 'rotate-180' : ''}`} />
                  )}
                  Pincodes ({districtPincodes.length})
                </button>
                <button
                  type="button"
                  disabled={districtPincodes.length === 0}
                  onClick={handleLoadAllDistrictPincodes}
                  className="px-2 py-0.5 text-[11px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md disabled:opacity-50"
                >
                  Load All District Pincodes
                </button>
                <button
                  type="button"
                  disabled={savingCluster || districtPincodes.length === 0}
                  onClick={() => void handleSaveActiveDistrictAsCluster()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md disabled:opacity-50"
                >
                  <BookmarkPlus className="w-3 h-3" />
                  Save as Territory Cluster
                </button>
              </>
            )}

            {/* Quick toggle to add more districts from same state */}
            {apiDistricts.length > 1 && (
              <select
                value=""
                onChange={(e) => {
                  const found = apiDistricts.find((d) => d.slug === e.target.value);
                  if (found) handleToggleDistrict(found);
                }}
                aria-label="Add another district"
                className="h-6 px-1.5 text-[11px] bg-slate-50 border border-dashed border-slate-300 rounded-md text-slate-600 outline-none"
              >
                <option value="">+ District</option>
                {apiDistricts.map((d) => (
                  <option key={d.slug} value={d.slug}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {/* Expandable District Pincode/Locality Picker */}
        {pinPickerOpen && districtPincodes.length > 0 && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={pinPickerQuery}
                  onChange={(e) => setPinPickerQuery(e.target.value)}
                  placeholder="Search 6-digit pincode or locality..."
                  className="w-full h-7 pl-7 pr-2 text-[11px] bg-white border border-slate-300 rounded-md outline-none focus:border-indigo-700"
                />
              </div>
              <button
                type="button"
                onClick={() => setPinPickerOpen(false)}
                className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5 max-h-40 overflow-y-auto">
              {filteredDistrictPincodes.map((p) => {
                const checked = selectedPincodes.includes(p.pincode);
                return (
                  <label
                    key={p.pincode}
                    className={`flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                      checked
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-900 font-semibold'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedPincodes((prev) =>
                          prev.includes(p.pincode)
                            ? prev.filter((x) => x !== p.pincode)
                            : [...prev, p.pincode],
                        )
                      }
                      className="accent-indigo-700"
                    />
                    <span className="truncate">{formatPincodeLabel(p, false)}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {(selectedPincodes.length > 0 || approvedKeywordFilter || clusters.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-100">
            {approvedKeywordFilter && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md">
                <Tag className="w-3 h-3" />
                {approvedKeywordFilter}
                <button
                  type="button"
                  onClick={() => setApprovedKeywordFilter('')}
                  className="hover:text-emerald-950"
                >
                  ×
                </button>
              </span>
            )}
            {selectedPincodes.slice(0, 12).map((pin) => (
              <span
                key={pin}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-md"
              >
                {pinDisplayLabel(pin)}
                <button
                  type="button"
                  onClick={() => setSelectedPincodes((prev) => prev.filter((item) => item !== pin))}
                >
                  ×
                </button>
              </span>
            ))}
            {selectedPincodes.length > 12 && (
              <span className="px-2 py-0.5 text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-md">
                +{selectedPincodes.length - 12} more pincodes
              </span>
            )}
            {selectedPincodes.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedPincodes([])}
                className="text-[11px] text-slate-500 hover:text-rose-700 underline mr-2"
              >
                Clear pincodes
              </button>
            )}
            {clusters.slice(0, 4).map((cl) => (
              <button
                key={cl.id}
                type="button"
                onClick={() => {
                  setSelectedPincodes(cl.pincodes);
                  setSelectedDistricts([]);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-slate-100 hover:bg-indigo-50 hover:text-indigo-800 text-slate-700 border border-slate-200 rounded-md"
              >
                <MapPin className="w-3 h-3" />
                {cl.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-900 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Unable to load Market Intelligence</div>
            <p className="mt-0.5 leading-relaxed">{errorMsg}</p>
          </div>
        </div>
      )}

      {data && (
        <div className="bg-slate-900 text-slate-100 rounded-xl px-4 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              <strong>Zero-Exposure Firewall Active:</strong> Own keyword-matched SKU sales show
              full detail. Cross-company benchmarks require &ge;3 companies &amp; &ge;3 stores.
            </span>
          </div>
          <span className="text-slate-400">{data.dataSourceNote}</span>
        </div>
      )}

      {/* 6 Executive KPI Cards */}
      {showOverviewKpis && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Own Brand Sales
            </div>
            <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900">
              {loading && !summary ? '—' : formatINR(summary?.ownRevenue ?? 0)}
            </div>
            <div className={`mt-1 text-[11px] font-medium ${revGrowth.cls}`}>{revGrowth.text}</div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Units &amp; Velocity
            </div>
            <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900">
              {loading && !summary
                ? '—'
                : Math.round(summary?.ownUnits ?? 0).toLocaleString('en-IN')}
            </div>
            <div className={`mt-1 text-[11px] font-medium ${unitGrowth.cls}`}>
              {(summary?.velocityUnitsPerStore ?? 0).toFixed(1)} u/store
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Category Share
            </div>
            {summary?.overallBenchmarkAvailable ? (
              <>
                <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-indigo-800">
                  {fmtPct(summary.overallValueSharePct)}
                </div>
                <div className="mt-1 text-[11px] text-slate-600">
                  Rank #{summary.overallCategoryRank ?? '—'} of {summary.overallCompaniesCount ?? '—'}
                </div>
              </>
            ) : (
              <>
                <div className="mt-1.5 flex items-center gap-1 text-xs font-semibold text-amber-800">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  Privacy-Gated
                </div>
                <div className="mt-1 text-[10px] text-slate-500">Needs &ge;3 co. &amp; stores</div>
              </>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Distribution (% ACV)
            </div>
            <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900">
              {summary?.overallBenchmarkAvailable
                ? fmtPct(summary.overallWeightedAcvPct)
                : fmtPct(summary?.overallNumericDistributionPct)}
            </div>
            <div className="mt-1 text-[11px] text-slate-600 tabular-nums">
              {summary?.activeSellingStores ?? 0}/{summary?.totalCategoryStores ?? 0} stores
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Price vs MRP
            </div>
            <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900">
              {fmtPct(summary?.priceRealizationPct)}
            </div>
            <div className="mt-1 text-[11px] text-slate-600 tabular-nums">
              Disc {fmtPct(summary?.avgDiscountPct)}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              White-Space Stores
            </div>
            <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-emerald-700">
              {summary?.whiteSpaceCount ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-slate-600">Untapped active outlets</div>
          </div>
        </div>
      )}

      {/* District Pincode Coverage Card (when District filter is active) */}
      {data?.districtCoverage && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <MapPin className="w-4 h-4 text-indigo-700" />
                District Pincode Coverage —{' '}
                {selectedDistricts.map((d) => d.name).join(', ') || 'Selected District'}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Official India Post pincodes compared against your approved-keyword sales. Only
                boolean category activity is shown — never competitor identities or figures.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportUncoveredXlsx}
                disabled={data.districtCoverage.uncoveredPincodes.length === 0}
                className="h-8 px-2.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1 disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3 h-3" />
                Export Uncovered Excel
              </button>
              <button
                type="button"
                onClick={() => setUncoveredOpen((prev) => !prev)}
                className="h-8 px-3 text-[11px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md inline-flex items-center gap-1"
              >
                Uncovered Pincodes ({data.districtCoverage.uncoveredPincodesCount})
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${uncoveredOpen ? 'rotate-180' : ''}`}
                />
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="font-semibold text-slate-800">
                {data.districtCoverage.activeSellingPincodes} /{' '}
                {data.districtCoverage.totalOfficialPincodes} official pincodes covered
              </span>
              <span className="font-mono font-bold text-indigo-800">
                {data.districtCoverage.pincodeCoveragePct.toFixed(1)}% Coverage
              </span>
            </div>
            <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-indigo-600 rounded-full transition-all"
                style={{
                  width: `${Math.min(100, Math.max(0, data.districtCoverage.pincodeCoveragePct))}%`,
                }}
              />
            </div>
          </div>

          {uncoveredOpen && (
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="relative max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={uncoveredQuery}
                  onChange={(e) => setUncoveredQuery(e.target.value)}
                  placeholder="Filter uncovered pincode or locality..."
                  className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                />
              </div>
              <div className="overflow-x-auto max-h-72 border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Pincode</th>
                      <th className="py-2 px-3">Locality / Post Office</th>
                      <th className="py-2 px-3">District</th>
                      <th className="py-2 px-3 text-right">Category Activity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredUncovered.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-8 text-center text-slate-400">
                          {data.districtCoverage.uncoveredPincodes.length === 0
                            ? '100% of official pincodes have recorded sales!'
                            : 'No uncovered pincodes match your search.'}
                        </td>
                      </tr>
                    ) : (
                      filteredUncovered.slice(0, 120).map((row) => (
                        <tr key={row.pincode} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                            {row.pincode}
                          </td>
                          <td className="py-2 px-3 text-slate-700">{row.locality || '—'}</td>
                          <td className="py-2 px-3 text-slate-600">{row.district || '—'}</td>
                          <td className="py-2 px-3 text-right">
                            {row.hasCategoryStores ? (
                              <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                Active Category Demand
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200 rounded">
                                Untapped Area
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {filteredUncovered.length > 120 && (
                <div className="text-[11px] text-slate-500">
                  Showing first 120 of {filteredUncovered.length} uncovered pincodes. Use Export
                  Uncovered CSV for the full list.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Charts */}
      {showCharts && data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-sm font-semibold text-slate-900">
              Own Revenue vs Anonymized Category Trend
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 mb-3">
              Category baseline displays only when k-anonymity (&ge;3 companies &amp; &ge;3 stores)
              is met.
            </p>
            <div className="h-64 w-full">
              {data.dailyTrend.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-400">
                  No sales activity recorded in this period yet.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.dailyTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="dateKey" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip
                      formatter={(val) => formatINR(Number(val ?? 0))}
                      contentStyle={{ fontSize: 12, borderRadius: 8 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line
                      type="monotone"
                      dataKey="ownRevenue"
                      name="My Brand (₹)"
                      stroke="#4338ca"
                      strokeWidth={2}
                      dot={false}
                    />
                    {summary?.overallBenchmarkAvailable && (
                      <Line
                        type="monotone"
                        dataKey="categoryRevenue"
                        name="Category Total (₹)"
                        stroke="#94a3b8"
                        strokeWidth={2}
                        strokeDasharray="4 4"
                        dot={false}
                      />
                    )}
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-sm font-semibold text-slate-900">
              Own Share vs Rest of Market
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 mb-3">
              Aggregated category percentages only — competitor names never appear.
            </p>
            <div className="h-64 w-full">
              {shareChartData.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-6">
                  <Lock className="w-5 h-5 text-amber-600 mb-2" />
                  <p className="text-xs font-medium text-slate-700">
                    Category share benchmark pending
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {summary?.overallSuppressionReason ||
                      'Appears once at least 3 companies and 3 active stores transact in a category.'}
                  </p>
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={shareChartData} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 10 }} unit="%" />
                    <YAxis type="category" dataKey="category" width={100} tick={{ fontSize: 10 }} />
                    <Tooltip
                      formatter={(val) => `${Number(val ?? 0).toFixed(1)}%`}
                      contentStyle={{ fontSize: 12, borderRadius: 8 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar
                      dataKey="ownShare"
                      stackId="a"
                      name="My Brand %"
                      fill="#4338ca"
                      radius={[4, 0, 0, 4]}
                    />
                    <Bar
                      dataKey="restOfMarket"
                      stackId="a"
                      name="Rest of Market %"
                      fill="#cbd5e1"
                      radius={[0, 4, 4, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Command Universe Cross-Domain Action Pulse */}
      {mode === 'overview' && data && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Pricing &amp; MRP Alerts
                </span>
                <span className="text-xs font-mono font-bold text-slate-900">
                  {fmtPct(summary?.priceRealizationPct)} realization
                </span>
              </div>
              <div className="mt-2 space-y-1.5 text-xs">
                {data.skuLeaderboard.filter((s) => s.priceAlert !== 'normal').length === 0 ? (
                  <p className="text-slate-500">
                    All tracked billed SKUs are compliant near MRP. Open Pricing &amp; MRP for listed shelf prices.
                  </p>
                ) : (
                  data.skuLeaderboard
                    .filter((s) => s.priceAlert !== 'normal')
                    .slice(0, 3)
                    .map((s) => (
                      <div key={s.barcode} className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-slate-800">{s.productName}</span>
                        <span
                          className={`font-mono shrink-0 ${
                            s.priceAlert === 'above_mrp' ? 'text-amber-700' : 'text-rose-700'
                          }`}
                        >
                          {formatINR(s.avgSellingPrice)} vs {formatINR(s.mrp)}
                        </span>
                      </div>
                    ))
                )}
              </div>
            </div>
            {onOpenDomain && (
              <button
                type="button"
                onClick={() => onOpenDomain('pricing')}
                className="text-left text-[11px] font-semibold text-indigo-700 hover:underline inline-flex items-center gap-1"
              >
                Open Pricing &amp; MRP Compliance
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Shelf Stock &amp; OOS Pulse
                </span>
                <span className="text-xs font-mono font-bold text-slate-900">
                  {data.stockSummary ? `${data.stockSummary.inStockRatePct.toFixed(1)}% in-stock` : 'Live sync'}
                </span>
              </div>
              {data.stockSummary ? (
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-[10px] text-slate-500">Units / Selling Val</div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums">
                      {data.stockSummary.totalStockUnits.toLocaleString('en-IN')} ·{' '}
                      {formatINR(data.stockSummary.totalStockSellingValue)}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-[10px] text-slate-500">Low / OOS Alerts</div>
                    <div className="font-mono font-bold text-rose-700 tabular-nums">
                      {data.stockSummary.lowStockSkuCount} Low · {data.stockSummary.outOfStockSkuCount} OOS
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-xs text-slate-500">
                  Monitor live retailer shelf units, listed value, and Days of Inventory across stores.
                </p>
              )}
            </div>
            {onOpenDomain && (
              <button
                type="button"
                onClick={() => onOpenDomain('stock')}
                className="text-left text-[11px] font-semibold text-indigo-700 hover:underline inline-flex items-center gap-1"
              >
                Open Stock &amp; OOS Monitor
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Catalog &amp; Territory Gaps
                </span>
                <span className="text-xs font-mono font-bold text-emerald-700">
                  {summary?.whiteSpaceCount ?? 0} white-space
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Audit SKU adoption, dormant products with zero 30D movement, official district pincode gaps, and non-sales peer positioning.
              </p>
            </div>
            {onOpenDomain && (
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => onOpenDomain('catalog')}
                  className="text-[11px] font-semibold text-indigo-700 hover:underline inline-flex items-center gap-1"
                >
                  Catalog Adoption
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDomain('peers')}
                  className="text-[11px] font-semibold text-indigo-700 hover:underline inline-flex items-center gap-1"
                >
                  Peers &amp; Territories
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Executive Overview Quick Top Tables */}
      {mode === 'overview' && data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="text-xs font-bold text-slate-900">Top Selling Retailers (Own Scope)</div>
              <button
                type="button"
                onClick={() => {
                  setDrillTab('retailers');
                  onSwitchMode('drilldown');
                }}
                className="text-[11px] font-semibold text-indigo-700 hover:underline"
              >
                View all ({data.retailerBreakdown.length})
              </button>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {sortedRetailers.length === 0 ? (
                <div className="py-10 text-center text-slate-400">No retailer sales in this period.</div>
              ) : (
                sortedRetailers.slice(0, 6).map((r) => (
                  <button
                    key={r.retailerUid}
                    type="button"
                    onClick={() =>
                      void openSkuDrilldown({
                        kind: 'retailer',
                        title: r.shopName,
                        subtitle: [
                          r.district || r.city,
                          r.state,
                          r.pincode ? pinDisplayLabel(r.pincode, r.locality, r.district) : '',
                        ]
                          .filter(Boolean)
                          .join(', '),
                        retailerUid: r.retailerUid,
                      })
                    }
                    className="w-full px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-indigo-50/40 text-left transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{r.shopName}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {[
                          r.pincode ? pinDisplayLabel(r.pincode, r.locality, r.district) : r.district || r.city,
                          `${r.ownSkusCarried} SKUs`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-semibold tabular-nums text-slate-900">
                        {formatINR(r.ownRevenue)}
                      </div>
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        {Math.round(r.ownUnitsSold)} units
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="text-xs font-bold text-slate-900">Top Own SKUs by Revenue</div>
              <button
                type="button"
                onClick={() => {
                  setDrillTab('skus');
                  onSwitchMode('drilldown');
                }}
                className="text-[11px] font-semibold text-indigo-700 hover:underline"
              >
                View all ({data.skuLeaderboard.length})
              </button>
            </div>
            <div className="divide-y divide-slate-100 text-xs">
              {sortedSkus.length === 0 ? (
                <div className="py-10 text-center text-slate-400">No SKU sales in this period.</div>
              ) : (
                sortedSkus.slice(0, 6).map((s) => (
                  <div key={s.barcode} className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{s.productName}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {s.brand} · {s.unit}
                        {s.matchedKeyword ? ` · ${s.matchedKeyword}` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-semibold tabular-nums text-slate-900">
                        {formatINR(s.revenue)}
                      </div>
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        {Math.round(s.units)} u · {s.storeReach} stores
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full Drilldown Tables */}
      {showDrilldownTable && data && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-4 overflow-x-auto">
              {(
                [
                  { id: 'retailers', label: `Retailers — Own Brands (${data.retailerBreakdown.length})` },
                  { id: 'skus', label: `SKU & Pack Velocity (${data.skuLeaderboard.length})` },
                  { id: 'geography', label: 'Geography Breakdown' },
                  { id: 'whitespace', label: `White-Space Stores (${data.whiteSpaceStores.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDrillTab(t.id)}
                  className={`py-3 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors ${
                    drillTab === t.id
                      ? 'border-indigo-700 text-indigo-800'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {drillTab === 'geography' && (
              <div className="flex items-center gap-1 py-2">
                {(['states', 'cities', 'pincodes'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setGeoLevelView(lvl)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md capitalize ${
                      geoLevelView === lvl
                        ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                        : 'text-slate-500 hover:bg-slate-100'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            {drillTab === 'geography' && (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <th className="py-2.5 px-4">Geography</th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setGeoSort((s) => ({
                            key: 'revenue',
                            dir: s.key === 'revenue' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        Own Revenue <SortIcon active={geoSort.key === 'revenue'} dir={geoSort.dir} />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setGeoSort((s) => ({
                            key: 'units',
                            dir: s.key === 'units' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        Units <SortIcon active={geoSort.key === 'units'} dir={geoSort.dir} />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setGeoSort((s) => ({
                            key: 'stores',
                            dir: s.key === 'stores' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        Stores <SortIcon active={geoSort.key === 'stores'} dir={geoSort.dir} />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setGeoSort((s) => ({
                            key: 'velocity',
                            dir: s.key === 'velocity' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        ₹/Store <SortIcon active={geoSort.key === 'velocity'} dir={geoSort.dir} />
                      </button>
                    </th>
                    <th className="py-2.5 px-4 text-right">Category Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedGeoRows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        No geographic data yet for this filter.
                      </td>
                    </tr>
                  ) : (
                    sortedGeoRows.map((row) => {
                      const pct = Math.min(100, Math.round((row.ownRevenue / maxGeoRev) * 100));
                      const clickable = geoLevelView === 'pincodes' && Boolean(row.pincode);
                      return (
                        <tr
                          key={row.key}
                          onClick={
                            clickable
                              ? () =>
                                  void openSkuDrilldown({
                                    kind: 'pincode',
                                    title: pinDisplayLabel(row.pincode, row.locality, row.district || row.city),
                                    subtitle: [row.district || row.city, row.state].filter(Boolean).join(', '),
                                    pincode: row.pincode,
                                  })
                              : undefined
                          }
                          className={
                            clickable
                              ? 'hover:bg-indigo-50/50 cursor-pointer transition-colors'
                              : 'hover:bg-slate-50/70'
                          }
                        >
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            <div className="flex items-center gap-1.5">
                              <span>
                                {geoLevelView === 'pincodes'
                                  ? pinDisplayLabel(row.pincode, row.locality, row.district || row.city)
                                  : geoLevelView === 'cities'
                                    ? `${row.district || row.city || 'Unspecified'} (${row.state})`
                                    : row.state || 'Unspecified'}
                              </span>
                              {clickable && <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="font-mono tabular-nums font-semibold text-slate-900">
                              {formatINR(row.ownRevenue)}
                            </div>
                            <div className="mt-1 h-1 w-20 ml-auto bg-slate-100 rounded-full overflow-hidden">
                              <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            {Math.round(row.ownUnits).toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{row.activeRetailers}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {formatINR(row.velocityPerStore)}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums">
                            {row.benchmarkAvailable ? (
                              <span className="font-semibold text-indigo-800">
                                {fmtPct(row.categoryValueSharePct)}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-amber-700">
                                <Lock className="w-3 h-3" />
                                Gated
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}

            {drillTab === 'retailers' && (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <th className="py-2.5 px-4">Store (Click for SKUs)</th>
                    <th className="py-2.5 px-3">Location</th>
                    <th className="py-2.5 px-3">Top Own Brand</th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setRetSort((s) => ({
                            key: 'skus',
                            dir: s.key === 'skus' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        SKUs <SortIcon active={retSort.key === 'skus'} dir={retSort.dir} />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setRetSort((s) => ({
                            key: 'units',
                            dir: s.key === 'units' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        Units <SortIcon active={retSort.key === 'units'} dir={retSort.dir} />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setRetSort((s) => ({
                            key: 'revenue',
                            dir: s.key === 'revenue' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        Own Revenue <SortIcon active={retSort.key === 'revenue'} dir={retSort.dir} />
                      </button>
                    </th>
                    <th className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setRetSort((s) => ({
                            key: 'price',
                            dir: s.key === 'price' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        Price vs MRP <SortIcon active={retSort.key === 'price'} dir={retSort.dir} />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedRetailers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        No retailers recorded own-brand sales in this slice yet.
                      </td>
                    </tr>
                  ) : (
                    sortedRetailers.map((r) => {
                      const pct = Math.min(100, Math.round((r.ownRevenue / maxRetRev) * 100));
                      return (
                        <tr
                          key={r.retailerUid}
                          onClick={() =>
                            void openSkuDrilldown({
                              kind: 'retailer',
                              title: r.shopName,
                              subtitle: [
                                r.district || r.city,
                                r.state,
                                r.pincode ? pinDisplayLabel(r.pincode, r.locality, r.district) : '',
                              ]
                                .filter(Boolean)
                                .join(', '),
                              retailerUid: r.retailerUid,
                            })
                          }
                          className="hover:bg-indigo-50/50 cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                              {r.shopName}
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {r.shopCategory || 'Retailer'} · Last sale {fmtSafeDate(r.lastSaleDate)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">
                            {[
                              r.district || r.city,
                              r.state,
                              r.pincode ? pinDisplayLabel(r.pincode, r.locality, r.district) : '',
                            ]
                              .filter(Boolean)
                              .join(', ') || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 font-medium">
                            {r.topOwnBrand || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{r.ownSkusCarried}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            {Math.round(r.ownUnitsSold).toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="font-mono tabular-nums font-semibold text-slate-900">
                              {formatINR(r.ownRevenue)}
                            </div>
                            <div className="mt-1 h-1 w-20 ml-auto bg-slate-100 rounded-full overflow-hidden">
                              <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums">
                            <span
                              className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${
                                r.belowMrpFlag
                                  ? 'bg-rose-50 text-rose-800 border-rose-200'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}
                            >
                              {fmtPct(r.avgPriceVsMrpPct)}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}

            {drillTab === 'whitespace' && (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <th className="py-2.5 px-4">Store</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">City / State</th>
                    <th className="py-2.5 px-3">Pincode</th>
                    <th className="py-2.5 px-4 text-right">Volume Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.whiteSpaceStores.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-slate-400">
                        No white-space stores detected in this geography.
                      </td>
                    </tr>
                  ) : (
                    data.whiteSpaceStores.map((ws, idx) => (
                      <tr key={`${ws.pincode}-${ws.shopName}-${idx}`} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-medium text-slate-900">{ws.shopName}</td>
                        <td className="py-2.5 px-3 text-slate-600">{ws.category}</td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {[ws.district || ws.city, ws.state].filter(Boolean).join(', ') || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700">
                          {ws.pincode ? pinDisplayLabel(ws.pincode, ws.locality, ws.district) : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <span
                            className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                              ws.storeTier === 'High-Volume'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : ws.storeTier === 'Medium-Volume'
                                  ? 'bg-sky-50 text-sky-800 border-sky-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {ws.storeTier}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {drillTab === 'skus' && (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <th className="py-2.5 px-4">SKU</th>
                    <th className="py-2.5 px-3">Brand / Pack</th>
                    <th className="py-2.5 px-3">Keyword</th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setSkuSort((s) => ({
                            key: 'units',
                            dir: s.key === 'units' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        Units <SortIcon active={skuSort.key === 'units'} dir={skuSort.dir} />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setSkuSort((s) => ({
                            key: 'revenue',
                            dir: s.key === 'revenue' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        Revenue <SortIcon active={skuSort.key === 'revenue'} dir={skuSort.dir} />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setSkuSort((s) => ({
                            key: 'stores',
                            dir: s.key === 'stores' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        Stores <SortIcon active={skuSort.key === 'stores'} dir={skuSort.dir} />
                      </button>
                    </th>
                    <th className="py-2.5 px-3 text-right">ASP / MRP</th>
                    <th className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setSkuSort((s) => ({
                            key: 'price',
                            dir: s.key === 'price' && s.dir === 'desc' ? 'asc' : 'desc',
                          }))
                        }
                        className="inline-flex items-center gap-1 ml-auto"
                      >
                        Pricing <SortIcon active={skuSort.key === 'price'} dir={skuSort.dir} />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedSkus.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        No SKU sales yet in this period.
                      </td>
                    </tr>
                  ) : (
                    sortedSkus.map((sku) => {
                      const pct = Math.min(100, Math.round((sku.revenue / maxSkuRev) * 100));
                      return (
                        <tr key={sku.barcode} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4">
                            <div className="font-semibold text-slate-900">{sku.productName}</div>
                            <div className="text-[11px] font-mono text-slate-400">{sku.barcode}</div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">
                            {sku.brand} · {sku.unit}
                          </td>
                          <td className="py-2.5 px-3">
                            {sku.matchedKeyword ? (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                                {sku.matchedKeyword}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            {Math.round(sku.units).toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="font-mono tabular-nums font-semibold text-slate-900">
                              {formatINR(sku.revenue)}
                            </div>
                            <div className="mt-1 h-1 w-20 ml-auto bg-slate-100 rounded-full overflow-hidden">
                              <div className="h-full bg-indigo-600 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">{sku.storeReach}</td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {formatINR(sku.avgSellingPrice)} / {formatINR(sku.mrp)}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            {sku.priceAlert === 'below_mrp_heavy' ? (
                              <span className="px-2 py-0.5 text-[10px] font-semibold bg-rose-50 text-rose-800 border border-rose-200 rounded">
                                Price Leakage
                              </span>
                            ) : sku.priceAlert === 'above_mrp' ? (
                              <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                                Above MRP
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                                Healthy
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Right-Hand SKU Detail Drilldown Drawer */}
      {drawerTarget && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
          <div className="w-full max-w-xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-950 text-white flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                  Own Approved-Keyword SKU Drilldown
                </div>
                <h3 className="text-base font-bold truncate mt-0.5">{drawerTarget.title}</h3>
                <p className="text-xs text-slate-300 truncate">
                  {drawerTarget.subtitle || 'Active India Territory'}
                  {drawerWindow ? ` · ${drawerWindow}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerTarget(null)}
                aria-label="Close drilldown drawer"
                className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {drawerLoading ? (
                <div className="py-16 text-center text-xs text-slate-500">
                  Loading SKU-by-SKU sales...
                </div>
              ) : drawerError ? (
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-900">
                  {drawerError}
                </div>
              ) : drawerRows.length === 0 ? (
                <div className="py-16 text-center text-xs text-slate-500">
                  No approved-keyword SKU sales recorded here in this date range.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <div className="text-[10px] font-semibold uppercase text-slate-500">SKUs</div>
                      <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                        {drawerRows.length}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <div className="text-[10px] font-semibold uppercase text-slate-500">Units</div>
                      <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                        {Math.round(
                          drawerRows.reduce((s, r) => s + r.unitsSold, 0),
                        ).toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                      <div className="text-[10px] font-semibold uppercase text-slate-500">
                        Revenue
                      </div>
                      <div className="text-lg font-bold font-mono tabular-nums text-indigo-800">
                        {formatINR(drawerRows.reduce((s, r) => s + r.revenue, 0))}
                      </div>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold uppercase text-slate-600">
                          <th className="py-2 px-3">SKU</th>
                          <th className="py-2 px-2 text-right">Units</th>
                          <th className="py-2 px-2 text-right">Revenue</th>
                          <th className="py-2 px-3 text-right">ASP / MRP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {drawerRows.map((row) => (
                          <tr key={row.barcode} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-900">{row.productName}</div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                                <span className="font-mono">{row.barcode}</span>
                                <span>· {row.unit}</span>
                                {row.matchedKeyword && (
                                  <span className="px-1.5 py-0.5 font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                                    {row.matchedKeyword}
                                  </span>
                                )}
                                <span>· {fmtSafeDate(row.lastSaleDate)}</span>
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-right tabular-nums">
                              {Math.round(row.unitsSold)}
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono font-semibold tabular-nums">
                              {formatINR(row.revenue)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              <div>{formatINR(row.avgSellingPrice)}</div>
                              <div className="text-[10px] text-slate-500">
                                MRP {formatINR(row.mrp)} ({fmtPct(row.priceRealizationPct)})
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
