import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  ChevronDown,
  Database,
  Layers,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  ScanBarcode,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tag,
  Users,
  Wallet,
  Zap,
} from 'lucide-react';
import { useLandingConfig } from '../hooks/useLandingConfig';
import { useManufacturerCmsConfig } from '../hooks/useManufacturerCmsConfig';
import { usePublicCatalogSummary } from '../hooks/usePublicCatalogSummary';
import { useSubscriptionConfig } from '../hooks/useSubscriptionConfig';
import { parseReadableFirestoreError } from '../lib/firestoreErrors';
import { submitManufacturerInquiry } from '../lib/firestoreOps';
import { FIELD_LIMITS, ManufacturerCmsConfig, SubscriptionConfig } from '../types/models';
import { formatINR } from '../utils/format';
import { formatWhatsappDigits } from '../utils/landingDefaults';
import { validateManufacturerInquiry } from '../utils/profile';
import { computeYearlyPrice } from '../utils/subscription';
import { ManufacturerScreenGlimpse } from './ManufacturerScreenGlimpse';
import { PublicFmcgHousesSection } from './PublicFmcgHousesSection';
import { PublicLandingAiChat } from './PublicLandingAiChat';

interface ManufacturerLandingPageProps {
  onBackHome: () => void;
  onOpenAuth: (mode: 'signin' | 'signup') => void;
  onOpenRetailerAuth?: (mode: 'signin' | 'signup') => void;
  onOpenPartnerAuth?: (mode: 'signin' | 'signup') => void;
  initialScrollTarget?: 'onboard' | null;
  previewConfig?: ManufacturerCmsConfig;
  previewSubConfig?: SubscriptionConfig;
  isPreview?: boolean;
}

const BENEFIT_ICONS = [BarChart3, Database, MapPin, Layers, Tag, Sparkles];
const ONBOARDING_ICONS = [Zap, Wallet, Smartphone, Users];
const FLOW_ICONS = [ScanBarcode, ShieldCheck, Lock, BarChart3];

interface OnboardingFormState {
  brandName: string;
  keywords: string;
  contactName: string;
  email: string;
  phone: string;
  category: string;
  targetTerritories: string;
  notes: string;
}

const EMPTY_FORM: OnboardingFormState = {
  brandName: '',
  keywords: '',
  contactName: '',
  email: '',
  phone: '',
  category: '',
  targetTerritories: '',
  notes: '',
};

function composeInquiryNotes(form: OnboardingFormState): string {
  const parts: string[] = [];
  if (form.keywords.trim()) {
    parts.push(`Brands / Keywords: ${form.keywords.trim()}`);
  }
  if (form.targetTerritories.trim()) {
    parts.push(`Target States / Districts: ${form.targetTerritories.trim()}`);
  }
  if (form.notes.trim()) {
    parts.push(form.notes.trim());
  }
  return parts.join('\n').slice(0, FIELD_LIMITS.INQUIRY_NOTES_MAX);
}

export function ManufacturerLandingPage({
  onBackHome,
  onOpenAuth,
  onOpenRetailerAuth,
  onOpenPartnerAuth,
  initialScrollTarget = null,
  previewConfig,
  previewSubConfig,
  isPreview = false,
}: ManufacturerLandingPageProps) {
  const { config: siteConfig } = useLandingConfig();
  const { config: liveConfig } = useManufacturerCmsConfig();
  const { config: liveSubConfig } = useSubscriptionConfig();
  const { summary: catalogSummary, loading: loadingCatalogSummary } = usePublicCatalogSummary();
  const cfg = previewConfig ?? liveConfig;
  const subConfig = previewSubConfig ?? liveSubConfig;
  const yearlyPrice = computeYearlyPrice(subConfig.monthlyPrice, subConfig.yearlyDiscountPercent);
  const whatsappDigits = formatWhatsappDigits(siteConfig.brand.supportWhatsapp);

  const [openFaqId, setOpenFaqId] = useState<string | null>(cfg.faqs.items[0]?.id ?? null);
  const [formState, setFormState] = useState<OnboardingFormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [submittedBrand, setSubmittedBrand] = useState('');
  const [formError, setFormError] = useState('');
  const [aiPromptRequest, setAiPromptRequest] = useState<{ id: number; text: string } | null>(null);

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    if (isPreview) return;
    let shouldScrollOnboard = initialScrollTarget === 'onboard';
    try {
      if (window.location.hash.toLowerCase().includes('onboard')) {
        shouldScrollOnboard = true;
      }
    } catch {
      // Ignore
    }
    if (!shouldScrollOnboard) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById('onboard');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [initialScrollTarget, isPreview]);

  const handleInquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const payload = {
      brandName: formState.brandName,
      contactName: formState.contactName,
      phone: formState.phone,
      email: formState.email,
      category: formState.category,
      skuCount: '',
      notes: composeInquiryNotes(formState),
    };

    const validated = validateManufacturerInquiry(payload);
    if (!validated.ok) {
      setFormError(validated.error);
      return;
    }

    if (isPreview) {
      setSubmittedBrand(validated.data.brandName);
      return;
    }

    setSubmitting(true);
    try {
      await submitManufacturerInquiry(validated.data);
      setSubmittedBrand(validated.data.brandName);
      setFormState(EMPTY_FORM);
    } catch (err) {
      setFormError(parseReadableFirestoreError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col">
      {/* Sticky Dark Executive Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B1220]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Main Home</span>
            </button>
            <span className="hidden md:block h-5 w-px bg-white/15 shrink-0" />
            <div className="hidden md:flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-400/30 inline-flex items-center justify-center shrink-0">
                <Building2 className="w-3.5 h-3.5 text-emerald-400" />
              </span>
              <span className="text-sm font-semibold text-white tracking-tight truncate">
                {siteConfig.brand.appName || 'QuickBill'}{' '}
                <span className="text-slate-400 font-normal">Brand Intelligence</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => !isPreview && onOpenAuth('signin')}
              className="h-9 px-3 sm:px-3.5 text-xs font-semibold text-slate-200 hover:text-white border border-white/15 hover:border-white/30 rounded-lg transition-colors whitespace-nowrap"
            >
              <span className="sm:hidden">Sign In</span>
              <span className="hidden sm:inline">Manufacturer Portal Login</span>
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('onboard')}
              className="h-9 px-3 sm:px-4 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap"
            >
              {cfg.hero.primaryCta || 'Onboard Your Brand'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Section 1 — Executive Deep Navy Hero */}
        <section
          id="hero"
          className="relative overflow-hidden bg-[#0B1220] text-slate-100 border-b border-slate-800"
        >
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(16,185,129,0.16),transparent_48%),radial-gradient(circle_at_bottom_left,rgba(56,189,248,0.10),transparent_45%)] pointer-events-none" />
          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              {cfg.hero.badge && (
                <div className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-400">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>{cfg.hero.badge}</span>
                </div>
              )}

              <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-white leading-[1.12] text-balance">
                {cfg.hero.headline}
              </h1>

              {cfg.hero.subheadline && (
                <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
                  {cfg.hero.subheadline}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => scrollToSection('onboard')}
                  className="h-11 px-6 inline-flex items-center gap-2 text-sm font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-xl transition-colors whitespace-nowrap"
                >
                  {cfg.hero.primaryCta || 'Onboard Your Brand'}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('sales-data-flow')}
                  className="h-11 px-6 inline-flex items-center gap-2 text-sm font-semibold text-white bg-white/5 hover:bg-white/10 border border-white/15 rounded-xl transition-colors whitespace-nowrap"
                >
                  {cfg.hero.secondaryCta || 'See How Data Flows'}
                </button>
              </div>

              <div className="pt-1 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-5 text-xs">
                <button
                  type="button"
                  onClick={() => !isPreview && onOpenAuth('signin')}
                  className="inline-flex items-center gap-1.5 text-emerald-300 hover:text-emerald-200 font-medium transition-colors w-fit"
                >
                  <span>Already approved? Manufacturer Portal Login</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {cfg.hero.trustNote && (
                <p className="text-xs text-slate-400 border-t border-white/10 pt-4 max-w-2xl">
                  {cfg.hero.trustNote}
                </p>
              )}
            </div>

            {/* Right-side 4-Module Architecture Preview Card */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-white/10 bg-slate-900/90 p-5 sm:p-6 shadow-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-emerald-400">
                      Platform Architecture
                    </div>
                    <div className="text-sm font-semibold text-white mt-0.5">
                      Four Core Brand Intelligence Modules
                    </div>
                  </div>
                  <Lock className="w-5 h-5 text-emerald-400 shrink-0" />
                </div>

                <div className="space-y-3">
                  {[
                    {
                      num: '01',
                      title: 'Global SKU & MRP Sync',
                      desc: 'Publish barcodes, pack sizes, and MRPs once—synced live to connected retail POS counters.',
                      tone: 'text-emerald-300 bg-emerald-500/10 border-emerald-400/25',
                    },
                    {
                      num: '02',
                      title: 'Official State → District → Pincode Sales',
                      desc: 'Postal-verified India Post hierarchy for own-brand velocity and uncovered pincode mapping.',
                      tone: 'text-sky-300 bg-sky-500/10 border-sky-400/25',
                    },
                    {
                      num: '03',
                      title: 'Two-Tier Competitor Privacy Firewall',
                      desc: 'Server-side keyword scoping plus k-anonymity benchmark gate (>= 3 companies & >= 3 stores).',
                      tone: 'text-indigo-300 bg-indigo-500/10 border-indigo-400/25',
                    },
                    {
                      num: '04',
                      title: 'Data-Grounded AI Market Analyst',
                      desc: 'Ask natural-language territory questions answered strictly from live audited POS tool calls.',
                      tone: 'text-amber-300 bg-amber-500/10 border-amber-400/25',
                    },
                  ].map((mod) => (
                    <div
                      key={mod.num}
                      className="flex items-start gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/10"
                    >
                      <span
                        className={`px-2 py-0.5 text-[11px] font-mono font-semibold border rounded-md shrink-0 ${mod.tone}`}
                      >
                        {mod.num}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white">{mod.title}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                          {mod.desc}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Live FMCG Houses Showcase Band */}
        <PublicFmcgHousesSection
          summary={catalogSummary}
          loading={loadingCatalogSummary}
          dark
          onAskAi={(question) => setAiPromptRequest({ id: Date.now(), text: question })}
          onOpenManufacturerOnboard={() => scrollToSection('onboard')}
        />

        {/* Interactive Manufacturer Intelligence Universe Glimpse */}
        <ManufacturerScreenGlimpse
          summary={catalogSummary}
          onRequestAccess={() => scrollToSection('onboard')}
        />

        {/* Section 2 — How Manufacturers Benefit (Light White 6-Card Grid) */}
        {cfg.capabilities.visible && (
          <section id="benefits" className="scroll-mt-20 bg-white border-b border-slate-200">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 space-y-10">
              <div className="max-w-3xl space-y-2.5">
                {cfg.capabilities.badge && (
                  <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                    {cfg.capabilities.badge}
                  </div>
                )}
                <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
                  {cfg.capabilities.title}
                </h2>
                {cfg.capabilities.subtitle && (
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    {cfg.capabilities.subtitle}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {cfg.capabilities.items.map((item, idx) => {
                  const Icon = BENEFIT_ICONS[idx % BENEFIT_ICONS.length];
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:border-slate-300 p-6 transition-colors space-y-3"
                    >
                      <div className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                        <Icon className="w-5 h-5 text-emerald-700" />
                      </div>
                      <h3 className="text-base font-semibold text-slate-900">{item.title}</h3>
                      <p className="text-sm text-slate-600 leading-relaxed">{item.description}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* Section 3 — How We Onboard & Retain Retailers Across India (Slate 4-Pillar Band) */}
        {cfg.retailerOnboarding.visible && (
          <section
            id="retailer-onboarding"
            className="scroll-mt-20 bg-slate-50 border-b border-slate-200"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 space-y-10">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                <div className="max-w-3xl space-y-2.5">
                  {cfg.retailerOnboarding.badge && (
                    <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                      {cfg.retailerOnboarding.badge}
                    </div>
                  )}
                  <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
                    {cfg.retailerOnboarding.title}
                  </h2>
                  {cfg.retailerOnboarding.subtitle && (
                    <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                      {cfg.retailerOnboarding.subtitle}
                    </p>
                  )}
                </div>

                <div className="bg-white border border-emerald-200 rounded-xl px-5 py-3.5 shrink-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Current Retailer Plan
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-emerald-700 tabular-nums">
                    {formatINR(subConfig.monthlyPrice, true)}
                    <span className="text-xs font-sans font-medium text-slate-600">/month</span>
                  </div>
                  <div className="text-xs text-slate-600">
                    {subConfig.yearlyDiscountPercent}% yearly discount ({formatINR(yearlyPrice, true)}/yr)
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
                {cfg.retailerOnboarding.pillars.map((pillar, idx) => {
                  const Icon = ONBOARDING_ICONS[idx % ONBOARDING_ICONS.length];
                  const isPricingPillar =
                    pillar.title.toLowerCase().includes('pricing') || pillar.id === 'mron-2';
                  return (
                    <div
                      key={pillar.id}
                      className="rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="w-9 h-9 rounded-lg bg-slate-900 text-emerald-400 flex items-center justify-center shrink-0">
                            <Icon className="w-4 h-4" />
                          </div>
                          <span className="font-mono text-xs font-semibold text-slate-400">
                            0{idx + 1}
                          </span>
                        </div>
                        <h3 className="text-base font-semibold text-slate-900">{pillar.title}</h3>
                        <p className="text-sm text-slate-600 leading-relaxed">
                          {pillar.description}
                        </p>
                      </div>

                      {isPricingPillar && (
                        <div className="pt-3 border-t border-slate-100 text-xs font-medium text-emerald-800">
                          Live rate: {formatINR(subConfig.monthlyPrice, true)}/month · Save{' '}
                          {subConfig.yearlyDiscountPercent}% yearly
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* Section 4 — How Manufacturers Get Retailer Sales Data (Dark Navy Pipeline + Privacy Box) */}
        {cfg.salesDataFlow.visible && (
          <section
            id="sales-data-flow"
            className="scroll-mt-20 bg-[#0B1220] text-slate-100 border-b border-slate-800"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 space-y-12">
              <div className="max-w-3xl space-y-2.5">
                {cfg.salesDataFlow.badge && (
                  <div className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                    {cfg.salesDataFlow.badge}
                  </div>
                )}
                <h2 className="text-2xl sm:text-3xl font-bold text-white tracking-tight text-balance">
                  {cfg.salesDataFlow.title}
                </h2>
                {cfg.salesDataFlow.subtitle && (
                  <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                    {cfg.salesDataFlow.subtitle}
                  </p>
                )}
              </div>

              {/* Connected 4-Step Pipeline */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
                {cfg.salesDataFlow.steps.map((step, idx) => {
                  const Icon = FLOW_ICONS[idx % FLOW_ICONS.length];
                  const isLast = idx === cfg.salesDataFlow.steps.length - 1;
                  return (
                    <div key={step.id} className="relative flex flex-col">
                      <div className="h-full rounded-xl border border-white/10 bg-slate-900/80 p-6 flex flex-col gap-3">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-semibold text-emerald-400">
                            STEP 0{idx + 1}
                          </span>
                          <span className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-400/25 inline-flex items-center justify-center">
                            <Icon className="w-4 h-4 text-emerald-400" />
                          </span>
                        </div>
                        <h3 className="text-base font-semibold text-white">{step.title}</h3>
                        <p className="text-sm text-slate-300 leading-relaxed">{step.description}</p>
                      </div>
                      {!isLast && (
                        <div
                          aria-hidden="true"
                          className="hidden lg:flex items-center justify-center absolute -right-4 top-1/2 -translate-y-1/2 z-10 w-6 h-6 rounded-full bg-slate-800 border border-slate-700 text-emerald-400"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Privacy & Trust Guarantee Callout Box */}
              {cfg.salesDataFlow.privacyPoints.length > 0 && (
                <div className="rounded-2xl border border-emerald-400/25 bg-emerald-950/30 p-6 sm:p-8 space-y-5">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                    <h3 className="text-lg font-semibold text-white">
                      {cfg.salesDataFlow.privacyTitle || 'Privacy & Trust Guarantee'}
                    </h3>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    {cfg.salesDataFlow.privacyPoints.map((pt) => (
                      <div
                        key={pt.id}
                        className="rounded-xl border border-white/10 bg-[#0B1220]/70 p-4 space-y-1.5"
                      >
                        <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{pt.title}</span>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                          {pt.description}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Decision-Grade Architecture Highlights (Optional Light Strip) */}
        {cfg.analyticsShowcase.visible && (
          <section className="bg-white border-b border-slate-200">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16 space-y-8">
              <div className="max-w-3xl space-y-2">
                <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
                  {cfg.analyticsShowcase.title}
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  {cfg.analyticsShowcase.subtitle}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {cfg.analyticsShowcase.metrics.map((metric) => (
                  <div
                    key={metric.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-1.5"
                  >
                    <div className="text-sm font-semibold text-slate-900 font-mono">
                      {metric.title}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{metric.description}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Section 5 — Brand Onboarding Request Form (#onboard) */}
        {cfg.inquiry.visible && (
          <section id="onboard" className="scroll-mt-20 bg-slate-50 border-b border-slate-200">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 space-y-10">
              <div className="max-w-2xl space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  Brand Onboarding
                </div>
                <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
                  {cfg.inquiry.title}
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  {cfg.inquiry.subtitle}
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                {/* Form Column */}
                <div className="lg:col-span-8">
                  {submittedBrand ? (
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-8 space-y-4">
                      <div className="flex items-start gap-3">
                        <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
                        <div className="space-y-2">
                          <h3 className="text-lg font-semibold text-emerald-950">
                            Onboarding request received for {submittedBrand}
                          </h3>
                          <p className="text-sm text-emerald-900 leading-relaxed">
                            {cfg.inquiry.successMessage}
                          </p>
                          <div className="pt-2 flex flex-wrap gap-3">
                            <button
                              type="button"
                              onClick={() => !isPreview && onOpenAuth('signup')}
                              className="h-10 px-5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                            >
                              Create Manufacturer Login
                            </button>
                            <button
                              type="button"
                              onClick={() => setSubmittedBrand('')}
                              className="h-10 px-4 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-100"
                            >
                              Submit Another Request
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <form
                      onSubmit={(e) => void handleInquirySubmit(e)}
                      noValidate
                      className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-5 shadow-xs"
                    >
                      {formError && (
                        <div
                          role="alert"
                          className="px-4 py-2.5 text-xs text-rose-900 bg-rose-50 border border-rose-200 rounded-lg"
                        >
                          {formError}
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label
                            htmlFor="mfg-inq-brand"
                            className="block text-xs font-semibold text-slate-700 mb-1.5"
                          >
                            Company Name <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id="mfg-inq-brand"
                            required
                            type="text"
                            maxLength={FIELD_LIMITS.NAME_MAX}
                            value={formState.brandName}
                            onChange={(e) =>
                              setFormState((p) => ({ ...p, brandName: e.target.value }))
                            }
                            placeholder="Legal company or manufacturer name"
                            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="mfg-inq-keywords"
                            className="block text-xs font-semibold text-slate-700 mb-1.5"
                          >
                            Brands / Keywords to Track
                          </label>
                          <input
                            id="mfg-inq-keywords"
                            type="text"
                            maxLength={160}
                            value={formState.keywords}
                            onChange={(e) =>
                              setFormState((p) => ({ ...p, keywords: e.target.value }))
                            }
                            placeholder="Comma-separated brand names"
                            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="mfg-inq-contact"
                            className="block text-xs font-semibold text-slate-700 mb-1.5"
                          >
                            Contact Person <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id="mfg-inq-contact"
                            required
                            type="text"
                            maxLength={FIELD_LIMITS.OWNER_NAME_MAX}
                            value={formState.contactName}
                            onChange={(e) =>
                              setFormState((p) => ({ ...p, contactName: e.target.value }))
                            }
                            placeholder="Full name"
                            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="mfg-inq-email"
                            className="block text-xs font-semibold text-slate-700 mb-1.5"
                          >
                            Work Email <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id="mfg-inq-email"
                            required
                            type="email"
                            maxLength={254}
                            value={formState.email}
                            onChange={(e) =>
                              setFormState((p) => ({ ...p, email: e.target.value }))
                            }
                            placeholder="name@company.com"
                            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="mfg-inq-phone"
                            className="block text-xs font-semibold text-slate-700 mb-1.5"
                          >
                            Phone / WhatsApp <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id="mfg-inq-phone"
                            required
                            type="tel"
                            maxLength={FIELD_LIMITS.INQUIRY_PHONE_MAX}
                            value={formState.phone}
                            onChange={(e) =>
                              setFormState((p) => ({ ...p, phone: e.target.value }))
                            }
                            placeholder="+91 98XXXXXXXX"
                            className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="mfg-inq-cat"
                            className="block text-xs font-semibold text-slate-700 mb-1.5"
                          >
                            Primary Categories
                          </label>
                          <input
                            id="mfg-inq-cat"
                            type="text"
                            maxLength={FIELD_LIMITS.CATEGORY_MAX}
                            value={formState.category}
                            onChange={(e) =>
                              setFormState((p) => ({ ...p, category: e.target.value }))
                            }
                            placeholder="e.g. FMCG, Personal Care, Cosmetics"
                            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="mfg-inq-territories"
                          className="block text-xs font-semibold text-slate-700 mb-1.5"
                        >
                          Target States / Districts
                        </label>
                        <input
                          id="mfg-inq-territories"
                          type="text"
                          maxLength={160}
                          value={formState.targetTerritories}
                          onChange={(e) =>
                            setFormState((p) => ({ ...p, targetTerritories: e.target.value }))
                          }
                          placeholder="e.g. Maharashtra, Gujarat, Delhi NCR"
                          className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="mfg-inq-notes"
                          className="block text-xs font-semibold text-slate-700 mb-1.5"
                        >
                          Notes
                        </label>
                        <textarea
                          id="mfg-inq-notes"
                          rows={3}
                          maxLength={FIELD_LIMITS.INQUIRY_NOTES_MAX}
                          value={formState.notes}
                          onChange={(e) =>
                            setFormState((p) => ({ ...p, notes: e.target.value }))
                          }
                          placeholder="Share any SKU catalog details or preferred callback timing"
                          className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none resize-none"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-xs text-slate-500">
                          Reviewed directly by QuickBill Super Admin before workspace activation.
                        </span>
                        <button
                          type="submit"
                          disabled={submitting}
                          className="h-11 px-6 inline-flex items-center gap-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-xl transition-colors whitespace-nowrap"
                        >
                          {submitting ? 'Submitting...' : cfg.hero.primaryCta || 'Onboard Your Brand'}
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Direct Contact & Portal Access Side Card */}
                <aside className="lg:col-span-4 space-y-5">
                  <div className="rounded-2xl bg-[#0B1220] text-slate-100 p-6 space-y-4">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
                      <Building2 className="w-4 h-4" />
                      <span>Direct Brand Desk</span>
                    </div>
                    <p className="text-sm text-slate-300 leading-relaxed">
                      Reach our onboarding team directly to verify your legal entity and lock your
                      approved brand keywords.
                    </p>

                    <div className="space-y-3 border-t border-white/10 pt-4 text-sm">
                      {siteConfig.brand.supportEmail && (
                        <a
                          href={`mailto:${siteConfig.brand.supportEmail}?subject=Manufacturer%20Brand%20Onboarding`}
                          className="flex items-center gap-2.5 text-slate-200 hover:text-emerald-300 transition-colors"
                        >
                          <Mail className="w-4 h-4 text-emerald-400 shrink-0" />
                          <span className="font-mono text-xs sm:text-sm break-all">
                            {siteConfig.brand.supportEmail}
                          </span>
                        </a>
                      )}
                      {whatsappDigits && (
                        <a
                          href={`https://wa.me/${whatsappDigits}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2.5 text-slate-200 hover:text-emerald-300 transition-colors"
                        >
                          <MessageSquare className="w-4 h-4 text-emerald-400 shrink-0" />
                          <span className="font-mono text-xs sm:text-sm">
                            WhatsApp: {siteConfig.brand.supportWhatsapp}
                          </span>
                        </a>
                      )}
                    </div>

                    <div className="border-t border-white/10 pt-4 space-y-2.5">
                      <div className="text-xs text-slate-400">Already verified by Admin?</div>
                      <button
                        type="button"
                        onClick={() => !isPreview && onOpenAuth('signin')}
                        className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors"
                      >
                        Manufacturer Portal Login
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </aside>
              </div>
            </div>
          </section>
        )}

        {/* FAQs */}
        {cfg.faqs.visible && cfg.faqs.items.length > 0 && (
          <section className="bg-white border-b border-slate-200">
            <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16 space-y-6">
              <h2 className="text-2xl font-bold text-slate-900 text-center">{cfg.faqs.title}</h2>
              <div className="space-y-3">
                {cfg.faqs.items.map((faq) => {
                  const open = openFaqId === faq.id;
                  return (
                    <div
                      key={faq.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setOpenFaqId(open ? null : faq.id)}
                        className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left"
                      >
                        <span className="text-sm font-semibold text-slate-900">{faq.question}</span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                            open ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {open && (
                        <div className="px-5 pb-4 text-sm text-slate-600 leading-relaxed border-t border-slate-200/70 pt-3 bg-white">
                          {faq.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* Public Universal AI Assistant (Embedded + Floating Bubble) */}
        <PublicLandingAiChat
          variant="manufacturer"
          isPreview={isPreview}
          externalPrompt={aiPromptRequest}
          onConsumeExternalPrompt={() => setAiPromptRequest(null)}
          handlers={{
            onRetailerSignup: () => onOpenRetailerAuth?.('signup'),
            onManufacturerOnboard: () => scrollToSection('onboard'),
            onManufacturerLanding: () => scrollToSection('platform-glimpse'),
            onPartnerProgram: () => onOpenPartnerAuth?.('signup'),
          }}
        />
      </main>

      {/* Section 6 — Dark Slate Manufacturer Footer */}
      <footer className="bg-[#0F172A] text-slate-300 border-t border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <div className="text-sm font-bold text-white">
              {siteConfig.brand.appName || 'QuickBill'}{' '}
              <span className="font-normal text-slate-400">· Brand Intelligence</span>
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {siteConfig.brand.footerText ||
                'Privacy-safe retail sell-out analytics & global catalog sync'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium">
            <button
              type="button"
              onClick={() => !isPreview && onOpenAuth('signin')}
              className="text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap"
            >
              Manufacturer Portal Login
            </button>
            {onOpenPartnerAuth && (
              <button
                type="button"
                onClick={() => !isPreview && onOpenPartnerAuth('signin')}
                className="text-slate-300 hover:text-white transition-colors whitespace-nowrap"
              >
                Partner / Reseller Login
              </button>
            )}
            {onOpenRetailerAuth && (
              <button
                type="button"
                onClick={() => !isPreview && onOpenRetailerAuth('signin')}
                className="text-slate-300 hover:text-white transition-colors whitespace-nowrap"
              >
                Retailer Login
              </button>
            )}
            <button
              type="button"
              onClick={onBackHome}
              className="text-slate-300 hover:text-white transition-colors whitespace-nowrap"
            >
              Back to Main Home
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
