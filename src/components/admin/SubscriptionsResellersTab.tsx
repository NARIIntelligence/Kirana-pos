import { collection, onSnapshot } from 'firebase/firestore';
import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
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
  markCommissionPaid,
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
import { formatDateTime, formatINR } from '../../utils/format';
import {
  computeCommissionAmount,
  computeYearlyBasePrice,
  computeYearlyPrice,
  computeYearlySavings,
  formatShortDate,
  isValidUtrNumber,
  validateSubscriptionConfig,
} from '../../utils/subscription';
import { UpiQrCode } from '../UpiQrCode';
import { YouTubeEmbedCard } from '../YouTubeEmbedCard';

type SubTab = 'settings' | 'payments' | 'resellers';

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
  const [rejectModal, setRejectModal] = useState<{ payment: SubscriptionPayment; note: string } | null>(null);
  const [payoutModal, setPayoutModal] = useState<{
    commission: ResellerCommission;
    upiId: string;
    utr: string;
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

  const resellerStats = useMemo(() => {
    const map = new Map<string, { retailers: number; earned: number; pending: number; paid: number }>();
    for (const r of retailers) {
      if (!r.referredByResellerUid) continue;
      const cur = map.get(r.referredByResellerUid) ?? { retailers: 0, earned: 0, pending: 0, paid: 0 };
      cur.retailers++;
      map.set(r.referredByResellerUid, cur);
    }
    for (const c of commissions) {
      const cur = map.get(c.resellerUid) ?? { retailers: 0, earned: 0, pending: 0, paid: 0 };
      cur.earned += c.commissionAmount;
      if (c.payoutStatus === 'paid') cur.paid += c.commissionAmount;
      else cur.pending += c.commissionAmount;
      map.set(c.resellerUid, cur);
    }
    return map;
  }, [retailers, commissions]);

  // Live pricing preview numbers
  const yearlyBase = computeYearlyBasePrice(draft.monthlyPrice);
  const yearlyPrice = computeYearlyPrice(draft.monthlyPrice, draft.yearlyDiscountPercent);
  const yearlySavings = computeYearlySavings(draft.monthlyPrice, draft.yearlyDiscountPercent);
  const monthlyComm = computeCommissionAmount(draft.monthlyPrice, draft.resellerCommissionPercent);
  const yearlyComm = computeCommissionAmount(yearlyPrice, draft.resellerCommissionPercent);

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
      onNotify('success', 'Subscription pricing, UPI & training settings saved live.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleApprovePayment = async (payment: SubscriptionPayment) => {
    setBusyId(payment.id);
    try {
      await approveSubscriptionPayment(payment, adminEmail, liveConfig.resellerCommissionPercent);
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

  const handleMarkPayoutPaid = async () => {
    if (!payoutModal) return;
    if (!isValidUtrNumber(payoutModal.utr)) {
      onNotify('error', 'Enter a valid payout UTR / transaction ID (6–40 chars).');
      return;
    }
    setBusyId(payoutModal.commission.id);
    try {
      await markCommissionPaid(payoutModal.commission.id, payoutModal.utr, payoutModal.upiId);
      onNotify('success', `Commission marked as paid to ${payoutModal.commission.resellerName}.`);
      setPayoutModal(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to record payout.');
    } finally {
      setBusyId(null);
    }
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
          onClick={() => setSubTab('resellers')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition sm:text-sm ${
            subTab === 'resellers'
              ? 'bg-emerald-700 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Users className="h-4 w-4" />
          Resellers &amp; UPI Payouts
          {pendingPayoutsCount > 0 && (
            <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold text-slate-950">
              {pendingPayoutsCount}
            </span>
          )}
        </button>
      </div>

      {/* Sub-Tab 1: Settings */}
      {subTab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-7">
            <h2 className="text-base font-bold text-slate-900">
              Global Subscription, Commission &amp; UPI Settings
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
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
                  Reseller Commission (%)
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
                <div className="rounded-xl bg-white p-3 border border-emerald-100">
                  <div className="text-slate-500">Monthly Plan</div>
                  <div className="mt-1 text-lg font-extrabold text-slate-900">
                    {formatINR(draft.monthlyPrice, true)}
                  </div>
                  <div className="text-[11px] text-emerald-700 font-semibold">
                    Partner earns {formatINR(monthlyComm)}
                  </div>
                </div>
                <div className="rounded-xl bg-white p-3 border border-emerald-100">
                  <div className="text-slate-500">Yearly Plan ({draft.yearlyDiscountPercent}% off)</div>
                  <div className="mt-1 text-lg font-extrabold text-slate-900">
                    {formatINR(yearlyPrice, true)}
                  </div>
                  <div className="text-[11px] text-slate-500 line-through">
                    {formatINR(yearlyBase, true)}
                  </div>
                  <div className="text-[11px] text-emerald-700 font-semibold">
                    Saves {formatINR(yearlySavings, true)} · Partner earns {formatINR(yearlyComm)}
                  </div>
                </div>
              </div>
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
                          {p.referredByCode ? (
                            <>
                              <div className="font-mono font-semibold text-emerald-700">
                                {p.referredByCode}
                              </div>
                              <div>{formatINR(p.commissionAmount)} ({p.commissionPercent}%)</div>
                            </>
                          ) : (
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

      {/* Sub-Tab 3: Resellers & UPI Payouts */}
      {subTab === 'resellers' && (
        <div className="space-y-6">
          {/* Pending Commission Payouts Queue */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Reseller Commission Payouts Ledger</h2>
              <span className="text-xs font-semibold text-slate-500">
                {pendingPayoutsCount} pending · {commissions.length} total
              </span>
            </div>
            {commissions.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No reseller commissions generated yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Reseller / UPI</th>
                      <th className="px-4 py-3">Shop</th>
                      <th className="px-4 py-3 text-right">Commission</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Payout UTR</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {commissions.map((c) => {
                      const liveReseller = resellerMap.get(c.resellerUid);
                      const payoutUpi = liveReseller?.upiId || c.resellerUpiId;
                      return (
                        <tr key={c.id}>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                            {formatDateTime(c.createdAtMs)}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900">{c.resellerName}</div>
                            <div className="font-mono text-xs text-slate-500">{payoutUpi || 'No UPI ID'}</div>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-700">{c.shopName}</td>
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
                          <td className="px-4 py-3 font-mono text-xs text-slate-600">
                            {c.payoutUtr || '—'}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            {c.payoutStatus === 'pending' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setPayoutModal({
                                    commission: c,
                                    upiId: payoutUpi || '',
                                    utr: '',
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                              >
                                <Wallet className="h-3.5 w-3.5" />
                                Pay via UPI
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

          {/* All Resellers Directory */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-5 py-4">
              <h2 className="text-base font-bold text-slate-900">
                Registered Reseller Partners ({resellers.length})
              </h2>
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
                      <th className="px-4 py-3 text-right">Shops</th>
                      <th className="px-4 py-3 text-right">Earned / Pending</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {resellers.map((r) => {
                      const st = resellerStats.get(r.uid) ?? { retailers: 0, earned: 0, pending: 0, paid: 0 };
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
                          <td className="px-4 py-3 text-right font-semibold">{st.retailers}</td>
                          <td className="px-4 py-3 text-right font-mono text-xs">
                            <div className="font-bold text-slate-900">{formatINR(st.earned)}</div>
                            <div className="text-amber-700">Pending: {formatINR(st.pending)}</div>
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
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              disabled={busyId === r.uid}
                              onClick={() => handleToggleResellerStatus(r)}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                            >
                              {r.resellerStatus === 'suspended' ? 'Activate' : 'Suspend'}
                            </button>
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

      {/* Pay via UPI Modal */}
      {payoutModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Pay Reseller Commission
              </h3>
              <button type="button" onClick={() => setPayoutModal(null)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <UpiQrCode
              upiId={payoutModal.upiId}
              payeeName={payoutModal.commission.resellerName}
              amount={payoutModal.commission.commissionAmount}
              note={`QuickBill Commission - ${payoutModal.commission.shopName}`}
              compact
            />
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Reseller Payout UPI ID
              </label>
              <input
                type="text"
                value={payoutModal.upiId}
                onChange={(e) => setPayoutModal((p) => (p ? { ...p, upiId: e.target.value } : p))}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Payout UTR / Transaction Reference *
              </label>
              <input
                type="text"
                value={payoutModal.utr}
                onChange={(e) => setPayoutModal((p) => (p ? { ...p, utr: e.target.value } : p))}
                placeholder="Enter UTR after sending payout"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs outline-none focus:border-emerald-700"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayoutModal(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === payoutModal.commission.id}
                onClick={handleMarkPayoutPaid}
                className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                Mark Paid
              </button>
            </div>
          </div>
        </div>
      )}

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
