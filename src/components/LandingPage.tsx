import { useState } from 'react';
import {
  ArrowRight,
  Barcode,
  Camera,
  CheckCircle2,
  Eye,
  Mail,
  Megaphone,
  Menu,
  MessageSquare,
  PackageCheck,
  Printer,
  Receipt,
  Scale,
  Smartphone,
  Store,
  TrendingUp,
  X,
} from 'lucide-react';
import { useLandingConfig } from '../hooks/useLandingConfig';
import { usePublicCatalogSummary } from '../hooks/usePublicCatalogSummary';
import { useSubscriptionConfig } from '../hooks/useSubscriptionConfig';
import { useLanguage } from '../i18n/LanguageContext';
import type { TranslationKey } from '../i18n/translations';
import { LandingPageConfig, SubscriptionConfig } from '../types/models';
import { formatINR } from '../utils/format';
import {
  formatWhatsappDigits,
  mergeLandingConfig,
  resolveRetailerLandingCopy,
} from '../utils/landingDefaults';
import { computeYearlyPrice, getYouTubeEmbedUrl } from '../utils/subscription';
import { LanguageToggle } from './LanguageToggle';
import { PublicLandingAiChat } from './PublicLandingAiChat';
import { PWAInstallButton } from './PWAInstallButton';
import { YouTubeEmbedCard } from './YouTubeEmbedCard';

interface LandingPageProps {
  onOpenAuth: (mode: 'signin' | 'signup') => void;
  onOpenPartnerProgram?: () => void;
  onOpenPartnerAuth?: (mode: 'signin' | 'signup') => void;
  onOpenManufacturerPortal?: (mode: 'signin' | 'signup') => void;
  onOpenManufacturerLanding?: (scrollToOnboard?: boolean) => void;
  previewConfig?: LandingPageConfig;
  previewSubConfig?: SubscriptionConfig;
  isPreview?: boolean;
}

const RETAILER_ICONS = [
  Camera,
  Scale,
  Printer,
  PackageCheck,
  TrendingUp,
  Smartphone,
];

const FEATURE_KEYS: ReadonlyArray<{ title: TranslationKey; desc: TranslationKey }> = [
  { title: 'landing.features.f1Title', desc: 'landing.features.f1Desc' },
  { title: 'landing.features.f2Title', desc: 'landing.features.f2Desc' },
  { title: 'landing.features.f3Title', desc: 'landing.features.f3Desc' },
  { title: 'landing.features.f4Title', desc: 'landing.features.f4Desc' },
  { title: 'landing.features.f5Title', desc: 'landing.features.f5Desc' },
  { title: 'landing.features.f6Title', desc: 'landing.features.f6Desc' },
];

const STEP_ICONS = [Store, Barcode, Receipt];

const STEP_KEYS: ReadonlyArray<{ title: TranslationKey; desc: TranslationKey }> = [
  { title: 'landing.how.s1Title', desc: 'landing.how.s1Desc' },
  { title: 'landing.how.s2Title', desc: 'landing.how.s2Desc' },
  { title: 'landing.how.s3Title', desc: 'landing.how.s3Desc' },
];

export function LandingPage({
  onOpenAuth,
  onOpenPartnerProgram,
  onOpenPartnerAuth,
  previewConfig,
  previewSubConfig,
  isPreview = false,
}: LandingPageProps) {
  const { lang, t } = useLanguage();
  const isEnglish = lang === 'en';
  const { config: liveConfig } = useLandingConfig();
  const { config: liveSubConfig } = useSubscriptionConfig();
  const { summary: catalogSummary, loading: loadingCatalogSummary } = usePublicCatalogSummary();
  const mergedConfig = previewConfig ? mergeLandingConfig(previewConfig) : liveConfig;
  const config = resolveRetailerLandingCopy(mergedConfig);
  const subConfig = previewSubConfig ?? liveSubConfig;
  const yearlyPrice = computeYearlyPrice(subConfig.monthlyPrice, subConfig.yearlyDiscountPercent);
  const hasTrainingVideo = Boolean(getYouTubeEmbedUrl(subConfig.retailerTrainingVideoUrl));

  const [aiPromptRequest, setAiPromptRequest] = useState<{ id: number; text: string } | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const whatsappDigits = formatWhatsappDigits(config.brand.supportWhatsapp);
  const showAnnouncement = Boolean(config.announcement.enabled && config.announcement.text.trim());
  const topCategoryNames = (catalogSummary?.topCategories ?? [])
    .map((c) => c.name)
    .filter(Boolean)
    .slice(0, 6);

  const heroBadge = isEnglish ? config.hero.badge : t('landing.hero.badge');
  const heroHeadline = isEnglish ? config.hero.headline : t('landing.hero.headline');
  const heroSubheadline = isEnglish ? config.hero.subheadline : t('landing.hero.subheadline');
  const heroPrimaryCta = isEnglish ? config.hero.primaryCta : t('landing.hero.primaryCta');
  const heroSecondaryCta = isEnglish ? config.hero.secondaryCta : t('landing.hero.secondaryCta');

  const retailersBadge = isEnglish ? config.retailers.badge : t('landing.features.badge');
  const retailersTitle = isEnglish ? config.retailers.title : t('landing.features.title');
  const retailersSubtitle = isEnglish ? config.retailers.subtitle : t('landing.features.subtitle');

  const howTitle = isEnglish ? config.howItWorks.title : t('landing.how.title');
  const footerTagline = isEnglish
    ? config.brand.footerText || config.brand.tagline
    : t('landing.footer.tagline');

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleOpenAuth = (mode: 'signin' | 'signup') => {
    if (isPreview) return;
    setMobileMenuOpen(false);
    onOpenAuth(mode);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {isPreview && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-center text-xs font-semibold text-amber-900 flex items-center justify-center gap-2">
          <Eye className="w-3.5 h-3.5 shrink-0" />
          <span>{t('landing.previewNotice')}</span>
        </div>
      )}

      {showAnnouncement && (
        <div className="bg-emerald-800 text-white px-4 py-2 text-center text-xs font-medium flex items-center justify-center gap-2">
          <Megaphone className="w-3.5 h-3.5 text-emerald-200 shrink-0" />
          <span>{config.announcement.text}</span>
        </div>
      )}

      {/* 1. Sticky Retailer-First Header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <a
            href="#top"
            className="flex items-center gap-2 text-slate-900 whitespace-nowrap shrink-0 min-w-0"
          >
            <span className="w-8 h-8 rounded-lg bg-emerald-700 text-white inline-flex items-center justify-center shrink-0">
              <Barcode className="w-4 h-4" />
            </span>
            <span className="text-sm sm:text-base font-bold tracking-tight truncate max-w-[110px] sm:max-w-xs">
              {config.brand.appName}
            </span>
          </a>

          <nav
            aria-label="Retailer navigation"
            className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <a
              href="#counter-ready"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              {t('landing.nav.billingLoose')}
            </a>
            {config.retailers.visible && (
              <a
                href="#retailers"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                {t('landing.nav.features')}
              </a>
            )}
            {config.howItWorks.visible && (
              <a
                href="#how-it-works"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                {t('landing.nav.howItWorks')}
              </a>
            )}
            {config.retailers.visible && (
              <a
                href="#pricing"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                {t('landing.nav.pricing')}
              </a>
            )}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <LanguageToggle compact />
            {!isPreview && (
              <div className="hidden sm:block">
                <PWAInstallButton />
              </div>
            )}
            <button
              type="button"
              disabled={isPreview}
              onClick={() => handleOpenAuth('signin')}
              className="hidden sm:inline-flex items-center h-9 px-3 text-xs sm:text-sm font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {t('landing.cta.login')}
            </button>
            <button
              type="button"
              disabled={isPreview}
              onClick={() => handleOpenAuth('signup')}
              className="hidden md:inline-flex items-center h-9 px-3.5 text-xs sm:text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {t('landing.cta.startFree')}
            </button>
            <button
              type="button"
              aria-label={mobileMenuOpen ? t('landing.menuClose') : t('landing.menuOpen')}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-3 shadow-md">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                {t('common.languageLabel')}
              </span>
              <LanguageToggle />
            </div>
            <div className="flex flex-col gap-1 text-sm font-medium text-slate-700">
              <button
                type="button"
                onClick={() => scrollToSection('counter-ready')}
                className="text-left px-2.5 py-2 rounded-lg hover:bg-slate-50"
              >
                {t('landing.nav.billingLoose')}
              </button>
              {config.retailers.visible && (
                <button
                  type="button"
                  onClick={() => scrollToSection('retailers')}
                  className="text-left px-2.5 py-2 rounded-lg hover:bg-slate-50"
                >
                  {t('landing.nav.features')}
                </button>
              )}
              {config.howItWorks.visible && (
                <button
                  type="button"
                  onClick={() => scrollToSection('how-it-works')}
                  className="text-left px-2.5 py-2 rounded-lg hover:bg-slate-50"
                >
                  {t('landing.nav.howItWorks')}
                </button>
              )}
              {config.retailers.visible && (
                <button
                  type="button"
                  onClick={() => scrollToSection('pricing')}
                  className="text-left px-2.5 py-2 rounded-lg hover:bg-slate-50"
                >
                  {t('landing.nav.pricing')}
                </button>
              )}
            </div>
            <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={isPreview}
                onClick={() => handleOpenAuth('signup')}
                className="flex-1 h-10 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors disabled:opacity-60"
              >
                {t('landing.cta.startFree')}
              </button>
              <button
                type="button"
                disabled={isPreview}
                onClick={() => handleOpenAuth('signin')}
                className="flex-1 h-10 px-4 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-60"
              >
                {t('landing.cta.login')}
              </button>
            </div>
          </div>
        )}
      </header>

      <main id="top" className="flex-1">
        {/* 2. Retailer-First Hero Section */}
        <section className="bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-20 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-7">
              {heroBadge && (
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  {heroBadge}
                </div>
              )}

              <h1 className="mt-4 text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 leading-[1.15] text-balance">
                {heroHeadline}
              </h1>

              {heroSubheadline && (
                <p className="mt-5 text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
                  {heroSubheadline}
                </p>
              )}

              <div className="mt-8 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => handleOpenAuth('signup')}
                  className="h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  {heroPrimaryCta}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    scrollToSection(config.retailers.visible ? 'retailers' : 'how-it-works')
                  }
                  className="h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {heroSecondaryCta}
                </button>
              </div>

              <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  {t('landing.hero.bulletPrice', {
                    price: formatINR(subConfig.monthlyPrice, true),
                    discount: subConfig.yearlyDiscountPercent,
                  })}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  {t('landing.hero.bulletScanner')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  {t('landing.hero.bulletReceipt')}
                </span>
              </div>
            </div>

            {/* Live Retail Counter Bill Preview Card */}
            <div className="lg:col-span-5">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 sm:p-6">
                <div className="flex items-center justify-between border-b border-slate-200 pb-3.5">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                      {t('landing.snapshot.eyebrow')}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5">
                      {t('landing.snapshot.title')}
                    </div>
                  </div>
                  <Receipt className="w-5 h-5 text-slate-400 shrink-0" />
                </div>

                <div className="mt-4 divide-y divide-slate-200 bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-4 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        Surf Excel Quick Wash 1 kg
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 font-mono">
                        {t('landing.snapshot.item1Sub')}
                      </div>
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                      ₹145.00
                    </div>
                  </div>

                  <div className="px-4 py-3 flex items-start justify-between gap-3 bg-emerald-50/40">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {t('landing.snapshot.item2Title')}
                      </div>
                      <div className="mt-0.5 text-[11px] text-emerald-800 font-mono">
                        {t('landing.snapshot.item2Sub')}
                      </div>
                    </div>
                    <div className="font-mono text-xs font-semibold text-emerald-800 tabular-nums shrink-0">
                      ₹12.50
                    </div>
                  </div>

                  <div className="px-4 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {t('landing.snapshot.item3Title')}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 font-mono">
                        {t('landing.snapshot.item3Sub')}
                      </div>
                    </div>
                    <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                      ₹45.00
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3.5 border-t border-slate-200 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider font-medium text-slate-500">
                      {t('landing.snapshot.billTotalLabel')}
                    </div>
                    <div className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                      ₹202.50
                    </div>
                  </div>
                  <div className="text-right text-[11px] font-medium text-slate-600 leading-snug">
                    <div>{t('landing.snapshot.printLabel')}</div>
                    <div className="text-emerald-700">{t('landing.snapshot.waLabel')}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Pre-Loaded Barcodes + Loose Weight & Custom Store Inventory */}
        <section
          id="counter-ready"
          className="scroll-mt-20 py-14 sm:py-16 bg-slate-50 border-b border-slate-200"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-slate-200">
              <div className="max-w-2xl">
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  {t('landing.ready.eyebrow')}
                </div>
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                  {t('landing.ready.title')}
                </h2>
                <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
                  {t('landing.ready.subtitle')}
                </p>
              </div>

              {!loadingCatalogSummary && catalogSummary && catalogSummary.totalSkus > 0 && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-600 shrink-0">
                  <div>
                    <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {catalogSummary.totalSkus.toLocaleString('en-IN')}+
                    </span>{' '}
                    <span className="text-xs text-slate-500">{t('landing.ready.statBarcodes')}</span>
                  </div>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <div>
                    <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {catalogSummary.totalBrands.toLocaleString('en-IN')}
                    </span>{' '}
                    <span className="text-xs text-slate-500">{t('landing.ready.statBrands')}</span>
                  </div>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <div>
                    <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {catalogSummary.totalCategories.toLocaleString('en-IN')}
                    </span>{' '}
                    <span className="text-xs text-slate-500">{t('landing.ready.statCategories')}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="mt-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Pillar 1: Pre-Loaded Packed Barcodes */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                      {t('landing.ready.p1Badge')}
                    </span>
                    <Barcode className="w-4 h-4 text-slate-400 shrink-0" />
                  </div>
                  <h3 className="mt-3 text-lg font-semibold text-slate-900">
                    {t('landing.ready.p1Title')}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                    {t('landing.ready.p1Desc')}
                  </p>
                </div>
                {topCategoryNames.length > 0 && (
                  <div className="pt-4 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
                    <span className="font-semibold text-slate-700">{t('landing.ready.includes')}</span>
                    {topCategoryNames.join(' · ')}
                  </div>
                )}
              </div>

              {/* Pillar 2: Loose & Weight Billing */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                      {t('landing.ready.p2Badge')}
                    </span>
                    <Scale className="w-4 h-4 text-slate-400 shrink-0" />
                  </div>
                  <h3 className="mt-3 text-lg font-semibold text-slate-900">
                    {t('landing.ready.p2Title')}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                    {t('landing.ready.p2Desc')}
                  </p>
                </div>
                <div className="pt-4 border-t border-slate-100 space-y-1.5 font-mono text-xs text-slate-700">
                  <div className="flex items-center justify-between gap-2">
                    <span>Maida 250 g (₹50/kg)</span>
                    <span className="font-semibold text-emerald-700">→ ₹12.50</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Oil 250 ml (₹80/ltr)</span>
                    <span className="font-semibold text-emerald-700">→ ₹20.00</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Atta 100, Rava 50 rs</span>
                    <span className="font-semibold text-emerald-700">→ ₹150.00</span>
                  </div>
                </div>
              </div>

              {/* Pillar 3: Private Shop Inventory & Custom SKUs */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                      {t('landing.ready.p3Badge')}
                    </span>
                    <Store className="w-4 h-4 text-slate-400 shrink-0" />
                  </div>
                  <h3 className="mt-3 text-lg font-semibold text-slate-900">
                    {t('landing.ready.p3Title')}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                    {t('landing.ready.p3Desc')}
                  </p>
                </div>
                <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    disabled={isPreview}
                    onClick={() =>
                      setAiPromptRequest({
                        id: Date.now(),
                        text: t('landing.ready.askLoosePrompt'),
                      })
                    }
                    className="font-semibold text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {t('landing.ready.askLoose')}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Retailer Features & Simple Transparent Pricing */}
        {config.retailers.visible && (
          <section
            id="retailers"
            className="scroll-mt-20 py-14 sm:py-18 bg-white border-b border-slate-200"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-slate-200">
                <div className="max-w-2xl">
                  {retailersBadge && (
                    <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                      {retailersBadge}
                    </div>
                  )}
                  <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                    {retailersTitle}
                  </h2>
                  {retailersSubtitle && (
                    <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
                      {retailersSubtitle}
                    </p>
                  )}
                </div>

                <div
                  id="pricing"
                  className="scroll-mt-24 bg-slate-50 border border-emerald-200 rounded-xl px-5 py-4 shrink-0"
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    {t('landing.pricing.eyebrow')}
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                    {formatINR(subConfig.monthlyPrice, true)}
                    <span className="text-sm font-sans font-medium text-slate-600">
                      {t('landing.pricing.perMonth')}
                    </span>
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-700">
                    {t('landing.pricing.yearlyNote', {
                      price: formatINR(yearlyPrice, true),
                      discount: subConfig.yearlyDiscountPercent,
                    })}
                  </div>
                  {subConfig.freeTrialDays > 0 && (
                    <div className="mt-0.5 text-[11px] font-semibold text-emerald-700">
                      {t('landing.pricing.freeTrial', { days: subConfig.freeTrialDays })}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {config.retailers.items.map((feat, idx) => {
                  const Icon = RETAILER_ICONS[idx % RETAILER_ICONS.length];
                  const localizedPair = FEATURE_KEYS[idx];
                  const cardTitle =
                    isEnglish || !localizedPair ? feat.title : t(localizedPair.title);
                  const cardDesc =
                    isEnglish || !localizedPair ? feat.description : t(localizedPair.desc);
                  return (
                    <div
                      key={feat.id}
                      className="bg-slate-50/70 border border-slate-200 rounded-xl p-6 flex flex-col"
                    >
                      <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <h3 className="mt-4 text-base font-semibold text-slate-900">{cardTitle}</h3>
                      <p className="mt-2 text-sm text-slate-600 leading-relaxed">{cardDesc}</p>
                    </div>
                  );
                })}
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => handleOpenAuth('signup')}
                  className="h-11 px-5 inline-flex items-center gap-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  {t('landing.features.createCta')}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => handleOpenAuth('signin')}
                  className="h-11 px-5 inline-flex items-center gap-2 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  {t('landing.features.loginCta')}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* 5. How It Works for Your Shop */}
        {config.howItWorks.visible && (
          <section
            id="how-it-works"
            className="scroll-mt-20 py-14 sm:py-16 bg-slate-50 border-b border-slate-200"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6">
              <div className="max-w-2xl">
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  {t('landing.how.eyebrow')}
                </div>
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                  {howTitle}
                </h2>
              </div>

              <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
                {config.howItWorks.steps.map((step, idx) => {
                  const Icon = STEP_ICONS[idx % STEP_ICONS.length];
                  const localizedPair = STEP_KEYS[idx];
                  const stepTitle =
                    isEnglish || !localizedPair ? step.title : t(localizedPair.title);
                  const stepDesc =
                    isEnglish || !localizedPair ? step.description : t(localizedPair.desc);
                  return (
                    <div
                      key={step.id}
                      className="bg-white border border-slate-200 rounded-xl p-6"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-semibold text-emerald-700">
                          {t('landing.how.stepLabel', { num: String(idx + 1).padStart(2, '0') })}
                        </span>
                        <Icon className="w-4 h-4 text-slate-500" />
                      </div>
                      <h3 className="mt-3 text-base font-semibold text-slate-900">{stepTitle}</h3>
                      <p className="mt-2 text-sm text-slate-600 leading-relaxed">{stepDesc}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* 5b. Retailer Training Video (shown when configured) */}
        {hasTrainingVideo && (
          <section className="py-12 sm:py-16 bg-white border-b border-slate-200">
            <div className="max-w-4xl mx-auto px-4 sm:px-6">
              <YouTubeEmbedCard
                url={subConfig.retailerTrainingVideoUrl}
                title={t('landing.video.title')}
                description={t('landing.video.desc')}
              />
            </div>
          </section>
        )}

        {/* 6. Retailer-Focused Public AI Assistant */}
        <PublicLandingAiChat
          variant="retailer"
          isPreview={isPreview}
          externalPrompt={aiPromptRequest}
          onConsumeExternalPrompt={() => setAiPromptRequest(null)}
          handlers={{
            onRetailerSignup: () => handleOpenAuth('signup'),
            onPartnerProgram: () => {
              if (onOpenPartnerProgram) onOpenPartnerProgram();
              else if (onOpenPartnerAuth) onOpenPartnerAuth('signup');
            },
          }}
        />
      </main>

      {/* 7. Retailer-First Dark Slate Footer */}
      <footer className="bg-[#0F172A] text-slate-300 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-10">
          {/* Column 1: Brand & Retailer Support */}
          <div>
            <div className="flex items-center gap-2.5 text-white">
              <span className="w-7 h-7 rounded-md bg-emerald-600 text-white inline-flex items-center justify-center shrink-0">
                <Barcode className="w-4 h-4" />
              </span>
              <span className="text-base font-bold tracking-tight">{config.brand.appName}</span>
            </div>
            <p className="mt-3 text-sm text-slate-400 leading-relaxed max-w-sm">{footerTagline}</p>
            <div className="mt-4 space-y-2 text-xs">
              {config.brand.supportEmail && (
                <a
                  href={`mailto:${config.brand.supportEmail}`}
                  className="flex items-center gap-2 text-slate-300 hover:text-white transition-colors"
                >
                  <Mail className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="font-mono">{config.brand.supportEmail}</span>
                </a>
              )}
              {whatsappDigits && (
                <a
                  href={`https://wa.me/${whatsappDigits}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-slate-300 hover:text-white transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="font-mono">WhatsApp: {config.brand.supportWhatsapp}</span>
                </a>
              )}
            </div>
          </div>

          {/* Column 2: For Retailers */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              {t('landing.footer.forRetailers')}
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => handleOpenAuth('signup')}
                  className="text-emerald-400 hover:text-emerald-300 font-medium transition-colors text-left disabled:opacity-60"
                >
                  {t('landing.footer.startFreeAccount')}
                </button>
              </li>
              <li>
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => handleOpenAuth('signin')}
                  className="text-slate-300 hover:text-white transition-colors text-left disabled:opacity-60"
                >
                  {t('landing.cta.login')}
                </button>
              </li>
              <li>
                <a
                  href="#counter-ready"
                  className="text-slate-300 hover:text-white transition-colors"
                >
                  {t('landing.footer.billingLink')}
                </a>
              </li>
              <li>
                <a href="#pricing" className="text-slate-300 hover:text-white transition-colors">
                  {t('landing.footer.pricingLink', {
                    price: formatINR(subConfig.monthlyPrice, true),
                  })}
                </a>
              </li>
              <li>
                <a
                  href="#how-it-works"
                  className="text-slate-300 hover:text-white transition-colors"
                >
                  {t('landing.footer.howLink')}
                </a>
              </li>
            </ul>
          </div>

          {/* Column 3: Partner / Reseller Program (subtle) */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              {t('landing.footer.partnerHeading')}
            </h3>
            <p className="mt-3 text-xs text-slate-400 leading-relaxed">
              {t('landing.footer.partnerDesc', { percent: subConfig.resellerCommissionPercent })}
            </p>
            <ul className="mt-4 space-y-2.5 text-sm">
              {onOpenPartnerProgram && (
                <li>
                  <button
                    type="button"
                    disabled={isPreview}
                    onClick={() => !isPreview && onOpenPartnerProgram()}
                    className="text-slate-300 hover:text-white transition-colors text-left disabled:opacity-60"
                  >
                    {t('landing.footer.partnerLink')}
                  </button>
                </li>
              )}
              {(onOpenPartnerAuth || onOpenPartnerProgram) && (
                <li>
                  <button
                    type="button"
                    disabled={isPreview}
                    onClick={() => {
                      if (isPreview) return;
                      if (onOpenPartnerAuth) onOpenPartnerAuth('signin');
                      else onOpenPartnerProgram?.();
                    }}
                    className="text-slate-300 hover:text-white transition-colors text-left disabled:opacity-60"
                  >
                    {t('landing.footer.partnerLogin')}
                  </button>
                </li>
              )}
            </ul>
          </div>
        </div>

        {/* Bottom Copyright Bar */}
        <div className="border-t border-slate-800/90">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 pb-16 sm:pb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-slate-400">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold text-white">{config.brand.appName}</span>
              <span className="text-slate-600">·</span>
              <span>{t('landing.footer.bottomNote')}</span>
            </div>
            <LanguageToggle compact dark />
          </div>
        </div>
      </footer>
    </div>
  );
}
