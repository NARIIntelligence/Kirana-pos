import React, { useEffect, useState } from 'react';
import { Loader2, MapPin, Receipt, Save, Store } from 'lucide-react';
import { auth } from '../../lib/firebase';
import { RetailerProfileInput, SHOP_CATEGORIES, ShopCategory, UserProfile } from '../../types/models';
import { validateRetailerProfile } from '../../utils/profile';
import { INDIAN_STATES, getStateFromPincode, normalizePincode } from '../../utils/indianGeo';
import {
  fetchPincodeDetails,
  isValidIndiaPincode,
  type IndiaPincodeDetail,
} from '../../utils/pincodeApi';
import { useLanguage } from '../../i18n/LanguageContext';
import type { LinkedReferralResult } from '../../lib/firestoreOps';
import { ReferralCodeCard } from './ReferralCodeCard';

interface ProfileTabProps {
  profile: UserProfile;
  hasApprovedSubscription: boolean;
  onSaveProfile: (input: RetailerProfileInput) => Promise<RetailerProfileInput>;
  onLinkReferralCode: (referralCode: string) => Promise<LinkedReferralResult>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

function matchIndianStateOption(rawState: string): string {
  const clean = rawState.trim().toLowerCase().replace(/\s*&\s*/g, ' and ');
  if (!clean) return '';
  if (clean.includes('delhi')) return 'Delhi';
  const match = INDIAN_STATES.find(
    (st) => st.toLowerCase().replace(/\s*&\s*/g, ' and ') === clean,
  );
  return match || rawState.trim();
}

function toFormState(profile: UserProfile): RetailerProfileInput {
  const pincode = profile.pincode || '';
  return {
    shopName: profile.shopName || '',
    ownerName: profile.ownerName || '',
    phone: profile.phone || '',
    shopCategory: profile.shopCategory || '',
    address: profile.address || '',
    state: profile.state || (pincode ? getStateFromPincode(pincode) : ''),
    city: profile.city || '',
    pincode,
    gstin: profile.gstin || '',
    receiptFooter: profile.receiptFooter || '',
  };
}

export function ProfileTab({
  profile,
  hasApprovedSubscription,
  onSaveProfile,
  onLinkReferralCode,
  onNotify,
}: ProfileTabProps) {
  const { t } = useLanguage();
  const [form, setForm] = useState<RetailerProfileInput>(() => toFormState(profile));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [pinLookup, setPinLookup] = useState<{
    status: 'idle' | 'loading' | 'resolved' | 'unavailable';
    detail?: IndiaPincodeDetail | null;
  }>({ status: 'idle' });

  useEffect(() => {
    setForm(toFormState(profile));
  }, [
    profile.shopName,
    profile.ownerName,
    profile.phone,
    profile.shopCategory,
    profile.address,
    profile.state,
    profile.city,
    profile.pincode,
    profile.gstin,
    profile.receiptFooter,
  ]);

  // Non-blocking debounced India Pincode API lookup (100% AI-free)
  useEffect(() => {
    const cleanPin = normalizePincode(form.pincode);
    if (!isValidIndiaPincode(cleanPin)) {
      setPinLookup({ status: 'idle' });
      return;
    }

    let cancelled = false;
    setPinLookup({ status: 'loading' });
    const timer = globalThis.setTimeout(() => {
      void (async () => {
        try {
          const token = (await auth.currentUser?.getIdToken()) || null;
          const detail = await fetchPincodeDetails(cleanPin, token);
          if (cancelled) return;
          if (detail && (detail.state || detail.district || detail.primaryLocality)) {
            const matchedState = matchIndianStateOption(detail.state);
            const normalizedDetail: IndiaPincodeDetail = {
              ...detail,
              state: matchedState || detail.state,
            };
            setPinLookup({ status: 'resolved', detail: normalizedDetail });
            // Auto-populate State and City ONLY when currently empty
            setForm((prev) => {
              if (normalizePincode(prev.pincode) !== cleanPin) return prev;
              const nextState = prev.state?.trim()
                ? prev.state
                : normalizedDetail.state || prev.state;
              const nextCity = prev.city.trim()
                ? prev.city
                : normalizedDetail.district || prev.city;
              if (nextState === prev.state && nextCity === prev.city) return prev;
              return { ...prev, state: nextState, city: nextCity };
            });
          } else {
            setPinLookup({ status: 'unavailable' });
          }
        } catch {
          if (!cancelled) setPinLookup({ status: 'unavailable' });
        }
      })();
    }, 300);

    return () => {
      cancelled = true;
      globalThis.clearTimeout(timer);
    };
  }, [form.pincode]);

  const resolvedDetail = pinLookup.status === 'resolved' ? pinLookup.detail : null;
  const resolvedLabel = resolvedDetail
    ? [resolvedDetail.primaryLocality, resolvedDetail.district, resolvedDetail.state]
        .filter(Boolean)
        .join(', ')
    : '';
  const differsFromCurrent = Boolean(
    resolvedDetail &&
      ((resolvedDetail.district &&
        resolvedDetail.district.toLowerCase() !== form.city.trim().toLowerCase()) ||
        (resolvedDetail.state &&
          resolvedDetail.state.toLowerCase() !== (form.state || '').trim().toLowerCase())),
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const validated = validateRetailerProfile(form);
    if (!validated.ok) {
      setFormError(validated.error);
      return;
    }

    setSaving(true);
    try {
      const saved = await onSaveProfile(validated.data);
      setForm(saved);
      onNotify('success', t('profile.toastSaved'));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save shop profile.';
      setFormError(message);
      onNotify('error', message);
    } finally {
      setSaving(false);
    }
  };

  const previewCityPin = [form.city.trim(), form.state?.trim() || '', form.pincode.trim()]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{t('profile.title')}</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {t('profile.subtitle')}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Read-Only Account Card + Editable Shop Form */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Store className="w-3.5 h-3.5 text-emerald-700" />
              {t('profile.accountDetails')}
            </div>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <div className="text-xs text-slate-500">{t('profile.registeredEmail')}</div>
                <div className="mt-0.5 font-medium text-slate-900 break-all">
                  {profile.email || '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">{t('profile.accountPlan')}</div>
                <div className="mt-0.5 font-semibold text-emerald-700">
                  {t('profile.planValue')}
                </div>
              </div>
            </div>
          </div>

          <ReferralCodeCard
            profile={profile}
            hasApprovedSubscription={hasApprovedSubscription}
            onLinkReferralCode={onLinkReferralCode}
            onNotify={onNotify}
          />

          <form
            onSubmit={handleSubmit}
            className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
            noValidate
          >
            <div className="text-sm font-semibold text-slate-900">{t('profile.storeDetails')}</div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label
                  htmlFor="profile-shop-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t('profile.shopName')} <span className="text-red-600">*</span>
                </label>
                <input
                  id="profile-shop-name"
                  type="text"
                  value={form.shopName}
                  onChange={(e) => setForm((p) => ({ ...p, shopName: e.target.value }))}
                  placeholder={t('profile.shopNamePlaceholder')}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-owner-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t('profile.ownerName')}
                </label>
                <input
                  id="profile-owner-name"
                  type="text"
                  value={form.ownerName}
                  onChange={(e) => setForm((p) => ({ ...p, ownerName: e.target.value }))}
                  placeholder={t('profile.ownerNamePlaceholder')}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-phone"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t('profile.phone')}
                </label>
                <input
                  id="profile-phone"
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                  placeholder={t('profile.phonePlaceholder')}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-category"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t('profile.category')}
                </label>
                <select
                  id="profile-category"
                  value={form.shopCategory}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, shopCategory: e.target.value as ShopCategory | '' }))
                  }
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-emerald-700 outline-none"
                >
                  <option value="">{t('profile.selectCategory')}</option>
                  {SHOP_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="profile-gstin"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t('profile.gstin')}
                </label>
                <input
                  id="profile-gstin"
                  type="text"
                  value={form.gstin}
                  onChange={(e) => setForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))}
                  placeholder={t('profile.gstinPlaceholder')}
                  className="w-full h-10 px-3 text-sm font-mono uppercase bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 placeholder:normal-case focus:border-emerald-700 outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="profile-address"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t('profile.address')}
                </label>
                <input
                  id="profile-address"
                  type="text"
                  value={form.address}
                  onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
                  placeholder={t('profile.addressPlaceholder')}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-state"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t('profile.state')}
                </label>
                <select
                  id="profile-state"
                  value={form.state || ''}
                  onChange={(e) => setForm((p) => ({ ...p, state: e.target.value }))}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-emerald-700 outline-none"
                >
                  <option value="">{t('profile.selectState')}</option>
                  {INDIAN_STATES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="profile-city"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t('profile.city')}
                </label>
                <input
                  id="profile-city"
                  type="text"
                  value={form.city}
                  onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))}
                  placeholder={t('profile.cityPlaceholder')}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="profile-pincode"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t('profile.pincode')} <span className="text-slate-400">{t('profile.pincodeHint')}</span>
                </label>
                <input
                  id="profile-pincode"
                  type="text"
                  inputMode="numeric"
                  value={form.pincode}
                  onChange={(e) => {
                    const nextPin = e.target.value;
                    setForm((p) => {
                      const detected = !p.state ? getStateFromPincode(nextPin) : '';
                      return {
                        ...p,
                        pincode: nextPin,
                        state: p.state || detected,
                      };
                    });
                  }}
                  placeholder={t('profile.pincodePlaceholder')}
                  className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 placeholder:font-sans focus:border-emerald-700 outline-none"
                />
                {pinLookup.status === 'loading' && (
                  <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    {t('profile.pincodeLoading')}
                  </p>
                )}
                {resolvedDetail && resolvedLabel && (
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] text-emerald-950">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      {resolvedLabel}
                    </span>
                    {differsFromCurrent && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm((p) => ({
                            ...p,
                            state: resolvedDetail.state || p.state,
                            city: resolvedDetail.district || p.city,
                          }))
                        }
                        className="px-2 py-0.5 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded transition-colors"
                      >
                        {t('profile.autoFillCityState')}
                      </button>
                    )}
                  </div>
                )}
                {pinLookup.status === 'unavailable' && (
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    {t('profile.pincodeUnavailable')}
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="profile-footer"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {t('profile.footerLabel')}
                </label>
                <input
                  id="profile-footer"
                  type="text"
                  value={form.receiptFooter}
                  onChange={(e) => setForm((p) => ({ ...p, receiptFooter: e.target.value }))}
                  placeholder={t('profile.footerPlaceholder')}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>
            </div>

            {formError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 text-xs text-red-900 bg-red-50 border border-red-200 rounded-lg"
              >
                {formError}
              </div>
            )}

            <div className="pt-2 flex items-center justify-end">
              <button
                type="submit"
                disabled={saving}
                className="h-10 px-5 inline-flex items-center gap-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg transition-colors whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                {saving ? t('common.saving') : t('profile.saveBtn')}
              </button>
            </div>
          </form>
        </div>

        {/* Right: Live Mini Thermal Receipt Preview */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <Receipt className="w-3.5 h-3.5 text-emerald-700" />
            {t('profile.previewHeading')}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {t('profile.previewDesc')}
          </p>

          <div className="mt-4 bg-slate-100 border border-slate-200 rounded-lg p-4 flex justify-center">
            <div className="w-full max-w-[300px] bg-white border border-slate-300 rounded-sm p-4 font-mono text-slate-900 shadow-xs">
              <div className="text-center border-b border-dashed border-slate-400 pb-2.5 mb-2.5">
                <div className="text-sm font-bold tracking-tight break-words">
                  {form.shopName.trim() || t('receipt.retailStore')}
                </div>
                {form.address.trim() && (
                  <div className="text-[11px] text-slate-700 leading-snug mt-0.5 break-words">
                    {form.address.trim()}
                  </div>
                )}
                {previewCityPin && (
                  <div className="text-[11px] text-slate-700 leading-snug">{previewCityPin}</div>
                )}
                {form.phone.trim() && (
                  <div className="text-[11px] text-slate-700 leading-snug">
                    {t('receipt.ph')}: {form.phone.trim()}
                  </div>
                )}
                {form.gstin.trim() && (
                  <div className="text-[11px] text-slate-700 leading-snug">
                    {t('receipt.gstin')}: {form.gstin.trim().toUpperCase()}
                  </div>
                )}
                <div className="text-[11px] font-semibold mt-1.5">{t('receipt.cashMemo')}</div>
              </div>

              <div className="text-[11px] text-slate-500 space-y-1 border-b border-dashed border-slate-400 pb-2.5 mb-2.5">
                <div className="flex justify-between">
                  <span>{t('receipt.billNo')}:</span>
                  <span>QB-XXXX</span>
                </div>
                <div className="flex justify-between">
                  <span>{t('receipt.payment')}:</span>
                  <span>{`${t('common.cash')} / ${t('common.upi')} / ${t('common.card')}`}</span>
                </div>
              </div>

              <div className="py-3 text-center text-[11px] text-slate-400 border-b border-dashed border-slate-400 mb-2.5">
                {t('profile.previewItems')}
              </div>

              <div className="text-center text-[11px] text-slate-800 pt-0.5 break-words">
                {form.receiptFooter.trim() || t('receipt.thankYou')}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
