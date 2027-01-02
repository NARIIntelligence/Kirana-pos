import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  RefreshCw,
  Search,
  Store,
  X,
  XCircle,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import {
  CatalogApprovalCounts,
  CatalogApprovalProposal,
  CatalogApprovalSource,
  CatalogApprovalStatus,
} from '../../types/models';
import { computeCatalogFieldDiffs } from '../../utils/catalogApproval';
import { formatDateTime, formatINR } from '../../utils/format';

interface CatalogApprovalsTabProps {
  onNotify: (kind: 'success' | 'error', text: string) => void;
  onPendingCountChange?: (pendingCount: number) => void;
}

interface EditDraft {
  name: string;
  brand: string;
  companyName: string;
  category: string;
  mrp: string;
  basePrice: string;
  unit: string;
  shelfLife: string;
}

export function CatalogApprovalsTab({
  onNotify,
  onPendingCountChange,
}: CatalogApprovalsTabProps) {
  const [statusFilter, setStatusFilter] = useState<CatalogApprovalStatus | 'all'>('pending');
  const [sourceFilter, setSourceFilter] = useState<CatalogApprovalSource | 'all'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const [items, setItems] = useState<CatalogApprovalProposal[]>([]);
  const [counts, setCounts] = useState<CatalogApprovalCounts>({
    pending: 0,
    approved: 0,
    rejected: 0,
    retailerConsensusPending: 0,
    manufacturerPending: 0,
  });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedContributors, setExpandedContributors] = useState<Set<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkApproving, setBulkApproving] = useState(false);

  const fetchApprovals = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Session expired. Please sign in again.');
      const token = await user.getIdToken();
      const qs = new URLSearchParams({
        status: statusFilter,
        source: sourceFilter,
      }).toString();

      const resp = await fetch(`/api/admin/catalog-approvals?${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await resp.json().catch(() => ({}))) as {
        items?: CatalogApprovalProposal[];
        counts?: CatalogApprovalCounts;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `Failed to load catalog approvals (${resp.status}).`);
      }

      const nextItems = Array.isArray(data.items) ? data.items : [];
      const nextCounts: CatalogApprovalCounts = data.counts ?? {
        pending: 0,
        approved: 0,
        rejected: 0,
        retailerConsensusPending: 0,
        manufacturerPending: 0,
      };
      setItems(nextItems);
      setCounts(nextCounts);
      setSelectedIds(new Set());
      onPendingCountChange?.(nextCounts.pending);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load catalog approval queue.');
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange, sourceFilter, statusFilter]);

  useEffect(() => {
    void fetchApprovals();
  }, [fetchApprovals]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const p = item.proposedProduct;
      const haystack = `${item.barcode} ${p.name} ${p.brand} ${p.companyName ?? ''} ${p.category} ${item.submittedByCompany ?? ''} ${item.submittedByEmail ?? ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [items, searchTerm]);

  const pendingInView = useMemo(
    () => filteredItems.filter((i) => i.status === 'pending'),
    [filteredItems],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllPending = () => {
    if (selectedIds.size === pendingInView.length && pendingInView.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(pendingInView.map((i) => i.id)));
    }
  };

  const toggleContributorsDrawer = (id: string) => {
    setExpandedContributors((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const startEditing = (proposal: CatalogApprovalProposal) => {
    const p = proposal.proposedProduct;
    setEditingId(proposal.id);
    setRejectingId(null);
    setEditDraft({
      name: p.name || '',
      brand: p.brand || '',
      companyName: p.companyName || proposal.submittedByCompany || '',
      category: p.category || '',
      mrp: String(p.mrp ?? 0),
      basePrice: String(p.basePrice ?? 0),
      unit: p.unit || 'pcs',
      shelfLife: p.shelfLife || '',
    });
  };

  const handleApprove = async (proposal: CatalogApprovalProposal, withDraft: boolean) => {
    setBusyId(proposal.id);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Session expired. Please sign in again.');
      const token = await user.getIdToken();

      const overrides =
        withDraft && editDraft
          ? {
              name: editDraft.name.trim(),
              brand: editDraft.brand.trim(),
              companyName: editDraft.companyName.trim(),
              category: editDraft.category.trim(),
              mrp: Number(editDraft.mrp) || 0,
              basePrice: Number(editDraft.basePrice) || 0,
              unit: editDraft.unit.trim() || 'pcs',
              shelfLife: editDraft.shelfLife.trim(),
            }
          : undefined;

      const resp = await fetch(
        `/api/admin/catalog-approvals/${encodeURIComponent(proposal.id)}/approve`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(overrides ? { overrides } : {}),
        },
      );
      const data = (await resp.json().catch(() => ({}))) as { error?: string; barcode?: string };
      if (!resp.ok) {
        throw new Error(data.error || `Approval failed (${resp.status}).`);
      }

      setEditingId(null);
      setEditDraft(null);
      onNotify(
        'success',
        `Approved "${overrides?.name || proposal.proposedProduct.name}" (${proposal.barcode}) and synced to Global Catalog.`,
      );
      await fetchApprovals();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to approve proposal.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (proposal: CatalogApprovalProposal) => {
    setBusyId(proposal.id);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Session expired. Please sign in again.');
      const token = await user.getIdToken();

      const resp = await fetch(
        `/api/admin/catalog-approvals/${encodeURIComponent(proposal.id)}/reject`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ reason: rejectReason.trim() }),
        },
      );
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || `Rejection failed (${resp.status}).`);
      }

      setRejectingId(null);
      setRejectReason('');
      onNotify('success', `Rejected proposal for ${proposal.barcode}.`);
      await fetchApprovals();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to reject proposal.');
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkApprove = async () => {
    if (selectedIds.size === 0 || bulkApproving) return;
    setBulkApproving(true);
    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Session expired. Please sign in again.');
      const token = await user.getIdToken();

      const resp = await fetch('/api/admin/catalog-approvals/bulk-approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ ids: Array.from(selectedIds) }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        approvedCount?: number;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `Bulk approval failed (${resp.status}).`);
      }

      const approvedCount = Number(data.approvedCount ?? 0);
      onNotify(
        'success',
        `Approved ${approvedCount} proposal${approvedCount === 1 ? '' : 's'} and synced to Global Catalog.`,
      );
      await fetchApprovals();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Bulk approval failed.');
    } finally {
      setBulkApproving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-bold text-slate-900">Catalog Approval Queue</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Review retailer multi-shop custom SKU consensus (2+ distinct shops) and manufacturer
              catalog updates before pushing them live to <span className="font-mono">global_products</span>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {selectedIds.size > 0 && (
              <button
                type="button"
                disabled={bulkApproving}
                onClick={() => void handleBulkApprove()}
                className="h-9 px-3.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60 whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {bulkApproving
                  ? 'Approving...'
                  : `Approve Selected (${selectedIds.size})`}
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchApprovals()}
              className="h-9 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="pt-3 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Source filter */}
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg gap-0.5">
              {(
                [
                  ['all', `All Sources`],
                  ['retailer_consensus', `Retailer Consensus (${counts.retailerConsensusPending})`],
                  ['manufacturer', `Manufacturer Updates (${counts.manufacturerPending})`],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setSourceFilter(val)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    sourceFilter === val
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Status filter */}
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg gap-0.5">
              {(
                [
                  ['pending', `Pending (${counts.pending})`],
                  ['approved', `Approved (${counts.approved})`],
                  ['rejected', `Rejected (${counts.rejected})`],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setStatusFilter(val)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === val
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search barcode, name, brand, company..."
              className="w-full h-9 pl-8 pr-3 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:border-emerald-700 outline-none"
            />
          </div>
        </div>

        {pendingInView.length > 0 && (
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={selectedIds.size === pendingInView.length && pendingInView.length > 0}
                onChange={toggleSelectAllPending}
                className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
              />
              <span className="font-medium">
                Select all {pendingInView.length} pending in view
              </span>
            </label>
            <span className="tabular-nums text-slate-500">
              Showing {filteredItems.length} proposal{filteredItems.length === 1 ? '' : 's'}
            </span>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-xs text-rose-900">
          {errorMsg}
        </div>
      )}

      {/* Proposal Cards */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="bg-white border border-slate-200 rounded-xl p-5 animate-pulse">
              <div className="h-4 bg-slate-100 rounded w-1/3 mb-3" />
              <div className="h-20 bg-slate-100 rounded w-full" />
            </div>
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl py-16 px-4 text-center">
          <p className="text-sm font-semibold text-slate-900">
            No {statusFilter === 'all' ? '' : statusFilter} catalog proposals
          </p>
          <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
            {statusFilter === 'pending'
              ? 'When 2 or more distinct retailers save the same custom barcode, or when a manufacturer submits a catalog change, it will appear here for review.'
              : 'Try switching the status or source filter above.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredItems.map((proposal) => {
            const isPending = proposal.status === 'pending';
            const isConsensus = proposal.sourceType === 'retailer_consensus';
            const diffs = computeCatalogFieldDiffs(proposal.currentGlobal, proposal.proposedProduct);
            const isEditing = editingId === proposal.id && editDraft !== null;
            const isRejecting = rejectingId === proposal.id;
            const isBusy = busyId === proposal.id;
            const contributorsOpen = expandedContributors.has(proposal.id);

            return (
              <div
                key={proposal.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                {/* Card Header */}
                <div className="px-4 py-3.5 border-b border-slate-100 flex flex-wrap items-start justify-between gap-3 bg-slate-50/70">
                  <div className="flex items-start gap-3 min-w-0">
                    {isPending && (
                      <input
                        type="checkbox"
                        checked={selectedIds.has(proposal.id)}
                        onChange={() => toggleSelect(proposal.id)}
                        aria-label={`Select proposal ${proposal.barcode}`}
                        className="mt-1 w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-700 shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isConsensus ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-amber-100 text-amber-900 border border-amber-200">
                            <Store className="w-3 h-3" />
                            Retailer Consensus ({proposal.contributorCount ?? proposal.contributorsSummary?.length ?? 2} Shops)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-indigo-100 text-indigo-900 border border-indigo-200">
                            <Building2 className="w-3 h-3" />
                            Manufacturer: {proposal.submittedByCompany || proposal.submittedByEmail || 'Brand Partner'}
                          </span>
                        )}

                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-md border ${
                            proposal.actionType === 'create'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-sky-50 text-sky-800 border-sky-200'
                          }`}
                        >
                          {proposal.actionType === 'create' ? 'New Global SKU' : 'Update Existing SKU'}
                        </span>

                        {proposal.status === 'approved' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-emerald-100 text-emerald-900">
                            <CheckCircle2 className="w-3 h-3" />
                            Approved &amp; Synced
                          </span>
                        )}
                        {proposal.status === 'rejected' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md bg-rose-100 text-rose-900">
                            <XCircle className="w-3 h-3" />
                            Rejected
                          </span>
                        )}
                      </div>

                      <h2 className="mt-1.5 text-sm font-bold text-slate-900 truncate">
                        {proposal.proposedProduct.name}
                      </h2>
                      <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-mono font-medium text-slate-700">
                          Barcode: {proposal.barcode}
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="w-3 h-3" />
                          Updated {formatDateTime(proposal.updatedAtMs)}
                        </span>
                        {proposal.submittedByEmail && (
                          <span>By {proposal.submittedByEmail}</span>
                        )}
                        {proposal.imageAction === 'replace' && (
                          <span className="text-indigo-700 font-medium">Includes image update</span>
                        )}
                        {proposal.imageAction === 'remove' && (
                          <span className="text-rose-700 font-medium">Requests image removal</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Quick Actions */}
                  {isPending && !isEditing && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => startEditing(proposal)}
                        className="h-8 px-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setRejectingId(isRejecting ? null : proposal.id);
                          setRejectReason('');
                        }}
                        className="h-8 px-2.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" />
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleApprove(proposal, false)}
                        className="h-8 px-3 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {isBusy ? 'Syncing...' : 'Approve & Push to Global'}
                      </button>
                    </div>
                  )}
                </div>

                {/* Inline Rejection Reason Prompt */}
                {isRejecting && (
                  <div className="px-4 py-3 bg-rose-50/70 border-b border-rose-200 flex flex-col sm:flex-row sm:items-center gap-2">
                    <input
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Optional rejection reason (visible to manufacturer if applicable)..."
                      className="flex-1 h-9 px-3 text-xs bg-white border border-rose-300 rounded-lg outline-none focus:border-rose-600"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setRejectingId(null)}
                        className="h-9 px-3 text-xs font-medium text-slate-600 hover:text-slate-900"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleReject(proposal)}
                        className="h-9 px-3.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg disabled:opacity-60"
                      >
                        {isBusy ? 'Rejecting...' : 'Confirm Reject'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Inline Edit Form Before Approve */}
                {isEditing && editDraft ? (
                  <div className="p-4 bg-emerald-50/40 border-b border-emerald-100 space-y-3">
                    <div className="text-xs font-semibold text-emerald-900">
                      Edit fields before approving &amp; pushing to Global Catalog
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">Product Name *</span>
                        <input
                          type="text"
                          value={editDraft.name}
                          onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                          className="mt-1 w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">Brand</span>
                        <input
                          type="text"
                          value={editDraft.brand}
                          onChange={(e) => setEditDraft({ ...editDraft, brand: e.target.value })}
                          className="mt-1 w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">Company</span>
                        <input
                          type="text"
                          value={editDraft.companyName}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, companyName: e.target.value })
                          }
                          className="mt-1 w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">Category</span>
                        <input
                          type="text"
                          value={editDraft.category}
                          onChange={(e) => setEditDraft({ ...editDraft, category: e.target.value })}
                          className="mt-1 w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">MRP (₹)</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={editDraft.mrp}
                          onChange={(e) => setEditDraft({ ...editDraft, mrp: e.target.value })}
                          className="mt-1 w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs tabular-nums outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">Base Price (₹)</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={editDraft.basePrice}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, basePrice: e.target.value })
                          }
                          className="mt-1 w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs tabular-nums outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">Unit / Pack</span>
                        <input
                          type="text"
                          value={editDraft.unit}
                          onChange={(e) => setEditDraft({ ...editDraft, unit: e.target.value })}
                          className="mt-1 w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">Shelf Life</span>
                        <input
                          type="text"
                          value={editDraft.shelfLife}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, shelfLife: e.target.value })
                          }
                          className="mt-1 w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg text-xs outline-none focus:border-emerald-700"
                        />
                      </label>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(null);
                          setEditDraft(null);
                        }}
                        className="h-8 px-3 text-xs font-medium text-slate-600 hover:text-slate-900"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || !editDraft.name.trim()}
                        onClick={() => void handleApprove(proposal, true)}
                        className="h-8 px-3.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {isBusy ? 'Saving...' : 'Save Edits & Approve to Global'}
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Side-by-Side Diff Table */
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-white text-[11px] font-semibold text-slate-500">
                          <th className="py-2 px-4 w-40">Field</th>
                          <th className="py-2 px-4">Current Global Value</th>
                          <th className="py-2 px-4">Proposed Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {diffs.map((row) => (
                          <tr
                            key={row.field}
                            className={row.changed ? 'bg-amber-50/45' : 'bg-white'}
                          >
                            <td className="py-2 px-4 font-medium text-slate-600">{row.label}</td>
                            <td className="py-2 px-4 text-slate-500 tabular-nums">
                              {row.currentValue}
                            </td>
                            <td
                              className={`py-2 px-4 tabular-nums ${
                                row.changed
                                  ? 'font-semibold text-emerald-900'
                                  : 'text-slate-700'
                              }`}
                            >
                              {row.proposedValue}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Review Audit Info (for Approved / Rejected) */}
                {!isPending && (proposal.reviewedByEmail || proposal.rejectionReason) && (
                  <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      Reviewed by <span className="font-medium">{proposal.reviewedByEmail || 'Admin'}</span>
                      {proposal.reviewedAtMs ? ` on ${formatDateTime(proposal.reviewedAtMs)}` : ''}
                    </div>
                    {proposal.rejectionReason && (
                      <div className="text-rose-700 font-medium">
                        Reason: {proposal.rejectionReason}
                      </div>
                    )}
                  </div>
                )}

                {/* Expandable Retailer Submissions Drawer */}
                {isConsensus &&
                  Array.isArray(proposal.contributorsSummary) &&
                  proposal.contributorsSummary.length > 0 && (
                    <div className="border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => toggleContributorsDrawer(proposal.id)}
                        className="w-full px-4 py-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-between transition-colors"
                      >
                        <span>
                          View Retailer Submissions ({proposal.contributorsSummary.length})
                        </span>
                        {contributorsOpen ? (
                          <ChevronUp className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400" />
                        )}
                      </button>

                      {contributorsOpen && (
                        <div className="px-4 pb-3 overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs border border-slate-200 rounded-lg overflow-hidden">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                                <th className="py-1.5 px-3">Retailer Shop</th>
                                <th className="py-1.5 px-3">Submitted Name</th>
                                <th className="py-1.5 px-3">Brand</th>
                                <th className="py-1.5 px-3">Category</th>
                                <th className="py-1.5 px-3 text-right">MRP</th>
                                <th className="py-1.5 px-3">Unit</th>
                                <th className="py-1.5 px-3 text-right">Updated</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {proposal.contributorsSummary.map((c) => (
                                <tr key={c.retailerUid} className="bg-white">
                                  <td className="py-1.5 px-3 font-medium text-slate-900">
                                    {c.shopName}
                                  </td>
                                  <td className="py-1.5 px-3 text-slate-700">{c.name}</td>
                                  <td className="py-1.5 px-3 text-slate-600">{c.brand || '—'}</td>
                                  <td className="py-1.5 px-3 text-slate-600">
                                    {c.category || '—'}
                                  </td>
                                  <td className="py-1.5 px-3 text-right tabular-nums text-slate-900">
                                    {formatINR(c.mrp)}
                                  </td>
                                  <td className="py-1.5 px-3 text-slate-600">{c.unit || 'pcs'}</td>
                                  <td className="py-1.5 px-3 text-right tabular-nums text-slate-500">
                                    {formatDateTime(c.updatedAtMs)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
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
