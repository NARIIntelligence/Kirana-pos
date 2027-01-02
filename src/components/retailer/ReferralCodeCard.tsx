import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Handshake, Lock } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { type LinkedReferralResult, lookupReferralCode } from '../../lib/firestoreOps';
import type { UserProfile } from '../../types/models';
import { isValidReferralCode, normalizeReferralCode } from '../../utils/subscription';

interface ReferralCodeCardProps {
  profile: UserProfile;
  hasApprovedSubscription: boolean;
  onLinkReferralCode: (code: string) => Promise<LinkedReferralResult>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function ReferralCodeCard({
  profile,
  hasApprovedSubscription,
  onLinkReferralCode,
  onNotify,
}: ReferralCodeCardProps) {
  const { t } = useLanguage();
  const [codeInput, setCodeInput] = useState('');
  const [verifiedPartner, setVerifiedPartner] = useState('');
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const linkedCode = profile.referredByCode?.trim() || '';

  useEffect(() => {
    if (linkedCode || hasApprovedSubscription) {
      setVerifiedPartner('');
      setChecking(false);
      return;
    }
    const clean = normalizeReferralCode(codeInput);
    if (!clean || !isValidReferralCode(clean)) {
      setVerifiedPartner('');
      setChecking(false);
      return;
    }

    let cancelled = false;
    setChecking(true);
    const timer = window.setTimeout(async () => {
      try {
        const match = await lookupReferralCode(clean);
        if (!cancelled) {
          setVerifiedPartner(match ? match.resellerName : '');
        }
      } catch {
        if (!cancelled) setVerifiedPartner('');
      } finally {
        if (!cancelled) setChecking(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [codeInput, linkedCode, hasApprovedSubscription]);

  // Locked read-only state once linked
  if (linkedCode) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
            <Lock className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
            <span>{t('referral.linkedBadge', { code: linkedCode })}</span>
          </div>
          <span className="rounded-md border border-emerald-200 bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-emerald-800">
            {linkedCode}
          </span>
        </div>
        <p className="mt-1.5 text-xs text-emerald-800">{t('referral.lockedNote')}</p>
      </div>
    );
  }

  // Hide one-time link option once retailer already has an approved paid subscription
  if (hasApprovedSubscription) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const clean = normalizeReferralCode(codeInput);
    if (!isValidReferralCode(clean)) {
      setError(t('referral.errInvalid'));
      return;
    }

    setSubmitting(true);
    try {
      const result = await onLinkReferralCode(clean);
      setCodeInput('');
      onNotify('success', t('referral.toastLinked', { code: result.referredByCode }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to link reseller partner code.';
      setError(msg);
      onNotify('error', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
        <Handshake className="h-4 w-4 text-emerald-700 shrink-0" />
        <span>{t('referral.cardTitle')}</span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-slate-600">{t('referral.eligibleDesc')}</p>

      <form onSubmit={handleSubmit} className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-start">
        <div className="flex-1">
          <input
            type="text"
            aria-label={t('referral.cardTitle')}
            value={codeInput}
            onChange={(e) => {
              setCodeInput(normalizeReferralCode(e.target.value));
              if (error) setError('');
            }}
            placeholder={t('auth.placeholder.referralCode')}
            className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm uppercase text-slate-900 placeholder:text-slate-400 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
          />
          {checking && (
            <p className="mt-1 text-[11px] text-slate-500">{t('auth.checkingRef')}</p>
          )}
          {!checking && verifiedPartner && (
            <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
              <CheckCircle2 className="h-3 w-3" />
              {t('auth.referredBy', { name: verifiedPartner })}
            </p>
          )}
        </div>
        <button
          type="submit"
          disabled={submitting || !codeInput.trim()}
          className="h-10 shrink-0 rounded-lg bg-emerald-700 px-4 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:bg-slate-300 whitespace-nowrap"
        >
          {submitting ? t('referral.linking') : t('referral.linkBtn')}
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="mt-2.5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
