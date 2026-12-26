import { collection, onSnapshot, query, where } from 'firebase/firestore';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Handshake,
  IndianRupee,
  LogOut,
  MessageSquare,
  Save,
  Store,
  TrendingUp,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useResellerCmsConfig } from '../../hooks/useResellerCmsConfig';
import { useSubscriptionConfig } from '../../hooks/useSubscriptionConfig';
import { db } from '../../lib/firebase';
import { mapResellerCommissionDoc, mapUserProfileData } from '../../lib/firestoreOps';
import type { ResellerCommission, ResellerProfileInput, UserProfile } from '../../types/models';
import { formatDateTime, formatINR } from '../../utils/format';
import { formatShortDate, isValidUpiId } from '../../utils/subscription';
import { PWAInstallButton } from '../PWAInstallButton';
import { YouTubeEmbedCard } from '../YouTubeEmbedCard';

type ResellerTab = 'overview' | 'retailers' | 'earnings' | 'profile';

interface ResellerDashboardProps {
  profile: UserProfile;
  onSaveResellerDetails: (input: ResellerProfileInput) => Promise<ResellerProfileInput>;
  onLogout: () => Promise<void>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const TABS: { id: ResellerTab; label: string }[] = [
  { id: 'overview', label: 'Overview & Kit' },
  { id: 'retailers', label: 'My Retailers' },
  { id: 'earnings', label: 'Earnings & Payouts' },
  { id: 'profile', label: 'Training & Profile' },
];

export function ResellerDashboard({
  profile,
  onSaveResellerDetails,
  onLogout,
  onNotify,
}: ResellerDashboardProps) {
  const { config: subConfig } = useSubscriptionConfig();
  const { config: cmsConfig } = useResellerCmsConfig();

  const [activeTab, setActiveTab] = useState<ResellerTab>('overview');
  const [retailers, setRetailers] = useState<UserProfile[]>([]);
  const [commissions, setCommissions] = useState<ResellerCommission[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedKey, setCopiedKey] = useState<'link' | 'code' | null>(null);

  // Profile editor state
  const [fullName, setFullName] = useState(profile.fullName || '');
  const [phone, setPhone] = useState(profile.phone || '');
  const [city, setCity] = useState(profile.city || '');
  const [upiId, setUpiId] = useState(profile.upiId || '');
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    setFullName(profile.fullName || '');
    setPhone(profile.phone || '');
    setCity(profile.city || '');
    setUpiId(profile.upiId || '');
  }, [profile.fullName, profile.phone, profile.city, profile.upiId]);

  useEffect(() => {
    setLoading(true);
    let done = 0;
    const markDone = () => {
      done++;
      if (done >= 2) setLoading(false);
    };

    const retailersQuery = query(
      collection(db, 'users'),
      where('referredByResellerUid', '==', profile.uid),
    );
    const unsubRetailers = onSnapshot(
      retailersQuery,
      (snap) => {
        const items = snap.docs
          .map((d) => mapUserProfileData(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setRetailers(items);
        markDone();
      },
      () => markDone(),
    );

    const commQuery = query(
      collection(db, 'reseller_commissions'),
      where('resellerUid', '==', profile.uid),
    );
    const unsubComm = onSnapshot(
      commQuery,
      (snap) => {
        const items = snap.docs
          .map((d) => mapResellerCommissionDoc(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setCommissions(items);
        markDone();
      },
      () => markDone(),
    );

    return () => {
      unsubRetailers();
      unsubComm();
    };
  }, [profile.uid]);

  const referralCode = profile.referralCode || '';
  const referralLink = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return referralCode ? `${origin}/?ref=${encodeURIComponent(referralCode)}` : origin;
  }, [referralCode]);

  const whatsappShareUrl = useMemo(() => {
    const msg = `Switch your shop to QuickBill POS — fast barcode billing, thermal receipts, and live FMCG catalog starting at ${formatINR(subConfig.monthlyPrice, true)}/month! Register here using my partner code ${referralCode}: ${referralLink}`;
    return `https://wa.me/?text=${encodeURIComponent(msg)}`;
  }, [referralCode, referralLink, subConfig.monthlyPrice]);

  const stats = useMemo(() => {
    const now = Date.now();
    const activePaid = retailers.filter(
      (r) =>
        r.subscriptionStatus === 'active' &&
        (!r.subscriptionExpiresAtMs || r.subscriptionExpiresAtMs > now),
    ).length;
    const totalEarned = commissions.reduce((sum, c) => sum + c.commissionAmount, 0);
    const pendingPayout = commissions
      .filter((c) => c.payoutStatus === 'pending')
      .reduce((sum, c) => sum + c.commissionAmount, 0);
    const paidOut = commissions
      .filter((c) => c.payoutStatus === 'paid')
      .reduce((sum, c) => sum + c.commissionAmount, 0);
    return { totalRetailers: retailers.length, activePaid, totalEarned, pendingPayout, paidOut };
  }, [retailers, commissions]);

  const commissionByRetailer = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of commissions) {
      map.set(c.retailerUid, (map.get(c.retailerUid) ?? 0) + c.commissionAmount);
    }
    return map;
  }, [commissions]);

  const copyText = async (value: string, key: 'link' | 'code') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
      onNotify('success', key === 'link' ? 'Referral link copied.' : 'Referral code copied.');
    } catch {
      onNotify('error', 'Could not copy automatically. Please copy manually.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      onNotify('error', 'Full name cannot be empty.');
      return;
    }
    if (upiId.trim() && !isValidUpiId(upiId)) {
      onNotify('error', 'Enter a valid payout UPI ID (e.g., name@upi).');
      return;
    }
    setSavingProfile(true);
    try {
      await onSaveResellerDetails({
        fullName: fullName.trim(),
        phone: phone.trim(),
        city: city.trim(),
        upiId: upiId.trim(),
      });
      onNotify('success', 'Partner profile and payout UPI ID updated.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save partner profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
              <Handshake className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-slate-900">
                {profile.fullName || 'Reseller Partner'}
              </div>
              <div className="text-[11px] font-medium text-emerald-700">
                {subConfig.resellerCommissionPercent}% Commission · {profile.resellerStatus === 'suspended' ? 'Suspended' : 'Active'}
              </div>
            </div>
          </div>

          <nav
            role="tablist"
            aria-label="Reseller navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium h-full"
          >
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`h-full inline-flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'border-emerald-700 text-slate-900 font-semibold'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        </div>

        <nav
          aria-label="Mobile reseller navigation"
          className="md:hidden flex items-center overflow-x-auto border-t border-slate-100 px-3 gap-4 h-11"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`h-full inline-flex items-center text-xs border-b-2 whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'border-emerald-700 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-500'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1 space-y-6">
        {profile.resellerStatus === 'suspended' && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            Your reseller partner account is currently suspended. New sign-ups using your referral code will not be credited until reactivated by Super Admin.
          </div>
        )}

        {!profile.upiId && activeTab !== 'profile' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            <span>
              Add your Payout UPI ID in <strong>Training &amp; Profile</strong> so Super Admin can send your commissions directly.
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className="shrink-0 font-bold text-amber-950 underline hover:text-emerald-800"
            >
              Add UPI ID
            </button>
          </div>
        )}

        {activeTab === 'overview' && (
          <div className="space-y-6">
            {/* 4 KPI Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  Total Onboarded Retailers
                  <Store className="h-4 w-4 text-slate-400" />
                </div>
                <div className="mt-2 text-3xl font-black text-slate-900">{stats.totalRetailers}</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  Active Paid Retailers
                  <UserCheck className="h-4 w-4 text-emerald-600" />
                </div>
                <div className="mt-2 text-3xl font-black text-emerald-700">{stats.activePaid}</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  Total Commission Earned
                  <TrendingUp className="h-4 w-4 text-indigo-600" />
                </div>
                <div className="mt-2 text-3xl font-black text-slate-900">
                  {formatINR(stats.totalEarned)}
                </div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                  Pending UPI Payout
                  <Wallet className="h-4 w-4 text-amber-600" />
                </div>
                <div className="mt-2 text-3xl font-black text-amber-700">
                  {formatINR(stats.pendingPayout)}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Paid Out: <strong>{formatINR(stats.paidOut)}</strong>
                </div>
              </div>
            </div>

            {/* Referral Link & Share Kit */}
            <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-teal-50 p-6 shadow-sm">
              <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">Your Personal Referral Kit</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Share this link or code with shop owners. You earn{' '}
                    <strong>{subConfig.resellerCommissionPercent}%</strong> on every verified subscription payment.
                  </p>
                </div>
                <a
                  href={whatsappShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700"
                >
                  <MessageSquare className="h-4 w-4" />
                  Share on WhatsApp
                </a>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-12">
                <div className="md:col-span-8">
                  <div className="mb-1 text-xs font-semibold text-slate-600">Referral Sign-Up Link</div>
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-2">
                    <input
                      type="text"
                      readOnly
                      value={referralLink}
                      className="min-w-0 flex-1 bg-transparent px-2 font-mono text-xs text-slate-800 outline-none sm:text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => copyText(referralLink, 'link')}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      {copiedKey === 'link' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKey === 'link' ? 'Copied' : 'Copy Link'}
                    </button>
                  </div>
                </div>

                <div className="md:col-span-4">
                  <div className="mb-1 text-xs font-semibold text-slate-600">Referral Code</div>
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-2">
                    <span className="min-w-0 flex-1 truncate px-2 font-mono text-sm font-bold text-emerald-700">
                      {referralCode || '—'}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(referralCode, 'code')}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      {copiedKey === 'code' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      Copy
                    </button>
                  </div>
                </div>
              </div>

            </div>
          </div>
        )}

        {activeTab === 'retailers' && (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">My Onboarded Retailers</h2>
              <span className="text-xs font-semibold text-slate-500">{retailers.length} shops</span>
            </div>
            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading referred retailers...</div>
            ) : retailers.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No retailers onboarded yet. Share your referral link from Overview &amp; Kit to get started.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Shop Name</th>
                      <th className="px-4 py-3">Owner / Phone</th>
                      <th className="px-4 py-3">City</th>
                      <th className="px-4 py-3">Plan</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Expiry</th>
                      <th className="px-4 py-3 text-right">Commission Generated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {retailers.map((r) => (
                      <tr key={r.uid}>
                        <td className="px-4 py-3 font-semibold text-slate-900">{r.shopName}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <div>{r.ownerName || '—'}</div>
                          <div className="font-mono">{r.phone || r.email}</div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">{r.city || '—'}</td>
                        <td className="px-4 py-3 text-xs capitalize text-slate-700">
                          {r.subscriptionPlan || '—'}
                        </td>
                        <td className="px-4 py-3">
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
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                          {formatShortDate(r.subscriptionExpiresAtMs)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-emerald-700">
                          {formatINR(commissionByRetailer.get(r.uid) ?? 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === 'earnings' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <IndianRupee className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-500">Active Payout UPI ID</div>
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {profile.upiId || 'Not set yet'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('profile')}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                Update UPI ID
              </button>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-4">
                <h2 className="text-base font-bold text-slate-900">Commission Ledger &amp; UPI Payouts</h2>
              </div>
              {loading ? (
                <div className="p-8 text-center text-sm text-slate-500">Loading commission ledger...</div>
              ) : commissions.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  No commissions earned yet. Commissions appear automatically once a referred shop’s subscription payment is verified.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Date</th>
                        <th className="px-4 py-3">Shop</th>
                        <th className="px-4 py-3">Plan</th>
                        <th className="px-4 py-3 text-right">Fee Paid</th>
                        <th className="px-4 py-3 text-right">Commission</th>
                        <th className="px-4 py-3">Payout Status</th>
                        <th className="px-4 py-3">Payout UTR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {commissions.map((c) => (
                        <tr key={c.id}>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                            {formatDateTime(c.createdAtMs)}
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-900">{c.shopName}</td>
                          <td className="px-4 py-3 text-xs capitalize text-slate-700">{c.planType}</td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs text-slate-700">
                            {formatINR(c.retailAmountPaid)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-bold text-emerald-700">
                            {formatINR(c.commissionAmount)} ({c.commissionPercent}%)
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
                          <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-700">
                            {c.payoutUtr || '—'}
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

        {activeTab === 'profile' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <form
                onSubmit={handleSaveProfile}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
              >
                <h2 className="text-base font-bold text-slate-900">Reseller Partner Profile</h2>
                <div>
                  <label htmlFor="rp-name" className="mb-1 block text-xs font-semibold text-slate-700">
                    Full Name
                  </label>
                  <input
                    id="rp-name"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="rp-phone" className="mb-1 block text-xs font-semibold text-slate-700">
                      Phone / WhatsApp
                    </label>
                    <input
                      id="rp-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label htmlFor="rp-city" className="mb-1 block text-xs font-semibold text-slate-700">
                      City
                    </label>
                    <input
                      id="rp-city"
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="rp-upi" className="mb-1 block text-xs font-semibold text-slate-700">
                    Payout UPI ID
                  </label>
                  <input
                    id="rp-upi"
                    type="text"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="name@okicici"
                    className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-emerald-700"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Super Admin sends your verified commissions directly to this UPI ID.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-700 px-5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:bg-slate-300"
                >
                  <Save className="h-4 w-4" />
                  {savingProfile ? 'Saving...' : 'Save Partner Profile'}
                </button>
              </form>
            </div>

            <div className="space-y-4 lg:col-span-7">
              <YouTubeEmbedCard
                url={subConfig.resellerTrainingVideoUrl}
                title={cmsConfig.training.title}
                description={cmsConfig.training.description}
              />

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="text-sm font-bold text-slate-900">Quick Pitch Highlights</h3>
                <ul className="mt-3 space-y-2 text-xs text-slate-600">
                  {cmsConfig.benefits.items.map((item) => (
                    <li key={item.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                      <div className="font-semibold text-slate-900">{item.title}</div>
                      <div className="mt-0.5">{item.description}</div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
