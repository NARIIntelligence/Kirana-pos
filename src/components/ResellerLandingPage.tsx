import {
  ArrowLeft,
  ArrowRight,
  Calculator,
  ChevronDown,
  IndianRupee,
  Share2,
  ShieldCheck,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useResellerCmsConfig } from '../hooks/useResellerCmsConfig';
import { useSubscriptionConfig } from '../hooks/useSubscriptionConfig';
import type { ResellerCmsConfig, SubscriptionConfig, SubscriptionPlan } from '../types/models';
import { formatINR } from '../utils/format';
import {
  computeCommissionAmount,
  computeEarningsEstimate,
  computeYearlyPrice,
  getYouTubeEmbedUrl,
} from '../utils/subscription';
import { YouTubeEmbedCard } from './YouTubeEmbedCard';

interface ResellerLandingPageProps {
  onOpenResellerAuth: (mode: 'signin' | 'signup') => void;
  onBackToRetailer: () => void;
  onOpenRetailerAuth?: (mode: 'signin' | 'signup') => void;
  onOpenManufacturerPortal?: (mode: 'signin' | 'signup') => void;
  previewConfig?: ResellerCmsConfig;
  previewSubConfig?: SubscriptionConfig;
  isPreview?: boolean;
}

const BENEFIT_ICONS = [Wallet, Share2, TrendingUp, ShieldCheck];

export function ResellerLandingPage({
  onOpenResellerAuth,
  onBackToRetailer,
  onOpenRetailerAuth,
  onOpenManufacturerPortal,
  previewConfig,
  previewSubConfig,
  isPreview = false,
}: ResellerLandingPageProps) {
  const { config: liveCms } = useResellerCmsConfig();
  const { config: liveSub } = useSubscriptionConfig();

  const cms = previewConfig ?? liveCms;
  const sub = previewSubConfig ?? liveSub;

  const presets = cms.calculator.teamPresets;
  const [selectedPresetId, setSelectedPresetId] = useState<string>(presets[0]?.id ?? 'solo');
  const [planType, setPlanType] = useState<SubscriptionPlan>('monthly');
  const [sliderValue, setSliderValue] = useState<number>(presets[0]?.defaultValue ?? 10);
  const [openFaqId, setOpenFaqId] = useState<string | null>(cms.faqs.items[0]?.id ?? null);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) ?? presets[0],
    [presets, selectedPresetId],
  );

  useEffect(() => {
    if (!activePreset) return;
    setSliderValue((prev) =>
      prev < activePreset.min || prev > activePreset.max ? activePreset.defaultValue : prev,
    );
  }, [activePreset]);

  const handleSelectPreset = (id: string) => {
    setSelectedPresetId(id);
    const next = presets.find((p) => p.id === id);
    if (next) setSliderValue(next.defaultValue);
  };

  const yearlyPrice = computeYearlyPrice(sub.monthlyPrice, sub.yearlyDiscountPercent);
  const monthlyCommission = computeCommissionAmount(sub.monthlyPrice, sub.resellerCommissionPercent);
  const monthlyRenewalCommission = computeCommissionAmount(
    sub.monthlyPrice,
    sub.resellerRenewalCommissionPercent,
  );
  const yearlyCommission = computeCommissionAmount(yearlyPrice, sub.resellerCommissionPercent);
  const yearlyRenewalCommission = computeCommissionAmount(
    yearlyPrice,
    sub.resellerRenewalCommissionPercent,
  );

  const estimate = useMemo(
    () => computeEarningsEstimate(sliderValue, planType, sub),
    [sliderValue, planType, sub],
  );

  const hasVideo = Boolean(getYouTubeEmbedUrl(sub.resellerTrainingVideoUrl));
  const action = (mode: 'signin' | 'signup') => {
    if (!isPreview) onOpenResellerAuth(mode);
  };

  return (
    <div className={`min-h-screen bg-slate-50 text-slate-900 ${isPreview ? 'rounded-xl border border-slate-200 overflow-hidden' : ''}`}>
      {/* Sticky Header */}
      <header className={`${isPreview ? '' : 'sticky top-0 z-30'} border-b border-slate-200 bg-white/95 backdrop-blur`}>
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => !isPreview && onBackToRetailer()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Main Home
            </button>
            <div className="hidden items-center gap-2 sm:flex">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-sm font-bold text-white">
                QP
              </div>
              <span className="text-sm font-bold text-slate-900">QuickBill Partner Program</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => action('signin')}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:px-4 sm:py-2 sm:text-sm"
            >
              {cms.hero.secondaryCta || 'Reseller Login'}
            </button>
            <button
              type="button"
              onClick={() => action('signup')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 sm:px-4 sm:py-2 sm:text-sm"
            >
              {cms.hero.primaryCta || 'Join as Reseller Partner'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-slate-200 bg-gradient-to-br from-emerald-950 via-slate-900 to-indigo-950 text-white">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-200">
              <IndianRupee className="h-3.5 w-3.5" />
              {cms.hero.badge} · {sub.resellerCommissionPercent}% on first sale · {sub.resellerRenewalCommissionPercent}% ongoing on every renewal
            </div>
            <h1 className="mt-5 text-3xl font-extrabold tracking-tight sm:text-5xl">
              {cms.hero.headline}
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-200 sm:text-lg">
              {cms.hero.subheadline}
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => action('signup')}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-sm font-bold text-slate-950 shadow-lg transition hover:bg-emerald-400"
              >
                {cms.hero.primaryCta || 'Join as Reseller Partner'}
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => action('signin')}
                className="rounded-xl border border-white/25 bg-white/10 px-6 py-3 text-sm font-semibold text-white backdrop-blur transition hover:bg-white/20"
              >
                {cms.hero.secondaryCta || 'Reseller Login'}
              </button>
            </div>
          </div>

          {/* Transparent live 2-tier commission snapshot strip */}
          <div className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-white/15 bg-white/5 p-4 backdrop-blur">
              <div className="text-xs font-medium text-emerald-200">2-Tier Commission Rate</div>
              <div className="mt-1 text-2xl font-extrabold">
                {sub.resellerCommissionPercent}%{' '}
                <span className="text-sm font-semibold text-emerald-200">first</span> ·{' '}
                {sub.resellerRenewalCommissionPercent}%{' '}
                <span className="text-sm font-semibold text-emerald-200">renewal</span>
              </div>
              <div className="mt-0.5 text-xs text-slate-300">
                {sub.resellerCommissionPercent}% on first sale · {sub.resellerRenewalCommissionPercent}% ongoing on every renewal (net ex-GST)
              </div>
            </div>
            <div className="rounded-xl border border-white/15 bg-white/5 p-4 backdrop-blur">
              <div className="text-xs font-medium text-emerald-200">Per Monthly Retailer</div>
              <div className="mt-1 text-2xl font-extrabold">
                {formatINR(monthlyCommission)}{' '}
                <span className="text-xs font-semibold text-emerald-200">first</span> ·{' '}
                {formatINR(monthlyRenewalCommission)}
                <span className="text-xs font-semibold text-emerald-200">/mo</span>
              </div>
              <div className="mt-0.5 text-xs text-slate-300">
                On {formatINR(sub.monthlyPrice, true)}/mo + GST net software plan
              </div>
            </div>
            <div className="rounded-xl border border-white/15 bg-white/5 p-4 backdrop-blur">
              <div className="text-xs font-medium text-emerald-200">Per Yearly Retailer</div>
              <div className="mt-1 text-2xl font-extrabold">
                {formatINR(yearlyCommission)}{' '}
                <span className="text-xs font-semibold text-emerald-200">first</span> ·{' '}
                {formatINR(yearlyRenewalCommission)}
                <span className="text-xs font-semibold text-emerald-200">/yr</span>
              </div>
              <div className="mt-0.5 text-xs text-slate-300">
                On {formatINR(yearlyPrice, true)}/yr + GST ({sub.yearlyDiscountPercent}% off)
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Earnings Calculator */}
      <section id="earnings-calculator" className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
          <div className="flex flex-col justify-between gap-4 border-b border-slate-100 pb-6 md:flex-row md:items-end">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-700">
                <Calculator className="h-4 w-4" />
                Live Earnings Calculator
              </div>
              <h2 className="mt-2 text-2xl font-extrabold text-slate-900 sm:text-3xl">
                {cms.calculator.heading}
              </h2>
              <p className="mt-1.5 max-w-2xl text-sm text-slate-600">
                {cms.calculator.subtext}
              </p>
            </div>
            {/* Plan Toggle */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setPlanType('monthly')}
                className={`rounded-lg px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
                  planType === 'monthly'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Monthly ({formatINR(sub.monthlyPrice, true)}/mo)
              </button>
              <button
                type="button"
                onClick={() => setPlanType('yearly')}
                className={`rounded-lg px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
                  planType === 'yearly'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Yearly ({formatINR(yearlyPrice, true)}/yr · {sub.yearlyDiscountPercent}% off)
              </button>
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Controls */}
            <div className="flex flex-col justify-center space-y-6 lg:col-span-7">
              <div>
                <div className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
                  <Users className="h-3.5 w-3.5" />
                  Select Team Size
                </div>
                <div className="flex flex-wrap gap-2">
                  {presets.map((preset) => {
                    const active = activePreset?.id === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPreset(preset.id)}
                        className={`rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                          active
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-800 shadow-sm'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {activePreset && (
                <div>
                  <div className="mb-2 flex items-end justify-between">
                    <label
                      htmlFor="retailer-count-slider"
                      className="text-sm font-semibold text-slate-800"
                    >
                      {cms.calculator.sliderLabel}
                    </label>
                    <span className="rounded-lg bg-slate-900 px-3 py-1 text-base font-extrabold text-white">
                      {sliderValue} shops
                    </span>
                  </div>
                  <input
                    id="retailer-count-slider"
                    type="range"
                    min={activePreset.min}
                    max={activePreset.max}
                    step={1}
                    value={sliderValue}
                    onChange={(e) => setSliderValue(Number(e.target.value))}
                    className="h-2.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-200 accent-emerald-600"
                  />
                  <div className="mt-1.5 flex justify-between text-xs font-medium text-slate-500">
                    <span>{activePreset.min} shops/mo</span>
                    <span>{activePreset.max} shops/mo</span>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1.5">
                <div className="font-semibold text-slate-800">Transparent Live 2-Tier Formula (Net Ex-GST Software)</div>
                <div className="font-mono text-sm text-slate-900">
                  <span className="font-sans text-xs font-semibold text-emerald-800">First sale ({estimate.commissionPercent}%):</span>{' '}
                  {estimate.retailersPerMonth} × {formatINR(estimate.commissionPerRetailer)} ={' '}
                  <strong className="text-emerald-700">{formatINR(estimate.monthlyEarnings)}</strong>
                </div>
                <div className="font-mono text-sm text-slate-900">
                  <span className="font-sans text-xs font-semibold text-indigo-800">Ongoing renewal ({estimate.renewalCommissionPercent}%):</span>{' '}
                  {estimate.retailersPerMonth} × {formatINR(estimate.renewalCommissionPerRetailer)} ={' '}
                  <strong className="text-indigo-700">{formatINR(estimate.renewalMonthlyEarnings)}</strong>
                  <span className="font-sans text-xs text-slate-500">
                    {' '}({formatINR(estimate.retailFee, true)}{planType === 'yearly' ? '/yr' : '/mo'} net ex-GST)
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  {estimate.commissionPercent}% on first sale · {estimate.renewalCommissionPercent}% ongoing on every renewal. Calculated strictly on net ex-GST software subscription revenue (never on GST or hardware kit prices).
                </p>
              </div>
            </div>

            {/* Live Output Card */}
            <div className="lg:col-span-5">
              <div className="flex h-full flex-col justify-between rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 p-6 text-white shadow-lg sm:p-8">
                <div>
                  <div className="text-xs font-bold uppercase tracking-widest text-emerald-100">
                    First-sale earnings ({estimate.commissionPercent}%)
                  </div>
                  <div className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">
                    Up to {formatINR(estimate.monthlyEarnings, true)}
                  </div>
                  <div className="mt-1 text-sm font-medium text-emerald-100">
                    per month ({formatINR(estimate.annualEarnings, true)}/yr pace)
                  </div>

                  <div className="mt-6 rounded-xl bg-white/15 p-4 backdrop-blur">
                    <div className="text-xs font-medium text-emerald-100">
                      Ongoing renewal earnings ({estimate.renewalCommissionPercent}% every renewal)
                    </div>
                    <div className="mt-1 text-2xl font-extrabold">
                      {formatINR(estimate.renewalMonthlyEarnings, true)} / renewal cycle
                    </div>
                    <div className="mt-0.5 text-xs text-emerald-100/90">
                      {formatINR(estimate.renewalAnnualEarnings, true)} per year on renewing cohorts
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => action('signup')}
                  className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-emerald-800 shadow transition hover:bg-emerald-50"
                >
                  Start Earning as Partner
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Benefits Grid */}
      {cms.benefits.visible && cms.benefits.items.length > 0 && (
        <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <div className="text-center">
            <h2 className="text-2xl font-extrabold text-slate-900 sm:text-3xl">
              {cms.benefits.title}
            </h2>
            {cms.benefits.subtitle && (
              <p className="mx-auto mt-2 max-w-2xl text-sm text-slate-600 sm:text-base">
                {cms.benefits.subtitle}
              </p>
            )}
          </div>
          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {cms.benefits.items.map((item, idx) => {
              const Icon = BENEFIT_ICONS[idx % BENEFIT_ICONS.length];
              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 text-base font-bold text-slate-900">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.description}</p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* How Payouts Work */}
      {cms.howItWorks.visible && cms.howItWorks.steps.length > 0 && (
        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
            <h2 className="text-center text-2xl font-extrabold text-slate-900 sm:text-3xl">
              {cms.howItWorks.title}
            </h2>
            <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
              {cms.howItWorks.steps.map((step, idx) => (
                <div
                  key={step.id}
                  className="relative rounded-2xl border border-slate-200 bg-slate-50 p-5"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white">
                    {idx + 1}
                  </div>
                  <h3 className="mt-4 text-base font-bold text-slate-900">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{step.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Partner Training Video */}
      {cms.training.visible && hasVideo && (
        <section className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
          <YouTubeEmbedCard
            url={sub.resellerTrainingVideoUrl}
            title={cms.training.title}
            description={cms.training.description}
          />
        </section>
      )}

      {/* FAQ Accordion */}
      {cms.faqs.visible && cms.faqs.items.length > 0 && (
        <section className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
          <h2 className="text-center text-2xl font-extrabold text-slate-900 sm:text-3xl">
            {cms.faqs.title}
          </h2>
          <div className="mt-6 space-y-3">
            {cms.faqs.items.map((faq) => {
              const isOpen = openFaqId === faq.id;
              return (
                <div
                  key={faq.id}
                  className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
                  >
                    <span className="text-sm font-bold text-slate-900 sm:text-base">
                      {faq.question}
                    </span>
                    <ChevronDown
                      className={`h-5 w-5 shrink-0 text-slate-400 transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="border-t border-slate-100 px-5 py-4 text-sm leading-relaxed text-slate-600">
                      {faq.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Bottom CTA Banner */}
      <section className="mx-auto max-w-6xl px-4 pb-16 pt-4 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-slate-900 p-8 text-white sm:flex-row sm:items-center sm:p-10">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-extrabold sm:text-3xl">{cms.ctaBanner.headline}</h2>
            <p className="mt-2 text-sm text-slate-300 sm:text-base">{cms.ctaBanner.subtext}</p>
          </div>
          <button
            type="button"
            onClick={() => action('signup')}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-400"
          >
            {cms.ctaBanner.buttonLabel || 'Join as Reseller Partner'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </section>

      {/* Dark Slate Cross-Portal Footer */}
      <footer className="bg-[#0F172A] text-slate-300 border-t border-slate-800">
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <div className="text-sm font-bold text-white">
              QuickBill <span className="font-normal text-slate-400">· Partner Program</span>
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {sub.resellerCommissionPercent}% on first sale · {sub.resellerRenewalCommissionPercent}% ongoing on every renewal on net ex-GST software subscriptions.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium">
            {onOpenRetailerAuth && (
              <button
                type="button"
                onClick={() => !isPreview && onOpenRetailerAuth('signin')}
                className="text-slate-300 hover:text-white transition-colors whitespace-nowrap"
              >
                Retailer Login
              </button>
            )}
            {onOpenManufacturerPortal && (
              <button
                type="button"
                onClick={() => !isPreview && onOpenManufacturerPortal('signin')}
                className="text-slate-300 hover:text-white transition-colors whitespace-nowrap"
              >
                Manufacturer Login
              </button>
            )}
            <button
              type="button"
              onClick={() => action('signin')}
              className="text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap"
            >
              Partner Login
            </button>
            <button
              type="button"
              onClick={() => !isPreview && onBackToRetailer()}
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
