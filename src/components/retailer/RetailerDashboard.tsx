import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, CloudUpload, Lock, LogOut, RefreshCw } from 'lucide-react';
import { useSubscriptionConfig } from '../../hooks/useSubscriptionConfig';
import { db } from '../../lib/firebase';
import { mapSubscriptionPaymentDoc } from '../../lib/firestoreOps';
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
import { PWAInstallButton } from '../PWAInstallButton';
import { ThermalReceipt } from '../ThermalReceipt';
import { MyInventoryTab } from './MyInventoryTab';
import { PosBillingTab } from './PosBillingTab';
import { ProfileTab } from './ProfileTab';
import { ProfitLossTab } from './ProfitLossTab';
import { SubscriptionTab } from './SubscriptionTab';
import { WholesaleBillsTab } from './WholesaleBillsTab';

type RetailerTab = 'pos' | 'inventory' | 'wholesale' | 'pnl' | 'subscription' | 'profile';

interface RetailerDashboardProps {
  profile: UserProfile;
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
  onLogout: () => Promise<void>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const TABS: { id: RetailerTab; label: string; requiresActive?: boolean }[] = [
  { id: 'pos', label: 'POS Billing', requiresActive: true },
  { id: 'inventory', label: 'My Inventory', requiresActive: true },
  { id: 'wholesale', label: 'Wholesale Bills', requiresActive: true },
  { id: 'pnl', label: 'Profit & Loss', requiresActive: true },
  { id: 'subscription', label: 'Subscription' },
  { id: 'profile', label: 'Profile' },
];

export function RetailerDashboard({
  profile,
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
  onLogout,
  onNotify,
}: RetailerDashboardProps) {
  const { config: subConfig } = useSubscriptionConfig();
  const [activeTab, setActiveTab] = useState<RetailerTab>('pos');
  const [receiptBill, setReceiptBill] = useState<SalesBill | null>(null);
  const [printTrigger, setPrintTrigger] = useState(0);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [loadingPayments, setLoadingPayments] = useState(true);

  useEffect(() => {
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
  }, [profile.uid]);

  const hasPendingPayment = useMemo(
    () => payments.some((p) => p.status === 'pending'),
    [payments],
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

  // Lazy-load wholesale bills ONLY when the retailer opens Wholesale Bills or Profit & Loss
  useEffect(() => {
    if (currentTab === 'wholesale' || currentTab === 'pnl') {
      void onLoadWholesaleBills();
    }
  }, [currentTab, onLoadWholesaleBills]);

  const handleManualSync = useCallback(async () => {
    if (isSyncingTelemetry) return;
    try {
      const res = await onSyncNow();
      if (res.flushedOps > 0) {
        onNotify('success', 'Store inventory & sales telemetry synced.');
      }
    } catch {
      onNotify('error', 'Sync paused — pending changes remain saved offline and will retry automatically.');
    }
  }, [isSyncingTelemetry, onSyncNow, onNotify]);

  const statusPill = useMemo(() => {
    if (effectiveState.isTrialActive) {
      return {
        label: `Trial · ${effectiveState.trialDaysRemaining}d left`,
        cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
      };
    }
    if (effectiveState.status === 'active') {
      return {
        label: effectiveState.expiresAtMs
          ? `Active · ${formatShortDate(effectiveState.expiresAtMs)}`
          : 'Active',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    }
    if (effectiveState.status === 'pending_verification') {
      return {
        label: 'Pending Verification',
        cls: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    }
    if (effectiveState.status === 'expired') {
      return {
        label: 'Expired',
        cls: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    }
    return {
      label: 'Inactive',
      cls: 'bg-slate-100 text-slate-600 border-slate-200',
    };
  }, [effectiveState]);

  const handlePrintBill = useCallback((bill: SalesBill) => {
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
      <div className="no-print min-h-screen bg-slate-50 flex flex-col">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 truncate max-w-[180px]">
              {profile.shopName || 'QuickBill Global'}
            </span>

            <nav
              role="tablist"
              aria-label="Retailer navigation"
              className="hidden lg:flex items-center gap-5 text-sm font-medium h-full"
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
                    {tab.label}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              {isSyncingTelemetry ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 whitespace-nowrap">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  Syncing
                </span>
              ) : pendingSyncOps > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleManualSync()}
                  title="Queued stock & analytics updates sync automatically every 15 minutes. Click to sync now."
                  className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-800 transition-colors whitespace-nowrap"
                >
                  <CloudUpload className="w-3 h-3" />
                  {pendingSyncSkus > 0 ? `${pendingSyncSkus} queued` : `${pendingSyncOps} queued`} · Sync now
                </button>
              ) : (
                <span
                  title="All sales, stock, and analytics changes are synced"
                  className="hidden md:inline-flex items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/70 px-2 py-1 text-[11px] font-medium text-emerald-700 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3 h-3" />
                  Synced
                </span>
              )}
              <button
                type="button"
                onClick={() => setActiveTab('subscription')}
                className={`hidden sm:inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${statusPill.cls}`}
              >
                {statusPill.label}
              </button>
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

          {/* Mobile/tablet compact tab strip */}
          <nav
            aria-label="Mobile navigation"
            className="lg:hidden flex items-center overflow-x-auto border-t border-slate-100 px-3 gap-4 h-11"
          >
            {TABS.map((tab) => {
              const locked = isLocked && Boolean(tab.requiresActive);
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(locked ? 'subscription' : tab.id)}
                  className={`h-full inline-flex items-center gap-1 text-xs border-b-2 whitespace-nowrap shrink-0 ${
                    currentTab === tab.id
                      ? 'border-emerald-700 text-slate-900 font-semibold'
                      : locked
                        ? 'border-transparent text-slate-400'
                        : 'border-transparent text-slate-500'
                  }`}
                >
                  {locked && <Lock className="w-3 h-3" />}
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </header>

        <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1">
          {currentTab === 'pos' && (
            <PosBillingTab
              uid={profile.uid}
              retailerMeta={{
                shopName: profile.shopName,
                shopCategory: profile.shopCategory,
                state: profile.state,
                city: profile.city,
                pincode: profile.pincode,
              }}
              mergedMap={mergedMap}
              existingBillsCount={salesBills.length}
              loadingCatalog={loadingGlobal || loadingRetailer}
              onOptimisticPosSale={onOptimisticPosSale}
              onPrintBill={handlePrintBill}
              onNotify={onNotify}
            />
          )}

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

          {currentTab === 'pnl' && (
            <ProfitLossTab
              uid={profile.uid}
              salesBills={salesBills}
              wholesaleBills={wholesaleBills}
              loading={loadingRetailer || loadingWholesale}
              onReprint={handlePrintBill}
            />
          )}

          {currentTab === 'subscription' && (
            <SubscriptionTab
              profile={profile}
              subConfig={subConfig}
              effectiveState={effectiveState}
              payments={payments}
              loadingPayments={loadingPayments}
              onNotify={onNotify}
            />
          )}

          {currentTab === 'profile' && (
            <ProfileTab
              profile={profile}
              onSaveProfile={onSaveProfile}
              onNotify={onNotify}
            />
          )}
        </main>
      </div>

      {/* Thermal Receipt (visible only during @media print) */}
      <ThermalReceipt bill={receiptBill} profile={profile} />
    </>
  );
}
