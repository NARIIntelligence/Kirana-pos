import { useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  MessageSquareText,
  Package,
  ShieldCheck,
} from 'lucide-react';
import type {
  PublicCatalogSummary,
  PublicFmcgHouse,
} from '../utils/publicCatalogSanitizer';
import { formatINR } from '../utils/format';

interface PublicFmcgHousesSectionProps {
  summary: PublicCatalogSummary;
  loading: boolean;
  dark?: boolean;
  onAskAi: (question: string) => void;
  onOpenManufacturerOnboard?: () => void;
}

const FLAGSHIP_SAMPLE_BRANDS: Record<string, string[]> = {
  hul: ['Dove', 'Surf Excel', 'Lux', 'Lifebuoy'],
  itc: ['Aashirvaad', 'Sunfeast', 'YiPPee!', 'Savlon'],
  dabur: ['Dabur Honey', 'Real', 'Vatika', 'Hajmola'],
  pg: ['Tide', 'Ariel', 'Pampers', 'Whisper'],
  colgate: ['Colgate', 'Palmolive', 'MaxFresh'],
  fortune: ['Fortune Oil', 'Fortune Atta', 'Kohinoor'],
  nestle: ['Maggi', 'Nescafe', 'KitKat'],
  marico: ['Parachute', 'Saffola', 'Livon'],
};

function ProductThumbnail({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className="w-12 h-12 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-400">
        <Package className="w-5 h-5" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-12 h-12 rounded-lg object-contain bg-white border border-slate-200 p-1 shrink-0"
    />
  );
}

export function PublicFmcgHousesSection({
  summary,
  loading,
  dark = false,
  onAskAi,
  onOpenManufacturerOnboard,
}: PublicFmcgHousesSectionProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showAllHouses, setShowAllHouses] = useState(false);

  const flagshipList = summary.fmcgHouses.filter((h) => h.isFlagship);
  const defaultHouses = flagshipList.length >= 6 ? flagshipList : summary.fmcgHouses.slice(0, 6);
  const visibleHouses = showAllHouses ? summary.fmcgHouses : defaultHouses;
  const hasMoreHouses = summary.fmcgHouses.length > defaultHouses.length;

  const selectedHouse: PublicFmcgHouse | null =
    selectedKey ? summary.fmcgHouses.find((h) => h.key === selectedKey) ?? null : null;

  const surfaceCls = dark
    ? 'bg-[#0F172A] text-slate-100 border-b border-slate-800'
    : 'bg-slate-50 text-slate-900 border-b border-slate-200';

  const cardBaseCls = dark
    ? 'bg-slate-900/80 border-slate-700/80 hover:border-emerald-400/60 text-white'
    : 'bg-white border-slate-200 hover:border-emerald-600/60 text-slate-900';

  const cardActiveCls = dark
    ? 'bg-slate-800 border-emerald-400 ring-1 ring-emerald-400/40 text-white'
    : 'bg-emerald-50/40 border-emerald-700 ring-1 ring-emerald-700/25 text-slate-900';

  return (
    <section id="fmcg-houses" className={`scroll-mt-20 py-14 sm:py-18 ${surfaceCls}`}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-3xl">
            <div
              className={`text-xs font-semibold uppercase tracking-wider ${
                dark ? 'text-emerald-400' : 'text-emerald-700'
              }`}
            >
              Live Global FMCG Catalog Network
            </div>
            <h2
              className={`mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-balance ${
                dark ? 'text-white' : 'text-slate-900'
              }`}
            >
              Ready-to-Scan Global Catalog Covering India’s Biggest FMCG Houses
            </h2>
            <p
              className={`mt-3 text-sm sm:text-base leading-relaxed ${
                dark ? 'text-slate-300' : 'text-slate-600'
              }`}
            >
              Retailers scan and bill packs from Hindustan Unilever, ITC, Dabur, P&amp;G, Colgate,
              Fortune Foods, and more from Day 1 — while verified brands access pincode intelligence
              strictly on their own SKUs.
            </p>
          </div>

          {summary.totalSkus > 0 && (
            <div
              className={`shrink-0 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs tabular-nums ${
                dark ? 'text-slate-300' : 'text-slate-600'
              }`}
            >
              <div>
                <span className={`text-lg font-bold font-mono ${dark ? 'text-white' : 'text-slate-900'}`}>
                  {summary.totalSkus.toLocaleString('en-IN')}
                </span>{' '}
                <span>Listed SKUs</span>
              </div>
              <span aria-hidden="true" className={dark ? 'text-slate-700' : 'text-slate-300'}>
                ·
              </span>
              <div>
                <span className={`text-lg font-bold font-mono ${dark ? 'text-white' : 'text-slate-900'}`}>
                  {summary.totalBrands.toLocaleString('en-IN')}
                </span>{' '}
                <span>Brands</span>
              </div>
              <span aria-hidden="true" className={dark ? 'text-slate-700' : 'text-slate-300'}>
                ·
              </span>
              <div>
                <span className={`text-lg font-bold font-mono ${dark ? 'text-white' : 'text-slate-900'}`}>
                  {summary.totalCategories.toLocaleString('en-IN')}
                </span>{' '}
                <span>Categories</span>
              </div>
            </div>
          )}
        </div>

        {/* Interactive FMCG House Cards Grid */}
        <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleHouses.map((house) => {
            const isSelected = selectedKey === house.key;
            const displayBrands =
              house.brands.length > 0
                ? house.brands.slice(0, 4)
                : FLAGSHIP_SAMPLE_BRANDS[house.key] ?? [];

            return (
              <button
                key={house.key}
                type="button"
                aria-expanded={isSelected}
                onClick={() => setSelectedKey(isSelected ? null : house.key)}
                className={`text-left rounded-xl border p-5 transition-colors flex flex-col justify-between gap-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
                  isSelected ? cardActiveCls : cardBaseCls
                }`}
              >
                <div className="flex items-start justify-between gap-3 w-full">
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-11 h-11 rounded-lg font-mono text-xs font-bold flex items-center justify-center shrink-0 border ${
                        dark
                          ? 'bg-slate-800 border-slate-700 text-emerald-300'
                          : 'bg-slate-900 border-slate-900 text-emerald-300'
                      }`}
                    >
                      {house.monogram}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{house.displayName}</div>
                      <div
                        className={`text-xs mt-0.5 font-mono tabular-nums ${
                          house.skuCount > 0
                            ? dark
                              ? 'text-emerald-300'
                              : 'text-emerald-700'
                            : dark
                              ? 'text-slate-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {loading
                          ? 'Syncing live catalog...'
                          : house.skuCount > 0
                            ? `${house.skuCount.toLocaleString('en-IN')} Listed SKUs`
                            : 'Listed in Global Catalog'}
                      </div>
                    </div>
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 mt-1 transition-transform ${
                      dark ? 'text-slate-400' : 'text-slate-500'
                    } ${isSelected ? 'rotate-180' : ''}`}
                  />
                </div>

                <div className="w-full space-y-1.5">
                  {displayBrands.length > 0 && (
                    <div
                      className={`text-xs leading-relaxed ${
                        dark ? 'text-slate-300' : 'text-slate-600'
                      }`}
                    >
                      <span className={dark ? 'text-slate-500' : 'text-slate-400'}>Brands: </span>
                      {displayBrands.join(' · ')}
                    </div>
                  )}
                  {house.categories.length > 0 && (
                    <div
                      className={`text-[11px] truncate ${
                        dark ? 'text-slate-400' : 'text-slate-500'
                      }`}
                    >
                      {house.categories.join(' · ')}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Toggle for All Listed Companies */}
        {hasMoreHouses && (
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={() => setShowAllHouses((prev) => !prev)}
              className={`h-9 px-4 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                dark
                  ? 'bg-slate-900 border-slate-700 text-slate-200 hover:border-slate-500'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {showAllHouses
                ? 'Show Flagship FMCG Houses'
                : `View All Listed Companies (${summary.fmcgHouses.length})`}
            </button>
          </div>
        )}

        {/* Expanded Live Catalog Preview Strip */}
        {selectedHouse && (
          <div
            className={`mt-6 rounded-xl border p-5 sm:p-6 ${
              dark
                ? 'bg-slate-900 border-emerald-500/40 text-slate-100'
                : 'bg-white border-emerald-700/40 text-slate-900'
            }`}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200/20">
              <div>
                <div
                  className={`text-[11px] font-semibold uppercase tracking-wider ${
                    dark ? 'text-emerald-400' : 'text-emerald-700'
                  }`}
                >
                  Live Global Catalog Preview · Public Non-Sales Metadata
                </div>
                <h3 className="mt-1 text-base sm:text-lg font-bold">
                  {selectedHouse.displayName}
                </h3>
                <p className={`text-xs mt-0.5 ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {selectedHouse.legalName}
                  {selectedHouse.skuCount > 0 &&
                    ` · ${selectedHouse.skuCount.toLocaleString('en-IN')} live SKUs in master catalog`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onAskAi(
                      `Which ${selectedHouse.displayName} products and MRPs are currently listed in the QuickBill Global Catalog?`,
                    )
                  }
                  className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <MessageSquareText className="w-3.5 h-3.5" />
                  Ask AI About This Brand’s Catalog
                </button>
                {onOpenManufacturerOnboard && (
                  <button
                    type="button"
                    onClick={onOpenManufacturerOnboard}
                    className={`h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                      dark
                        ? 'border-slate-600 text-slate-200 hover:bg-slate-800'
                        : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Brand Onboarding
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {selectedHouse.sampleProducts.length > 0 ? (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {selectedHouse.sampleProducts.map((prod) => (
                  <div
                    key={prod.barcode}
                    className={`rounded-lg border p-3 flex items-center gap-3 ${
                      dark
                        ? 'bg-slate-800/70 border-slate-700'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <ProductThumbnail src={prod.imageProxyUrl} alt={prod.name} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate" title={prod.name}>
                        {prod.name}
                      </div>
                      <div
                        className={`text-[11px] truncate mt-0.5 ${
                          dark ? 'text-slate-400' : 'text-slate-500'
                        }`}
                      >
                        {prod.unit} · {prod.category}
                      </div>
                      <div
                        className={`text-xs font-mono font-semibold mt-1 tabular-nums ${
                          dark ? 'text-emerald-300' : 'text-emerald-700'
                        }`}
                      >
                        {prod.mrp > 0 ? `MRP ${formatINR(prod.mrp, true)}` : 'MRP on Pack'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div
                className={`mt-4 rounded-lg border px-4 py-5 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  dark
                    ? 'bg-slate-800/60 border-slate-700 text-slate-300'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                <span>
                  Public sample SKUs for {selectedHouse.displayName} are currently syncing. Ask the
                  public AI assistant or request brand sheet onboarding to list additional SKUs.
                </span>
              </div>
            )}
          </div>
        )}

        {/* Honest Trademark Footnote */}
        <p
          className={`mt-6 flex items-start gap-2 text-[11px] leading-relaxed ${
            dark ? 'text-slate-400' : 'text-slate-500'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span>
            Brand names and trademarks belong to their respective owners and represent active
            product listings in the QuickBill Global Catalog. Retailer sales and stock data remain
            strictly private and isolated per verified manufacturer.
          </span>
        </p>
      </div>
    </section>
  );
}
