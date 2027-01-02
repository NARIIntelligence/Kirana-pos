import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Barcode,
  Building2,
  CheckCircle2,
  Handshake,
  Layers,
  LineChart,
  Receipt,
  ShieldCheck,
  Store,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { AuthPortal, REFERRAL_SESSION_KEY, savePendingPortal } from '../hooks/useAuth';
import { useLanguage } from '../i18n/LanguageContext';
import { lookupReferralCode } from '../lib/firestoreOps';
import type { ManufacturerSignupInput, ResellerProfileInput } from '../types/models';
import { isValidReferralCode, isValidUpiId, normalizeReferralCode } from '../utils/subscription';
import { LanguageToggle } from './LanguageToggle';

interface AuthScreenProps {
  initialPortal?: AuthPortal;
  initialMode?: 'signin' | 'signup';
  error: string;
  submitting: boolean;
  onClearError: () => void;
  onBackToHome: () => void;
  onSignInEmail: (email: string, password: string, portal: AuthPortal) => Promise<void>;
  onSignUpEmail: (
    email: string,
    password: string,
    shopName: string,
    referralCode?: string,
  ) => Promise<void>;
  onSignUpResellerEmail: (
    email: string,
    password: string,
    input: ResellerProfileInput,
  ) => Promise<void>;
  onSignUpManufacturerEmail: (
    email: string,
    password: string,
    input: ManufacturerSignupInput,
  ) => Promise<void>;
  onSignInGoogle: (portal: AuthPortal, referralCode?: string) => Promise<void>;
}

export function AuthScreen({
  initialPortal = 'retailer',
  initialMode = 'signin',
  error,
  submitting,
  onClearError,
  onBackToHome,
  onSignInEmail,
  onSignUpEmail,
  onSignUpResellerEmail,
  onSignUpManufacturerEmail,
  onSignInGoogle,
}: AuthScreenProps) {
  const { t } = useLanguage();
  const [portal, setPortal] = useState<AuthPortal>(initialPortal);
  const [mode, setMode] = useState<'signin' | 'signup'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [shopName, setShopName] = useState('');

  // Retailer optional referral code
  const [referralCode, setReferralCode] = useState('');
  const [verifiedPartner, setVerifiedPartner] = useState<string>('');
  const [checkingRef, setCheckingRef] = useState(false);

  // Reseller registration fields
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [upiId, setUpiId] = useState('');

  // Manufacturer access request fields
  const [companyName, setCompanyName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [contactPhone, setContactPhone] = useState('');

  const [localError, setLocalError] = useState('');

  useEffect(() => {
    setPortal(initialPortal);
    savePendingPortal(initialPortal);
  }, [initialPortal]);

  useEffect(() => {
    setMode(initialMode);
    setLocalError('');
  }, [initialMode]);

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(REFERRAL_SESSION_KEY);
      if (saved) {
        setReferralCode(normalizeReferralCode(saved));
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  // Verify referral code when user enters a valid-looking code on Retailer portal (Sign-Up or Google Sign-In)
  useEffect(() => {
    const clean = normalizeReferralCode(referralCode);
    if (portal !== 'retailer' || !clean || !isValidReferralCode(clean)) {
      setVerifiedPartner('');
      setCheckingRef(false);
      return;
    }

    let cancelled = false;
    setCheckingRef(true);
    const timer = window.setTimeout(async () => {
      try {
        const doc = await lookupReferralCode(clean);
        if (!cancelled) {
          setVerifiedPartner(doc ? doc.resellerName : '');
        }
      } catch {
        if (!cancelled) setVerifiedPartner('');
      } finally {
        if (!cancelled) setCheckingRef(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [referralCode, portal]);

  const handleReferralCodeChange = (raw: string) => {
    const normalized = normalizeReferralCode(raw);
    setReferralCode(normalized);
    try {
      if (!normalized) {
        window.sessionStorage.removeItem(REFERRAL_SESSION_KEY);
      } else if (isValidReferralCode(normalized)) {
        window.sessionStorage.setItem(REFERRAL_SESSION_KEY, normalized);
      }
    } catch {
      // Ignore storage errors
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');

    if (mode === 'signup' && portal === 'retailer' && !shopName.trim()) {
      setLocalError(t('auth.err.shopName'));
      return;
    }
    if (mode === 'signup' && portal === 'reseller') {
      if (!fullName.trim()) {
        setLocalError(t('auth.err.fullName'));
        return;
      }
      if (!phone.trim() || phone.trim().length < 8) {
        setLocalError(t('auth.err.phone'));
        return;
      }
      if (!upiId.trim() || !isValidUpiId(upiId)) {
        setLocalError(t('auth.err.upi'));
        return;
      }
    }
    if (mode === 'signup' && portal === 'manufacturer') {
      if (!companyName.trim()) {
        setLocalError(t('auth.err.company'));
        return;
      }
      if (!contactPerson.trim()) {
        setLocalError(t('auth.err.contactPerson'));
        return;
      }
      if (!contactPhone.trim() || contactPhone.trim().length < 8) {
        setLocalError(t('auth.err.contactPhone'));
        return;
      }
    }
    if (!email.trim()) {
      setLocalError(t('auth.err.email'));
      return;
    }
    if (password.length < 6) {
      setLocalError(t('auth.err.password'));
      return;
    }

    if (mode === 'signup') {
      if (portal === 'reseller') {
        await onSignUpResellerEmail(email, password, {
          fullName: fullName.trim(),
          phone: phone.trim(),
          city: city.trim(),
          upiId: upiId.trim(),
        });
      } else if (portal === 'manufacturer') {
        await onSignUpManufacturerEmail(email, password, {
          companyName: companyName.trim(),
          contactPerson: contactPerson.trim(),
          contactPhone: contactPhone.trim(),
        });
      } else {
        await onSignUpEmail(email, password, shopName, normalizeReferralCode(referralCode));
      }
    } else {
      await onSignInEmail(email, password, portal);
    }
  };

  const switchPortal = (next: AuthPortal) => {
    setPortal(next);
    savePendingPortal(next);
    setLocalError('');
    onClearError();
  };

  const switchMode = (next: 'signin' | 'signup') => {
    setMode(next);
    setLocalError('');
    onClearError();
  };

  const displayedError = localError || error;
  const isReseller = portal === 'reseller';
  const isManufacturer = portal === 'manufacturer';

  return (
    <div className="min-h-screen bg-slate-50 grid lg:grid-cols-12">
      {/* Left Brand / Product Value Panel */}
      <div
        className={`hidden lg:flex lg:col-span-6 p-12 flex-col justify-between text-slate-100 ${
          isReseller
            ? 'bg-gradient-to-br from-emerald-950 via-slate-900 to-teal-950'
            : isManufacturer
              ? 'bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950'
              : 'bg-slate-900'
        }`}
      >
        <div>
          <span className="text-lg font-bold tracking-tight text-white">
            {isReseller
              ? 'QuickBill Partner Portal'
              : isManufacturer
                ? 'QuickBill Brand Intelligence'
                : 'QuickBill Global'}
          </span>
        </div>

        <div className="max-w-lg">
          <h1 className="text-3xl font-bold tracking-tight leading-tight text-white text-balance">
            {isReseller
              ? 'Earn recurring UPI commissions by onboarding local retail shops'
              : isManufacturer
                ? 'Manage your live retail catalog and track pincode-level sell-out intelligence'
                : t('auth.panel.retailerHeadline')}
          </h1>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed">
            {isReseller
              ? 'Get your unique referral link, share it on WhatsApp with Kirana, FMCG, and cosmetics stores, and track every activated subscription and direct UPI payout live.'
              : isManufacturer
                ? 'Push verified MRP, pack sizes, and SKU updates directly to connected retailers while exploring own-brand sales velocity and privacy-safe category benchmarks by state, city, and pincode cluster.'
                : t('auth.panel.retailerDesc')}
          </p>

          <div className="mt-10 grid grid-cols-1 gap-5 border-t border-white/15 pt-8">
            {isReseller ? (
              <>
                <div className="flex items-start gap-3.5">
                  <Handshake className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-white">Personal referral link &amp; code</div>
                    <div className="text-xs text-slate-300 mt-0.5">
                      Share directly on WhatsApp; shops registering with your link are tagged to you automatically.
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <Wallet className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-white">Direct UPI commission payouts</div>
                    <div className="text-xs text-slate-300 mt-0.5">
                      Track pending and paid settlements with UTR references directly inside your ledger.
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <TrendingUp className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-white">Live onboarding dashboard</div>
                    <div className="text-xs text-slate-300 mt-0.5">
                      Monitor every referred store’s plan, activation date, and renewal status in real time.
                    </div>
                  </div>
                </div>
              </>
            ) : isManufacturer ? (
              <>
                <div className="flex items-start gap-3.5">
                  <Building2 className="w-5 h-5 text-indigo-300 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-white">Brand-scoped catalog sync</div>
                    <div className="text-xs text-slate-300 mt-0.5">
                      Manage only your verified company SKUs and sync MRP or pack updates live to all stores.
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <LineChart className="w-5 h-5 text-indigo-300 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-white">State, city &amp; pincode cluster analytics</div>
                    <div className="text-xs text-slate-300 mt-0.5">
                      Measure real sell-out revenue, weighted distribution, price realization, and white-space stores.
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <ShieldCheck className="w-5 h-5 text-indigo-300 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-white">Privacy-safe category benchmarks</div>
                    <div className="text-xs text-slate-300 mt-0.5">
                      Cross-company category shares are strictly anonymized with k-anonymity protection.
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-start gap-3.5">
                  <Barcode className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-white">{t('auth.panel.feat1Title')}</div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {t('auth.panel.feat1Desc')}
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <Layers className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-white">{t('auth.panel.feat2Title')}</div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {t('auth.panel.feat2Desc')}
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <Receipt className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-white">{t('auth.panel.feat3Title')}</div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {t('auth.panel.feat3Desc')}
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-3.5">
                  <TrendingUp className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-white">{t('auth.panel.feat4Title')}</div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {t('auth.panel.feat4Desc')}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="text-xs text-slate-400">
          {isReseller
            ? 'Direct UPI payouts · Indian Rupee (₹) commission ledger'
            : isManufacturer
              ? 'Admin-verified brand access · Zero competitor data exposure'
              : t('auth.panel.retailerFooter')}
        </div>
      </div>

      {/* Right Authentication Form Panel */}
      <div className="lg:col-span-6 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-sm">
          <div className="flex items-center justify-between gap-2 mb-5">
            <button
              type="button"
              onClick={onBackToHome}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {t('common.backToHome')}
            </button>
            <LanguageToggle compact />
          </div>

          {/* Portal Selector: Retailer | Reseller Partner | Manufacturer */}
          <div className="grid grid-cols-3 gap-1.5 mb-5">
            <button
              type="button"
              onClick={() => switchPortal('retailer')}
              className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[11px] font-bold transition whitespace-nowrap ${
                portal === 'retailer'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Store className="h-3.5 w-3.5 shrink-0" />
              {t('auth.portal.retailer')}
            </button>
            <button
              type="button"
              onClick={() => switchPortal('reseller')}
              className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[11px] font-bold transition whitespace-nowrap ${
                isReseller
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Handshake className="h-3.5 w-3.5 shrink-0" />
              {t('auth.portal.partner')}
            </button>
            <button
              type="button"
              onClick={() => switchPortal('manufacturer')}
              className={`flex items-center justify-center gap-1 rounded-lg border px-1.5 sm:px-2 py-2 text-[11px] font-bold transition whitespace-nowrap ${
                isManufacturer
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Building2 className="h-3.5 w-3.5 shrink-0" />
              <span className="sm:hidden">{t('auth.portal.brand')}</span>
              <span className="hidden sm:inline">{t('auth.portal.manufacturer')}</span>
            </button>
          </div>

          <h2 className="text-xl font-semibold text-slate-900">
            {mode === 'signin'
              ? isReseller
                ? t('auth.signin.partnerTitle')
                : isManufacturer
                  ? t('auth.signin.mfgTitle')
                  : t('auth.signin.retailerTitle')
              : isReseller
                ? t('auth.signup.partnerTitle')
                : isManufacturer
                  ? t('auth.signup.mfgTitle')
                  : t('auth.signup.retailerTitle')}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {mode === 'signin'
              ? isReseller
                ? t('auth.signin.partnerSub')
                : isManufacturer
                  ? t('auth.signin.mfgSub')
                  : t('auth.signin.retailerSub')
              : isReseller
                ? t('auth.signup.partnerSub')
                : isManufacturer
                  ? t('auth.signup.mfgSub')
                  : t('auth.signup.retailerSub')}
          </p>

          <div
            role="tablist"
            aria-label="Authentication mode"
            className="mt-5 grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signin'}
              onClick={() => switchMode('signin')}
              className={`py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                mode === 'signin'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('auth.tab.signIn')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              onClick={() => switchMode('signup')}
              className={`py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                mode === 'signup'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isManufacturer ? t('auth.tab.requestAccess') : t('auth.tab.createAccount')}
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-3.5" noValidate>
            {mode === 'signup' && portal === 'retailer' && (
              <>
                <div>
                  <label htmlFor="auth-shop" className="block text-xs font-medium text-slate-700 mb-1">
                    {t('auth.label.shopName')}
                  </label>
                  <input
                    id="auth-shop"
                    type="text"
                    autoComplete="organization"
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder={t('auth.placeholder.shopName')}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="auth-ref" className="block text-xs font-medium text-slate-700 mb-1">
                    {t('auth.label.referralCode')}{' '}
                    <span className="text-slate-400">({t('common.optional')})</span>
                  </label>
                  <input
                    id="auth-ref"
                    type="text"
                    value={referralCode}
                    onChange={(e) => handleReferralCodeChange(e.target.value)}
                    placeholder={t('auth.placeholder.referralCode')}
                    className="w-full h-10 px-3 font-mono text-sm uppercase bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
                  />
                  {checkingRef && (
                    <p className="mt-1 text-[11px] text-slate-500">{t('auth.checkingRef')}</p>
                  )}
                  {!checkingRef && verifiedPartner && (
                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3 w-3" />
                      {t('auth.referredBy', { name: verifiedPartner })}
                    </p>
                  )}
                </div>
              </>
            )}

            {mode === 'signup' && isReseller && (
              <>
                <div>
                  <label htmlFor="reseller-name" className="block text-xs font-medium text-slate-700 mb-1">
                    {t('auth.label.fullName')}
                  </label>
                  <input
                    id="reseller-name"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={t('auth.placeholder.fullName')}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="reseller-phone" className="block text-xs font-medium text-slate-700 mb-1">
                      {t('auth.label.phone')}
                    </label>
                    <input
                      id="reseller-phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder={t('auth.placeholder.phone')}
                      className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="reseller-city" className="block text-xs font-medium text-slate-700 mb-1">
                      {t('auth.label.city')}
                    </label>
                    <input
                      id="reseller-city"
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder={t('auth.placeholder.city')}
                      className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="reseller-upi" className="block text-xs font-medium text-slate-700 mb-1">
                    {t('auth.label.upiId')}
                  </label>
                  <input
                    id="reseller-upi"
                    type="text"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder={t('auth.placeholder.upiId')}
                    className="w-full h-10 px-3 font-mono text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
                  />
                </div>
              </>
            )}

            {mode === 'signup' && isManufacturer && (
              <>
                <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-[11px] leading-relaxed text-indigo-900">
                  Manufacturer accounts start in <strong>pending approval</strong> with zero brand
                  access until verified by Super Admin.
                </div>
                <div>
                  <label htmlFor="mfg-company" className="block text-xs font-medium text-slate-700 mb-1">
                    Company / Manufacturer Name
                  </label>
                  <input
                    id="mfg-company"
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. Hindustan Unilever Limited"
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-indigo-700 focus:ring-2 focus:ring-indigo-700/15 outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="mfg-contact" className="block text-xs font-medium text-slate-700 mb-1">
                      Contact Person
                    </label>
                    <input
                      id="mfg-contact"
                      type="text"
                      value={contactPerson}
                      onChange={(e) => setContactPerson(e.target.value)}
                      placeholder="Full name"
                      className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-indigo-700 focus:ring-2 focus:ring-indigo-700/15 outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="mfg-phone" className="block text-xs font-medium text-slate-700 mb-1">
                      Phone / WhatsApp
                    </label>
                    <input
                      id="mfg-phone"
                      type="tel"
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="10-digit number"
                      className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-indigo-700 focus:ring-2 focus:ring-indigo-700/15 outline-none"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1">
                {isManufacturer ? t('auth.label.workEmail') : t('auth.label.email')}
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={
                  isReseller
                    ? 'partner@example.com'
                    : isManufacturer
                      ? 'brand@company.com'
                      : 'name@store.com'
                }
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1">
                {t('auth.label.password')}
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('auth.placeholder.password')}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
              />
            </div>

            {displayedError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 text-xs leading-relaxed text-red-900 bg-red-50 border border-red-200 rounded-lg"
              >
                {displayedError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className={`w-full h-10 px-4 text-sm font-semibold text-white rounded-lg transition-colors whitespace-nowrap ${
                isManufacturer
                  ? 'bg-indigo-700 hover:bg-indigo-800 disabled:bg-indigo-400'
                  : 'bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400'
              }`}
            >
              {submitting
                ? t('common.pleaseWait')
                : mode === 'signin'
                  ? isReseller
                    ? t('auth.btn.signInPartner')
                    : isManufacturer
                      ? t('auth.btn.signInMfg')
                      : t('auth.btn.signIn')
                  : isReseller
                    ? t('auth.btn.createPartner')
                    : isManufacturer
                      ? t('auth.btn.submitMfg')
                      : t('auth.btn.createRetailer')}
            </button>
          </form>

          {!(isManufacturer && mode === 'signup') && (
            <>
              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-slate-200" />
                <span className="text-xs text-slate-400">{t('common.or')}</span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>

              {portal === 'retailer' && mode === 'signin' && (
                <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <label htmlFor="auth-ref" className="block text-xs font-medium text-slate-700 mb-1">
                    {t('auth.label.referralCode')}{' '}
                    <span className="text-slate-400">({t('common.optional')})</span>
                  </label>
                  <input
                    id="auth-ref"
                    type="text"
                    value={referralCode}
                    onChange={(e) => handleReferralCodeChange(e.target.value)}
                    placeholder={t('auth.placeholder.referralCode')}
                    className="w-full h-9 px-3 font-mono text-sm uppercase bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
                  />
                  {checkingRef && (
                    <p className="mt-1 text-[11px] text-slate-500">{t('auth.checkingRef')}</p>
                  )}
                  {!checkingRef && verifiedPartner && (
                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="h-3 w-3" />
                      {t('auth.referredBy', { name: verifiedPartner })}
                    </p>
                  )}
                  {!checkingRef && !verifiedPartner && (
                    <p className="mt-1 text-[11px] text-slate-500">{t('auth.referralGoogleHint')}</p>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  savePendingPortal(portal);
                  const cleanRef =
                    portal === 'retailer' ? normalizeReferralCode(referralCode) : '';
                  void onSignInGoogle(portal, cleanRef || undefined);
                }}
                className="w-full h-10 px-4 text-sm font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
              >
                {isReseller
                  ? t('auth.btn.googlePartner')
                  : isManufacturer
                    ? t('auth.btn.googleMfg')
                    : t('auth.btn.google')}
              </button>
            </>
          )}

          <p className="mt-5 text-xs text-slate-500 text-center leading-relaxed">
            {isReseller
              ? t('auth.note.partner')
              : isManufacturer
                ? t('auth.note.mfg')
                : t('auth.note.retailer')}
          </p>
        </div>
      </div>
    </div>
  );
}
