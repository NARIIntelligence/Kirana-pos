import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  PauseCircle,
  Plus,
  Search,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react';
import { adminUpdateManufacturer } from '../../lib/firestoreOps';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import { GlobalProduct, ManufacturerStatus, UserProfile } from '../../types/models';
import { formatDateTime } from '../../utils/format';
import {
  extractDistinctCatalogSuggestions,
  extractKeywordSuggestions,
  matchesApprovedKeywords,
  normalizeBrandList,
  normalizeKeywordList,
} from '../../utils/manufacturerScope';

interface ManufacturersTabProps {
  manufacturers: UserProfile[];
  globalProducts: GlobalProduct[];
  loading: boolean;
  initialSearch?: string;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const STATUS_BADGES: Record<ManufacturerStatus, { label: string; cls: string }> = {
  pending_approval: {
    label: 'Pending Approval',
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  active: {
    label: 'Active',
    cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  suspended: {
    label: 'Suspended',
    cls: 'bg-rose-50 text-rose-800 border-rose-200',
  },
};

function splitTagsInput(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 2);
}

export function ManufacturersTab({
  manufacturers,
  globalProducts,
  loading,
  initialSearch = '',
  onNotify,
}: ManufacturersTabProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | ManufacturerStatus>('all');
  const [searchTerm, setSearchTerm] = useState(initialSearch);
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [draftCompany, setDraftCompany] = useState('');
  const [draftBrands, setDraftBrands] = useState<string[]>([]);
  const [brandInput, setBrandInput] = useState('');
  const [draftApprovedKeywords, setDraftApprovedKeywords] = useState<string[]>([]);
  const [approvedInput, setApprovedInput] = useState('');
  const [draftExcludedKeywords, setDraftExcludedKeywords] = useState<string[]>([]);
  const [excludedInput, setExcludedInput] = useState('');
  const [showPreviewList, setShowPreviewList] = useState(false);
  const [draftContactPerson, setDraftContactPerson] = useState('');
  const [draftContactPhone, setDraftContactPhone] = useState('');
  const [draftStatus, setDraftStatus] = useState<ManufacturerStatus>('pending_approval');
  const [savingUid, setSavingUid] = useState<string | null>(null);

  const catalogSuggestions = useMemo(
    () => extractDistinctCatalogSuggestions(globalProducts),
    [globalProducts],
  );

  const counts = useMemo(() => {
    const out = { all: manufacturers.length, pending_approval: 0, active: 0, suspended: 0 };
    for (const m of manufacturers) {
      const s = m.manufacturerStatus || 'pending_approval';
      out[s]++;
    }
    return out;
  }, [manufacturers]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return manufacturers.filter((m) => {
      const status = m.manufacturerStatus || 'pending_approval';
      if (statusFilter !== 'all' && status !== statusFilter) return false;
      if (!q) return true;
      const hay = [
        m.email,
        m.shopName,
        m.assignedCompanyName || '',
        m.contactPerson || '',
        m.contactPhone || '',
        ...(m.assignedBrands || []),
        ...(m.approvedKeywords || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [manufacturers, statusFilter, searchTerm]);

  const openEditor = (m: UserProfile) => {
    setEditingUid(m.uid);
    setDraftCompany(m.assignedCompanyName || m.shopName || '');
    setDraftBrands(m.assignedBrands ? [...m.assignedBrands] : []);
    setBrandInput('');
    setDraftApprovedKeywords(m.approvedKeywords ? [...m.approvedKeywords] : []);
    setApprovedInput('');
    setDraftExcludedKeywords(m.excludedKeywords ? [...m.excludedKeywords] : []);
    setExcludedInput('');
    setShowPreviewList(false);
    setDraftContactPerson(m.contactPerson || '');
    setDraftContactPhone(m.contactPhone || '');
    setDraftStatus(m.manufacturerStatus || 'pending_approval');
  };

  const closeEditor = () => {
    setEditingUid(null);
    setBrandInput('');
    setApprovedInput('');
    setExcludedInput('');
    setShowPreviewList(false);
  };

  const addDraftBrand = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    setDraftBrands((prev) => normalizeBrandList([...prev, clean]));
    setBrandInput('');
  };

  const addApprovedKeywords = (raw: string) => {
    const parts = splitTagsInput(raw);
    if (parts.length === 0) return;
    setDraftApprovedKeywords((prev) => normalizeKeywordList([...prev, ...parts]));
    setApprovedInput('');
  };

  const addExcludedKeywords = (raw: string) => {
    const parts = splitTagsInput(raw);
    if (parts.length === 0) return;
    setDraftExcludedKeywords((prev) => normalizeKeywordList([...prev, ...parts]));
    setExcludedInput('');
  };

  const handleSave = async (uid: string, nextStatus: ManufacturerStatus) => {
    // Include any uncommitted text still typed in the keyword boxes
    const finalApproved = approvedInput.trim()
      ? normalizeKeywordList([...draftApprovedKeywords, ...splitTagsInput(approvedInput)])
      : draftApprovedKeywords;
    const finalExcluded = excludedInput.trim()
      ? normalizeKeywordList([...draftExcludedKeywords, ...splitTagsInput(excludedInput)])
      : draftExcludedKeywords;

    setSavingUid(uid);
    try {
      await adminUpdateManufacturer(uid, {
        assignedCompanyName: draftCompany.trim(),
        assignedBrands: draftBrands,
        approvedKeywords: finalApproved,
        excludedKeywords: finalExcluded,
        manufacturerStatus: nextStatus,
        contactPerson: draftContactPerson.trim(),
        contactPhone: draftContactPhone.trim(),
      });
      onNotify(
        'success',
        nextStatus === 'active'
          ? 'Manufacturer approved and keyword scope activated.'
          : nextStatus === 'suspended'
            ? 'Manufacturer access suspended.'
            : 'Manufacturer assignments updated.',
      );
      closeEditor();
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingUid(null);
    }
  };

  const handleQuickSuspend = async (m: UserProfile) => {
    setSavingUid(m.uid);
    try {
      await adminUpdateManufacturer(m.uid, {
        assignedCompanyName: m.assignedCompanyName || '',
        assignedBrands: m.assignedBrands || [],
        approvedKeywords: m.approvedKeywords || [],
        excludedKeywords: m.excludedKeywords || [],
        manufacturerStatus: 'suspended',
      });
      onNotify('success', `${m.assignedCompanyName || m.email} suspended.`);
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingUid(null);
    }
  };

  const filteredBrandSuggestions = useMemo(() => {
    const q = brandInput.trim().toLowerCase();
    const existing = new Set(draftBrands.map((b) => b.toLowerCase()));
    return catalogSuggestions.brands
      .filter((b) => !existing.has(b.toLowerCase()) && (!q || b.toLowerCase().includes(q)))
      .slice(0, 8);
  }, [brandInput, catalogSuggestions.brands, draftBrands]);

  const filteredCompanySuggestions = useMemo(() => {
    const q = draftCompany.trim().toLowerCase();
    return catalogSuggestions.companies
      .filter((c) => !q || c.toLowerCase().includes(q))
      .slice(0, 6);
  }, [catalogSuggestions.companies, draftCompany]);

  const dynamicKeywordSuggestions = useMemo(() => {
    const existing = new Set(draftApprovedKeywords.map((k) => k.toLowerCase()));
    return extractKeywordSuggestions(globalProducts, draftCompany, 14).filter(
      (k) => !existing.has(k.toLowerCase()),
    );
  }, [draftApprovedKeywords, draftCompany, globalProducts]);

  // Live Instant Match Preview computed purely in memory against Global Catalog BEFORE saving
  const liveMatchPreview = useMemo(() => {
    if (!editingUid) return { total: 0, sample: [] as Array<{ product: GlobalProduct; matchedKeyword: string }> };
    const scopeProfile = {
      role: 'manufacturer',
      manufacturerStatus: 'active',
      assignedCompanyName: draftCompany.trim(),
      assignedBrands: draftBrands,
      approvedKeywords: approvedInput.trim()
        ? normalizeKeywordList([...draftApprovedKeywords, ...splitTagsInput(approvedInput)])
        : draftApprovedKeywords,
      excludedKeywords: excludedInput.trim()
        ? normalizeKeywordList([...draftExcludedKeywords, ...splitTagsInput(excludedInput)])
        : draftExcludedKeywords,
    };

    const matches: Array<{ product: GlobalProduct; matchedKeyword: string }> = [];
    for (const product of globalProducts) {
      const res = matchesApprovedKeywords(
        {
          name: product.name,
          brand: product.brand,
          companyName: product.companyName,
          variantLabel: product.variantLabel,
          attributes: product.attributes,
        },
        scopeProfile,
      );
      if (res.matched) {
        matches.push({ product, matchedKeyword: res.matchedKeyword || 'Match' });
      }
    }
    return {
      total: matches.length,
      sample: matches.slice(0, 12),
    };
  }, [
    editingUid,
    globalProducts,
    draftCompany,
    draftBrands,
    draftApprovedKeywords,
    draftExcludedKeywords,
    approvedInput,
    excludedInput,
  ]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'pending_approval', label: `Pending (${counts.pending_approval})` },
              { id: 'active', label: `Active (${counts.active})` },
              { id: 'suspended', label: `Suspended (${counts.suspended})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`h-8 px-3 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter by company, brand, keyword..."
            className="w-full h-9 pl-8 pr-3 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-indigo-700 outline-none"
          />
        </div>
      </div>

      <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl px-4 py-3 text-xs text-indigo-950 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Super Admin-approved keywords govern both the manufacturer&apos;s Global Catalog view and
          retailer POS sales analytics using strict word-boundary matching. Excluded keywords always
          override matches so unrelated SKUs never leak across companies.
        </p>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Loading manufacturer accounts...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <Building2 className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="mt-2 text-sm font-medium text-slate-800">
            {manufacturers.length === 0
              ? 'No manufacturer accounts yet.'
              : 'No manufacturer accounts match this filter.'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Brands requesting access from the Sign In &rarr; Manufacturer tab appear here in real
            time for verification.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((m) => {
            const status: ManufacturerStatus = m.manufacturerStatus || 'pending_approval';
            const badge = STATUS_BADGES[status];
            const isEditing = editingUid === m.uid;
            const busy = savingUid === m.uid;

            return (
              <div
                key={m.uid}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-slate-900">
                        {m.assignedCompanyName || m.shopName || m.email}
                      </span>
                      <span
                        className={`px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide border rounded-md ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span className="font-mono">{m.email}</span>
                      {m.contactPerson && <span>Contact: {m.contactPerson}</span>}
                      {m.contactPhone && <span className="font-mono">{m.contactPhone}</span>}
                      {m.createdAtMs > 0 && (
                        <span className="text-slate-400">
                          Requested {formatDateTime(m.createdAtMs)}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] font-medium text-slate-500">Brands:</span>
                      {m.assignedBrands && m.assignedBrands.length > 0 ? (
                        m.assignedBrands.map((b) => (
                          <span
                            key={b}
                            className="px-2 py-0.5 text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-md"
                          >
                            {b}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] italic text-slate-400">None</span>
                      )}
                      {m.approvedKeywords && m.approvedKeywords.length > 0 && (
                        <>
                          <span className="text-[11px] font-medium text-slate-500 ml-2">
                            Approved Keywords:
                          </span>
                          {m.approvedKeywords.map((kw) => (
                            <span
                              key={kw}
                              className="px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md"
                            >
                              {kw}
                            </span>
                          ))}
                        </>
                      )}
                      {m.excludedKeywords && m.excludedKeywords.length > 0 && (
                        <>
                          <span className="text-[11px] font-medium text-slate-500 ml-2">
                            Excluded:
                          </span>
                          {m.excludedKeywords.map((ex) => (
                            <span
                              key={ex}
                              className="px-2 py-0.5 text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 rounded-md line-through"
                            >
                              {ex}
                            </span>
                          ))}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => openEditor(m)}
                        className="h-9 px-3.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {status === 'pending_approval' ? 'Review & Approve' : 'Edit Scope & Keywords'}
                      </button>
                    )}
                    {status === 'active' && !isEditing && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleQuickSuspend(m)}
                        className="h-9 px-3 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg inline-flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
                      >
                        <PauseCircle className="w-3.5 h-3.5" />
                        Suspend
                      </button>
                    )}
                  </div>
                </div>

                {isEditing && (
                  <div className="border-t border-slate-200 pt-4 space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor={`mfg-co-${m.uid}`}
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          Assigned Company Name (exact legal match)
                        </label>
                        <input
                          id={`mfg-co-${m.uid}`}
                          type="text"
                          value={draftCompany}
                          onChange={(e) => setDraftCompany(e.target.value)}
                          placeholder="e.g. Hindustan Unilever Limited"
                          className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg focus:border-indigo-700 outline-none"
                        />
                        {filteredCompanySuggestions.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {filteredCompanySuggestions.map((company) => (
                              <button
                                key={company}
                                type="button"
                                onClick={() => setDraftCompany(company)}
                                className="px-2 py-0.5 text-[11px] bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-800 border border-slate-200 rounded"
                              >
                                {company}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor={`mfg-cp-${m.uid}`}
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            Contact Person
                          </label>
                          <input
                            id={`mfg-cp-${m.uid}`}
                            type="text"
                            value={draftContactPerson}
                            onChange={(e) => setDraftContactPerson(e.target.value)}
                            className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg focus:border-indigo-700 outline-none"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`mfg-ph-${m.uid}`}
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            Phone
                          </label>
                          <input
                            id={`mfg-ph-${m.uid}`}
                            type="tel"
                            value={draftContactPhone}
                            onChange={(e) => setDraftContactPhone(e.target.value)}
                            className="w-full h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:border-indigo-700 outline-none"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Assigned Brands */}
                    <div>
                      <label
                        htmlFor={`mfg-br-${m.uid}`}
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Assigned Brands (exact match tags)
                      </label>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {draftBrands.map((brand) => (
                          <span
                            key={brand}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-md"
                          >
                            {brand}
                            <button
                              type="button"
                              aria-label={`Remove ${brand}`}
                              onClick={() =>
                                setDraftBrands((prev) => prev.filter((item) => item !== brand))
                              }
                              className="text-indigo-500 hover:text-indigo-900"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                        {draftBrands.length === 0 && (
                          <span className="text-xs text-slate-400 italic">
                            No brand tags added yet.
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <input
                          id={`mfg-br-${m.uid}`}
                          type="text"
                          value={brandInput}
                          onChange={(e) => setBrandInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addDraftBrand(brandInput);
                            }
                          }}
                          placeholder="Type brand name and press Enter..."
                          className="flex-1 h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg focus:border-indigo-700 outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => addDraftBrand(brandInput)}
                          className="h-9 px-3 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg inline-flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Brand
                        </button>
                      </div>
                      {filteredBrandSuggestions.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <span className="text-[11px] text-slate-400 self-center">
                            Catalog brands:
                          </span>
                          {filteredBrandSuggestions.map((b) => (
                            <button
                              key={b}
                              type="button"
                              onClick={() => addDraftBrand(b)}
                              className="px-2 py-0.5 text-[11px] bg-white hover:bg-indigo-50 text-slate-700 hover:text-indigo-800 border border-slate-200 rounded"
                            >
                              + {b}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Approved & Excluded Keywords */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
                      <div className="space-y-2">
                        <label
                          htmlFor={`mfg-kw-${m.uid}`}
                          className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900"
                        >
                          <Tag className="w-3.5 h-3.5 text-emerald-700" />
                          Approved Keywords (word-boundary matched across catalog &amp; POS sales)
                        </label>
                        <div className="flex flex-wrap gap-1.5 min-h-[26px]">
                          {draftApprovedKeywords.map((kw) => (
                            <span
                              key={kw}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md"
                            >
                              {kw}
                              <button
                                type="button"
                                aria-label={`Remove approved keyword ${kw}`}
                                onClick={() =>
                                  setDraftApprovedKeywords((prev) =>
                                    prev.filter((item) => item !== kw),
                                  )
                                }
                                className="text-emerald-600 hover:text-emerald-950"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                          {draftApprovedKeywords.length === 0 && (
                            <span className="text-[11px] text-slate-400 italic">
                              Add keywords like &quot;Dove, Surf Excel, Rin&quot; (comma-separated).
                            </span>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <input
                            id={`mfg-kw-${m.uid}`}
                            type="text"
                            value={approvedInput}
                            onChange={(e) => setApprovedInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                addApprovedKeywords(approvedInput);
                              }
                            }}
                            placeholder="Comma-separated keywords, press Enter..."
                            className="flex-1 h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => addApprovedKeywords(approvedInput)}
                            className="h-9 px-3 text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add
                          </button>
                        </div>
                        {dynamicKeywordSuggestions.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            <span className="text-[11px] text-slate-400 self-center">
                              Suggestions:
                            </span>
                            {dynamicKeywordSuggestions.slice(0, 8).map((s) => (
                              <button
                                key={s}
                                type="button"
                                onClick={() => addApprovedKeywords(s)}
                                className="px-2 py-0.5 text-[11px] bg-slate-50 hover:bg-emerald-50 text-slate-700 hover:text-emerald-900 border border-slate-200 rounded"
                              >
                                + {s}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="space-y-2">
                        <label
                          htmlFor={`mfg-ex-${m.uid}`}
                          className="block text-xs font-semibold text-rose-900"
                        >
                          Excluded Keywords (blocks false-positive matches)
                        </label>
                        <div className="flex flex-wrap gap-1.5 min-h-[26px]">
                          {draftExcludedKeywords.map((ex) => (
                            <span
                              key={ex}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold bg-rose-50 text-rose-800 border border-rose-200 rounded-md"
                            >
                              {ex}
                              <button
                                type="button"
                                aria-label={`Remove excluded keyword ${ex}`}
                                onClick={() =>
                                  setDraftExcludedKeywords((prev) =>
                                    prev.filter((item) => item !== ex),
                                  )
                                }
                                className="text-rose-500 hover:text-rose-900"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                          {draftExcludedKeywords.length === 0 && (
                            <span className="text-[11px] text-slate-400 italic">
                              Optional negative terms (always override approved matches).
                            </span>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <input
                            id={`mfg-ex-${m.uid}`}
                            type="text"
                            value={excludedInput}
                            onChange={(e) => setExcludedInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                addExcludedKeywords(excludedInput);
                              }
                            }}
                            placeholder="Exclude terms (comma-separated)..."
                            className="flex-1 h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg focus:border-rose-700 outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => addExcludedKeywords(excludedInput)}
                            className="h-9 px-3 text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Exclude
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Live Instant Match Preview Panel */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs">
                          <Eye className="w-4 h-4 text-slate-600" />
                          <span className="font-semibold text-slate-900">
                            Instant Match Preview:
                          </span>
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              liveMatchPreview.total > 0 ? 'text-emerald-700' : 'text-slate-500'
                            }`}
                          >
                            {liveMatchPreview.total} / {globalProducts.length}
                          </span>
                          <span className="text-slate-600">
                            Global Catalog SKU{liveMatchPreview.total === 1 ? '' : 's'} will be visible
                          </span>
                        </div>
                        {liveMatchPreview.total > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowPreviewList((v) => !v)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900"
                          >
                            {showPreviewList ? 'Hide Sample' : 'Inspect Sample SKUs'}
                            {showPreviewList ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      {showPreviewList && liveMatchPreview.sample.length > 0 && (
                        <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                          <table className="w-full text-left text-[11px]">
                            <thead className="bg-slate-100 text-slate-600">
                              <tr>
                                <th className="px-2.5 py-1.5 font-semibold">Product</th>
                                <th className="px-2.5 py-1.5 font-semibold">Brand</th>
                                <th className="px-2.5 py-1.5 font-semibold">Barcode</th>
                                <th className="px-2.5 py-1.5 font-semibold">Matched By</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {liveMatchPreview.sample.map(({ product, matchedKeyword }) => (
                                <tr key={product.barcode}>
                                  <td className="px-2.5 py-1.5 text-slate-900 font-medium">
                                    {product.name}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-slate-600">{product.brand || '—'}</td>
                                  <td className="px-2.5 py-1.5 font-mono text-slate-500">
                                    {product.barcode}
                                  </td>
                                  <td className="px-2.5 py-1.5">
                                    <span className="px-1.5 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded font-semibold">
                                      {matchedKeyword}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {liveMatchPreview.total > liveMatchPreview.sample.length && (
                            <div className="px-2.5 py-1.5 text-[11px] text-slate-500 bg-slate-50 border-t border-slate-100">
                              Showing first {liveMatchPreview.sample.length} of {liveMatchPreview.total} matches.
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={closeEditor}
                        className="h-9 px-3.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 rounded-lg"
                      >
                        Cancel
                      </button>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSave(m.uid, draftStatus)}
                          className="h-9 px-3.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-60"
                        >
                          Save Changes
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSave(m.uid, 'active')}
                          className="h-9 px-4 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Approve &amp; Activate
                        </button>
                        {draftStatus !== 'suspended' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSave(m.uid, 'suspended')}
                            className="h-9 px-3.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg disabled:opacity-60"
                          >
                            Suspend
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

