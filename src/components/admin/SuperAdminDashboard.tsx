import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import { db } from '../../lib/firebase';
import { mapUserProfileData } from '../../lib/firestoreOps';
import { GlobalProduct, ManufacturerInquiry, UserProfile } from '../../types/models';
import { PWAInstallButton } from '../PWAInstallButton';
import { BrandRequestsTab } from './BrandRequestsTab';
import { BlinkitImportTab } from './BlinkitImportTab';
import { ExcelImportTab } from './ExcelImportTab';
import { GlobalInventoryTab } from './GlobalInventoryTab';
import { LandingCmsTab } from './LandingCmsTab';
import { ManufacturersTab } from './ManufacturersTab';
import { SubscriptionsResellersTab } from './SubscriptionsResellersTab';

type AdminTab =
  | 'inventory'
  | 'import'
  | 'blinkit'
  | 'requests'
  | 'manufacturers'
  | 'subscriptions'
  | 'cms';

interface SuperAdminDashboardProps {
  profile: UserProfile;
  globalProducts: GlobalProduct[];
  inquiries: ManufacturerInquiry[];
  loading: boolean;
  loadingInquiries: boolean;
  onLogout: () => Promise<void>;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function SuperAdminDashboard({
  profile,
  globalProducts,
  inquiries,
  loading,
  loadingInquiries,
  onLogout,
  onNotify,
}: SuperAdminDashboardProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('inventory');
  const [manufacturers, setManufacturers] = useState<UserProfile[]>([]);
  const [loadingManufacturers, setLoadingManufacturers] = useState(true);
  const [manufacturerSearchPreset, setManufacturerSearchPreset] = useState('');

  useEffect(() => {
    setLoadingManufacturers(true);
    const q = query(collection(db, 'users'), where('role', '==', 'manufacturer'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => mapUserProfileData(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => {
            const aPend = (a.manufacturerStatus || 'pending_approval') === 'pending_approval' ? 0 : 1;
            const bPend = (b.manufacturerStatus || 'pending_approval') === 'pending_approval' ? 0 : 1;
            if (aPend !== bPend) return aPend - bPend;
            return b.createdAtMs - a.createdAtMs;
          });
        setManufacturers(list);
        setLoadingManufacturers(false);
      },
      () => {
        setLoadingManufacturers(false);
      },
    );
    return unsub;
  }, []);

  const newRequestsCount = inquiries.filter((i) => i.status === 'new').length;
  const pendingMfgCount = manufacturers.filter(
    (m) => (m.manufacturerStatus || 'pending_approval') === 'pending_approval',
  ).length;

  const tabs: { id: AdminTab; label: string }[] = [
    { id: 'inventory', label: 'Global Inventory' },
    { id: 'import', label: 'Excel Bulk Import' },
    { id: 'blinkit', label: 'Blinkit API' },
    {
      id: 'manufacturers',
      label: pendingMfgCount > 0 ? `Manufacturers (${pendingMfgCount})` : 'Manufacturers',
    },
    {
      id: 'requests',
      label: newRequestsCount > 0 ? `Brand Requests (${newRequestsCount})` : 'Brand Requests',
    },
    { id: 'subscriptions', label: 'Subscriptions & Resellers' },
    { id: 'cms', label: 'Dual CMS' },
  ];

  const pageHeading =
    activeTab === 'inventory'
      ? 'Global Inventory'
      : activeTab === 'import'
        ? 'Excel Bulk Import'
        : activeTab === 'blinkit'
          ? 'Blinkit Catalog Import'
          : activeTab === 'manufacturers'
            ? 'Manufacturer Portal Access & Brand Scope'
            : activeTab === 'requests'
              ? 'Brand Catalog Requests'
              : activeTab === 'subscriptions'
                ? 'Subscriptions, UPI & Resellers'
                : 'Dual Landing Page CMS';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-6">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            QuickBill Global
          </span>

          <nav
            role="tablist"
            aria-label="Super Admin navigation"
            className="hidden lg:flex items-center gap-4 text-[13px] font-medium h-full overflow-x-auto"
          >
            {tabs.map((tab) => (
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

        {/* Mobile/tablet compact tab strip */}
        <nav
          aria-label="Mobile admin navigation"
          className="lg:hidden flex items-center overflow-x-auto border-t border-slate-100 px-3 gap-4 h-11"
        >
          {tabs.map((tab) => (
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

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-7 pb-6 sm:py-6 flex-1 scroll-mt-28 lg:scroll-mt-16">
        <div className="pt-2 sm:pt-0 mb-5 flex flex-wrap items-baseline justify-between gap-2 scroll-mt-28 lg:scroll-mt-16">
          <h1 className="text-xl font-semibold text-slate-900 leading-snug">{pageHeading}</h1>
          <span className="text-xs text-slate-500">Super Admin · {profile.email}</span>
        </div>

        {activeTab === 'inventory' && (
          <GlobalInventoryTab products={globalProducts} loading={loading} onNotify={onNotify} />
        )}

        {activeTab === 'import' && <ExcelImportTab onNotify={onNotify} />}

        {activeTab === 'blinkit' && (
          <BlinkitImportTab globalProducts={globalProducts} onNotify={onNotify} />
        )}

        {activeTab === 'manufacturers' && (
          <ManufacturersTab
            key={manufacturerSearchPreset}
            manufacturers={manufacturers}
            globalProducts={globalProducts}
            loading={loadingManufacturers}
            initialSearch={manufacturerSearchPreset}
            onNotify={onNotify}
          />
        )}

        {activeTab === 'requests' && (
          <BrandRequestsTab
            inquiries={inquiries}
            loading={loadingInquiries}
            onJumpToManufacturers={(search) => {
              setManufacturerSearchPreset(search);
              setActiveTab('manufacturers');
            }}
            onNotify={onNotify}
          />
        )}

        {activeTab === 'subscriptions' && (
          <SubscriptionsResellersTab adminEmail={profile.email} onNotify={onNotify} />
        )}

        {activeTab === 'cms' && (
          <LandingCmsTab adminEmail={profile.email} onNotify={onNotify} />
        )}
      </main>
    </div>
  );
}
