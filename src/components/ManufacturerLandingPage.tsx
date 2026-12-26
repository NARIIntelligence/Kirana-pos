import React, { useState } from 'react';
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
  MapPin,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import { useLandingConfig } from '../hooks/useLandingConfig';
import { useManufacturerCmsConfig } from '../hooks/useManufacturerCmsConfig';
import { submitManufacturerInquiry } from '../lib/firestoreOps';
import { parseReadableFirestoreError } from '../lib/firestoreErrors';
import { FIELD_LIMITS, ManufacturerCmsConfig } from '../types/models';

interface ManufacturerLandingPageProps {
  onBackHome: () => void;
  onOpenAuth: (mode: 'signin' | 'signup') => void;
  previewConfig?: ManufacturerCmsConfig;
  isPreview?: boolean;
}

const CAPABILITY_ICONS = [MapPin, BarChart3, Layers, Database, Tag, Sparkles];

export function ManufacturerLandingPage({
  onBackHome,
  onOpenAuth,
  previewConfig,
  isPreview = false,
}: ManufacturerLandingPageProps) {
  const { config: siteConfig } = useLandingConfig();
  const { config: liveConfig } = useManufacturerCmsConfig();
  const cfg = previewConfig ?? liveConfig;

  const [openFaqId, setOpenFaqId] = useState<string | null>(cfg.faqs.items[0]?.id ?? null);
  const [formState, setFormState] = useState({
    brandName: '',
    contactName: '',
    phone: '',
    email: '',
    category: '',
    skuCount: '',
    notes: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState('');

  const scrollToInquiry = () => {
    const el = document.getElementById('manufacturer-inquiry-section');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleInquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPreview) {
      setSubmitted(true);
      return;
    }
    setFormError('');
    setSubmitting(true);
    try {
      await submitManufacturerInquiry(formState);
      setSubmitted(true);
      setFormState({
        brandName: '',
        contactName: '',
        phone: '',
        email: '',
        category: '',
        skuCount: '',
        notes: '',
      });
    } catch (err) {
      setFormError(parseReadableFirestoreError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1220] text-slate-100 flex flex-col">
      {/* Sticky Dark Executive Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B1220]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 overflow-hidden">
            <button
              type="button"
              onClick={onBackHome}
              aria-label="Back to Home"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors shrink-0 p-1 -ml-1"
            >
              <ArrowLeft className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">Back to Home</span>
            </button>
            <span className="hidden sm:block h-5 w-px bg-white/15 shrink-0" />
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="hidden sm:block truncate">
                <span className="text-sm font-semibold text-white tracking-tight">
                  {siteConfig.brand.appName || 'QuickBill'}
                </span>
                <span className="hidden md:inline text-xs text-slate-400 ml-1.5">
                  for Brands &amp; Manufacturers
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenAuth('signin')}
              className="h-9 px-3 sm:px-3.5 text-xs font-semibold text-slate-200 hover:text-white border border-white/15 hover:border-white/30 rounded-lg transition-colors whitespace-nowrap"
            >
              <span className="sm:hidden">Sign In</span>
              <span className="hidden sm:inline">{cfg.hero.secondaryCta}</span>
            </button>
            <button
              type="button"
              onClick={scrollToInquiry}
              className="h-9 px-3 sm:px-4 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap"
            >
              <span className="sm:hidden">Request Access</span>
              <span className="hidden sm:inline">{cfg.hero.primaryCta}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden border-b border-white/10">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(16,185,129,0.16),transparent_48%),radial-gradient(circle_at_bottom_left,rgba(6,182,212,0.12),transparent_45%)] pointer-events-none" />
          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              {cfg.hero.badge && (
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-400/25 text-xs font-medium text-emerald-300">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>{cfg.hero.badge}</span>
                </div>
              )}

              <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-white leading-[1.12]">
                {cfg.hero.headline}
              </h1>

              <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
                {cfg.hero.subheadline}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={scrollToInquiry}
                  className="h-11 px-6 inline-flex items-center gap-2 text-sm font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-xl transition-colors"
                >
                  {cfg.hero.primaryCta}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('signup')}
                  className="h-11 px-6 inline-flex items-center gap-2 text-sm font-semibold text-white bg-white/5 hover:bg-white/10 border border-white/15 rounded-xl transition-colors"
                >
                  Create Manufacturer Account
                </button>
              </div>

              {cfg.hero.trustNote && (
                <p className="text-xs text-slate-400 pt-1">{cfg.hero.trustNote}</p>
              )}
            </div>

            {/* Interactive Architecture Preview Card (No Fake Revenue/Logos) */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-white/10 bg-slate-900/90 p-5 sm:p-6 shadow-2xl space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider font-semibold text-cyan-400">
                      Privacy-Scoped Data Pipeline
                    </div>
                    <div className="text-sm font-semibold text-white mt-0.5">
                      Zero-Competitor-Exposure Workspace
                    </div>
                  </div>
                  <Lock className="w-5 h-5 text-emerald-400 shrink-0" />
                </div>

                <div className="space-y-3">
                  {[
                    {
                      step: '01',
                      label: 'POS Barcode Telemetry',
                      detail: 'Live SKU units, MRP vs selling price, state/city/pincode metadata.',
                      accent: 'text-cyan-300 border-cyan-500/30 bg-cyan-500/10',
                    },
                    {
                      step: '02',
                      label: 'Approved Keyword Firewall',
                      detail: 'Word-boundary scoping + negative exclusions enforced server-side.',
                      accent: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10',
                    },
                    {
                      step: '03',
                      label: 'k-Anonymity Benchmark Gate',
                      detail: 'Category share unlocked only at >= 3 companies & >= 3 stores.',
                      accent: 'text-indigo-300 border-indigo-500/30 bg-indigo-500/10',
                    },
                    {
                      step: '04',
                      label: 'Grounded AI Market Analyst',
                      detail: 'Structured tool-called insights with audited date windows & sources.',
                      accent: 'text-amber-300 border-amber-500/30 bg-amber-500/10',
                    },
                  ].map((node) => (
                    <div
                      key={node.step}
                      className="flex items-start gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/10"
                    >
                      <span
                        className={`px-2 py-0.5 text-[11px] font-mono font-semibold border rounded-md shrink-0 ${node.accent}`}
                      >
                        {node.step}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white">{node.label}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                          {node.detail}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities Bento Grid */}
        {cfg.capabilities.visible && (
          <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 space-y-10">
            <div className="max-w-3xl space-y-2.5">
              {cfg.capabilities.badge && (
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                  {cfg.capabilities.badge}
                </div>
              )}
              <h2 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                {cfg.capabilities.title}
              </h2>
              <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
                {cfg.capabilities.subtitle}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {cfg.capabilities.items.map((item, idx) => {
                const Icon = CAPABILITY_ICONS[idx % CAPABILITY_ICONS.length];
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-white/10 bg-slate-900/60 hover:bg-slate-900 p-6 transition-colors space-y-3"
                  >
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-400/20 flex items-center justify-center">
                      <Icon className="w-5 h-5 text-emerald-400" />
                    </div>
                    <h3 className="text-base font-semibold text-white">{item.title}</h3>
                    <p className="text-sm text-slate-400 leading-relaxed">{item.description}</p>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Two-Tier Privacy Firewall Section */}
        {cfg.privacyFirewall.visible && (
          <section className="border-y border-white/10 bg-slate-950/60">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 space-y-10">
              <div className="max-w-3xl space-y-2.5">
                {cfg.privacyFirewall.badge && (
                  <div className="text-xs font-semibold uppercase tracking-wider text-cyan-400">
                    {cfg.privacyFirewall.badge}
                  </div>
                )}
                <h2 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                  {cfg.privacyFirewall.title}
                </h2>
                <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
                  {cfg.privacyFirewall.subtitle}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {cfg.privacyFirewall.pillars.map((pillar, idx) => (
                  <div
                    key={pillar.id}
                    className="rounded-2xl border border-cyan-500/20 bg-gradient-to-b from-cyan-500/[0.06] to-transparent p-6 space-y-2.5"
                  >
                    <span className="font-mono text-xs font-semibold text-cyan-300">
                      FIREWALL 0{idx + 1}
                    </span>
                    <h3 className="text-base font-semibold text-white">{pillar.title}</h3>
                    <p className="text-sm text-slate-300 leading-relaxed">{pillar.description}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* Decision-Grade Highlights + How It Works */}
        {cfg.analyticsShowcase.visible && (
          <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 space-y-10">
            <div className="max-w-3xl space-y-2">
              <h2 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                {cfg.analyticsShowcase.title}
              </h2>
              <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
                {cfg.analyticsShowcase.subtitle}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {cfg.analyticsShowcase.metrics.map((metric) => (
                <div
                  key={metric.id}
                  className="rounded-xl border border-white/10 bg-white/[0.03] p-5 space-y-1.5"
                >
                  <div className="text-sm font-semibold text-emerald-300 font-mono">
                    {metric.title}
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{metric.description}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {cfg.howItWorks.visible && (
          <section className="border-t border-white/10 bg-slate-900/40">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 space-y-10">
              <div className="max-w-3xl space-y-2">
                <h2 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                  {cfg.howItWorks.title}
                </h2>
                <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
                  {cfg.howItWorks.subtitle}
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {cfg.howItWorks.steps.map((step, idx) => (
                  <div
                    key={step.id}
                    className="rounded-2xl border border-white/10 bg-[#0B1220] p-6 space-y-3"
                  >
                    <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 font-mono text-sm font-semibold flex items-center justify-center">
                      {idx + 1}
                    </div>
                    <h3 className="text-base font-semibold text-white">{step.title}</h3>
                    <p className="text-sm text-slate-400 leading-relaxed">{step.description}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* B2B Inquiry Form */}
        {cfg.inquiry.visible && (
          <section
            id="manufacturer-inquiry-section"
            className="border-t border-white/10 bg-[#0B1220] scroll-mt-20"
          >
            <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-20 space-y-8">
              <div className="text-center max-w-2xl mx-auto space-y-2.5">
                <h2 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                  {cfg.inquiry.title}
                </h2>
                <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
                  {cfg.inquiry.subtitle}
                </p>
              </div>

              {submitted ? (
                <div className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-8 text-center space-y-3">
                  <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
                  <h3 className="text-lg font-semibold text-white">Onboarding Request Received</h3>
                  <p className="text-sm text-emerald-100/90 max-w-xl mx-auto">
                    {cfg.inquiry.successMessage}
                  </p>
                  <div className="pt-2 flex flex-wrap justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenAuth('signup')}
                      className="h-10 px-5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg"
                    >
                      Create Manufacturer Login
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubmitted(false)}
                      className="h-10 px-4 text-xs font-semibold text-slate-200 border border-white/15 rounded-lg hover:bg-white/5"
                    >
                      Submit Another Inquiry
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={(e) => void handleInquirySubmit(e)}
                  className="rounded-2xl border border-white/10 bg-slate-900/80 p-6 sm:p-8 space-y-5"
                >
                  {formError && (
                    <div
                      role="alert"
                      className="px-4 py-2.5 text-xs text-rose-200 bg-rose-500/15 border border-rose-400/30 rounded-lg"
                    >
                      {formError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="mfg-inq-brand" className="block text-xs font-medium text-slate-300 mb-1.5">
                        Company / Brand Name <span className="text-emerald-400">*</span>
                      </label>
                      <input
                        id="mfg-inq-brand"
                        required
                        type="text"
                        maxLength={FIELD_LIMITS.NAME_MAX}
                        value={formState.brandName}
                        onChange={(e) => setFormState((p) => ({ ...p, brandName: e.target.value }))}
                        placeholder="e.g. Example Consumer Pvt. Ltd."
                        className="w-full h-10 px-3 text-sm bg-[#0B1220] border border-white/15 rounded-lg text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="mfg-inq-contact" className="block text-xs font-medium text-slate-300 mb-1.5">
                        Contact Person <span className="text-emerald-400">*</span>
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
                        className="w-full h-10 px-3 text-sm bg-[#0B1220] border border-white/15 rounded-lg text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="mfg-inq-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                        Work Email <span className="text-emerald-400">*</span>
                      </label>
                      <input
                        id="mfg-inq-email"
                        required
                        type="email"
                        maxLength={254}
                        value={formState.email}
                        onChange={(e) => setFormState((p) => ({ ...p, email: e.target.value }))}
                        placeholder="brand.team@company.com"
                        className="w-full h-10 px-3 text-sm bg-[#0B1220] border border-white/15 rounded-lg text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="mfg-inq-phone" className="block text-xs font-medium text-slate-300 mb-1.5">
                        Phone / WhatsApp <span className="text-emerald-400">*</span>
                      </label>
                      <input
                        id="mfg-inq-phone"
                        required
                        type="tel"
                        maxLength={FIELD_LIMITS.INQUIRY_PHONE_MAX}
                        value={formState.phone}
                        onChange={(e) => setFormState((p) => ({ ...p, phone: e.target.value }))}
                        placeholder="+91 98XXXXXXXX"
                        className="w-full h-10 px-3 text-sm font-mono bg-[#0B1220] border border-white/15 rounded-lg text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="mfg-inq-cat" className="block text-xs font-medium text-slate-300 mb-1.5">
                        Primary Category
                      </label>
                      <input
                        id="mfg-inq-cat"
                        type="text"
                        maxLength={FIELD_LIMITS.CATEGORY_MAX}
                        value={formState.category}
                        onChange={(e) => setFormState((p) => ({ ...p, category: e.target.value }))}
                        placeholder="e.g. Personal Care, Packaged Foods"
                        className="w-full h-10 px-3 text-sm bg-[#0B1220] border border-white/15 rounded-lg text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="mfg-inq-skus" className="block text-xs font-medium text-slate-300 mb-1.5">
                        Approximate SKU Count
                      </label>
                      <input
                        id="mfg-inq-skus"
                        type="text"
                        maxLength={FIELD_LIMITS.SKU_COUNT_MAX}
                        value={formState.skuCount}
                        onChange={(e) => setFormState((p) => ({ ...p, skuCount: e.target.value }))}
                        placeholder="e.g. 50 - 200 SKUs"
                        className="w-full h-10 px-3 text-sm bg-[#0B1220] border border-white/15 rounded-lg text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="mfg-inq-notes" className="block text-xs font-medium text-slate-300 mb-1.5">
                      Brands / Keywords / Territory Priorities
                    </label>
                    <textarea
                      id="mfg-inq-notes"
                      rows={3}
                      maxLength={FIELD_LIMITS.INQUIRY_NOTES_MAX}
                      value={formState.notes}
                      onChange={(e) => setFormState((p) => ({ ...p, notes: e.target.value }))}
                      placeholder="List sub-brands or states you want scoped in your analytics workspace..."
                      className="w-full px-3 py-2.5 text-sm bg-[#0B1220] border border-white/15 rounded-lg text-white placeholder:text-slate-500 focus:border-emerald-400 outline-none resize-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <span className="text-xs text-slate-400">
                      Requests go directly to QuickBill Super Admin for verification.
                    </span>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="h-11 px-6 inline-flex items-center gap-2 text-sm font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 disabled:bg-emerald-600 rounded-xl transition-colors"
                    >
                      {submitting ? 'Submitting...' : cfg.hero.primaryCta}
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>
        )}

        {/* FAQs */}
        {cfg.faqs.visible && cfg.faqs.items.length > 0 && (
          <section className="border-t border-white/10 bg-slate-950/50">
            <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16 space-y-6">
              <h2 className="text-2xl font-semibold text-white text-center">{cfg.faqs.title}</h2>
              <div className="space-y-3">
                {cfg.faqs.items.map((faq) => {
                  const open = openFaqId === faq.id;
                  return (
                    <div
                      key={faq.id}
                      className="rounded-xl border border-white/10 bg-slate-900/70 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setOpenFaqId(open ? null : faq.id)}
                        className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left"
                      >
                        <span className="text-sm font-semibold text-white">{faq.question}</span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                            open ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {open && (
                        <div className="px-5 pb-4 text-sm text-slate-300 leading-relaxed border-t border-white/5 pt-3">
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

        {/* Bottom CTA Banner */}
        <section className="border-t border-white/10 bg-gradient-to-r from-emerald-950/60 via-[#0B1220] to-cyan-950/50">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 text-center space-y-4">
            <h2 className="text-2xl sm:text-3xl font-semibold text-white">
              {cfg.ctaBanner.headline}
            </h2>
            <p className="text-sm sm:text-base text-slate-300 max-w-2xl mx-auto">
              {cfg.ctaBanner.subtext}
            </p>
            <div className="pt-2 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={scrollToInquiry}
                className="h-11 px-6 inline-flex items-center gap-2 text-sm font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-xl"
              >
                {cfg.ctaBanner.buttonLabel}
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('signin')}
                className="h-11 px-6 text-sm font-semibold text-white border border-white/20 hover:bg-white/5 rounded-xl"
              >
                Manufacturer Sign In
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 bg-[#080D18] py-6 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
          <span>{siteConfig.brand.footerText || 'QuickBill Global Retail POS & Brand Intelligence'}</span>
          <span>{siteConfig.brand.supportEmail}</span>
        </div>
      </footer>
    </div>
  );
}
