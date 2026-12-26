import { useCallback, useEffect, useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { ManufacturerLandingPage } from './components/ManufacturerLandingPage';
import { ResellerLandingPage } from './components/ResellerLandingPage';
import { Toast, ToastMessage } from './components/Toast';
import { SuperAdminDashboard } from './components/admin/SuperAdminDashboard';
import { ManufacturerDashboard } from './components/manufacturer/ManufacturerDashboard';
import { ResellerDashboard } from './components/reseller/ResellerDashboard';
import { RetailerDashboard } from './components/retailer/RetailerDashboard';
import {
  type AuthPortal,
  REFERRAL_SESSION_KEY,
  savePendingPortal,
  useAuth,
} from './hooks/useAuth';
import { useCatalogSync } from './hooks/useCatalogSync';
import { isValidReferralCode, normalizeReferralCode } from './utils/subscription';

function AppShell() {
  const authState = useAuth();
  const catalog = useCatalogSync(
    authState.authReady,
    authState.user?.uid ?? null,
    authState.profile?.role ?? null,
  );
  const [unauthView, setUnauthView] = useState<'landing' | 'partner' | 'manufacturer' | 'auth'>(() => {
    try {
      if (window.location.hash === '#for-manufacturers') return 'manufacturer';
    } catch {
      // Ignore
    }
    return 'landing';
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

  // Support in-tab hash navigation to #for-manufacturers
  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash === '#for-manufacturers') {
        setUnauthView('manufacturer');
        window.scrollTo({ top: 0, behavior: 'auto' });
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

  const openManufacturerLanding = useCallback(() => {
    authState.clearError();
    try {
      window.history.replaceState(null, '', '#for-manufacturers');
    } catch {
      // Ignore
    }
    setUnauthView('manufacturer');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [authState]);

  const handleBackToHome = useCallback(() => {
    authState.clearError();
    try {
      if (window.location.hash === '#for-manufacturers') {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch {
      // Ignore
    }
    setUnauthView('landing');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [authState]);

  const handleLogout = useCallback(async () => {
    await authState.logout();
    setUnauthView('landing');
  }, [authState]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  if (!authState.authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-600">Loading QuickBill Global...</div>
      </div>
    );
  }

  if (!authState.user || !authState.profile) {
    return (
      <>
        {unauthView === 'landing' && (
          <LandingPage
            onOpenAuth={(mode) => openAuth(mode, 'retailer')}
            onOpenPartnerProgram={openPartnerProgram}
            onOpenManufacturerPortal={(mode) => openAuth(mode, 'manufacturer')}
            onOpenManufacturerLanding={openManufacturerLanding}
          />
        )}
        {unauthView === 'manufacturer' && (
          <ManufacturerLandingPage
            onBackHome={handleBackToHome}
            onOpenAuth={(mode) => openAuth(mode, 'manufacturer')}
          />
        )}
        {unauthView === 'partner' && (
          <ResellerLandingPage
            onOpenResellerAuth={(mode) => openAuth(mode, 'reseller')}
            onBackToRetailer={handleBackToHome}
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
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (authState.profile.role === 'super_admin') {
    return (
      <>
        <SuperAdminDashboard
          profile={authState.profile}
          globalProducts={catalog.globalProducts}
          inquiries={catalog.manufacturerInquiries}
          loading={catalog.loadingGlobal}
          loadingInquiries={catalog.loadingInquiries}
          onLogout={handleLogout}
          onNotify={notify}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (authState.profile.role === 'reseller') {
    return (
      <>
        <ResellerDashboard
          profile={authState.profile}
          onSaveResellerDetails={authState.saveResellerDetails}
          onLogout={handleLogout}
          onNotify={notify}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  if (authState.profile.role === 'manufacturer') {
    return (
      <>
        <ManufacturerDashboard
          profile={authState.profile}
          onLogout={handleLogout}
          onNotify={notify}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  return (
    <>
      <RetailerDashboard
        profile={authState.profile}
        mergedMap={catalog.mergedMap}
        salesBills={catalog.salesBills}
        wholesaleBills={catalog.wholesaleBills}
        loadingGlobal={catalog.loadingGlobal}
        loadingRetailer={catalog.loadingRetailer}
        onSaveProfile={authState.saveProfile}
        onLogout={handleLogout}
        onNotify={notify}
      />
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
