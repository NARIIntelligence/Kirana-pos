import { useMemo, useState } from 'react';
import { Building2, Mail, MessageSquare, Phone } from 'lucide-react';
import { updateManufacturerInquiryStatus } from '../../lib/firestoreOps';
import { InquiryStatus, ManufacturerInquiry } from '../../types/models';
import { formatDateTime } from '../../utils/format';

interface BrandRequestsTabProps {
  inquiries: ManufacturerInquiry[];
  loading: boolean;
  onJumpToManufacturers?: (search: string) => void;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const STATUS_OPTIONS: { value: InquiryStatus; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'listed', label: 'Listed' },
];

const STATUS_BADGE_STYLES: Record<InquiryStatus, string> = {
  new: 'bg-amber-50 text-amber-800 border-amber-200',
  contacted: 'bg-sky-50 text-sky-800 border-sky-200',
  listed: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

export function BrandRequestsTab({
  inquiries,
  loading,
  onJumpToManufacturers,
  onNotify,
}: BrandRequestsTabProps) {
  const [filter, setFilter] = useState<'all' | InquiryStatus>('all');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const counts = useMemo(() => {
    const result = { all: inquiries.length, new: 0, contacted: 0, listed: 0 };
    for (const item of inquiries) {
      result[item.status]++;
    }
    return result;
  }, [inquiries]);

  const filtered = useMemo(() => {
    if (filter === 'all') return inquiries;
    return inquiries.filter((item) => item.status === filter);
  }, [inquiries, filter]);

  const handleStatusChange = async (inquiryId: string, status: InquiryStatus) => {
    setUpdatingId(inquiryId);
    try {
      await updateManufacturerInquiryStatus(inquiryId, status);
      onNotify('success', 'Inquiry status updated.');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Failed to update brand request status.',
      );
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'new', 'contacted', 'listed'] as const).map((key) => {
            const label =
              key === 'all'
                ? `All (${counts.all})`
                : `${key.charAt(0).toUpperCase() + key.slice(1)} (${counts[key]})`;
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`h-8 px-3 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Loading brand catalog requests...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <Building2 className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="mt-2 text-sm font-medium text-slate-800">
            {inquiries.length === 0
              ? 'No brand or manufacturer catalog requests yet.'
              : `No requests with status "${filter}".`}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Inquiries submitted from the public landing page appear here in real time.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((inquiry) => (
            <div
              key={inquiry.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-2 min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-base font-semibold text-slate-900">
                    {inquiry.brandName}
                  </span>
                  <span
                    className={`px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide border rounded-md ${STATUS_BADGE_STYLES[inquiry.status]}`}
                  >
                    {inquiry.status}
                  </span>
                  {inquiry.category && (
                    <span className="text-xs text-slate-500">· {inquiry.category}</span>
                  )}
                  {inquiry.skuCount && (
                    <span className="font-mono text-xs text-slate-500">
                      · {inquiry.skuCount} SKUs
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600">
                  <span>
                    Contact: <strong className="font-medium text-slate-900">{inquiry.contactName}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Phone className="w-3 h-3 text-slate-400" />
                    {inquiry.phone}
                  </span>
                  {inquiry.email && (
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Mail className="w-3 h-3 text-slate-400" />
                      {inquiry.email}
                    </span>
                  )}
                  <span className="text-slate-400">
                    {inquiry.createdAtMs ? formatDateTime(inquiry.createdAtMs) : 'Just now'}
                  </span>
                </div>

                {inquiry.notes && (
                  <div className="flex items-start gap-1.5 text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
                    <MessageSquare className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span>{inquiry.notes}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onJumpToManufacturers && (
                  <button
                    type="button"
                    onClick={() => onJumpToManufacturers(inquiry.email || inquiry.brandName)}
                    className="h-9 px-3 text-xs font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg whitespace-nowrap transition-colors"
                  >
                    Assign Brand
                  </button>
                )}
                <label htmlFor={`status-${inquiry.id}`} className="text-xs text-slate-500">
                  Status:
                </label>
                <select
                  id={`status-${inquiry.id}`}
                  value={inquiry.status}
                  disabled={updatingId === inquiry.id}
                  onChange={(e) =>
                    void handleStatusChange(inquiry.id, e.target.value as InquiryStatus)
                  }
                  className="h-9 px-3 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-emerald-700 outline-none disabled:opacity-60"
                >
                  {STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
