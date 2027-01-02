import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, CloudUpload, Lock, LogOut, RefreshCw } from 'lucide-react';
import { useSubscriptionConfig } from '../../hooks/useSubscriptionConfig';
import { useLanguage } from '../../i18n/LanguageContext';
import type { TranslationKey } from '../../i18n/translations';
import { db } from '../../lib/firebase';
import { type LinkedReferralResult, mapSubscriptionPaymentDoc } from '../../lib/firestoreOps';
import {
  CustomProduct,
  MergedProduct,
  RetailerOverride,
  RetailerProfileInput,
  SalesBill,
  SalesBillItem,
  SubscriptionPayment,
  UserProfile,
  WholesaleBill,
} from '../../types/models';
import {
  computeEffectiveSubscriptionState,
  formatShortDate,
} from '../../utils/subscription';
import { LanguageToggle } from '../LanguageToggle';
import { TabSkeleton } from '../PageSkeleton';
import { PWAInstallButton } from '../PWAInstallButton';
import { ThermalReceipt } from '../ThermalReceipt';
import { PosBillingTab } from './PosBillingTab';

const LooseInventoryTab = lazy(() =>
  import('./LooseInventoryTab').then((m) => ({ default: m.LooseInventoryTab })),
);
const MyInventoryTab = lazy(() =>
  import('./MyInventoryTab').then((m) => ({ default: m.MyInventoryTab })),
);
const ProfileTab = lazy(() =>
  import('./ProfileTab').then((m) => ({ default: m.ProfileTab })),
);
const SalesBillsTab = lazy(() =>
  import('./SalesBillsTab').then((m) => ({ default: m.SalesBillsTab })),
);
const SubscriptionTab = lazy(() =>
  import('./SubscriptionTab').then((m) => ({ default: m.SubscriptionTab })),
);
const WholesaleBillsTab = lazy(() =>
  import('./WholesaleBillsTab').then((m) => ({ default: m.WholesaleBillsTab })),
);

type RetailerTab =
  | 'pos'
  | 'inventory'
  | 'loose'
  | 'wholesale'
  | 'sales_bills'
  | 'subscription'
  | 'profile';

interface RetailerDashboardProps {
  profile: UserProfile;
  authVerified?: boolean;
  mergedMap: Map<string, MergedProduct>;
  salesBills: SalesBill[];
  wholesaleBills: WholesaleBill[];
  loadingGlobal: boolean;
  loadingRetailer: boolean;
  loadingWholesale: boolean;
  pendingSyncOps: number;
  pendingSyncSkus: number;
  isSyncingTelemetry: boolean;
  onLoadWholesaleBills: (force?: boolean) => Promise<void>;
  onSyncNow: () => Promise<{ flushedOps: number; remainingOps: number }>;
  onOptimisticOverride: (override: RetailerOverride) => void;
  onOptimisticCustomProduct: (product: CustomProduct) => void;
  onOptimisticRemoveCustom: (barcode: string) => void;
  onOptimisticPosSale: (items: SalesBillItem[]) => void;
  onOptimisticWholesaleSave: (savedBill: WholesaleBill, previousBill: WholesaleBill | null) => void;
  onOptimisticWholesaleDelete: (bill: WholesaleBill) => void;
  onSaveProfile: (input: RetailerProfileInput) => Promise<RetailerProfileInput>;
  onLinkReferralCode: (referralCode: string) => Promise<LinkedReferralResult>;
  onLogout: () => Promise<void>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const TABS: { id: RetailerTab; labelKey: TranslationKey; requiresActive?: boolean }[] = [
  { id: 'pos', labelKey: 'tabs.pos', requiresActive: true },
  { id: 'inventory', labelKey: 'tabs.inventory', requiresActive: true },
  { id: 'loose', labelKey: 'tabs.loose', requiresActive: true },
  { id: 'wholesale', labelKey: 'tabs.wholesale', requiresActive: true },
  { id: 'sales_bills', labelKey: 'tabs.salesBills', requiresActive: true },
  { id: 'subscription', labelKey: 'tabs.subscription' },
  { id: 'profile', labelKey: 'tabs.profile' },
];

export function RetailerDashboard({
  profile,
  authVerified = true,
  mergedMap,
  salesBills,
  wholesaleBills,
  loadingGlobal,
  loadingRetailer,
  loadingWholesale,
  pendingSyncOps,
  pendingSyncSkus,
  isSyncingTelemetry,
  onLoadWholesaleBills,
  onSyncNow,
  onOptimisticOverride,
  onOptimisticCustomProduct,
  onOptimisticRemoveCustom,
  onOptimisticPosSale,
  onOptimisticWholesaleSave,
  onOptimisticWholesaleDelete,
  onSaveProfile,
  onLinkReferralCode,
  onLogout,
  onNotify,
}: RetailerDashboardProps) {
  const { t } = useLanguage();
  const { config: subConfig } = useSubscriptionConfig();
  const [activeTab, setActiveTab] = useState<RetailerTab>('pos');
  const [receiptBill, setReceiptBill] = useState<SalesBill | null>(null);
  const [printTrigger, setPrintTrigger] = useState(0);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [loadingPayments, setLoadingPayments] = useState(true);

  useEffect(() => {
    if (!authVerified) return;
    setLoadingPayments(true);
    const q = query(
      collection(db, 'subscription_payments'),
      where('retailerUid', '==', profile.uid),
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => mapSubscriptionPaymentDoc(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => b.submittedAtMs - a.submittedAtMs);
        setPayments(list);
        setLoadingPayments(false);
      },
      () => {
        setLoadingPayments(false);
      },
    );
    return unsubscribe;
  }, [authVerified, profile.uid]);

  const hasPendingPayment = useMemo(
    () => payments.some((p) => p.status === 'pending'),
    [payments],
  );

  const hasApprovedSubscription = useMemo(
    () => payments.some((p) => p.status === 'approved') || profile.subscriptionStatus === 'active',
    [payments, profile.subscriptionStatus],
  );

  const effectiveState = useMemo(
    () => computeEffectiveSubscriptionState(profile, subConfig, hasPendingPayment),
    [profile, subConfig, hasPendingPayment],
  );

  const isLocked = subConfig.enforcePaywall && !effectiveState.hasAccess;

  // Keep user cleanly on Subscription or Profile when paywall is active
  const currentTab: RetailerTab = useMemo(() => {
    if (!isLocked) return activeTab;
    return activeTab === 'profile' ? 'profile' : 'subscription';
  }, [isLocked, activeTab]);

  // Lazy-load wholesale bills ONLY when the retailer opens Wholesale Bills
  useEffect(() => {
    if (currentTab === 'wholesale') {
      void onLoadWholesaleBills();
    }
  }, [currentTab, onLoadWholesaleBills]);

  const handleManualSync = useCallback(async () => {
    if (isSyncingTelemetry) return;
    try {
      const res = await onSyncNow();
      if (res.flushedOps > 0) {
        onNotify('success', t('sync.successToast'));
      }
    } catch {
      onNotify('error', t('sync.errorToast'));
    }
  }, [isSyncingTelemetry, onSyncNow, onNotify, t]);

  const statusPill = useMemo(() => {
    if (effectiveState.isTrialActive) {
      return {
        label: t('status.trialLeft', { days: effectiveState.trialDaysRemaining }),
        cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
      };
    }
    if (effectiveState.status === 'active') {
      return {
        label: effectiveState.expiresAtMs
          ? t('status.activeUntil', { date: formatShortDate(effectiveState.expiresAtMs) })
          : t('status.active'),
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    }
    if (effectiveState.status === 'pending_verification') {
      return {
        label: t('status.pendingVerification'),
        cls: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    }
    if (effectiveState.status === 'expired') {
      return {
        label: t('status.expired'),
        cls: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    }
    return {
      label: t('status.inactive'),
      cls: 'bg-slate-100 text-slate-600 border-slate-200',
    };
  }, [effectiveState, t]);

  const handleExplicitPrintBill = useCallback((bill: SalesBill) => {
    setReceiptBill(bill);
    setPrintTrigger((n) => n + 1);
  }, []);

  useEffect(() => {
    if (printTrigger === 0 || !receiptBill) return;
    const timer = window.setTimeout(() => {
      window.print();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [printTrigger, receiptBill]);

  return (
    <>
      <div className="no-print min-h-screen bg-slate-50 flex flex-col overflow-x-hidden">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-3 sm:px-6 h-12 sm:h-14 flex items-center justify-between gap-2 sm:gap-3">
            <span className="text-sm sm:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 truncate max-w-[115px] sm:max-w-[180px]">
              {profile.shopName || 'QuickBill Global'}
            </span>

            <nav
              role="tablist"
              aria-label="Retailer navigation"
              className="hidden xl:flex items-center gap-4 text-xs font-medium h-full"
            >
              {TABS.map((tab) => {
                const locked = isLocked && Boolean(tab.requiresActive);
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={currentTab === tab.id}
                    onClick={() => setActiveTab(locked ? 'subscription' : tab.id)}
                    className={`h-full inline-flex items-center gap-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                      currentTab === tab.id
                        ? 'border-emerald-700 text-slate-900 font-semibold'
                        : locked
                          ? 'border-transparent text-slate-400 hover:text-slate-600'
                          : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {locked && <Lock className="w-3 h-3" />}
                    {t(tab.labelKey)}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <LanguageToggle compact />
              {isSyncingTelemetry ? (
                <span className="hidden sm:inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 whitespace-nowrap">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  {t('sync.syncing')}
                </span>
              ) : pendingSyncOps > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleManualSync()}
                  title="Queued stock & analytics updates sync automatically every 15 minutes. Click to sync now."
                  className="inline-flex items-center gap-1 min-h-[34px] rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-800 transition-colors whitespace-nowrap"
                >
                  <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden md:inline">
                    {t('sync.queued', { count: pendingSyncSkus > 0 ? pendingSyncSkus : pendingSyncOps })} ·{' '}
                  </span>
                  <span className="hidden sm:inline">{t('sync.syncNow')}</span>
                </button>
              ) : (
                <span
                  title="All sales, stock, and analytics changes are synced"
                  className="hidden md:inline-flex items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/70 px-2 py-1 text-[11px] font-medium text-emerald-700 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3 h-3" />
                  {t('sync.synced')}
                </span>
              )}
              <button
                type="button"
                onClick={() => setActiveTab('subscription')}
                className={`hidden md:inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${statusPill.cls}`}
              >
                {statusPill.label}
              </button>
              <div className="hidden md:block">
                <PWAInstallButton />
              </div>
              <button
                type="button"
                onClick={onLogout}
                aria-label={t('common.signOut')}
                title={t('common.signOut')}
                className="inline-flex items-center justify-center gap-1.5 min-h-[34px] min-w-[34px] px-2 sm:px-2.5 py-1 text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('common.signOut')}</span>
              </button>
            </div>
          </div>

          {/* Mobile/tablet scrollable sub-tab bar with 44px touch targets */}
          <nav
            role="tablist"
            aria-label="Mobile navigation"
            className="xl:hidden flex items-center overflow-x-auto border-t border-slate-100 px-2 gap-1 min-h-[44px]"
          >
            {TABS.map((tab) => {
              const locked = isLocked && Boolean(tab.requiresActive);
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={currentTab === tab.id}
                  onClick={() => setActiveTab(locked ? 'subscription' : tab.id)}
                  className={`min-h-[44px] px-2.5 inline-flex items-center gap-1 text-xs border-b-2 whitespace-nowrap shrink-0 transition-colors ${
                    currentTab === tab.id
                      ? 'border-emerald-700 text-slate-900 font-semibold'
                      : locked
                        ? 'border-transparent text-slate-400'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {locked && <Lock className="w-3 h-3" />}
                  {t(tab.labelKey)}
                </button>
              );
            })}
          </nav>
        </header>

        <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 flex-1 min-w-0">
          {currentTab === 'pos' && (
            <PosBillingTab
              uid={profile.uid}
              retailerMeta={{
                shopName: profile.shopName,
                shopCategory: profile.shopCategory,
                state: profile.state,
                city: profile.city,
                pincode: profile.pincode,
                address: profile.address,
                phone: profile.phone,
                gstin: profile.gstin,
              }}
              mergedMap={mergedMap}
              existingBillsCount={salesBills.length}
              loadingCatalog={loadingGlobal || loadingRetailer}
              onOptimisticPosSale={onOptimisticPosSale}
              onOptimisticCustomProduct={onOptimisticCustomProduct}
              onExplicitPrintBill={handleExplicitPrintBill}
              onNotify={onNotify}
            />
          )}

          <Suspense fallback={<TabSkeleton />}>
            {currentTab === 'inventory' && (
              <MyInventoryTab
                uid={profile.uid}
                retailerMeta={{
                  shopName: profile.shopName,
                  shopCategory: profile.shopCategory,
                  state: profile.state,
                  city: profile.city,
                  pincode: profile.pincode,
                }}
                mergedMap={mergedMap}
                loading={loadingGlobal || loadingRetailer}
                onOptimisticOverride={onOptimisticOverride}
                onOptimisticCustomProduct={onOptimisticCustomProduct}
                onOptimisticRemoveCustom={onOptimisticRemoveCustom}
                onNotify={onNotify}
              />
            )}

            {currentTab === 'loose' && (
              <LooseInventoryTab
                uid={profile.uid}
                mergedMap={mergedMap}
                loading={loadingGlobal || loadingRetailer}
                onOptimisticCustomProduct={onOptimisticCustomProduct}
                onOptimisticRemoveCustom={onOptimisticRemoveCustom}
                onNotify={onNotify}
              />
            )}

            {currentTab === 'wholesale' && (
              <WholesaleBillsTab
                uid={profile.uid}
                retailerMeta={{
                  shopName: profile.shopName,
                  shopCategory: profile.shopCategory,
                  state: profile.state,
                  city: profile.city,
                  pincode: profile.pincode,
                }}
                wholesaleBills={wholesaleBills}
                mergedMap={mergedMap}
                loading={loadingRetailer || loadingWholesale}
                onOptimisticWholesaleSave={onOptimisticWholesaleSave}
                onOptimisticWholesaleDelete={onOptimisticWholesaleDelete}
                onNotify={onNotify}
              />
            )}

            {currentTab === 'sales_bills' && (
              <SalesBillsTab
                uid={profile.uid}
                profile={profile}
                salesBills={salesBills}
                loading={loadingRetailer}
                onExplicitPrintBill={handleExplicitPrintBill}
              />
            )}

            {currentTab === 'subscription' && (
              <SubscriptionTab
                profile={profile}
                subConfig={subConfig}
                effectiveState={effectiveState}
                payments={payments}
                loadingPayments={loadingPayments}
                hasApprovedSubscription={hasApprovedSubscription}
                onLinkReferralCode={onLinkReferralCode}
                onNotify={onNotify}
              />
            )}

            {currentTab === 'profile' && (
              <ProfileTab
                profile={profile}
                hasApprovedSubscription={hasApprovedSubscription}
                onSaveProfile={onSaveProfile}
                onLinkReferralCode={onLinkReferralCode}
                onNotify={onNotify}
              />
            )}
          </Suspense>
        </main>
      </div>

      {/* Thermal Receipt (visible only during @media print) */}
      <ThermalReceipt bill={receiptBill} profile={profile} />
    </>
  );
}
