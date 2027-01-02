import React, { useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { type LinkedReferralResult, submitSubscriptionPayment } from '../../lib/firestoreOps';
import type {
  SubscriptionConfig,
  SubscriptionPayment,
  SubscriptionPlan,
  UserProfile,
} from '../../types/models';
import { formatDateTime, formatINR } from '../../utils/format';
import {
  computeYearlyBasePrice,
  computeYearlyPrice,
  computeYearlySavings,
  formatShortDate,
  getPlanAmount,
  isValidUpiId,
  isValidUtrNumber,
  type EffectiveSubscriptionState,
} from '../../utils/subscription';
import { UpiQrCode } from '../UpiQrCode';
import { YouTubeEmbedCard } from '../YouTubeEmbedCard';
import { useLanguage } from '../../i18n/LanguageContext';
import { ReferralCodeCard } from './ReferralCodeCard';

interface SubscriptionTabProps {
  profile: UserProfile;
  subConfig: SubscriptionConfig;
  effectiveState: EffectiveSubscriptionState;
  payments: SubscriptionPayment[];
  loadingPayments: boolean;
  hasApprovedSubscription: boolean;
  onLinkReferralCode: (referralCode: string) => Promise<LinkedReferralResult>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function SubscriptionTab({
  profile,
  subConfig,
  effectiveState,
  payments,
  loadingPayments,
  hasApprovedSubscription,
  onLinkReferralCode,
  onNotify,
}: SubscriptionTabProps) {
  const { t } = useLanguage();
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlan>('yearly');
  const [utrNumber, setUtrNumber] = useState('');
  const [payerUpiId, setPayerUpiId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const yearlyBase = computeYearlyBasePrice(subConfig.monthlyPrice);
  const yearlyPrice = computeYearlyPrice(subConfig.monthlyPrice, subConfig.yearlyDiscountPercent);
  const yearlySavings = computeYearlySavings(subConfig.monthlyPrice, subConfig.yearlyDiscountPercent);
  const payableAmount = getPlanAmount(selectedPlan, subConfig);
  const hasPending = payments.some((p) => p.status === 'pending');

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!subConfig.companyUpiId.trim()) {
      setFormError(t('sub.errNoUpi'));
      return;
    }
    if (!isValidUtrNumber(utrNumber)) {
      setFormError(t('sub.errUtr'));
      return;
    }
    if (payerUpiId.trim() && !isValidUpiId(payerUpiId)) {
      setFormError(t('sub.errPayerUpi'));
      return;
    }

    setSubmitting(true);
    try {
      const isRenewal = payments.some((p) => p.status === 'approved');
      await submitSubscriptionPayment({
        profile,
        planType: selectedPlan,
        amountPaid: payableAmount,
        upiIdPaidTo: subConfig.companyUpiId,
        utrNumber,
        payerUpiId,
        commissionPercent: subConfig.resellerCommissionPercent,
        renewalCommissionPercent: subConfig.resellerRenewalCommissionPercent,
        isRenewal,
      });
      setUtrNumber('');
      setPayerUpiId('');
      onNotify('success', t('sub.toastSubmitted'));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to submit payment proof.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      {effectiveState.status === 'active' && !effectiveState.isTrialActive ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <BadgeCheck className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" />
            <div>
              <h2 className="text-base font-bold text-emerald-950">{t('sub.activeTitle')}</h2>
              <p className="mt-0.5 text-sm text-emerald-800">
                {t('sub.activeDesc')}
                {effectiveState.expiresAtMs > 0 && (
                  <>
                    {' '}
                    {t('sub.validUntil')} <strong>{formatShortDate(effectiveState.expiresAtMs)}</strong>.
                  </>
                )}
              </p>
            </div>
          </div>
          {profile.referredByCode && (
            <span className="inline-flex shrink-0 items-center rounded-lg border border-emerald-200 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-emerald-800">
              {t('sub.partnerBadge', { code: profile.referredByCode })}
            </span>
          )}
        </div>
      ) : effectiveState.isTrialActive ? (
        <div className="flex items-start gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 p-5">
          <Sparkles className="mt-0.5 h-6 w-6 shrink-0 text-indigo-700" />
          <div>
            <h2 className="text-base font-bold text-indigo-950">
              {t('sub.trialTitle', { days: effectiveState.trialDaysRemaining })}
            </h2>
            <p className="mt-0.5 text-sm text-indigo-800">
              {t('sub.trialDesc', { date: formatShortDate(effectiveState.expiresAtMs) })}
            </p>
          </div>
        </div>
      ) : effectiveState.status === 'pending_verification' || hasPending ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5">
          <Clock className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" />
          <div>
            <h2 className="text-base font-bold text-amber-950">{t('sub.pendingTitle')}</h2>
            <p className="mt-0.5 text-sm text-amber-800">
              {t('sub.pendingDesc')}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5">
          <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-rose-700" />
          <div>
            <h2 className="text-base font-bold text-rose-950">
              {effectiveState.status === 'expired'
                ? t('sub.expiredTitle')
                : t('sub.inactiveTitle')}
            </h2>
            <p className="mt-0.5 text-sm text-rose-800">
              {t('sub.inactiveDesc')}
            </p>
          </div>
        </div>
      )}

      {/* Plan Selection Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <button
          type="button"
          onClick={() => setSelectedPlan('monthly')}
          className={`flex flex-col rounded-2xl border p-6 text-left transition ${
            selectedPlan === 'monthly'
              ? 'border-emerald-600 bg-emerald-50/40 ring-2 ring-emerald-600/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-slate-900">{t('sub.monthlyPlan')}</span>
            {selectedPlan === 'monthly' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                <CheckCircle2 className="h-3 w-3" /> {t('sub.selected')}
              </span>
            )}
          </div>
          <div className="mt-3 flex items-baseline gap-1">
            <span className="text-3xl font-black text-slate-900">
              {formatINR(subConfig.monthlyPrice, true)}
            </span>
            <span className="text-sm text-slate-500">{t('sub.per30Days')}</span>
          </div>
          <p className="mt-2 text-xs text-slate-600">
            {t('sub.monthlyDesc')}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setSelectedPlan('yearly')}
          className={`relative flex flex-col rounded-2xl border p-6 text-left transition ${
            selectedPlan === 'yearly'
              ? 'border-emerald-600 bg-emerald-50/40 ring-2 ring-emerald-600/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-slate-900">{t('sub.yearlyPlan')}</span>
              {subConfig.yearlyDiscountPercent > 0 && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                  {t('sub.savePercent', { percent: subConfig.yearlyDiscountPercent })}
                </span>
              )}
            </div>
            {selectedPlan === 'yearly' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                <CheckCircle2 className="h-3 w-3" /> {t('sub.selected')}
              </span>
            )}
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-black text-slate-900">
              {formatINR(yearlyPrice, true)}
            </span>
            <span className="text-sm text-slate-500">{t('sub.per365Days')}</span>
            {yearlySavings > 0 && (
              <span className="text-sm text-slate-400 line-through">
                {formatINR(yearlyBase, true)}
              </span>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-600">
            {yearlySavings > 0
              ? t('sub.yearlyBestValue', { amount: formatINR(yearlySavings, true) })
              : t('sub.yearlyFallbackDesc')}
          </p>
        </button>
      </div>

      {/* One-Time Reseller Partner Code Fallback / Locked Partner Badge */}
      <ReferralCodeCard
        profile={profile}
        hasApprovedSubscription={hasApprovedSubscription}
        onLinkReferralCode={onLinkReferralCode}
        onNotify={onNotify}
      />

      {/* UPI Checkout & UTR Submission */}
      <div className="grid grid-cols-1 gap-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:grid-cols-12 sm:p-6">
        <div className="lg:col-span-5">
          <UpiQrCode
            upiId={subConfig.companyUpiId}
            payeeName={subConfig.companyUpiName}
            amount={payableAmount}
            note={`QuickBill ${selectedPlan} - ${profile.shopName}`}
          />
        </div>

        <div className="flex flex-col justify-center lg:col-span-7">
          <div className="flex items-center gap-2 text-slate-900">
            <CreditCard className="h-5 w-5 text-emerald-700" />
            <h3 className="text-lg font-bold">{t('sub.submitHeading')}</h3>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {t('sub.submitDesc', { amount: formatINR(payableAmount) })}
          </p>

          <form onSubmit={handleSubmitPayment} className="mt-5 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="sub-utr" className="mb-1 block text-xs font-semibold text-slate-700">
                  {t('sub.labelUtr')} <span className="text-red-600">*</span>
                </label>
                <input
                  id="sub-utr"
                  type="text"
                  value={utrNumber}
                  onChange={(e) => setUtrNumber(e.target.value)}
                  placeholder="e.g. 432198765432"
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                />
              </div>
              <div>
                <label htmlFor="sub-payer-upi" className="mb-1 block text-xs font-semibold text-slate-700">
                  {t('sub.labelPayerUpi')} <span className="text-slate-400">({t('common.optional')})</span>
                </label>
                <input
                  id="sub-payer-upi"
                  type="text"
                  value={payerUpiId}
                  onChange={(e) => setPayerUpiId(e.target.value)}
                  placeholder="e.g. shopowner@okaxis"
                  className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                />
              </div>
            </div>

            {formError && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !subConfig.companyUpiId.trim()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-5 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:bg-slate-300"
            >
              {submitting
                ? t('sub.submitting')
                : t('sub.submitBtn', { amount: formatINR(payableAmount, true) })}
            </button>
          </form>
        </div>
      </div>

      {/* Payment History Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="text-sm font-bold text-slate-900">{t('sub.historyTitle')}</h3>
        </div>
        {loadingPayments ? (
          <div className="p-6 text-center text-sm text-slate-500">{t('sub.loadingHistory')}</div>
        ) : payments.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-500">
            {t('sub.noHistory')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">{t('common.date')}</th>
                  <th className="px-4 py-3">{t('sub.colPlan')}</th>
                  <th className="px-4 py-3">{t('sub.colAmount')}</th>
                  <th className="px-4 py-3">{t('sub.colUtr')}</th>
                  <th className="px-4 py-3">{t('common.status')}</th>
                  <th className="px-4 py-3">{t('common.note')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                      {formatDateTime(p.submittedAtMs)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-medium capitalize text-slate-900">
                      {p.planType}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-slate-900">
                      {formatINR(p.amountPaid)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-700">
                      {p.utrNumber}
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
                    <td className="px-4 py-3 text-xs text-slate-500">{p.adminNote || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Training Video */}
      <YouTubeEmbedCard
        url={subConfig.retailerTrainingVideoUrl}
        title={t('sub.videoTitle')}
        description={t('sub.videoDesc')}
      />
    </div>
  );
}
