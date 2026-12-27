import React, { useState } from 'react';
import {
  ArrowRight,
  Barcode,
  Building2,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  Layers,
  Mail,
  Megaphone,
  MessageSquare,
  PackageCheck,
  Receipt,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  TrendingUp,
} from 'lucide-react';
import { useLandingConfig } from '../hooks/useLandingConfig';
import { usePublicCatalogSummary } from '../hooks/usePublicCatalogSummary';
import { useSubscriptionConfig } from '../hooks/useSubscriptionConfig';
import { submitManufacturerInquiry } from '../lib/firestoreOps';
import { LandingPageConfig, ManufacturerInquiryInput, SubscriptionConfig } from '../types/models';
import { downloadEmptyCatalogTemplate } from '../utils/excel';
import { formatINR } from '../utils/format';
import { formatWhatsappDigits, mergeLandingConfig } from '../utils/landingDefaults';
import { validateManufacturerInquiry } from '../utils/profile';
import { computeYearlyPrice, getYouTubeEmbedUrl } from '../utils/subscription';
import { ManufacturerScreenGlimpse } from './ManufacturerScreenGlimpse';
import { PublicFmcgHousesSection } from './PublicFmcgHousesSection';
import { PublicLandingAiChat } from './PublicLandingAiChat';
import { PublicSystemFlowSection } from './PublicSystemFlowSection';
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
  Layers,
  Barcode,
  SlidersHorizontal,
  PackageCheck,
  TrendingUp,
  Smartphone,
];

const MANUFACTURER_ICONS = [Barcode, ShieldCheck, RefreshCw, FileSpreadsheet];

const STEP_ICONS = [FileSpreadsheet, Layers, Receipt];

const EMPTY_INQUIRY: ManufacturerInquiryInput = {
  brandName: '',
  contactName: '',
  phone: '',
  email: '',
  category: '',
  skuCount: '',
  notes: '',
};

export function LandingPage({
  onOpenAuth,
  onOpenPartnerProgram,
  onOpenPartnerAuth,
  onOpenManufacturerPortal,
  onOpenManufacturerLanding,
  previewConfig,
  previewSubConfig,
  isPreview = false,
}: LandingPageProps) {
  const { config: liveConfig } = useLandingConfig();
  const { config: liveSubConfig } = useSubscriptionConfig();
  const { summary: catalogSummary, loading: loadingCatalogSummary } = usePublicCatalogSummary();
  const config = previewConfig ? mergeLandingConfig(previewConfig) : liveConfig;
  const subConfig = previewSubConfig ?? liveSubConfig;
  const yearlyPrice = computeYearlyPrice(subConfig.monthlyPrice, subConfig.yearlyDiscountPercent);
  const hasTrainingVideo = Boolean(getYouTubeEmbedUrl(subConfig.retailerTrainingVideoUrl));

  const [form, setForm] = useState<ManufacturerInquiryInput>(EMPTY_INQUIRY);
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedBrand, setSubmittedBrand] = useState('');
  const [templateNotice, setTemplateNotice] = useState(false);
  const [aiPromptRequest, setAiPromptRequest] = useState<{ id: number; text: string } | null>(null);

  const whatsappDigits = formatWhatsappDigits(config.brand.supportWhatsapp);
  const showAnnouncement = Boolean(config.announcement.enabled && config.announcement.text.trim());

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleOpenAuth = (mode: 'signin' | 'signup') => {
    if (isPreview) return;
    onOpenAuth(mode);
  };

  const handleDownloadTemplate = () => {
    if (isPreview) return;
    downloadEmptyCatalogTemplate();
    setTemplateNotice(true);
    window.setTimeout(() => setTemplateNotice(false), 3500);
  };

  const handleInquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPreview) return;
    setFormError('');

    const validated = validateManufacturerInquiry(form);
    if (!validated.ok) {
      setFormError(validated.error);
      return;
    }

    setSubmitting(true);
    try {
      await submitManufacturerInquiry(validated.data);
      setSubmittedBrand(validated.data.brandName);
      setForm(EMPTY_INQUIRY);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not submit inquiry right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {isPreview && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-center text-xs font-semibold text-amber-900 flex items-center justify-center gap-2">
          <Eye className="w-3.5 h-3.5 shrink-0" />
          <span>
            Preview Mode — Auth redirects and inquiry submission are disabled until published.
          </span>
        </div>
      )}

      {showAnnouncement && (
        <div className="bg-emerald-800 text-white px-4 py-2 text-center text-xs font-medium flex items-center justify-center gap-2">
          <Megaphone className="w-3.5 h-3.5 text-emerald-200 shrink-0" />
          <span>{config.announcement.text}</span>
        </div>
      )}

      {/* 1. Sticky Top Navbar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a
            href="#top"
            className="flex items-center gap-2.5 text-slate-900 whitespace-nowrap shrink-0"
          >
            <span className="w-8 h-8 rounded-lg bg-emerald-700 text-white inline-flex items-center justify-center shrink-0">
              <Barcode className="w-4 h-4" />
            </span>
            <span className="text-base font-bold tracking-tight truncate max-w-[180px] sm:max-w-xs">
              {config.brand.appName}
            </span>
          </a>

          <nav
            aria-label="Retailer navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
          >
            {config.retailers.visible && (
              <a
                href="#retailers"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                Features
              </a>
            )}
            {config.howItWorks.visible && (
              <a
                href="#how-it-works"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                How It Works
              </a>
            )}
            {config.retailers.visible && (
              <a
                href="#pricing"
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                Pricing
              </a>
            )}
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {!isPreview && <PWAInstallButton />}
            <button
              type="button"
              disabled={isPreview}
              onClick={() => handleOpenAuth('signin')}
              className="h-9 px-3 sm:px-3.5 text-xs sm:text-sm font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              Retailer Login
            </button>
            <button
              type="button"
              disabled={isPreview}
              onClick={() => handleOpenAuth('signup')}
              className="h-9 px-3 sm:px-4 text-xs sm:text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <span className="sm:hidden">Sign Up</span>
              <span className="hidden sm:inline">Start Retailer Account</span>
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* 2. Hero Section */}
        <section className="bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 sm:py-16 lg:py-20 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-7">
              {config.hero.badge && (
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  {config.hero.badge}
                </div>
              )}

              <h1 className="mt-5 text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 leading-[1.12] text-balance">
                {config.hero.headline}
              </h1>

              {config.hero.subheadline && (
                <p className="mt-5 text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
                  {config.hero.subheadline}
                </p>
              )}

              <div className="mt-8 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => handleOpenAuth('signup')}
                  className="h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  {config.hero.primaryCta}
                  <ArrowRight className="w-4 h-4" />
                </button>
                {config.manufacturers.visible && (
                  <button
                    type="button"
                    onClick={() => scrollToSection('manufacturers')}
                    className="h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {config.hero.secondaryCta}
                  </button>
                )}
              </div>

              <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  {formatINR(subConfig.monthlyPrice, true)}/month · Save {subConfig.yearlyDiscountPercent}% yearly
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  USB &amp; Bluetooth scanner ready
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  80mm thermal cash memo printing
                </span>
              </div>
            </div>

            {/* Live Catalog Architecture Structural Card */}
            <div className="lg:col-span-5">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 sm:p-6">
                <div className="flex items-center justify-between border-b border-slate-200 pb-3.5">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                      Live Catalog Architecture
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5">
                      Shared Master Data + Private Store Ledger
                    </div>
                  </div>
                  <Barcode className="w-5 h-5 text-slate-400 shrink-0" />
                </div>

                <div className="mt-4 space-y-3">
                  <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        1. Official Brand Excel Sheet
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">.xlsx / .csv</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      Manufacturers share official barcodes, product names, brands, pack sizes,
                      and MRPs once with zero login overhead.
                    </p>
                  </div>

                  <div className="bg-white border border-emerald-200 rounded-lg p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-emerald-900">
                        2. Real-Time Global Master Catalog
                      </span>
                      <span className="font-mono text-[11px] text-emerald-700">Live Sync</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      Barcode, MRP, and expiry updates propagate instantaneously to every connected
                      counter without page reloads.
                    </p>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        3. Your Shop’s Private Counter POS
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">₹ INR · 80mm</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      Your selling price, stock quantity, distributor bills, and daily profit stay
                      strictly private to your shop account.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2b. India's Leading FMCG Houses — Live Global Catalog Showcase */}
        <PublicFmcgHousesSection
          summary={catalogSummary}
          loading={loadingCatalogSummary}
          onAskAi={(question) => setAiPromptRequest({ id: Date.now(), text: question })}
          onOpenManufacturerOnboard={() => {
            if (isPreview) return;
            if (onOpenManufacturerLanding) onOpenManufacturerLanding(true);
            else scrollToSection('manufacturers');
          }}
        />

        {/* 2c. Clear Visual 4-Stage "How the QuickBill System Works" Architecture Flow */}
        <PublicSystemFlowSection />

        {/* 2d. Interactive Manufacturer Intelligence Universe Glimpse */}
        <ManufacturerScreenGlimpse
          summary={catalogSummary}
          onRequestAccess={() => {
            if (isPreview) return;
            if (onOpenManufacturerLanding) onOpenManufacturerLanding(true);
            else scrollToSection('manufacturers');
          }}
        />

        {/* 2e. Embedded Universal Public AI Assistant Bar */}
        <PublicLandingAiChat
          isPreview={isPreview}
          externalPrompt={aiPromptRequest}
          onConsumeExternalPrompt={() => setAiPromptRequest(null)}
          handlers={{
            onRetailerSignup: () => handleOpenAuth('signup'),
            onManufacturerOnboard: () => {
              if (onOpenManufacturerLanding) onOpenManufacturerLanding(true);
              else scrollToSection('manufacturers');
            },
            onManufacturerLanding: () => {
              if (onOpenManufacturerLanding) onOpenManufacturerLanding(false);
              else scrollToSection('manufacturers');
            },
            onPartnerProgram: () => {
              if (onOpenPartnerProgram) onOpenPartnerProgram();
              else if (onOpenPartnerAuth) onOpenPartnerAuth('signup');
            },
          }}
        />

        {/* 3. For Retailers — Totally Free for Lifetime */}
        {config.retailers.visible && (
          <section
            id="retailers"
            className="scroll-mt-20 py-14 sm:py-18 bg-slate-50 border-b border-slate-200"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-slate-200">
                <div className="max-w-2xl">
                  {config.retailers.badge && (
                    <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                      {config.retailers.badge}
                    </div>
                  )}
                  <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                    {config.retailers.title}
                  </h2>
                  {config.retailers.subtitle && (
                    <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
                      {config.retailers.subtitle}
                    </p>
                  )}
                </div>

                <div id="pricing" className="scroll-mt-24 bg-white border border-emerald-200 rounded-xl px-5 py-4 shrink-0">
                  <div className="font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                    {formatINR(subConfig.monthlyPrice, true)}
                    <span className="text-sm font-sans font-medium text-slate-600">
                      /month
                    </span>
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-700">
                    Or {formatINR(yearlyPrice, true)}/year · Save {subConfig.yearlyDiscountPercent}%
                  </div>
                  {subConfig.freeTrialDays > 0 && (
                    <div className="mt-0.5 text-[11px] font-semibold text-emerald-700">
                      Includes {subConfig.freeTrialDays}-day free trial
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {config.retailers.items.map((feat, idx) => {
                  const Icon = RETAILER_ICONS[idx % RETAILER_ICONS.length];
                  return (
                    <div
                      key={feat.id}
                      className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col"
                    >
                      <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <h3 className="mt-4 text-base font-semibold text-slate-900">{feat.title}</h3>
                      <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                        {feat.description}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="mt-8 flex justify-start">
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => handleOpenAuth('signup')}
                  className="h-10 px-5 inline-flex items-center gap-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  Create Retailer Account
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>
        )}

        {/* 4. For Manufacturers & Brands */}
        {config.manufacturers.visible && (
          <section
            id="manufacturers"
            className="scroll-mt-20 py-14 sm:py-18 bg-slate-900 text-slate-100 border-b border-slate-800"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6">
              <div className="max-w-3xl">
                {config.manufacturers.badge && (
                  <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
                    <Building2 className="w-3.5 h-3.5" />
                    {config.manufacturers.badge}
                  </div>
                )}
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
                  {config.manufacturers.title}
                </h2>
                {config.manufacturers.subtitle && (
                  <p className="mt-3 text-sm sm:text-base text-slate-300 leading-relaxed">
                    {config.manufacturers.subtitle}
                  </p>
                )}
              </div>

              <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-5">
                {config.manufacturers.items.map((item, idx) => {
                  const Icon = MANUFACTURER_ICONS[idx % MANUFACTURER_ICONS.length];
                  return (
                    <div
                      key={item.id}
                      className="bg-slate-800/60 border border-slate-700/80 rounded-xl p-6"
                    >
                      <div className="flex items-start gap-3.5">
                        <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 flex items-center justify-center shrink-0">
                          <Icon className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-base font-semibold text-white">{item.title}</h3>
                          <p className="mt-1.5 text-sm text-slate-300 leading-relaxed">
                            {item.description}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {config.manufacturers.excelColumns.length > 0 && (
                <div className="mt-8 bg-slate-800/40 border border-slate-700 rounded-xl p-5 sm:p-6">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    What Data You Share (Standard Excel Columns)
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {config.manufacturers.excelColumns.map((col) => (
                      <span
                        key={col}
                        className="px-2.5 py-1 text-xs font-mono text-slate-100 bg-slate-900 border border-slate-700 rounded-md"
                      >
                        {col}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Action Box: Share Your Product Catalog */}
              <div className="mt-8 bg-white text-slate-900 rounded-xl border border-slate-200 p-6 sm:p-8 grid lg:grid-cols-12 gap-8">
                <div
                  className={`${config.manufacturers.showInquiryForm ? 'lg:col-span-5' : 'lg:col-span-12'} flex flex-col justify-between gap-6`}
                >
                  <div>
                    <h3 className="text-xl font-bold text-slate-900">Share Your Product Catalog</h3>
                    <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                      Download the standard Excel header template, fill your SKUs, or reach our
                      catalog desk directly so our team can onboard your brand sheet.
                    </p>

                    <div className="mt-5 flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={isPreview}
                        onClick={handleDownloadTemplate}
                        className="h-10 px-4 inline-flex items-center gap-2 text-sm font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                      >
                        <Download className="w-4 h-4" />
                        Download Blank Excel Format (.xlsx)
                      </button>
                      {onOpenManufacturerPortal && (
                        <button
                          type="button"
                          disabled={isPreview}
                          onClick={() => !isPreview && onOpenManufacturerPortal('signin')}
                          className="h-10 px-4 inline-flex items-center gap-2 text-sm font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                        >
                          <Building2 className="w-4 h-4" />
                          Manufacturer Portal Login
                        </button>
                      )}
                      {onOpenManufacturerLanding && (
                        <button
                          type="button"
                          disabled={isPreview}
                          onClick={() => !isPreview && onOpenManufacturerLanding()}
                          className="h-10 px-4 inline-flex items-center gap-2 text-sm font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                        >
                          Explore Platform
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    {templateNotice && (
                      <p className="mt-2 text-xs font-medium text-emerald-700">
                        Downloaded quickbill_global_template.xlsx (headers only).
                      </p>
                    )}
                  </div>

                  {/* Direct Contact Bar */}
                  <div className="border-t border-slate-200 pt-5 space-y-3">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Direct Catalog Desk
                    </div>
                    <div className="space-y-2 text-sm">
                      <a
                        href={`mailto:${config.brand.supportEmail}?subject=Brand%20Catalog%20Excel%20Submission`}
                        className="flex items-center gap-2.5 text-slate-700 hover:text-emerald-700 transition-colors"
                      >
                        <Mail className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span className="font-mono text-xs sm:text-sm">
                          {config.brand.supportEmail}
                        </span>
                      </a>
                      <a
                        href={`https://wa.me/${whatsappDigits}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2.5 text-slate-700 hover:text-emerald-700 transition-colors"
                      >
                        <MessageSquare className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span className="font-mono text-xs sm:text-sm">
                          WhatsApp: {config.brand.supportWhatsapp}
                        </span>
                      </a>
                    </div>
                  </div>
                </div>

                {/* Compact Brand / Catalog Inquiry Form */}
                {config.manufacturers.showInquiryForm && (
                  <div className="lg:col-span-7 border-t lg:border-t-0 lg:border-l border-slate-200 pt-6 lg:pt-0 lg:pl-8">
                    {submittedBrand ? (
                      <div className="h-full flex flex-col justify-center bg-emerald-50 border border-emerald-200 rounded-xl p-6">
                        <div className="flex items-start gap-3">
                          <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                          <div>
                            <h4 className="text-base font-semibold text-emerald-950">
                              Inquiry received for {submittedBrand}
                            </h4>
                            <p className="mt-1.5 text-sm text-emerald-900 leading-relaxed">
                              {config.manufacturers.inquirySuccessMessage}
                            </p>
                            <button
                              type="button"
                              onClick={() => setSubmittedBrand('')}
                              className="mt-4 h-9 px-3.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-100 border border-emerald-300 rounded-lg transition-colors"
                            >
                              Submit another inquiry
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <form onSubmit={handleInquirySubmit} className="space-y-4" noValidate>
                        <div className="text-sm font-semibold text-slate-900">
                          Submit Brand / Catalog Inquiry
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label
                              htmlFor="inq-brand"
                              className="block text-xs font-medium text-slate-700 mb-1"
                            >
                              Company / Brand Name <span className="text-red-600">*</span>
                            </label>
                            <input
                              id="inq-brand"
                              type="text"
                              disabled={isPreview}
                              value={form.brandName}
                              onChange={(e) => setForm((p) => ({ ...p, brandName: e.target.value }))}
                              placeholder="e.g. Himalaya Wellness"
                              className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none disabled:bg-slate-50"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor="inq-contact"
                              className="block text-xs font-medium text-slate-700 mb-1"
                            >
                              Contact Person <span className="text-red-600">*</span>
                            </label>
                            <input
                              id="inq-contact"
                              type="text"
                              disabled={isPreview}
                              value={form.contactName}
                              onChange={(e) =>
                                setForm((p) => ({ ...p, contactName: e.target.value }))
                              }
                              placeholder="Full name"
                              className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none disabled:bg-slate-50"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor="inq-phone"
                              className="block text-xs font-medium text-slate-700 mb-1"
                            >
                              Phone / WhatsApp <span className="text-red-600">*</span>
                            </label>
                            <input
                              id="inq-phone"
                              type="tel"
                              disabled={isPreview}
                              value={form.phone}
                              onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                              placeholder="10-digit mobile number"
                              className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none disabled:bg-slate-50"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor="inq-email"
                              className="block text-xs font-medium text-slate-700 mb-1"
                            >
                              Email
                            </label>
                            <input
                              id="inq-email"
                              type="email"
                              disabled={isPreview}
                              value={form.email}
                              onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                              placeholder="catalog@brand.com"
                              className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none disabled:bg-slate-50"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor="inq-category"
                              className="block text-xs font-medium text-slate-700 mb-1"
                            >
                              Product Category
                            </label>
                            <input
                              id="inq-category"
                              type="text"
                              disabled={isPreview}
                              value={form.category}
                              onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                              placeholder="FMCG, Cosmetics, Personal Care"
                              className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none disabled:bg-slate-50"
                            />
                          </div>

                          <div>
                            <label
                              htmlFor="inq-skus"
                              className="block text-xs font-medium text-slate-700 mb-1"
                            >
                              Approx. Number of Products
                            </label>
                            <input
                              id="inq-skus"
                              type="text"
                              disabled={isPreview}
                              value={form.skuCount}
                              onChange={(e) => setForm((p) => ({ ...p, skuCount: e.target.value }))}
                              placeholder="e.g. 50 - 200 SKUs"
                              className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none disabled:bg-slate-50"
                            />
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="inq-notes"
                            className="block text-xs font-medium text-slate-700 mb-1"
                          >
                            Notes
                          </label>
                          <textarea
                            id="inq-notes"
                            rows={2}
                            disabled={isPreview}
                            value={form.notes}
                            onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                            placeholder="Optional details about your product sheet or preferred callback time"
                            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none resize-none disabled:bg-slate-50"
                          />
                        </div>

                        {formError && (
                          <div
                            role="alert"
                            className="px-3.5 py-2 text-xs text-red-900 bg-red-50 border border-red-200 rounded-lg"
                          >
                            {formError}
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={submitting || isPreview}
                          className="h-10 px-5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg transition-colors whitespace-nowrap"
                        >
                          {submitting ? 'Submitting...' : 'Submit Brand / Catalog Inquiry'}
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* 5. How the Global Network Works */}
        {config.howItWorks.visible && (
          <section id="how-it-works" className="scroll-mt-20 py-14 sm:py-16 bg-white border-b border-slate-200">
            <div className="max-w-7xl mx-auto px-4 sm:px-6">
              <div className="max-w-2xl">
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  How the Global Network Works
                </div>
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                  {config.howItWorks.title}
                </h2>
              </div>

              <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
                {config.howItWorks.steps.map((step, idx) => {
                  const Icon = STEP_ICONS[idx % STEP_ICONS.length];
                  return (
                    <div
                      key={step.id}
                      className="bg-slate-50 border border-slate-200 rounded-xl p-6"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs font-semibold text-emerald-700">
                          STEP {String(idx + 1).padStart(2, '0')}
                        </span>
                        <Icon className="w-4 h-4 text-slate-500" />
                      </div>
                      <h3 className="mt-3 text-base font-semibold text-slate-900">{step.title}</h3>
                      <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                        {step.description}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* 5b. Retailer Training Video */}
        {hasTrainingVideo && (
          <section className="py-12 sm:py-16 bg-slate-50 border-b border-slate-200">
            <div className="max-w-4xl mx-auto px-4 sm:px-6">
              <YouTubeEmbedCard
                url={subConfig.retailerTrainingVideoUrl}
                title="Retailer POS Quick-Start Training Video"
                description="Watch how to scan barcodes, create GST/cash memo bills, track wholesale stock, and manage daily P&L."
              />
            </div>
          </section>
        )}
      </main>

      {/* 6. Dark Slate 3-Column Ecosystem Footer */}
      <footer className="bg-[#0F172A] text-slate-300 border-t border-slate-800">
        {/* Top Ecosystem Callout Band */}
        <div className="border-b border-slate-800/90">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                For Brands &amp; Partners
              </div>
              <h2 className="mt-1 text-base sm:text-lg font-semibold text-white">
                Explore the QuickBill Manufacturer Intelligence &amp; Reseller Ecosystem
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {onOpenManufacturerLanding && (
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => !isPreview && onOpenManufacturerLanding(false)}
                  className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  Manufacturer Platform
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              {onOpenPartnerProgram && (
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => !isPreview && onOpenPartnerProgram()}
                  className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  Partner Program (Earn {subConfig.resellerCommissionPercent}%)
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 3-Column Navigation Grid */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-10">
          {/* Column 1: For Retailers */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              For Retailers
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => handleOpenAuth('signin')}
                  className="text-slate-300 hover:text-white transition-colors disabled:opacity-60"
                >
                  Retailer Login
                </button>
              </li>
              <li>
                <button
                  type="button"
                  disabled={isPreview}
                  onClick={() => handleOpenAuth('signup')}
                  className="text-slate-300 hover:text-white transition-colors disabled:opacity-60"
                >
                  Create Retailer Account
                </button>
              </li>
              <li>
                <a
                  href="#pricing"
                  className="text-slate-300 hover:text-white transition-colors"
                >
                  Subscription Pricing
                </a>
              </li>
              <li>
                <a
                  href="#how-it-works"
                  className="text-slate-300 hover:text-white transition-colors"
                >
                  How POS Billing Works
                </a>
              </li>
            </ul>
          </div>

          {/* Column 2: For Manufacturers & Brands */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              For Manufacturers &amp; Brands
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              <li>
                {onOpenManufacturerLanding ? (
                  <button
                    type="button"
                    disabled={isPreview}
                    onClick={() => !isPreview && onOpenManufacturerLanding(false)}
                    className="text-slate-300 hover:text-white transition-colors text-left disabled:opacity-60"
                  >
                    Manufacturer Intelligence Platform
                  </button>
                ) : (
                  <a
                    href="#manufacturers"
                    className="text-slate-300 hover:text-white transition-colors"
                  >
                    Manufacturer Intelligence Platform
                  </a>
                )}
              </li>
              {onOpenManufacturerPortal && (
                <li>
                  <button
                    type="button"
                    disabled={isPreview}
                    onClick={() => !isPreview && onOpenManufacturerPortal('signin')}
                    className="text-slate-300 hover:text-white transition-colors text-left disabled:opacity-60"
                  >
                    Manufacturer Portal Login
                  </button>
                </li>
              )}
              <li>
                {onOpenManufacturerLanding ? (
                  <button
                    type="button"
                    disabled={isPreview}
                    onClick={() => !isPreview && onOpenManufacturerLanding(true)}
                    className="text-emerald-400 hover:text-emerald-300 font-medium transition-colors text-left disabled:opacity-60"
                  >
                    Onboard Your Brand / Request Access
                  </button>
                ) : (
                  <a
                    href="#manufacturers"
                    className="text-emerald-400 hover:text-emerald-300 font-medium transition-colors"
                  >
                    Onboard Your Brand / Request Access
                  </a>
                )}
              </li>
            </ul>
          </div>

          {/* Column 3: For Resellers & Partners */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              For Resellers &amp; Partners
            </h3>
            <ul className="mt-4 space-y-2.5 text-sm">
              {onOpenPartnerProgram && (
                <li>
                  <button
                    type="button"
                    disabled={isPreview}
                    onClick={() => !isPreview && onOpenPartnerProgram()}
                    className="text-slate-300 hover:text-white transition-colors text-left disabled:opacity-60"
                  >
                    Partner Program (Earn {subConfig.resellerCommissionPercent}%)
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
                    Partner / Reseller Login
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
                      if (onOpenPartnerAuth) onOpenPartnerAuth('signup');
                      else onOpenPartnerProgram?.();
                    }}
                    className="text-emerald-400 hover:text-emerald-300 font-medium transition-colors text-left disabled:opacity-60"
                  >
                    Join as Reseller Partner
                  </button>
                </li>
              )}
            </ul>
          </div>
        </div>

        {/* Bottom Copyright Bar */}
        <div className="border-t border-slate-800/90">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-slate-400">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold text-white">{config.brand.appName}</span>
              {(config.brand.footerText || config.brand.tagline) && (
                <>
                  <span className="text-slate-600">·</span>
                  <span>{config.brand.footerText || config.brand.tagline}</span>
                </>
              )}
            </div>
            {config.brand.supportEmail && (
              <a
                href={`mailto:${config.brand.supportEmail}`}
                className="font-mono text-slate-400 hover:text-white transition-colors"
              >
                {config.brand.supportEmail}
              </a>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
