import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PageSkeleton } from './components/PageSkeleton';
import { Toast, ToastMessage } from './components/Toast';
import {
  type AuthPortal,
  clearPendingPortal,
  REFERRAL_SESSION_KEY,
  savePendingPortal,
  useAuth,
} from './hooks/useAuth';
import { useCatalogSync } from './hooks/useCatalogSync';
import { LanguageProvider, useLanguage } from './i18n/LanguageContext';
import { isValidReferralCode, normalizeReferralCode } from './utils/subscription';

const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen })),
);
const LandingPage = lazy(() =>
  import('./components/LandingPage').then((m) => ({ default: m.LandingPage })),
);
const ManufacturerLandingPage = lazy(() =>
  import('./components/ManufacturerLandingPage').then((m) => ({
    default: m.ManufacturerLandingPage,
  })),
);
const ResellerLandingPage = lazy(() =>
  import('./components/ResellerLandingPage').then((m) => ({ default: m.ResellerLandingPage })),
);
const SuperAdminDashboard = lazy(() =>
  import('./components/admin/SuperAdminDashboard').then((m) => ({
    default: m.SuperAdminDashboard,
  })),
);
const ManufacturerDashboard = lazy(() =>
  import('./components/manufacturer/ManufacturerDashboard').then((m) => ({
    default: m.ManufacturerDashboard,
  })),
);
const ResellerDashboard = lazy(() =>
  import('./components/reseller/ResellerDashboard').then((m) => ({
    default: m.ResellerDashboard,
  })),
);
const RetailerDashboard = lazy(() =>
  import('./components/retailer/RetailerDashboard').then((m) => ({
    default: m.RetailerDashboard,
  })),
);

function AppShell() {
  const { t } = useLanguage();
  const authState = useAuth();
  const effectiveUid = authState.user?.uid ?? authState.profile?.uid ?? null;
  const catalog = useCatalogSync(
    authState.authReady,
    effectiveUid,
    authState.profile?.role ?? null,
    authState.authVerified,
  );
  const [unauthView, setUnauthView] = useState<'landing' | 'partner' | 'manufacturer' | 'auth'>(() => {
    try {
      const h = window.location.hash;
      if (h === '#for-manufacturers' || h === '#manufacturer-onboard') return 'manufacturer';
    } catch {
      // Ignore
    }
    return 'landing';
  });
  const [manufacturerScrollTarget, setManufacturerScrollTarget] = useState<'onboard' | null>(() => {
    try {
      if (window.location.hash === '#manufacturer-onboard') return 'onboard';
    } catch {
      // Ignore
    }
    return null;
  });
  const [authInitialPortal, setAuthInitialPortal] = useState<AuthPortal>('retailer');
  const [authInitialMode, setAuthInitialMode] = useState<'signin' | 'signup'>('signin');
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Capture ?ref=CODE from incoming referral links for Retailer sign-up attribution
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const rawRef = params.get('ref');
      if (rawRef) {
        const clean = normalizeReferralCode(rawRef);
        if (isValidReferralCode(clean)) {
          window.sessionStorage.setItem(REFERRAL_SESSION_KEY, clean);
        }
      }
    } catch {
      // Ignore URL/storage errors
    }
  }, []);

  // Support in-tab hash navigation to #for-manufacturers and #manufacturer-onboard
  useEffect(() => {
    const onHashChange = () => {
      const h = window.location.hash;
      if (h === '#for-manufacturers') {
        setManufacturerScrollTarget(null);
        setUnauthView('manufacturer');
        window.scrollTo({ top: 0, behavior: 'auto' });
      } else if (h === '#manufacturer-onboard') {
        setManufacturerScrollTarget('onboard');
        setUnauthView('manufacturer');
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const notify = useCallback((kind: 'success' | 'error' | 'info', text: string) => {
    setToast({ id: Date.now(), kind, text });
  }, []);

  useEffect(() => {
    if (!authState.portalNotice) return;
    setToast(authState.portalNotice);
    authState.clearPortalNotice();
  }, [authState.portalNotice, authState.clearPortalNotice]);

  const openAuth = useCallback(
    (mode: 'signin' | 'signup', portal: AuthPortal = 'retailer') => {
      authState.clearError();
      savePendingPortal(portal);
      setAuthInitialPortal(portal);
      setAuthInitialMode(mode);
      setUnauthView('auth');
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [authState],
  );

  const openPartnerProgram = useCallback(() => {
    authState.clearError();
    setUnauthView('partner');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [authState]);

  const openManufacturerLanding = useCallback(
    (scrollToOnboard = false) => {
      authState.clearError();
      const targetHash = scrollToOnboard ? '#manufacturer-onboard' : '#for-manufacturers';
      try {
        window.history.replaceState(null, '', targetHash);
      } catch {
        // Ignore
      }
      setManufacturerScrollTarget(scrollToOnboard ? 'onboard' : null);
      setUnauthView('manufacturer');
      if (!scrollToOnboard) {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [authState],
  );

  const handleBackToHome = useCallback(() => {
    authState.clearError();
    setManufacturerScrollTarget(null);
    try {
      if (
        window.location.hash === '#for-manufacturers' ||
        window.location.hash === '#manufacturer-onboard'
      ) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch {
      // Ignore
    }
    setUnauthView('landing');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [authState]);

  const handleLogout = useCallback(async () => {
    clearPendingPortal();
    setAuthInitialPortal('retailer');
    setAuthInitialMode('signin');
    try {
      await authState.logout();
    } finally {
      clearPendingPortal();
      setUnauthView('landing');
    }
  }, [authState]);

  const handleSetupErrorSignOut = useCallback(async () => {
    clearPendingPortal();
    setAuthInitialPortal('retailer');
    setAuthInitialMode('signin');
    try {
      await authState.logout();
    } finally {
      clearPendingPortal();
      setUnauthView('auth');
    }
  }, [authState]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  if (!authState.authReady) {
    return <PageSkeleton label={t('common.loading')} />;
  }

  if (authState.user && !authState.profile && authState.error) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">{t('auth.setupErrorTitle')}</h1>
          <p className="mt-1 text-xs text-slate-500">
            {t('auth.signedInAs')}{' '}
            <span className="font-medium text-slate-700">{authState.user.email || 'your account'}</span>
          </p>
          <div
            role="alert"
            className="mt-4 px-3.5 py-2.5 text-xs leading-relaxed text-red-900 bg-red-50 border border-red-200 rounded-lg"
          >
            {authState.error}
          </div>
          <div className="mt-5 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex-1 h-10 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
            >
              {t('auth.retrySignIn')}
            </button>
            <button
              type="button"
              onClick={() => void handleSetupErrorSignOut()}
              className="h-10 px-4 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors"
            >
              {t('common.signOut')}
            </button>
          </div>
        </div>
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </div>
    );
  }

  if (!authState.profile) {
    return (
      <>
        <Suspense fallback={<PageSkeleton label={t('common.loading')} />}>
          {unauthView === 'landing' && (
            <LandingPage
              onOpenAuth={(mode) => openAuth(mode, 'retailer')}
              onOpenPartnerProgram={openPartnerProgram}
              onOpenPartnerAuth={(mode) => openAuth(mode, 'reseller')}
              onOpenManufacturerPortal={(mode) => openAuth(mode, 'manufacturer')}
              onOpenManufacturerLanding={openManufacturerLanding}
            />
          )}
          {unauthView === 'manufacturer' && (
            <ManufacturerLandingPage
              onBackHome={handleBackToHome}
              onOpenAuth={(mode) => openAuth(mode, 'manufacturer')}
              onOpenRetailerAuth={(mode) => openAuth(mode, 'retailer')}
              onOpenPartnerAuth={(mode) => openAuth(mode, 'reseller')}
              initialScrollTarget={manufacturerScrollTarget}
            />
          )}
          {unauthView === 'partner' && (
            <ResellerLandingPage
              onOpenResellerAuth={(mode) => openAuth(mode, 'reseller')}
              onBackToRetailer={handleBackToHome}
              onOpenRetailerAuth={(mode) => openAuth(mode, 'retailer')}
              onOpenManufacturerPortal={(mode) => openAuth(mode, 'manufacturer')}
            />
          )}
          {unauthView === 'auth' && (
            <AuthScreen
              initialPortal={authInitialPortal}
              initialMode={authInitialMode}
              error={authState.error}
              submitting={authState.submitting}
              onClearError={authState.clearError}
              onBackToHome={handleBackToHome}
              onSignInEmail={authState.signInEmail}
              onSignUpEmail={authState.signUpEmail}
              onSignUpResellerEmail={authState.signUpResellerEmail}
              onSignUpManufacturerEmail={authState.signUpManufacturerEmail}
              onSignInGoogle={authState.signInGoogle}
            />
          )}
        </Suspense>
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (authState.profile.role === 'super_admin') {
    return (
      <>
        <Suspense fallback={<PageSkeleton label={t('common.loading')} />}>
          <SuperAdminDashboard
            profile={authState.profile}
            authVerified={authState.authVerified}
            globalProducts={catalog.globalProducts}
            inquiries={catalog.manufacturerInquiries}
            loading={catalog.loadingGlobal}
            loadingInquiries={catalog.loadingInquiries}
            onLogout={handleLogout}
            onNotify={notify}
          />
        </Suspense>
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (authState.profile.role === 'reseller') {
    return (
      <>
        <Suspense fallback={<PageSkeleton label={t('common.loading')} />}>
          <ResellerDashboard
            profile={authState.profile}
            authVerified={authState.authVerified}
            onSaveResellerDetails={authState.saveResellerDetails}
            onLogout={handleLogout}
            onNotify={notify}
          />
        </Suspense>
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (authState.profile.role === 'manufacturer') {
    return (
      <>
        <Suspense fallback={<PageSkeleton label={t('common.loading')} />}>
          <ManufacturerDashboard
            profile={authState.profile}
            onLogout={handleLogout}
            onNotify={notify}
          />
        </Suspense>
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  return (
    <>
      <Suspense fallback={<PageSkeleton label={t('common.loading')} />}>
        <RetailerDashboard
          profile={authState.profile}
          authVerified={authState.authVerified}
          mergedMap={catalog.mergedMap}
          salesBills={catalog.salesBills}
          wholesaleBills={catalog.wholesaleBills}
          loadingGlobal={catalog.loadingGlobal}
          loadingRetailer={catalog.loadingRetailer}
          loadingWholesale={catalog.loadingWholesale}
          pendingSyncOps={catalog.pendingSyncOps}
          pendingSyncSkus={catalog.pendingSyncSkus}
          isSyncingTelemetry={catalog.isSyncingTelemetry}
          onLoadWholesaleBills={catalog.loadWholesaleBills}
          onSyncNow={catalog.syncNow}
          onOptimisticOverride={catalog.applyOptimisticOverride}
          onOptimisticCustomProduct={catalog.applyOptimisticCustomProduct}
          onOptimisticRemoveCustom={catalog.removeOptimisticCustomProduct}
          onOptimisticPosSale={catalog.applyOptimisticPosSale}
          onOptimisticWholesaleSave={catalog.applyOptimisticWholesaleSave}
          onOptimisticWholesaleDelete={catalog.removeOptimisticWholesale}
          onSaveProfile={authState.saveProfile}
          onLinkReferralCode={authState.linkReferralCode}
          onLogout={handleLogout}
          onNotify={notify}
        />
      </Suspense>
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <LanguageProvider>
        <AppShell />
      </LanguageProvider>
    </ErrorBoundary>
  );
}
