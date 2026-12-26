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

interface ProfileTabProps {
  profile: UserProfile;
  onSaveProfile: (input: RetailerProfileInput) => Promise<RetailerProfileInput>;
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

export function ProfileTab({ profile, onSaveProfile, onNotify }: ProfileTabProps) {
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
      onNotify('success', 'Shop profile saved and synced to thermal receipts.');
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
          <h1 className="text-xl font-semibold text-slate-900">Shop Profile &amp; Receipt Setup</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Update your store details here—all changes print automatically on your 80mm thermal receipts.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Read-Only Account Card + Editable Shop Form */}
        <div className="lg:col-span-7 space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Store className="w-3.5 h-3.5 text-emerald-700" />
              Account Details (Read-Only)
            </div>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <div className="text-xs text-slate-500">Registered Email</div>
                <div className="mt-0.5 font-medium text-slate-900 break-all">
                  {profile.email || '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Account Plan</div>
                <div className="mt-0.5 font-semibold text-emerald-700">
                  Retailer — Lifetime Free
                </div>
              </div>
            </div>
          </div>

          <form
            onSubmit={handleSubmit}
            className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
            noValidate
          >
            <div className="text-sm font-semibold text-slate-900">Store &amp; Receipt Details</div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label
                  htmlFor="profile-shop-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Shop Name <span className="text-red-600">*</span>
                </label>
                <input
                  id="profile-shop-name"
                  type="text"
                  value={form.shopName}
                  onChange={(e) => setForm((p) => ({ ...p, shopName: e.target.value }))}
                  placeholder="e.g. Sharma Kirana & General Store"
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-owner-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Owner Name
                </label>
                <input
                  id="profile-owner-name"
                  type="text"
                  value={form.ownerName}
                  onChange={(e) => setForm((p) => ({ ...p, ownerName: e.target.value }))}
                  placeholder="Store owner name"
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-phone"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Mobile / Phone Number
                </label>
                <input
                  id="profile-phone"
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="10-digit mobile number"
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-category"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Shop Category
                </label>
                <select
                  id="profile-category"
                  value={form.shopCategory}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, shopCategory: e.target.value as ShopCategory | '' }))
                  }
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-emerald-700 outline-none"
                >
                  <option value="">Select category</option>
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
                  GSTIN (Optional)
                </label>
                <input
                  id="profile-gstin"
                  type="text"
                  value={form.gstin}
                  onChange={(e) => setForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))}
                  placeholder="15-character GSTIN"
                  className="w-full h-10 px-3 text-sm font-mono uppercase bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 placeholder:normal-case focus:border-emerald-700 outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="profile-address"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Shop Address
                </label>
                <input
                  id="profile-address"
                  type="text"
                  value={form.address}
                  onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
                  placeholder="Shop no., street, landmark"
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="profile-state"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  State / UT
                </label>
                <select
                  id="profile-state"
                  value={form.state || ''}
                  onChange={(e) => setForm((p) => ({ ...p, state: e.target.value }))}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-emerald-700 outline-none"
                >
                  <option value="">Select state</option>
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
                  City
                </label>
                <input
                  id="profile-city"
                  type="text"
                  value={form.city}
                  onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))}
                  placeholder="e.g. Lucknow"
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="profile-pincode"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Pincode <span className="text-slate-400">(auto-detects City &amp; State)</span>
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
                  placeholder="6-digit pincode"
                  className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 placeholder:font-sans focus:border-emerald-700 outline-none"
                />
                {pinLookup.status === 'loading' && (
                  <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Looking up locality, district, and state...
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
                        Auto-fill City &amp; State
                      </button>
                    )}
                  </div>
                )}
                {pinLookup.status === 'unavailable' && (
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Postal locality lookup unavailable right now — enter City &amp; State manually.
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="profile-footer"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Receipt Footer Message
                </label>
                <input
                  id="profile-footer"
                  type="text"
                  value={form.receiptFooter}
                  onChange={(e) => setForm((p) => ({ ...p, receiptFooter: e.target.value }))}
                  placeholder="Thank you for shopping with us!"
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
                {saving ? 'Saving...' : 'Save Profile'}
              </button>
            </div>
          </form>
        </div>

        {/* Right: Live Mini Thermal Receipt Preview */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <Receipt className="w-3.5 h-3.5 text-emerald-700" />
            Live Thermal Receipt Preview (80mm)
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Preview updates live as you edit your shop header and footer details.
          </p>

          <div className="mt-4 bg-slate-100 border border-slate-200 rounded-lg p-4 flex justify-center">
            <div className="w-full max-w-[300px] bg-white border border-slate-300 rounded-sm p-4 font-mono text-slate-900 shadow-xs">
              <div className="text-center border-b border-dashed border-slate-400 pb-2.5 mb-2.5">
                <div className="text-sm font-bold tracking-tight break-words">
                  {form.shopName.trim() || 'Retail Store'}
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
                    Ph: {form.phone.trim()}
                  </div>
                )}
                {form.gstin.trim() && (
                  <div className="text-[11px] text-slate-700 leading-snug">
                    GSTIN: {form.gstin.trim().toUpperCase()}
                  </div>
                )}
                <div className="text-[11px] font-semibold mt-1.5">TAX / RETAIL CASH MEMO</div>
              </div>

              <div className="text-[11px] text-slate-500 space-y-1 border-b border-dashed border-slate-400 pb-2.5 mb-2.5">
                <div className="flex justify-between">
                  <span>Bill No:</span>
                  <span>QB-XXXX</span>
                </div>
                <div className="flex justify-between">
                  <span>Payment:</span>
                  <span>Cash / UPI / Card</span>
                </div>
              </div>

              <div className="py-3 text-center text-[11px] text-slate-400 border-b border-dashed border-slate-400 mb-2.5">
                [ Scanned POS items &amp; grand total ]
              </div>

              <div className="text-center text-[11px] text-slate-800 pt-0.5 break-words">
                {form.receiptFooter.trim() || 'Thank you for shopping with us!'}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
