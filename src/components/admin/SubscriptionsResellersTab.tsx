import { collection, onSnapshot } from 'firebase/firestore';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  Handshake,
  IndianRupee,
  Save,
  Search,
  Settings,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useSubscriptionConfig } from '../../hooks/useSubscriptionConfig';
import { db } from '../../lib/firebase';
import {
  adminConvertRetailerToReseller,
  adminUpdateResellerStatus,
  adminUpdateRetailerSubscription,
  approveSubscriptionPayment,
  mapResellerCommissionDoc,
  mapSubscriptionPaymentDoc,
  mapUserProfileData,
  markCommissionsBatchPaid,
  rejectSubscriptionPayment,
  saveSubscriptionConfig,
} from '../../lib/firestoreOps';
import type {
  ResellerCommission,
  SubscriptionConfig,
  SubscriptionPayment,
  SubscriptionPlan,
  SubscriptionStatus,
  UserProfile,
} from '../../types/models';
import { formatDateTime, formatINR, round2 } from '../../utils/format';
import {
  buildResellerPayoutSummaries,
  buildResellerPayoutsCsv,
  computeCommissionAmount,
  computeResellerPayoutTotals,
  computeTieredResellerCommission,
  computeYearlyBasePrice,
  computeYearlyPrice,
  computeYearlySavings,
  filterCommissionsByPayoutStatus,
  filterResellerSummariesByPayoutStatus,
  formatShortDate,
  hasPriorApprovedPayment,
  isValidUtrNumber,
  validateSubscriptionConfig,
  type PayoutFilterStatus,
  type ResellerPayoutSummaryRow,
} from '../../utils/subscription';
import { UpiQrCode } from '../UpiQrCode';
import { YouTubeEmbedCard } from '../YouTubeEmbedCard';

type SubTab = 'settings' | 'payments' | 'payouts' | 'resellers';

interface SubscriptionsResellersTabProps {
  adminEmail: string;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function SubscriptionsResellersTab({
  adminEmail,
  onNotify,
}: SubscriptionsResellersTabProps) {
  const { config: liveConfig } = useSubscriptionConfig();
  const [subTab, setSubTab] = useState<SubTab>('settings');

  // Config draft state
  const [draft, setDraft] = useState<SubscriptionConfig>(liveConfig);
  const [savingConfig, setSavingConfig] = useState(false);

  // Live collections
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [commissions, setCommissions] = useState<ResellerCommission[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);

  // UI filters & action state
  const [busyId, setBusyId] = useState<string | null>(null);
  const [retailerSearch, setRetailerSearch] = useState('');
  const [payoutFilter, setPayoutFilter] = useState<PayoutFilterStatus>('all');
  const [payoutSearch, setPayoutSearch] = useState('');
  const [copiedUpiKey, setCopiedUpiKey] = useState<string | null>(null);
  const [rejectModal, setRejectModal] = useState<{ payment: SubscriptionPayment; note: string } | null>(null);
  const [batchPayoutModal, setBatchPayoutModal] = useState<{
    summary: ResellerPayoutSummaryRow;
    selectedIds: string[];
    upiId: string;
    paidAmount: string;
    utr: string;
    note: string;
  } | null>(null);
  const [editRetailer, setEditRetailer] = useState<{
    user: UserProfile;
    status: SubscriptionStatus;
    plan: SubscriptionPlan;
    expiryDate: string;
  } | null>(null);
  const [convertTarget, setConvertTarget] = useState<UserProfile | null>(null);

  useEffect(() => {
    setDraft(liveConfig);
  }, [liveConfig]);

  useEffect(() => {
    setLoading(true);
    let done = 0;
    const mark = () => {
      done++;
      if (done >= 3) setLoading(false);
    };

    const unsubPayments = onSnapshot(
      collection(db, 'subscription_payments'),
      (snap) => {
        const list = snap.docs
          .map((d) => mapSubscriptionPaymentDoc(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.submittedAtMs - a.submittedAtMs);
        setPayments(list);
        mark();
      },
      () => mark(),
    );

    const unsubComm = onSnapshot(
      collection(db, 'reseller_commissions'),
      (snap) => {
        const list = snap.docs
          .map((d) => mapResellerCommissionDoc(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setCommissions(list);
        mark();
      },
      () => mark(),
    );

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const list = snap.docs
          .map((d) => mapUserProfileData(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setAllUsers(list);
        mark();
      },
      () => mark(),
    );

    return () => {
      unsubPayments();
      unsubComm();
      unsubUsers();
    };
  }, []);

  const retailers = useMemo(() => allUsers.filter((u) => u.role === 'retailer'), [allUsers]);
  const resellers = useMemo(() => allUsers.filter((u) => u.role === 'reseller'), [allUsers]);
  const pendingPaymentsCount = useMemo(
    () => payments.filter((p) => p.status === 'pending').length,
    [payments],
  );
  const pendingPayoutsCount = useMemo(
    () => commissions.filter((c) => c.payoutStatus === 'pending').length,
    [commissions],
  );

  const filteredRetailers = useMemo(() => {
    const q = retailerSearch.trim().toLowerCase();
    if (!q) return retailers;
    return retailers.filter(
      (r) =>
        r.shopName.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        (r.phone ?? '').toLowerCase().includes(q) ||
        (r.referredByCode ?? '').toLowerCase().includes(q),
    );
  }, [retailers, retailerSearch]);

  const resellerMap = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const r of resellers) map.set(r.uid, r);
    return map;
  }, [resellers]);

  const globalPayoutTotals = useMemo(
    () => computeResellerPayoutTotals(commissions),
    [commissions],
  );

  const resellerPayoutSummaries = useMemo(
    () => buildResellerPayoutSummaries(resellers, retailers, commissions),
    [resellers, retailers, commissions],
  );

  const resellerSummaryByUid = useMemo(() => {
    const map = new Map<string, ResellerPayoutSummaryRow>();
    for (const row of resellerPayoutSummaries) {
      map.set(row.resellerUid, row);
    }
    return map;
  }, [resellerPayoutSummaries]);

  const filteredPayoutSummaries = useMemo(() => {
    const byStatus = filterResellerSummariesByPayoutStatus(resellerPayoutSummaries, payoutFilter);
    const q = payoutSearch.trim().toLowerCase();
    if (!q) return byStatus;
    return byStatus.filter(
      (s) =>
        s.resellerName.toLowerCase().includes(q) ||
        s.referralCode.toLowerCase().includes(q) ||
        s.upiId.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q),
    );
  }, [resellerPayoutSummaries, payoutFilter, payoutSearch]);

  const filteredAuditCommissions = useMemo(() => {
    const byStatus = filterCommissionsByPayoutStatus(commissions, payoutFilter);
    const q = payoutSearch.trim().toLowerCase();
    if (!q) return byStatus;
    return byStatus.filter((c) => {
      const liveReseller = resellerMap.get(c.resellerUid);
      const code = liveReseller?.referralCode || c.resellerCode || '';
      const upi = liveReseller?.upiId || c.resellerUpiId || '';
      const shop = c.retailerShopName || c.shopName || '';
      return (
        c.resellerName.toLowerCase().includes(q) ||
        code.toLowerCase().includes(q) ||
        upi.toLowerCase().includes(q) ||
        shop.toLowerCase().includes(q) ||
        (c.payoutUtr || '').toLowerCase().includes(q)
      );
    });
  }, [commissions, payoutFilter, payoutSearch, resellerMap]);

  // Live pricing & 2-tier commission preview numbers
  const yearlyBase = computeYearlyBasePrice(draft.monthlyPrice);
  const yearlyPrice = computeYearlyPrice(draft.monthlyPrice, draft.yearlyDiscountPercent);
  const yearlySavings = computeYearlySavings(draft.monthlyPrice, draft.yearlyDiscountPercent);
  const monthlyComm = computeCommissionAmount(draft.monthlyPrice, draft.resellerCommissionPercent);
  const monthlyRenewalComm = computeCommissionAmount(
    draft.monthlyPrice,
    draft.resellerRenewalCommissionPercent,
  );
  const yearlyComm = computeCommissionAmount(yearlyPrice, draft.resellerCommissionPercent);
  const yearlyRenewalComm = computeCommissionAmount(
    yearlyPrice,
    draft.resellerRenewalCommissionPercent,
  );

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateSubscriptionConfig(draft);
    if (!check.ok) {
      onNotify('error', check.error);
      return;
    }
    setSavingConfig(true);
    try {
      await saveSubscriptionConfig(draft, adminEmail);
      onNotify('success', 'Subscription pricing, 2-tier commission, UPI & training settings saved live.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleApprovePayment = async (payment: SubscriptionPayment) => {
    setBusyId(payment.id);
    try {
      await approveSubscriptionPayment(payment, adminEmail, {
        resellerCommissionPercent: liveConfig.resellerCommissionPercent,
        resellerRenewalCommissionPercent: liveConfig.resellerRenewalCommissionPercent,
      });
      onNotify('success', `Approved payment for ${payment.shopName} and activated subscription.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectModal) return;
    setBusyId(rejectModal.payment.id);
    try {
      await rejectSubscriptionPayment(rejectModal.payment.id, adminEmail, rejectModal.note);
      onNotify('success', `Marked payment for ${rejectModal.payment.shopName} as rejected.`);
      setRejectModal(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Reject failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveRetailerOverride = async () => {
    if (!editRetailer) return;
    setBusyId(editRetailer.user.uid);
    try {
      const expiryMs = editRetailer.expiryDate
        ? new Date(`${editRetailer.expiryDate}T23:59:59`).getTime()
        : null;
      await adminUpdateRetailerSubscription(editRetailer.user.uid, {
        subscriptionStatus: editRetailer.status,
        subscriptionPlan: editRetailer.plan,
        subscriptionExpiresAtMs: expiryMs && Number.isFinite(expiryMs) ? expiryMs : null,
      });
      onNotify('success', `Updated subscription for ${editRetailer.user.shopName}.`);
      setEditRetailer(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleResellerStatus = async (r: UserProfile) => {
    const next = r.resellerStatus === 'suspended' ? 'active' : 'suspended';
    setBusyId(r.uid);
    try {
      await adminUpdateResellerStatus(r.uid, r.referralCode, next);
      onNotify('success', `${r.fullName || r.email} marked as ${next}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not update status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmConvertToReseller = async () => {
    if (!convertTarget) return;
    setBusyId(convertTarget.uid);
    try {
      const code = await adminConvertRetailerToReseller(convertTarget);
      onNotify(
        'success',
        `${convertTarget.ownerName || convertTarget.shopName} converted to Reseller Partner (Code: ${code}).`,
      );
      setConvertTarget(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Conversion failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyUpi = async (upiId: string, key: string) => {
    if (!upiId.trim()) return;
    try {
      await navigator.clipboard.writeText(upiId.trim());
      setCopiedUpiKey(key);
      onNotify('success', `Copied UPI ID: ${upiId.trim()}`);
      window.setTimeout(() => {
        setCopiedUpiKey((curr) => (curr === key ? null : curr));
      }, 2000);
    } catch {
      onNotify('error', 'Could not copy UPI ID to clipboard.');
    }
  };

  const openBatchPayoutModal = (
    summary: ResellerPayoutSummaryRow,
    initialCommissionIds?: string[],
  ) => {
    const pending = summary.pendingCommissions;
    const chosenIds =
      initialCommissionIds && initialCommissionIds.length > 0
        ? initialCommissionIds
        : pending.map((c) => c.id);
    const chosenSet = new Set(chosenIds);
    const initialSum = round2(
      pending
        .filter((c) => chosenSet.has(c.id))
        .reduce((acc, c) => acc + c.commissionAmount, 0),
    );
    setBatchPayoutModal({
      summary,
      selectedIds: chosenIds,
      upiId: summary.upiId || pending[0]?.resellerUpiId || '',
      paidAmount: initialSum > 0 ? initialSum.toFixed(2) : '',
      utr: '',
      note: '',
    });
  };

  const handleToggleBatchCommissionId = (commissionId: string) => {
    setBatchPayoutModal((prev) => {
      if (!prev) return prev;
      const exists = prev.selectedIds.includes(commissionId);
      const nextIds = exists
        ? prev.selectedIds.filter((id) => id !== commissionId)
        : [...prev.selectedIds, commissionId];
      const nextSet = new Set(nextIds);
      const nextSum = round2(
        prev.summary.pendingCommissions
          .filter((c) => nextSet.has(c.id))
          .reduce((acc, c) => acc + c.commissionAmount, 0),
      );
      return {
        ...prev,
        selectedIds: nextIds,
        paidAmount: nextSum > 0 ? nextSum.toFixed(2) : '0.00',
      };
    });
  };

  const handleSelectAllBatchPending = (selectAll: boolean) => {
    setBatchPayoutModal((prev) => {
      if (!prev) return prev;
      const nextIds = selectAll ? prev.summary.pendingCommissions.map((c) => c.id) : [];
      const nextSum = selectAll
        ? round2(
            prev.summary.pendingCommissions.reduce((acc, c) => acc + c.commissionAmount, 0),
          )
        : 0;
      return {
        ...prev,
        selectedIds: nextIds,
        paidAmount: nextSum.toFixed(2),
      };
    });
  };

  const handleConfirmBatchPayout = async () => {
    if (!batchPayoutModal) return;
    if (batchPayoutModal.selectedIds.length === 0) {
      onNotify('error', 'Select at least one pending commission row to mark as paid.');
      return;
    }
    if (!isValidUtrNumber(batchPayoutModal.utr)) {
      onNotify('error', 'Enter a valid payout UTR / UPI Reference No. (6–40 chars).');
      return;
    }
    const parsedPaidAmount = Number(batchPayoutModal.paidAmount);
    if (!Number.isFinite(parsedPaidAmount) || parsedPaidAmount <= 0) {
      onNotify('error', 'Enter a valid Paid Amount greater than ₹0.');
      return;
    }
    setBusyId(`payout:${batchPayoutModal.summary.resellerUid}`);
    try {
      const updatedCount = await markCommissionsBatchPaid({
        commissionIds: batchPayoutModal.selectedIds,
        payoutUtr: batchPayoutModal.utr,
        resellerUpiId: batchPayoutModal.upiId,
        paidAmount: parsedPaidAmount,
        payoutNote: batchPayoutModal.note,
        adminEmail,
      });
      onNotify(
        'success',
        `Marked ${updatedCount} commission ${updatedCount === 1 ? 'entry' : 'entries'} (${formatINR(parsedPaidAmount)}) paid to ${batchPayoutModal.summary.resellerName}.`,
      );
      setBatchPayoutModal(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to record payout.');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportPayoutsCsv = () => {
    if (filteredAuditCommissions.length === 0) {
      onNotify('error', 'No commission rows match the current filter to export.');
      return;
    }
    const csv = buildResellerPayoutsCsv(filteredAuditCommissions, resellerMap);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.setAttribute('download', `quickbill-reseller-payouts-${payoutFilter}-${dateStamp}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify('success', `Exported ${filteredAuditCommissions.length} commission rows to CSV.`);
  };

  return (
    <div className="space-y-5">
      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs">
        <button
          type="button"
          onClick={() => setSubTab('settings')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition sm:text-sm ${
            subTab === 'settings'
              ? 'bg-emerald-700 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Settings className="h-4 w-4" />
          Plan, UPI &amp; Training
        </button>
        <button
          type="button"
          onClick={() => setSubTab('payments')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition sm:text-sm ${
            subTab === 'payments'
              ? 'bg-emerald-700 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <CreditCard className="h-4 w-4" />
          Payments &amp; Retailers
          {pendingPaymentsCount > 0 && (
            <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold text-slate-950">
              {pendingPaymentsCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('payouts')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition sm:text-sm ${
            subTab === 'payouts'
              ? 'bg-emerald-700 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Wallet className="h-4 w-4" />
          Reseller Payouts
          {pendingPayoutsCount > 0 && (
            <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold text-slate-950">
              {pendingPayoutsCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('resellers')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition sm:text-sm ${
            subTab === 'resellers'
              ? 'bg-emerald-700 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Users className="h-4 w-4" />
          Reseller Partners ({resellers.length})
        </button>
      </div>

      {/* Sub-Tab 1: Settings */}
      {subTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7">
            <h2 className="text-base font-bold text-slate-900">
              Global Subscription, Commission &amp; UPI Settings
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Monthly Price (₹)
                </label>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={draft.monthlyPrice}
                  onChange={(e) => setDraft((p) => ({ ...p, monthlyPrice: Number(e.target.value) }))}
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Yearly Discount (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={90}
                  value={draft.yearlyDiscountPercent}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, yearlyDiscountPercent: Number(e.target.value) }))
                  }
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  First Sale Commission % (Net Ex-GST)
                </label>
                <input
                  type="number"
                  min={0}
                  max={80}
                  value={draft.resellerCommissionPercent}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, resellerCommissionPercent: Number(e.target.value) }))
                  }
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Renewal Commission % (Ongoing Net Ex-GST)
                </label>
                <input
                  type="number"
                  min={0}
                  max={80}
                  value={draft.resellerRenewalCommissionPercent}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      resellerRenewalCommissionPercent: Number(e.target.value),
                    }))
                  }
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Company Receiving UPI ID
                </label>
                <input
                  type="text"
                  value={draft.companyUpiId}
                  onChange={(e) => setDraft((p) => ({ ...p, companyUpiId: e.target.value }))}
                  placeholder="yourbusiness@okicici"
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Company Payee Name
                </label>
                <input
                  type="text"
                  value={draft.companyUpiName}
                  onChange={(e) => setDraft((p) => ({ ...p, companyUpiName: e.target.value }))}
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Free Trial Days (0 = No Trial)
                </label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={draft.freeTrialDays}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, freeTrialDays: Number(e.target.value) }))
                  }
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={draft.enforcePaywall}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, enforcePaywall: e.target.checked }))
                    }
                    className="h-4 w-4 accent-emerald-700"
                  />
                  Enforce Subscription Paywall
                </label>
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-200 pt-4">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                YouTube Training Video Links
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Retailer Training Video URL
                </label>
                <input
                  type="url"
                  value={draft.retailerTrainingVideoUrl}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, retailerTrainingVideoUrl: e.target.value }))
                  }
                  placeholder="https://www.youtube.com/watch?v=..."
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Reseller Partner Training Video URL
                </label>
                <input
                  type="url"
                  value={draft.resellerTrainingVideoUrl}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, resellerTrainingVideoUrl: e.target.value }))
                  }
                  placeholder="https://youtu.be/..."
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingConfig}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-700 px-5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:bg-emerald-400"
            >
              <Save className="h-4 w-4" />
              {savingConfig ? 'Saving...' : 'Save Live Settings'}
            </button>
          </div>

          {/* Live Computed Summary + Video Previews */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-emerald-950">
                <IndianRupee className="h-4 w-4" />
                Live Pricing &amp; Commission Preview
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-white p-3 border border-emerald-100 space-y-0.5">
                  <div className="text-slate-500">Monthly Plan (Net Ex-GST)</div>
                  <div className="mt-1 text-lg font-extrabold text-slate-900">
                    {formatINR(draft.monthlyPrice, true)} <span className="text-xs font-semibold text-slate-500">+ GST</span>
                  </div>
                  <div className="text-[11px] text-emerald-700 font-semibold">
                    First sale: {formatINR(monthlyComm)} ({draft.resellerCommissionPercent}%)
                  </div>
                  <div className="text-[11px] text-indigo-700 font-semibold">
                    Renewal: {formatINR(monthlyRenewalComm)} ({draft.resellerRenewalCommissionPercent}%)
                  </div>
                </div>
                <div className="rounded-xl bg-white p-3 border border-emerald-100 space-y-0.5">
                  <div className="text-slate-500">Yearly Plan ({draft.yearlyDiscountPercent}% off)</div>
                  <div className="mt-1 text-lg font-extrabold text-slate-900">
                    {formatINR(yearlyPrice, true)} <span className="text-xs font-semibold text-slate-500">+ GST</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    <span className="line-through">{formatINR(yearlyBase, true)}</span> · Saves {formatINR(yearlySavings, true)}
                  </div>
                  <div className="text-[11px] text-emerald-700 font-semibold">
                    First sale: {formatINR(yearlyComm)} ({draft.resellerCommissionPercent}%)
                  </div>
                  <div className="text-[11px] text-indigo-700 font-semibold">
                    Renewal: {formatINR(yearlyRenewalComm)} ({draft.resellerRenewalCommissionPercent}%)
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-emerald-900/80 leading-relaxed">
                {draft.resellerCommissionPercent}% on first sale · {draft.resellerRenewalCommissionPercent}% ongoing on every renewal. Calculated strictly on net ex-GST software subscription revenue (never on gross hardware kit prices).
              </p>
            </div>

            <YouTubeEmbedCard
              url={draft.retailerTrainingVideoUrl}
              title="Retailer Video Preview"
              compact
            />
            <YouTubeEmbedCard
              url={draft.resellerTrainingVideoUrl}
              title="Reseller Video Preview"
              compact
            />
          </div>
        </form>
      )}

      {/* Sub-Tab 2: Payments & Retailers */}
      {subTab === 'payments' && (
        <div className="space-y-6">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">UPI Subscription Payment Queue</h2>
              <span className="text-xs font-semibold text-slate-500">
                {pendingPaymentsCount} pending · {payments.length} total
              </span>
            </div>
            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading payments...</div>
            ) : payments.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No retailer UPI payment submissions yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Shop</th>
                      <th className="px-4 py-3">Plan / Amount</th>
                      <th className="px-4 py-3">UTR / Payer UPI</th>
                      <th className="px-4 py-3">Partner</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                          {formatDateTime(p.submittedAtMs)}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{p.shopName}</div>
                          <div className="text-xs text-slate-500">{p.retailerEmail}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className="capitalize text-xs font-semibold text-slate-700">{p.planType}</span>
                          <div className="font-mono font-bold text-slate-900">{formatINR(p.amountPaid)}</div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700">
                          <div className="font-semibold">{p.utrNumber}</div>
                          {p.payerUpiId && <div className="text-slate-500">{p.payerUpiId}</div>}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {p.referredByCode || p.referredByResellerUid ? (() => {
                            const isPending = p.status === 'pending';
                            const isRenewal = isPending
                              ? hasPriorApprovedPayment(payments, p.retailerUid, p.id)
                              : p.commissionType === 'renewal';
                            const preview = isPending
                              ? computeTieredResellerCommission({
                                  amountPaid: p.amountPaid,
                                  isRenewal,
                                  config: liveConfig,
                                })
                              : null;
                            const pct = preview
                              ? preview.commissionPercentApplied
                              : (p.commissionPercentApplied ?? p.commissionPercent);
                            const amt = preview ? preview.commissionAmount : p.commissionAmount;
                            return (
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono font-semibold text-emerald-700">
                                    {p.referredByCode || 'Partner'}
                                  </span>
                                  <span
                                    className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      isRenewal
                                        ? 'bg-indigo-100 text-indigo-800'
                                        : 'bg-emerald-100 text-emerald-800'
                                    }`}
                                  >
                                    {isRenewal ? `Renewal (${pct}%)` : `First (${pct}%)`}
                                  </span>
                                </div>
                                <div className="font-mono text-slate-700">{formatINR(amt)}</div>
                              </div>
                            );
                          })() : (
                            'Direct'
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
                              p.status === 'approved'
                                ? 'bg-emerald-100 text-emerald-800'
                                : p.status === 'rejected'
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          {p.status === 'pending' ? (
                            <div className="inline-flex gap-2">
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() => handleApprovePayment(p)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Approve &amp; Activate
                              </button>
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() => setRejectModal({ payment: p, note: '' })}
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">Reviewed</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* All Retailers Manager */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <h2 className="text-base font-bold text-slate-900">
                All Retailers Subscription Manager ({retailers.length})
              </h2>
              <div className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={retailerSearch}
                  onChange={(e) => setRetailerSearch(e.target.value)}
                  placeholder="Search shop, email, code..."
                  className="h-9 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-xs outline-none focus:border-emerald-700"
                />
              </div>
            </div>
            {filteredRetailers.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No matching retailer accounts found.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Shop</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Plan</th>
                      <th className="px-4 py-3">Expiry</th>
                      <th className="px-4 py-3">Referred By</th>
                      <th className="px-4 py-3 text-right">Manage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRetailers.map((r) => (
                      <tr key={r.uid}>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{r.shopName}</div>
                          <div className="text-xs text-slate-500">{r.email}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
                              r.subscriptionStatus === 'active'
                                ? 'bg-emerald-100 text-emerald-800'
                                : r.subscriptionStatus === 'expired'
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {r.subscriptionStatus || 'inactive'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs capitalize text-slate-700">
                          {r.subscriptionPlan || '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                          {formatShortDate(r.subscriptionExpiresAtMs)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700">
                          {r.referredByCode || 'Direct'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setEditRetailer({
                                  user: r,
                                  status: r.subscriptionStatus || 'inactive',
                                  plan: r.subscriptionPlan || 'monthly',
                                  expiryDate: r.subscriptionExpiresAtMs
                                    ? new Date(r.subscriptionExpiresAtMs).toISOString().slice(0, 10)
                                    : '',
                                })
                              }
                              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              Edit Plan
                            </button>
                            <button
                              type="button"
                              disabled={busyId === r.uid}
                              onClick={() => setConvertTarget(r)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                            >
                              <Handshake className="h-3.5 w-3.5" />
                              Make Reseller
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-Tab 3: Reseller Payouts Manager */}
      {subTab === 'payouts' && (
        <div className="space-y-6">
          {/* Global Paid vs. Left Summary Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Total Earned (All Partners)
              </div>
              <div className="mt-1.5 font-mono text-2xl font-extrabold text-slate-900">
                {formatINR(globalPayoutTotals.totalEarned)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {globalPayoutTotals.firstSaleCount} first sales · {globalPayoutTotals.renewalCount} renewals
              </div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 shadow-xs">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                Total Paid Out
              </div>
              <div className="mt-1.5 font-mono text-2xl font-extrabold text-emerald-900">
                {formatINR(globalPayoutTotals.totalPaid)}
              </div>
              <div className="mt-1 text-xs text-emerald-800">
                {globalPayoutTotals.paidCount} settled UPI {globalPayoutTotals.paidCount === 1 ? 'entry' : 'entries'}
              </div>
            </div>
            <div
              className={`rounded-2xl border p-5 shadow-xs ${
                globalPayoutTotals.balanceLeft > 0
                  ? 'border-amber-300 bg-amber-50'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-800">
                  Balance Left to Pay
                </span>
                {globalPayoutTotals.pendingCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-200/80 px-2 py-0.5 text-[10px] font-bold text-amber-950">
                    <Clock className="h-3 w-3" />
                    {globalPayoutTotals.pendingCount} pending
                  </span>
                )}
              </div>
              <div className="mt-1.5 font-mono text-2xl font-extrabold text-amber-950">
                {formatINR(globalPayoutTotals.balanceLeft)}
              </div>
              <div className="mt-1 text-xs text-amber-900/80">
                Total Earned − Total Paid across active partners
              </div>
            </div>
          </div>

          {/* Filter Toolbar & CSV Export */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${commissions.length})` },
                  { id: 'pending', label: `Pending Only (${globalPayoutTotals.pendingCount})` },
                  { id: 'paid', label: `Paid Only (${globalPayoutTotals.paidCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPayoutFilter(tab.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    payoutFilter === tab.id
                      ? 'bg-emerald-700 text-white'
                      : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-56 sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={payoutSearch}
                  onChange={(e) => setPayoutSearch(e.target.value)}
                  placeholder="Search partner, code, UPI, UTR..."
                  className="h-9 w-full rounded-lg border border-slate-300 pl-8 pr-3 text-xs outline-none focus:border-emerald-700"
                />
              </div>
              <button
                type="button"
                onClick={handleExportPayoutsCsv}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          {/* Per-Reseller Payout Summary Table */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Reseller Payout Balances ({filteredPayoutSummaries.length})
                </h2>
                <p className="text-xs text-slate-500">
                  One summary row per partner showing Earned, Paid, Balance Left, and 1-tap UPI payout settlement.
                </p>
              </div>
            </div>
            {filteredPayoutSummaries.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No reseller partners match the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Reseller Name</th>
                      <th className="px-4 py-3">Referral Code</th>
                      <th className="px-4 py-3">Payout UPI ID</th>
                      <th className="px-4 py-3 text-right">Active Paid Retailers</th>
                      <th className="px-4 py-3 text-right">Total Earned (₹)</th>
                      <th className="px-4 py-3 text-right">Total Paid (₹)</th>
                      <th className="px-4 py-3 text-right">Balance Left (₹)</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayoutSummaries.map((row) => {
                      const copyKey = `summary:${row.resellerUid}`;
                      const isCopied = copiedUpiKey === copyKey;
                      const hasPending = row.pendingCommissions.length > 0;
                      return (
                        <tr key={row.resellerUid} className={hasPending ? 'bg-amber-50/20' : undefined}>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900">{row.resellerName}</div>
                            <div className="text-xs text-slate-500">
                              {row.phone || row.email || '—'}
                              {row.city ? ` · ${row.city}` : ''}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <span className="inline-flex rounded-md bg-emerald-50 px-2 py-0.5 font-mono text-xs font-bold text-emerald-800">
                              {row.referralCode || '—'}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            {row.upiId ? (
                              <div className="inline-flex items-center gap-1.5">
                                <span className="font-mono text-xs text-slate-800">{row.upiId}</span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyUpi(row.upiId, copyKey)}
                                  title="Copy Payout UPI ID"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:border-emerald-300 hover:text-emerald-700"
                                >
                                  {isCopied ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs italic text-slate-400">Not set</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            <div className="font-mono font-bold text-slate-900">
                              {row.activePaidRetailers}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              of {row.totalRetailers} referred
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-bold text-slate-900">
                            {formatINR(row.totalEarned)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-emerald-700">
                            {formatINR(row.totalPaid)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            <div
                              className={`font-mono font-extrabold ${
                                row.balanceLeft > 0 ? 'text-amber-700' : 'text-slate-400'
                              }`}
                            >
                              {formatINR(row.balanceLeft)}
                            </div>
                            {row.pendingCount > 0 && (
                              <div className="text-[10px] font-semibold text-amber-700">
                                {row.pendingCount} pending
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            {hasPending ? (
                              <button
                                type="button"
                                onClick={() => openBatchPayoutModal(row)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                              >
                                <Wallet className="h-3.5 w-3.5" />
                                Pay Balance / Mark Paid
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" />
                                Settled
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Commission Payout Audit Ledger */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <h2 className="text-base font-bold text-slate-900">
                Commission Audit Ledger ({filteredAuditCommissions.length})
              </h2>
              <span className="text-xs font-semibold text-slate-500">
                Showing {payoutFilter === 'all' ? 'all entries' : payoutFilter === 'pending' ? 'pending payouts' : 'paid payouts'}
              </span>
            </div>
            {filteredAuditCommissions.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No commission entries match the current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Reseller / Code / UPI</th>
                      <th className="px-4 py-3">Retailer Shop</th>
                      <th className="px-4 py-3">Tier</th>
                      <th className="px-4 py-3 text-right">Commission</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Paid Date &amp; UPI Ref / UTR</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAuditCommissions.map((c) => {
                      const liveReseller = resellerMap.get(c.resellerUid);
                      const payoutUpi = liveReseller?.upiId || c.resellerUpiId;
                      const resellerCode = liveReseller?.referralCode || c.resellerCode;
                      const shopLabel = c.retailerShopName || c.shopName;
                      const appliedPct = c.commissionPercentApplied ?? c.commissionPercent;
                      const isRenewal = c.commissionType === 'renewal';
                      const summaryRow = resellerSummaryByUid.get(c.resellerUid);
                      return (
                        <tr key={c.id}>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                            {formatDateTime(c.createdAtMs)}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{c.resellerName}</span>
                              {resellerCode && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                                  {resellerCode}
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-xs text-slate-500">
                              {payoutUpi || 'No UPI ID'}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-900">{shopLabel}</div>
                            <div className="text-[11px] capitalize text-slate-500">
                              {c.planType} · Net {formatINR(c.netSubscriptionAmount ?? c.retailAmountPaid)}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                isRenewal
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {isRenewal ? `Renewal ${appliedPct}%` : `First Sale ${appliedPct}%`}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-bold text-emerald-700">
                            {formatINR(c.commissionAmount)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
                                c.payoutStatus === 'paid'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {c.payoutStatus}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600">
                            {c.payoutStatus === 'paid' ? (
                              <div className="space-y-0.5">
                                {c.paidAtMs ? (
                                  <div className="font-medium text-slate-800">
                                    {formatDateTime(c.paidAtMs)}
                                  </div>
                                ) : null}
                                <div className="font-mono text-[11px] text-emerald-800">
                                  UTR: {c.payoutUtr || '—'}
                                </div>
                                {c.payoutNote && (
                                  <div className="text-[11px] text-slate-500">{c.payoutNote}</div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">Awaiting UPI transfer</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            {c.payoutStatus === 'pending' && summaryRow ? (
                              <button
                                type="button"
                                onClick={() => openBatchPayoutModal(summaryRow, [c.id])}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                              >
                                <Wallet className="h-3.5 w-3.5" />
                                Mark Paid
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">Paid</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-Tab 4: Reseller Partners Directory */}
      {subTab === 'resellers' && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-bold text-slate-900">
              Registered Reseller Partners ({resellers.length})
            </h2>
            <button
              type="button"
              onClick={() => setSubTab('payouts')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <Wallet className="h-3.5 w-3.5" />
              Open Reseller Payouts
            </button>
          </div>
          {resellers.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No reseller partners have registered yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Partner</th>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Payout UPI</th>
                    <th className="px-4 py-3 text-right">Active / Total Shops</th>
                    <th className="px-4 py-3 text-right">Earned / Paid / Left</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {resellers.map((r) => {
                    const summary = resellerSummaryByUid.get(r.uid);
                    const totalRetailers = summary?.totalRetailers ?? 0;
                    const activePaid = summary?.activePaidRetailers ?? 0;
                    const earned = summary?.totalEarned ?? 0;
                    const paid = summary?.totalPaid ?? 0;
                    const left = summary?.balanceLeft ?? 0;
                    return (
                      <tr key={r.uid}>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{r.fullName || r.shopName}</div>
                          <div className="text-xs text-slate-500">{r.phone || r.email} · {r.city || '—'}</div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs font-bold text-emerald-700">
                          {r.referralCode || '—'}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700">
                          {r.upiId || '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold">
                          <span className="text-emerald-700">{activePaid}</span>
                          <span className="text-slate-400"> / {totalRetailers}</span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs">
                          <div className="font-bold text-slate-900">{formatINR(earned)}</div>
                          <div className="text-emerald-700">Paid: {formatINR(paid)}</div>
                          <div className={left > 0 ? 'font-semibold text-amber-700' : 'text-slate-400'}>
                            Left: {formatINR(left)}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize ${
                              r.resellerStatus === 'suspended'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {r.resellerStatus || 'active'}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            {summary && summary.pendingCommissions.length > 0 && (
                              <button
                                type="button"
                                onClick={() => openBatchPayoutModal(summary)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                              >
                                <Wallet className="h-3.5 w-3.5" />
                                Pay
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyId === r.uid}
                              onClick={() => handleToggleResellerStatus(r)}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              {r.resellerStatus === 'suspended' ? 'Activate' : 'Suspend'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Reject Payment Modal */}
      {rejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Reject Payment Submission</h3>
              <button type="button" onClick={() => setRejectModal(null)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Shop: <strong>{rejectModal.payment.shopName}</strong> · UTR:{' '}
              <span className="font-mono">{rejectModal.payment.utrNumber}</span>
            </p>
            <textarea
              rows={3}
              value={rejectModal.note}
              onChange={(e) => setRejectModal((p) => (p ? { ...p, note: e.target.value } : p))}
              placeholder="Optional reason (shown to retailer in Payment History)"
              className="w-full rounded-lg border border-slate-300 p-3 text-sm outline-none focus:border-rose-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === rejectModal.payment.id}
                onClick={handleConfirmReject}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pay Balance / Mark Paid Modal (Batch or Single Commission) */}
      {batchPayoutModal && (() => {
        const { summary, selectedIds, upiId, paidAmount, utr, note } = batchPayoutModal;
        const selectedSet = new Set(selectedIds);
        const selectedSum = round2(
          summary.pendingCommissions
            .filter((c) => selectedSet.has(c.id))
            .reduce((acc, c) => acc + c.commissionAmount, 0),
        );
        const qrAmount = Number(paidAmount) > 0 ? Number(paidAmount) : selectedSum;
        const allSelected =
          summary.pendingCommissions.length > 0 &&
          selectedIds.length === summary.pendingCommissions.length;
        const isSaving = busyId === `payout:${summary.resellerUid}`;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
            <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Pay Balance / Mark Paid — {summary.resellerName}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Code:{' '}
                    <span className="font-mono font-bold text-emerald-700">
                      {summary.referralCode || '—'}
                    </span>{' '}
                    · Total Balance Left:{' '}
                    <span className="font-mono font-bold text-amber-700">
                      {formatINR(summary.balanceLeft)}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBatchPayoutModal(null)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
                {/* Pending Commission Selection */}
                <div className="space-y-2.5 md:col-span-7">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Pending Commission Rows ({selectedIds.length}/{summary.pendingCommissions.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSelectAllBatchPending(!allSelected)}
                      className="text-xs font-semibold text-emerald-700 hover:underline"
                    >
                      {allSelected ? 'Clear Selection' : 'Select All Pending'}
                    </button>
                  </div>
                  <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                    {summary.pendingCommissions.map((c) => {
                      const checked = selectedSet.has(c.id);
                      const isRenewal = c.commissionType === 'renewal';
                      const pct = c.commissionPercentApplied ?? c.commissionPercent;
                      return (
                        <label
                          key={c.id}
                          className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs transition ${
                            checked ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleBatchCommissionId(c.id)}
                              className="mt-0.5 h-4 w-4 accent-emerald-700"
                            />
                            <div>
                              <div className="font-semibold text-slate-900">
                                {c.retailerShopName || c.shopName}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                                <span>{formatDateTime(c.createdAtMs)}</span>
                                <span
                                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                                    isRenewal
                                      ? 'bg-indigo-100 text-indigo-800'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {isRenewal ? `Renewal ${pct}%` : `First Sale ${pct}%`}
                                </span>
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 font-mono font-bold text-emerald-700">
                            {formatINR(c.commissionAmount)}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs">
                    <span className="font-semibold text-slate-600">Selected Commission Sum</span>
                    <span className="font-mono text-sm font-extrabold text-slate-900">
                      {formatINR(selectedSum)}
                    </span>
                  </div>
                </div>

                {/* Live UPI QR */}
                <div className="flex flex-col justify-between gap-3 md:col-span-5">
                  <UpiQrCode
                    upiId={upiId}
                    payeeName={summary.resellerName}
                    amount={qrAmount}
                    note={`QuickBill Payout - ${summary.referralCode || summary.resellerName}`}
                    compact
                  />
                </div>
              </div>

              {/* Payout Form Inputs */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Reseller Payout UPI ID
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={upiId}
                      onChange={(e) =>
                        setBatchPayoutModal((p) => (p ? { ...p, upiId: e.target.value } : p))
                      }
                      placeholder="partner@upi"
                      className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs outline-none focus:border-emerald-700"
                    />
                    {upiId.trim() && (
                      <button
                        type="button"
                        onClick={() => handleCopyUpi(upiId, 'modal:upi')}
                        title="Copy UPI ID"
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 text-slate-600 hover:bg-slate-100"
                      >
                        {copiedUpiKey === 'modal:upi' ? (
                          <Check className="h-4 w-4 text-emerald-600" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Paid Amount (₹) *
                  </label>
                  <input
                    type="number"
                    min={0.01}
                    step="0.01"
                    value={paidAmount}
                    onChange={(e) =>
                      setBatchPayoutModal((p) => (p ? { ...p, paidAmount: e.target.value } : p))
                    }
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs font-bold outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    UTR / UPI Reference No. *
                  </label>
                  <input
                    type="text"
                    value={utr}
                    onChange={(e) =>
                      setBatchPayoutModal((p) => (p ? { ...p, utr: e.target.value } : p))
                    }
                    placeholder="e.g. 412345678901"
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Note (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={300}
                    value={note}
                    onChange={(e) =>
                      setBatchPayoutModal((p) => (p ? { ...p, note: e.target.value } : p))
                    }
                    placeholder="e.g. Weekly UPI settlement"
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setBatchPayoutModal(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSaving || selectedIds.length === 0}
                  onClick={handleConfirmBatchPayout}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {isSaving
                    ? 'Marking Paid...'
                    : `Confirm Paid (${selectedIds.length} ${selectedIds.length === 1 ? 'row' : 'rows'})`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Edit Retailer Subscription Modal */}
      {editRetailer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Edit Retailer Subscription
              </h3>
              <button type="button" onClick={() => setEditRetailer(null)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="text-xs text-slate-600">
              Shop: <strong>{editRetailer.user.shopName}</strong> ({editRetailer.user.email})
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Status</label>
                <select
                  value={editRetailer.status}
                  onChange={(e) =>
                    setEditRetailer((p) =>
                      p ? { ...p, status: e.target.value as SubscriptionStatus } : p,
                    )
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-2 text-xs outline-none"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="pending_verification">Pending Verification</option>
                  <option value="expired">Expired</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Plan</label>
                <select
                  value={editRetailer.plan}
                  onChange={(e) =>
                    setEditRetailer((p) =>
                      p ? { ...p, plan: e.target.value as SubscriptionPlan } : p,
                    )
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-2 text-xs outline-none"
                >
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Expiry Date</label>
              <input
                type="date"
                value={editRetailer.expiryDate}
                onChange={(e) =>
                  setEditRetailer((p) => (p ? { ...p, expiryDate: e.target.value } : p))
                }
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditRetailer(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === editRetailer.user.uid}
                onClick={handleSaveRetailerOverride}
                className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Confirm Convert Retailer to Reseller Modal */}
      {convertTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Convert Retailer to Reseller Partner
              </h3>
              <button
                type="button"
                onClick={() => setConvertTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Convert <strong>{convertTarget.ownerName || convertTarget.shopName}</strong> (
              <span className="font-mono text-xs">{convertTarget.email}</span>) into an active{' '}
              <strong>Reseller Partner</strong>?
            </p>
            <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3.5 text-xs text-emerald-900 space-y-1">
              <div>• Updates account role to <span className="font-mono font-semibold">reseller</span> (active)</div>
              <div>• Sets partner name to <strong>{convertTarget.ownerName || convertTarget.shopName}</strong></div>
              <div>• Auto-generates a unique referral code &amp; live share link</div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConvertTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === convertTarget.uid}
                onClick={handleConfirmConvertToReseller}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                <Handshake className="h-3.5 w-3.5" />
                {busyId === convertTarget.uid ? 'Converting...' : 'Confirm Make Reseller'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
