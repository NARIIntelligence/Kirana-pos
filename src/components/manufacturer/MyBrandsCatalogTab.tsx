import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Tag,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { CameraBarcodeScanner } from '../CameraBarcodeScanner';
import { ProductDetailsModal } from '../ProductDetailsModal';
import { auth, db } from '../../lib/firebase';
import { CatalogApprovalProposal, GlobalProduct, UserProfile } from '../../types/models';
import { downloadEmptyCatalogTemplate, parseCatalogWorkbookFile } from '../../utils/excel';
import { formatDateTime, formatINR } from '../../utils/format';
import { sanitizeBarcode } from '../../utils/inventory';
import { buildProxyImageUrl, isProxyImageUrl } from '../../utils/manufacturerImageMask';
import {
  getEffectiveApprovedKeywords,
  normalizeBrandList,
  normalizeKeywordList,
} from '../../utils/manufacturerScope';
import { exportSingleSheetXlsx } from '../../utils/manufacturerExcelExport';
import { safeTimestampToMillis } from '../../utils/timestamp';

export interface CatalogItemWithScope extends GlobalProduct {
  matchedKeyword: string;
  updatedAt?: string | null;
  lastUpdatedByRole?: string;
  storesStocking?: number;
  totalUnitsOnShelf?: number;
  avgRetailPrice?: number | null;
  mrpRealizationPct?: number | null;
  unitsSold30d?: number;
  revenue30d?: number;
  isDormant?: boolean;
}

interface CatalogApiResponse {
  items: CatalogItemWithScope[];
  catalogVersion: number;
  syncedAtMs: number;
  approvedKeywords: string[];
  excludedKeywords: string[];
  error?: string;
}

interface MyBrandsCatalogTabProps {
  profile: UserProfile;
  refreshSignal?: number;
  onSyncMetaChange?: (meta: { version: number; syncedAtMs: number; count: number }) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

type SortKey = 'name' | 'brand' | 'mrp' | 'basePrice' | 'updatedAtMs';

interface SkuFormState {
  barcode: string;
  name: string;
  brand: string;
  category: string;
  subCategory: string;
  unit: string;
  variantLabel: string;
  mrp: string;
  basePrice: string;
  mfgDate: string;
  expiryDate: string;
  shelfLife: string;
  replacementImageUrl: string;
  existingProxyImageUrl: string;
  removeImage: boolean;
  description: string;
  highlightsText: string;
}

const EMPTY_FORM = (defaultBrand: string): SkuFormState => ({
  barcode: '',
  name: '',
  brand: defaultBrand,
  category: '',
  subCategory: '',
  unit: 'pcs',
  variantLabel: '',
  mrp: '',
  basePrice: '',
  mfgDate: '',
  expiryDate: '',
  shelfLife: '',
  replacementImageUrl: '',
  existingProxyImageUrl: '',
  removeImage: false,
  description: '',
  highlightsText: '',
});

function formatSyncTime(value: unknown): string {
  const ms = safeTimestampToMillis(value);
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function MyBrandsCatalogTab({
  profile,
  refreshSignal = 0,
  onSyncMetaChange,
  onNotify,
}: MyBrandsCatalogTabProps) {
  const assignedCompany = (profile.assignedCompanyName || '').trim();
  const assignedBrands = useMemo(
    () => normalizeBrandList(profile.assignedBrands),
    [profile.assignedBrands],
  );
  const fallbackKeywords = useMemo(
    () => getEffectiveApprovedKeywords(profile),
    [profile],
  );

  const [items, setItems] = useState<CatalogItemWithScope[]>([]);
  const [cameraTarget, setCameraTarget] = useState<'search' | 'barcode' | null>(null);
  const [approvedKeywords, setApprovedKeywords] = useState<string[]>(fallbackKeywords);
  const [excludedKeywords, setExcludedKeywords] = useState<string[]>(
    normalizeKeywordList(profile.excludedKeywords),
  );
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [syncedAtMs, setSyncedAtMs] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [selectedKeyword, setSelectedKeyword] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('updatedAtMs');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingBarcode, setEditingBarcode] = useState<string | null>(null);
  const [detailProduct, setDetailProduct] = useState<CatalogItemWithScope | null>(null);
  const [form, setForm] = useState<SkuFormState>(() => EMPTY_FORM(assignedBrands[0] || ''));
  const [saving, setSaving] = useState(false);

  const [bulkSummary, setBulkSummary] = useState<{
    savedCount: number;
    rejected: Array<{ barcode: string; reason: string }>;
  } | null>(null);
  const [bulkUploading, setBulkUploading] = useState(false);
  const [subView, setSubView] = useState<'catalog' | 'approvals'>('catalog');
  const [proposals, setProposals] = useState<CatalogApprovalProposal[]>([]);
  const [proposalCounts, setProposalCounts] = useState({ pending: 0, approved: 0, rejected: 0 });
  const [loadingProposals, setLoadingProposals] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastMetaVersionRef = useRef<number | null>(null);

  const fetchProposals = useCallback(async () => {
    setLoadingProposals(true);
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const resp = await fetch('/api/manufacturer/catalog/pending', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      const data = (await resp.json().catch(() => ({}))) as {
        items?: CatalogApprovalProposal[];
        counts?: { pending: number; approved: number; rejected: number };
      };
      setProposals(Array.isArray(data.items) ? data.items : []);
      if (data.counts) {
        setProposalCounts(data.counts);
      }
    } catch {
      // Non-fatal pending status fetch
    } finally {
      setLoadingProposals(false);
    }
  }, []);

  const fetchCatalog = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setRefreshing(true);
      else setLoading((prev) => (items.length === 0 ? true : prev));
      setErrorMsg('');

      try {
        const user = auth.currentUser;
        if (!user) throw new Error('Session expired. Please sign in again.');
        const token = await user.getIdToken();
        const url = forceRefresh ? '/api/manufacturer/catalog?refresh=1' : '/api/manufacturer/catalog';
        const resp = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const payload = (await resp.json().catch(() => ({}))) as CatalogApiResponse;
        if (!resp.ok) {
          throw new Error(payload.error || `Failed to load catalog (${resp.status}).`);
        }

        const nextItems = Array.isArray(payload.items) ? payload.items : [];
        const nextVersion = Number(payload.catalogVersion ?? 0) || 0;
        const nextSynced = Number(payload.syncedAtMs ?? Date.now()) || Date.now();
        setItems(nextItems);
        setApprovedKeywords(
          Array.isArray(payload.approvedKeywords) && payload.approvedKeywords.length > 0
            ? payload.approvedKeywords
            : fallbackKeywords,
        );
        setExcludedKeywords(
          Array.isArray(payload.excludedKeywords)
            ? payload.excludedKeywords
            : normalizeKeywordList(profile.excludedKeywords),
        );
        setCatalogVersion(nextVersion);
        setSyncedAtMs(nextSynced);
        lastMetaVersionRef.current = nextVersion;
        onSyncMetaChange?.({ version: nextVersion, syncedAtMs: nextSynced, count: nextItems.length });
        void fetchProposals();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to sync catalog.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [fallbackKeywords, fetchProposals, items.length, onSyncMetaChange, profile.excludedKeywords],
  );

  // Initial load + external refresh trigger
  useEffect(() => {
    void fetchCatalog(refreshSignal > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  // Live auto-refresh whenever Super Admin or another manufacturer bumps `site_config/catalog_meta`
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'site_config', 'catalog_meta'),
      (snap) => {
        if (!snap.exists()) return;
        const nextVer = Number(snap.data()?.version ?? 0) || 0;
        if (lastMetaVersionRef.current !== null && nextVer > lastMetaVersionRef.current) {
          void fetchCatalog(true);
        }
      },
      () => {
        // Ignore listener errors when offline or rules are being deployed
      },
    );
    return unsub;
  }, [fetchCatalog]);

  const keywordCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      const key = (item.matchedKeyword || '').trim();
      if (!key) continue;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [items]);

  const filterChips = useMemo(() => {
    const set = new Set<string>([...approvedKeywords, ...Array.from(keywordCounts.keys())]);
    return Array.from(set).filter(Boolean);
  }, [approvedKeywords, keywordCounts]);

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = items.filter((p) => {
      if (
        selectedKeyword !== 'all' &&
        (p.matchedKeyword || '').toLowerCase() !== selectedKeyword.toLowerCase() &&
        (p.brand || '').toLowerCase() !== selectedKeyword.toLowerCase()
      ) {
        return false;
      }
      if (!q) return true;
      return `${p.name} ${p.barcode} ${p.brand} ${p.category} ${p.matchedKeyword} ${p.unit}`
        .toLowerCase()
        .includes(q);
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      if (sortKey === 'mrp') return (a.mrp - b.mrp) * mult;
      if (sortKey === 'basePrice') return (a.basePrice - b.basePrice) * mult;
      if (sortKey === 'updatedAtMs') {
        const aMs = safeTimestampToMillis(a.updatedAtMs || a.updatedAt);
        const bMs = safeTimestampToMillis(b.updatedAtMs || b.updatedAt);
        return (aMs - bMs) * mult;
      }
      if (sortKey === 'brand') return a.brand.localeCompare(b.brand) * mult;
      return a.name.localeCompare(b.name) * mult;
    });
    return list;
  }, [items, searchTerm, selectedKeyword, sortDir, sortKey]);

  const adminUpdatedCount = useMemo(
    () => items.filter((i) => i.lastUpdatedByRole === 'super_admin').length,
    [items],
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'name' || key === 'brand' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="w-3 h-3 text-slate-400" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-indigo-700" />
    ) : (
      <ArrowDown className="w-3 h-3 text-indigo-700" />
    );
  };

  const openAddModal = () => {
    setEditingBarcode(null);
    setForm(EMPTY_FORM(assignedBrands[0] || approvedKeywords[0] || ''));
    setModalOpen(true);
  };

  const openEditModal = (p: CatalogItemWithScope) => {
    const hasAttachedImage = Boolean(p.imageUrl || (Array.isArray(p.images) && p.images.length > 0));
    setEditingBarcode(p.barcode);
    setForm({
      barcode: p.barcode,
      name: p.name,
      brand: p.brand,
      category: p.category,
      subCategory: p.subCategory || '',
      unit: p.unit || 'pcs',
      variantLabel: p.variantLabel || '',
      mrp: String(p.mrp || ''),
      basePrice: String(p.basePrice || ''),
      mfgDate: p.mfgDate || '',
      expiryDate: p.expiryDate || '',
      shelfLife: p.shelfLife || '',
      replacementImageUrl: '',
      existingProxyImageUrl: hasAttachedImage ? buildProxyImageUrl(p.barcode, 0) : '',
      removeImage: false,
      description: p.description || '',
      highlightsText: (p.highlights || []).join('\n'),
    });
    setModalOpen(true);
  };

  const handleSaveSku = async (e: React.FormEvent) => {
    e.preventDefault();
    const barcode = sanitizeBarcode(editingBarcode || form.barcode);
    if (!barcode) {
      onNotify('error', 'Enter a valid barcode / EAN.');
      return;
    }
    if (!form.name.trim()) {
      onNotify('error', 'Enter a product name.');
      return;
    }
    const mrp = Number(form.mrp);
    const basePrice = Number(form.basePrice || 0);
    if (!Number.isFinite(mrp) || mrp < 0) {
      onNotify('error', 'Enter a valid MRP.');
      return;
    }

    setSaving(true);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Session expired. Please sign in again.');
      const token = await user.getIdToken();
      const explicitReplacement = form.replacementImageUrl.trim();

      const resp = await fetch('/api/manufacturer/catalog/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          barcode,
          name: form.name.trim(),
          brand: form.brand.trim(),
          companyName: assignedCompany || undefined,
          category: form.category.trim(),
          subCategory: form.subCategory.trim() || undefined,
          unit: form.unit.trim() || 'pcs',
          variantLabel: form.variantLabel.trim() || undefined,
          mrp,
          basePrice: Number.isFinite(basePrice) ? Math.max(0, basePrice) : 0,
          mfgDate: form.mfgDate.trim(),
          expiryDate: form.expiryDate.trim(),
          shelfLife: form.shelfLife.trim() || undefined,
          imageUrl:
            !form.removeImage && explicitReplacement && !isProxyImageUrl(explicitReplacement)
              ? explicitReplacement
              : undefined,
          removeImage: form.removeImage || undefined,
          description: form.description.trim() || undefined,
          highlights: form.highlightsText
            .split('\n')
            .map((h) => h.trim())
            .filter(Boolean),
          source: 'manual',
        }),
      });

      const payload = (await resp.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(payload.error || `Save failed (${resp.status}).`);
      }

      setModalOpen(false);
      onNotify(
        'success',
        payload.message ||
          `${form.name.trim()} submitted for Super Admin approval before syncing to Global Inventory.`,
      );
      await fetchProposals();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to submit SKU.');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBulkUploading(true);
    setBulkSummary(null);
    try {
      const parsed = await parseCatalogWorkbookFile(file);
      if (parsed.rows.length === 0) {
        onNotify('error', 'The uploaded file has no valid product rows.');
        return;
      }

      const user = auth.currentUser;
      if (!user) throw new Error('Session expired. Please sign in again.');
      const token = await user.getIdToken();

      const resp = await fetch('/api/manufacturer/catalog/bulk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          items: parsed.rows.slice(0, 500).map((row) => ({
            ...row,
            companyName: row.companyName || assignedCompany || undefined,
          })),
        }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        submittedCount?: number;
        savedCount?: number;
        rejected?: Array<{ barcode: string; reason: string }>;
        message?: string;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(payload.error || `Bulk upload failed (${resp.status}).`);
      }

      const savedCount = Number(payload.submittedCount ?? payload.savedCount ?? 0);
      const rejected = Array.isArray(payload.rejected) ? payload.rejected : [];
      setBulkSummary({ savedCount, rejected });
      if (savedCount > 0) {
        onNotify(
          'success',
          payload.message ||
            `Submitted ${savedCount} SKU${savedCount === 1 ? '' : 's'} for Super Admin approval before syncing to Global Inventory.`,
        );
        await fetchProposals();
      } else {
        onNotify(
          'error',
          'No rows matched your Super Admin-approved keywords, brands, or company.',
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Bulk upload failed.');
    } finally {
      setBulkUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Live Sync Summary Banner */}
      <div className="bg-emerald-50/90 border border-emerald-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-950">
        <div className="flex items-start sm:items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5 sm:mt-0" />
          <div>
            <span>
              Live keyword-scoped view of <strong>global_products</strong>. New SKUs and edits are
              queued for <strong>Super Admin approval</strong> before syncing to all retailers.
            </span>
            {excludedKeywords.length > 0 && (
              <span className="ml-2 text-emerald-800/80">
                (Excludes: {excludedKeywords.join(', ')})
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
          {adminUpdatedCount > 0 && (
            <span className="px-2 py-0.5 text-[11px] font-semibold bg-indigo-100 text-indigo-900 border border-indigo-200 rounded-md">
              {adminUpdatedCount} updated by Admin
            </span>
          )}
          <span className="px-2 py-0.5 text-[11px] font-semibold bg-white border border-emerald-200 text-emerald-800 rounded-md">
            v{catalogVersion} · Synced {formatSyncTime(syncedAtMs)}
          </span>
          <span className="font-bold text-emerald-900">{items.length} SKUs</span>
        </div>
      </div>

      {/* Pending Admin Approval Banner & Sub-View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg gap-1">
          <button
            type="button"
            onClick={() => setSubView('catalog')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              subView === 'catalog'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Live Global Catalog ({items.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubView('approvals');
              void fetchProposals();
            }}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
              subView === 'approvals'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="w-3.5 h-3.5 text-amber-600" />
            Pending Admin Approval ({proposalCounts.pending})
          </button>
        </div>

        {proposalCounts.pending > 0 && subView === 'catalog' && (
          <button
            type="button"
            onClick={() => setSubView('approvals')}
            className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg inline-flex items-center gap-1.5 transition-colors"
          >
            <Clock className="w-3.5 h-3.5 text-amber-700" />
            {proposalCounts.pending} SKU update{proposalCounts.pending === 1 ? '' : 's'} awaiting
            Super Admin approval — View status
          </button>
        )}
      </div>

      {/* Controls & Approved Keyword Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search SKU name, barcode, brand, pack size, or keyword..."
              className="w-full h-9 pl-8 pr-9 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:border-indigo-700 outline-none"
            />
            <button
              type="button"
              onClick={() => setCameraTarget('search')}
              aria-label="Scan barcode to search catalog"
              title="Scan barcode with camera"
              className="absolute right-1 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 rounded-md transition-colors"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void fetchCatalog(true)}
              className="h-9 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Sync Now
            </button>
            <button
              type="button"
              onClick={() => downloadEmptyCatalogTemplate()}
              className="h-9 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Template
            </button>
            <button
              type="button"
              disabled={filteredProducts.length === 0}
              onClick={() => {
                exportSingleSheetXlsx(
                  'Global_Catalog_SKUs',
                  [
                    'Barcode',
                    'Product Name',
                    'Brand',
                    'Company',
                    'Category',
                    'Pack Size',
                    'Matched Keyword',
                    'MRP (INR)',
                    'Base Price (INR)',
                    'Stores Stocking',
                    'Shelf Units',
                    'Avg Retail Price (INR)',
                    'Price vs MRP (%)',
                    '30D Units Sold',
                    'Status',
                  ],
                  filteredProducts.map((c) => [
                    c.barcode,
                    c.name,
                    c.brand,
                    c.companyName || '',
                    c.category,
                    c.variantLabel || c.unit,
                    c.matchedKeyword,
                    c.mrp,
                    c.basePrice,
                    c.storesStocking ?? 0,
                    c.totalUnitsOnShelf ?? 0,
                    c.avgRetailPrice ?? '',
                    c.mrpRealizationPct ?? '',
                    c.unitsSold30d ?? 0,
                    c.isDormant ? 'Dormant (0 Sales 30D)' : 'Active',
                  ]),
                  `quickbill_catalog_adoption_${new Date().toISOString().slice(0, 10)}.xlsx`,
                );
                onNotify('success', 'Exported Global Catalog & Adoption sheet (.xlsx).');
              }}
              className="h-9 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              Export Excel
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleBulkUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={bulkUploading}
              onClick={() => fileRef.current?.click()}
              className="h-9 px-3 text-xs font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              {bulkUploading ? 'Uploading...' : 'Bulk Excel'}
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="h-9 px-3.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add SKU
            </button>
          </div>
        </div>

        {/* Approved Keyword Filter Strip */}
        {filterChips.length > 0 && (
          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 mr-1">
              <Tag className="w-3 h-3" />
              Approved Scope:
            </span>
            <button
              type="button"
              onClick={() => setSelectedKeyword('all')}
              className={`h-7 px-2.5 text-[11px] font-semibold rounded-md border transition-colors ${
                selectedKeyword === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
              }`}
            >
              All ({items.length})
            </button>
            {filterChips.map((kw) => {
              const count = keywordCounts.get(kw) ?? 0;
              const active = selectedKeyword.toLowerCase() === kw.toLowerCase();
              return (
                <button
                  key={kw}
                  type="button"
                  onClick={() => setSelectedKeyword(kw)}
                  className={`h-7 px-2.5 text-[11px] font-semibold rounded-md border transition-colors tabular-nums ${
                    active
                      ? 'bg-indigo-700 text-white border-indigo-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-300 hover:text-indigo-800'
                  }`}
                >
                  {kw}
                  {count > 0 ? ` (${count})` : ''}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-xs text-rose-900">
          {errorMsg}
        </div>
      )}

      {bulkSummary && (
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <span className="font-semibold text-amber-800">
              {bulkSummary.savedCount} SKU{bulkSummary.savedCount === 1 ? '' : 's'} submitted for
              Super Admin approval before syncing to Global Inventory
            </span>
            {bulkSummary.rejected.length > 0 && (
              <div className="text-rose-700">
                {bulkSummary.rejected.length} rejected (outside approved scope or invalid):{' '}
                {bulkSummary.rejected
                  .slice(0, 4)
                  .map((r) => `${r.barcode}: ${r.reason}`)
                  .join(' · ')}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setBulkSummary(null)}
            className="text-slate-400 hover:text-slate-700"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {subView === 'approvals' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Submitted Catalog Approvals
              </h3>
              <p className="text-xs text-slate-500">
                {proposalCounts.pending} pending · {proposalCounts.approved} approved ·{' '}
                {proposalCounts.rejected} rejected
              </p>
            </div>
            <button
              type="button"
              disabled={loadingProposals}
              onClick={() => void fetchProposals()}
              className="h-8 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingProposals ? 'animate-spin' : ''}`} />
              Refresh Status
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  <th className="py-2.5 px-4">Product</th>
                  <th className="py-2.5 px-3">Barcode</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3 text-right">Proposed MRP</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Admin Notes</th>
                  <th className="py-2.5 px-4 text-right">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loadingProposals ? (
                  <tr>
                    <td colSpan={7} className="py-10 px-4 text-center text-slate-500">
                      Loading submitted proposals...
                    </td>
                  </tr>
                ) : proposals.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 px-4 text-center">
                      <p className="text-sm font-medium text-slate-900">
                        No catalog submissions yet
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        When you add or edit a SKU (or upload an Excel sheet), it will appear here
                        until reviewed by Super Admin.
                      </p>
                    </td>
                  </tr>
                ) : (
                  proposals.map((prop) => (
                    <tr key={prop.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">
                          {prop.proposedProduct.name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {prop.proposedProduct.brand || '—'} · {prop.proposedProduct.unit || 'pcs'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {prop.barcode}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded-md border ${
                            prop.actionType === 'create'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-sky-50 text-sky-800 border-sky-200'
                          }`}
                        >
                          {prop.actionType === 'create' ? 'New SKU' : 'Update'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatINR(prop.proposedProduct.mrp)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {prop.status === 'pending' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-amber-100 text-amber-900">
                            <Clock className="w-3 h-3" />
                            Pending Approval
                          </span>
                        )}
                        {prop.status === 'approved' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-emerald-100 text-emerald-900">
                            <CheckCircle2 className="w-3 h-3" />
                            Approved &amp; Synced
                          </span>
                        )}
                        {prop.status === 'rejected' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-rose-100 text-rose-900">
                            <XCircle className="w-3 h-3" />
                            Rejected
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 max-w-xs">
                        {prop.status === 'rejected' && prop.rejectionReason ? (
                          <span className="text-rose-700 font-medium">{prop.rejectionReason}</span>
                        ) : prop.status === 'approved' && prop.reviewedAtMs ? (
                          <span className="text-emerald-700">
                            Synced {formatDateTime(prop.reviewedAtMs)}
                          </span>
                        ) : (
                          <span className="text-slate-400">Awaiting review</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-500 whitespace-nowrap">
                        {formatDateTime(prop.updatedAtMs)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
      /* High-Density Sortable Catalog Table */
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    Product {renderSortIcon('name')}
                  </button>
                </th>
                <th className="py-2.5 px-3">Barcode</th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('brand')}
                    className="inline-flex items-center gap-1 hover:text-slate-900"
                  >
                    Brand {renderSortIcon('brand')}
                  </button>
                </th>
                <th className="py-2.5 px-3">Matched Keyword</th>
                <th className="py-2.5 px-3">Pack</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('mrp')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 ml-auto"
                  >
                    MRP {renderSortIcon('mrp')}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('basePrice')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 ml-auto"
                  >
                    Base Price {renderSortIcon('basePrice')}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">Shelf Adoption</th>
                <th className="py-2.5 px-3 text-right">30D Retail &amp; Sales</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('updatedAtMs')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 ml-auto"
                  >
                    Updated {renderSortIcon('updatedAtMs')}
                  </button>
                </th>
                <th className="py-2.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={11} className="py-14 text-center text-slate-500">
                    Syncing your keyword-scoped Global Catalog...
                  </td>
                </tr>
              ) : filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-14 px-4 text-center">
                    <Package className="w-6 h-6 text-slate-400 mx-auto" />
                    <p className="mt-2 text-sm font-semibold text-slate-800">
                      {items.length === 0
                        ? 'No Global Catalog SKUs match your approved keywords yet'
                        : 'No SKUs match your current filter'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      New products added by Super Admin matching your keywords appear here
                      automatically, or click Add SKU to publish directly.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => {
                  const proxyThumb =
                    p.imageUrl || (Array.isArray(p.images) && p.images.length > 0)
                      ? buildProxyImageUrl(p.barcode, 0)
                      : '';
                  return (
                  <tr key={p.barcode} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={() => setDetailProduct(p)}
                        className="flex items-center gap-2.5 text-left group"
                      >
                        {proxyThumb ? (
                          <img
                            src={proxyThumb}
                            alt=""
                            loading="lazy"
                            className="w-9 h-9 rounded-md object-contain border border-slate-200 bg-white shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                            <Package className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-900 group-hover:text-indigo-700 truncate max-w-[260px]">
                              {p.name}
                            </span>
                            {p.lastUpdatedByRole === 'super_admin' && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded">
                                Updated by Admin
                              </span>
                            )}
                          </div>
                          {p.category && (
                            <div className="text-[11px] text-slate-500 truncate">
                              {p.category}
                              {p.subCategory ? ` / ${p.subCategory}` : ''}
                            </div>
                          )}
                        </div>
                      </button>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {p.barcode}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                      {p.brand || '—'}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                        <ShieldCheck className="w-3 h-3" />
                        {p.matchedKeyword}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                      {p.variantLabel || p.unit}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {formatINR(p.mrp)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatINR(p.basePrice)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-slate-900">
                        {p.storesStocking ?? 0} stores
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {(p.totalUnitsOnShelf ?? 0).toLocaleString('en-IN')} units
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {p.avgRetailPrice !== null && p.avgRetailPrice !== undefined ? (
                        <div>
                          <span className="font-semibold text-slate-900">
                            {formatINR(p.avgRetailPrice)}
                          </span>
                          {p.mrpRealizationPct !== null && p.mrpRealizationPct !== undefined && (
                            <span
                              className={`ml-1 text-[10px] ${
                                p.mrpRealizationPct < 99.5
                                  ? 'text-rose-700'
                                  : p.mrpRealizationPct > 100.5
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              ({p.mrpRealizationPct.toFixed(0)}%)
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="text-slate-400">—</div>
                      )}
                      <div className="text-[10px]">
                        {p.isDormant || (p.unitsSold30d ?? 0) === 0 ? (
                          <span className="text-amber-700 font-semibold">Dormant · 0 sales</span>
                        ) : (
                          <span className="text-slate-500">
                            {Math.round(p.unitsSold30d ?? 0).toLocaleString('en-IN')} u sold
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                      {(() => {
                        const ms = safeTimestampToMillis(p.updatedAtMs || p.updatedAt);
                        return ms
                          ? new Date(ms).toLocaleDateString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                            })
                          : '—';
                      })()}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        className="h-7 px-2.5 text-[11px] font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md inline-flex items-center gap-1"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Add / Edit SKU Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                {editingBarcode ? `Edit SKU (${editingBarcode})` : 'Add New Brand SKU'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSku} className="p-5 overflow-y-auto space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Barcode / EAN *
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      required
                      disabled={Boolean(editingBarcode)}
                      value={form.barcode}
                      onChange={(e) => setForm((p) => ({ ...p, barcode: e.target.value }))}
                      className="w-full h-9 px-3 font-mono text-xs border border-slate-300 rounded-lg disabled:bg-slate-100 outline-none focus:border-indigo-700"
                    />
                    {!editingBarcode && (
                      <button
                        type="button"
                        onClick={() => setCameraTarget('barcode')}
                        aria-label="Scan barcode for new SKU"
                        title="Scan barcode with camera"
                        className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 transition-colors"
                      >
                        <Camera className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Company Scope
                  </label>
                  <input
                    type="text"
                    disabled
                    value={assignedCompany || 'Keyword-Scoped Account'}
                    className="w-full h-9 px-3 text-xs border border-slate-200 bg-slate-100 text-slate-600 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Product Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                    className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Brand *</label>
                  <input
                    type="text"
                    list="mfr-approved-brands"
                    required
                    value={form.brand}
                    onChange={(e) => setForm((p) => ({ ...p, brand: e.target.value }))}
                    placeholder="Must match approved scope"
                    className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                  <datalist id="mfr-approved-brands">
                    {Array.from(new Set([...assignedBrands, ...approvedKeywords])).map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Unit / Pack Size
                  </label>
                  <input
                    type="text"
                    value={form.unit}
                    onChange={(e) => setForm((p) => ({ ...p, unit: e.target.value }))}
                    placeholder="e.g. 500 ml, 100 g"
                    className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">MRP (₹) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={form.mrp}
                    onChange={(e) => setForm((p) => ({ ...p, mrp: e.target.value }))}
                    className="w-full h-9 px-3 text-xs tabular-nums border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Base Price (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.basePrice}
                    onChange={(e) => setForm((p) => ({ ...p, basePrice: e.target.value }))}
                    className="w-full h-9 px-3 text-xs tabular-nums border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <input
                    type="text"
                    value={form.category}
                    onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                    className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Sub-Category
                  </label>
                  <input
                    type="text"
                    value={form.subCategory}
                    onChange={(e) => setForm((p) => ({ ...p, subCategory: e.target.value }))}
                    className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Mfg Date</label>
                  <input
                    type="text"
                    value={form.mfgDate}
                    onChange={(e) => setForm((p) => ({ ...p, mfgDate: e.target.value }))}
                    placeholder="YYYY-MM-DD"
                    className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Expiry Date
                  </label>
                  <input
                    type="text"
                    value={form.expiryDate}
                    onChange={(e) => setForm((p) => ({ ...p, expiryDate: e.target.value }))}
                    placeholder="YYYY-MM-DD"
                    className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Shelf Life</label>
                  <input
                    type="text"
                    value={form.shelfLife}
                    onChange={(e) => setForm((p) => ({ ...p, shelfLife: e.target.value }))}
                    placeholder="e.g. 24 months"
                    className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
                <div className="sm:col-span-2 p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">Product Image</span>
                    {form.existingProxyImageUrl && !form.removeImage && (
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Product image attached
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              removeImage: true,
                              replacementImageUrl: '',
                            }))
                          }
                          className="text-[11px] font-medium text-rose-700 hover:underline"
                        >
                          Remove Image
                        </button>
                      </div>
                    )}
                    {form.existingProxyImageUrl && form.removeImage && (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-medium text-rose-700">
                          Existing image will be removed on save
                        </span>
                        <button
                          type="button"
                          onClick={() => setForm((p) => ({ ...p, removeImage: false }))}
                          className="text-[11px] font-medium text-indigo-700 hover:underline"
                        >
                          Keep existing photo
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-start gap-3">
                    {!form.removeImage &&
                    (form.replacementImageUrl.trim().startsWith('https://') ||
                      form.replacementImageUrl.trim().startsWith('data:image/') ||
                      form.existingProxyImageUrl) ? (
                      <img
                        src={
                          form.replacementImageUrl.trim().startsWith('https://') ||
                          form.replacementImageUrl.trim().startsWith('data:image/')
                            ? form.replacementImageUrl.trim()
                            : form.existingProxyImageUrl
                        }
                        alt={form.name || 'Product thumbnail'}
                        className="w-14 h-14 rounded-lg border border-slate-200 bg-white object-contain p-1 shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-lg border border-dashed border-slate-300 bg-white flex items-center justify-center text-slate-400 shrink-0">
                        <Package className="w-5 h-5" />
                      </div>
                    )}

                    <div className="flex-1 min-w-0">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {editingBarcode
                          ? 'Replace Image URL (optional)'
                          : 'Add Image URL (optional)'}
                      </label>
                      <input
                        type="url"
                        disabled={form.removeImage}
                        value={form.replacementImageUrl}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, replacementImageUrl: e.target.value }))
                        }
                        placeholder={
                          editingBarcode
                            ? 'Paste your official brand image link to replace current photo'
                            : 'Paste your official brand image URL (https://)'
                        }
                        className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg disabled:bg-slate-100 outline-none focus:border-indigo-700"
                      />
                      {editingBarcode && form.existingProxyImageUrl && !form.removeImage && (
                        <p className="mt-1 text-[11px] text-slate-500">
                          Leave blank to keep the current product image unchanged.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={form.description}
                    onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                    className="w-full p-2.5 text-xs border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Highlights (one per line)
                  </label>
                  <textarea
                    rows={2}
                    value={form.highlightsText}
                    onChange={(e) => setForm((p) => ({ ...p, highlightsText: e.target.value }))}
                    className="w-full p-2.5 text-xs border border-slate-300 rounded-lg outline-none focus:border-indigo-700"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-9 px-4 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 px-4 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg disabled:opacity-60"
                >
                  {saving ? 'Syncing...' : editingBarcode ? 'Update Live SKU' : 'Publish Live SKU'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ProductDetailsModal
        product={detailProduct}
        maskThirdPartyUrls
        onClose={() => setDetailProduct(null)}
      />

      <CameraBarcodeScanner
        open={cameraTarget !== null}
        mode="single"
        title={cameraTarget === 'search' ? 'Scan to Search Catalog' : 'Scan SKU Barcode'}
        onScan={(code) => {
          if (cameraTarget === 'search') {
            setSearchTerm(code);
          } else if (cameraTarget === 'barcode') {
            setForm((p) => ({ ...p, barcode: code }));
          }
          return {
            status: 'ok',
            title: `Scanned: ${code}`,
            barcode: code,
          };
        }}
        onClose={() => setCameraTarget(null)}
      />
    </div>
  );
}
