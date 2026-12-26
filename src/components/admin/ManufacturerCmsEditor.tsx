import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useManufacturerCmsConfig } from '../../hooks/useManufacturerCmsConfig';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import { resetManufacturerCmsConfig, saveManufacturerCmsConfig } from '../../lib/firestoreOps';
import {
  LANDING_LIMITS,
  LandingCmsCardItem,
  MANUFACTURER_CMS_LIMITS,
  ManufacturerCmsConfig,
  ResellerFaqItem,
} from '../../types/models';
import { formatDateTime } from '../../utils/format';
import {
  DEFAULT_MANUFACTURER_CMS_CONFIG,
  stripManufacturerCmsForCompare,
  validateManufacturerCmsConfig,
} from '../../utils/manufacturerCmsDefaults';
import { ManufacturerLandingPage } from '../ManufacturerLandingPage';

type SectionId =
  | 'hero'
  | 'capabilities'
  | 'retailerOnboarding'
  | 'salesDataFlow'
  | 'privacyFirewall'
  | 'analyticsShowcase'
  | 'howItWorks'
  | 'inquiry'
  | 'faqs'
  | 'ctaBanner';

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'hero', label: 'Hero Section' },
  { id: 'capabilities', label: 'Benefits Grid' },
  { id: 'retailerOnboarding', label: 'Retailer Onboarding' },
  { id: 'salesDataFlow', label: 'Sales Data Flow' },
  { id: 'privacyFirewall', label: 'Privacy Firewall' },
  { id: 'analyticsShowcase', label: 'Architecture Metrics' },
  { id: 'howItWorks', label: 'How It Works' },
  { id: 'inquiry', label: 'Inquiry Form' },
  { id: 'faqs', label: 'FAQs' },
  { id: 'ctaBanner', label: 'Bottom CTA' },
];

interface ManufacturerCmsEditorProps {
  adminEmail: string;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function ManufacturerCmsEditor({ adminEmail, onNotify }: ManufacturerCmsEditorProps) {
  const { config: liveConfig, lastUpdatedMs, hasPublishedDoc } = useManufacturerCmsConfig();
  const [section, setSection] = useState<SectionId>('hero');
  const [draft, setDraft] = useState<ManufacturerCmsConfig>(() => liveConfig);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const liveSerialized = useMemo(
    () => JSON.stringify(stripManufacturerCmsForCompare(liveConfig)),
    [liveConfig],
  );
  const draftSerialized = useMemo(
    () => JSON.stringify(stripManufacturerCmsForCompare(draft)),
    [draft],
  );
  const isDirty = liveSerialized !== draftSerialized;

  useEffect(() => {
    if (!isDirty) setDraft(liveConfig);
  }, [liveConfig, isDirty]);

  const handlePublish = async () => {
    setError('');
    const checked = validateManufacturerCmsConfig(draft);
    if (!checked.ok) {
      setError(checked.error);
      onNotify('error', checked.error);
      return;
    }
    setSaving(true);
    try {
      await saveManufacturerCmsConfig(draft, adminEmail);
      onNotify('success', 'Manufacturer landing page published live.');
    } catch (err) {
      const msg = parseReadableFirestoreError(err);
      setError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setError('');
    try {
      await resetManufacturerCmsConfig(adminEmail);
      setDraft(DEFAULT_MANUFACTURER_CMS_CONFIG);
      setConfirmReset(false);
      onNotify('success', 'Manufacturer landing page reset to defaults.');
    } catch (err) {
      const msg = parseReadableFirestoreError(err);
      setError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const move = <T,>(arr: T[], idx: number, delta: -1 | 1): T[] => {
    const next = idx + delta;
    if (next < 0 || next >= arr.length) return arr;
    const copy = [...arr];
    const [item] = copy.splice(idx, 1);
    copy.splice(next, 0, item);
    return copy;
  };

  const renderCardsEditor = (
    items: LandingCmsCardItem[],
    max: number,
    noun: string,
    onChange: (next: LandingCmsCardItem[]) => void,
  ) => (
    <div className="space-y-3 pt-3 border-t border-slate-200">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          {noun}s ({items.length}/{max})
        </span>
        <button
          type="button"
          disabled={items.length >= max}
          onClick={() =>
            onChange([
              ...items,
              { id: `${noun.toLowerCase()}-${Date.now().toString(36)}`, title: `New ${noun}`, description: '' },
            ])
          }
          className="h-8 px-3 inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" />
          Add {noun}
        </button>
      </div>
      <div className="space-y-2.5">
        {items.map((item, idx) => (
          <div key={item.id} className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono text-slate-500">#{idx + 1}</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => onChange(move(items, idx, -1))}
                  className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-40"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === items.length - 1}
                  onClick={() => onChange(move(items, idx, 1))}
                  className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-40"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onChange(items.filter((_, i) => i !== idx))}
                  className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <input
              type="text"
              maxLength={LANDING_LIMITS.TITLE_MAX}
              value={item.title}
              onChange={(e) =>
                onChange(items.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
              }
              className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            />
            <textarea
              rows={2}
              maxLength={LANDING_LIMITS.BODY_MAX}
              value={item.description}
              onChange={(e) =>
                onChange(items.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x)))
              }
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg resize-none"
            />
          </div>
        ))}
      </div>
    </div>
  );

  const renderFaqsEditor = (items: ResellerFaqItem[], onChange: (next: ResellerFaqItem[]) => void) => (
    <div className="space-y-3 pt-3 border-t border-slate-200">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          FAQs ({items.length}/{MANUFACTURER_CMS_LIMITS.MAX_FAQS})
        </span>
        <button
          type="button"
          disabled={items.length >= MANUFACTURER_CMS_LIMITS.MAX_FAQS}
          onClick={() =>
            onChange([...items, { id: `mfaq-${Date.now().toString(36)}`, question: '', answer: '' }])
          }
          className="h-8 px-3 inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" />
          Add FAQ
        </button>
      </div>
      {items.map((faq, idx) => (
        <div key={faq.id} className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
          <div className="flex justify-between items-center">
            <span className="text-xs font-mono text-slate-500">FAQ #{idx + 1}</span>
            <button
              type="button"
              onClick={() => onChange(items.filter((_, i) => i !== idx))}
              className="p-1 text-rose-600 hover:bg-rose-50 rounded"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <input
            type="text"
            placeholder="Question"
            maxLength={LANDING_LIMITS.TITLE_MAX}
            value={faq.question}
            onChange={(e) =>
              onChange(items.map((x, i) => (i === idx ? { ...x, question: e.target.value } : x)))
            }
            className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
          <textarea
            rows={2}
            placeholder="Answer"
            maxLength={LANDING_LIMITS.BODY_MAX}
            value={faq.answer}
            onChange={(e) =>
              onChange(items.map((x, i) => (i === idx ? { ...x, answer: e.target.value } : x)))
            }
            className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg resize-none"
          />
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="sticky top-14 z-20 bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className={`font-semibold ${isDirty ? 'text-amber-700' : 'text-emerald-700'}`}>
              {isDirty ? 'Unsaved changes' : 'Published & synced'}
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-500 font-mono">
              {hasPublishedDoc && lastUpdatedMs
                ? `Last published: ${formatDateTime(lastUpdatedMs)}`
                : 'Using default B2B copy'}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              <Eye className="w-3.5 h-3.5" />
              Preview
            </button>
            <button
              type="button"
              disabled={!isDirty || saving}
              onClick={() => setDraft(liveConfig)}
              className="h-9 px-3.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg disabled:opacity-45"
            >
              Discard
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => setConfirmReset((v) => !v)}
              className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:text-rose-700 hover:border-rose-200 rounded-lg"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handlePublish()}
              className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Publishing...' : 'Save & Publish'}
            </button>
          </div>
        </div>
        {confirmReset && (
          <div className="bg-rose-50 border border-rose-200 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
            <span className="text-rose-900 font-medium">Reset all Manufacturer Landing CMS fields to defaults?</span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirmReset(false)} className="px-3 py-1 bg-white border border-slate-300 rounded">Cancel</button>
              <button type="button" onClick={() => void handleReset()} className="px-3 py-1 bg-rose-600 text-white rounded font-semibold">Confirm</button>
            </div>
          </div>
        )}
        {error && (
          <div className="px-3.5 py-2 text-xs text-rose-900 bg-rose-50 border border-rose-200 rounded-lg">
            {error}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-3">
          <div className="bg-white border border-slate-200 rounded-xl p-2 flex lg:flex-col overflow-x-auto gap-1">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSection(s.id)}
                className={`px-3.5 py-2.5 text-left text-xs sm:text-sm rounded-lg whitespace-nowrap ${
                  section === s.id
                    ? 'bg-emerald-50 text-emerald-900 font-semibold border border-emerald-200'
                    : 'text-slate-600 hover:bg-slate-50 border border-transparent'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </aside>

        <section className="lg:col-span-9 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          {section === 'hero' && (
            <>
              <h2 className="text-base font-semibold text-slate-900">Manufacturer Hero Section</h2>
              <input
                type="text"
                placeholder="Top Badge"
                value={draft.hero.badge}
                onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, badge: e.target.value } }))}
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                placeholder="Headline"
                value={draft.hero.headline}
                onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, headline: e.target.value } }))}
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              <textarea
                rows={3}
                placeholder="Subheadline"
                value={draft.hero.subheadline}
                onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, subheadline: e.target.value } }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg resize-none"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Primary CTA"
                  value={draft.hero.primaryCta}
                  onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, primaryCta: e.target.value } }))}
                  className="h-9 px-3 text-sm border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  placeholder="Secondary CTA"
                  value={draft.hero.secondaryCta}
                  onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, secondaryCta: e.target.value } }))}
                  className="h-9 px-3 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <input
                type="text"
                placeholder="Trust Note"
                value={draft.hero.trustNote}
                onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, trustNote: e.target.value } }))}
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
            </>
          )}

          {section === 'capabilities' && (
            <>
              <div className="flex justify-between items-center">
                <h2 className="text-base font-semibold text-slate-900">Capabilities Grid</h2>
                <label className="text-xs font-semibold flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.capabilities.visible}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, capabilities: { ...p.capabilities, visible: e.target.checked } }))
                    }
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                value={draft.capabilities.title}
                onChange={(e) => setDraft((p) => ({ ...p, capabilities: { ...p.capabilities, title: e.target.value } }))}
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              <textarea
                rows={2}
                value={draft.capabilities.subtitle}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, capabilities: { ...p.capabilities, subtitle: e.target.value } }))
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg resize-none"
              />
              {renderCardsEditor(
                draft.capabilities.items,
                MANUFACTURER_CMS_LIMITS.MAX_CAPABILITIES,
                'Capability',
                (items) => setDraft((p) => ({ ...p, capabilities: { ...p.capabilities, items } })),
              )}
            </>
          )}

          {section === 'retailerOnboarding' && (
            <>
              <div className="flex justify-between items-center">
                <h2 className="text-base font-semibold text-slate-900">Retailer Onboarding Flywheel</h2>
                <label className="text-xs font-semibold flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.retailerOnboarding.visible}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        retailerOnboarding: { ...p.retailerOnboarding, visible: e.target.checked },
                      }))
                    }
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                placeholder="Section Badge"
                value={draft.retailerOnboarding.badge}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    retailerOnboarding: { ...p.retailerOnboarding, badge: e.target.value },
                  }))
                }
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                placeholder="Section Title"
                value={draft.retailerOnboarding.title}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    retailerOnboarding: { ...p.retailerOnboarding, title: e.target.value },
                  }))
                }
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              <textarea
                rows={2}
                placeholder="Section Subtitle"
                value={draft.retailerOnboarding.subtitle}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    retailerOnboarding: { ...p.retailerOnboarding, subtitle: e.target.value },
                  }))
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg resize-none"
              />
              {renderCardsEditor(
                draft.retailerOnboarding.pillars,
                MANUFACTURER_CMS_LIMITS.MAX_ONBOARDING_PILLARS,
                'Pillar',
                (pillars) =>
                  setDraft((p) => ({
                    ...p,
                    retailerOnboarding: { ...p.retailerOnboarding, pillars },
                  })),
              )}
            </>
          )}

          {section === 'salesDataFlow' && (
            <>
              <div className="flex justify-between items-center">
                <h2 className="text-base font-semibold text-slate-900">Sales Data Flow Pipeline</h2>
                <label className="text-xs font-semibold flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.salesDataFlow.visible}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        salesDataFlow: { ...p.salesDataFlow, visible: e.target.checked },
                      }))
                    }
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                placeholder="Section Badge"
                value={draft.salesDataFlow.badge}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    salesDataFlow: { ...p.salesDataFlow, badge: e.target.value },
                  }))
                }
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                placeholder="Section Title"
                value={draft.salesDataFlow.title}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    salesDataFlow: { ...p.salesDataFlow, title: e.target.value },
                  }))
                }
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              <textarea
                rows={2}
                placeholder="Section Subtitle"
                value={draft.salesDataFlow.subtitle}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    salesDataFlow: { ...p.salesDataFlow, subtitle: e.target.value },
                  }))
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg resize-none"
              />
              {renderCardsEditor(
                draft.salesDataFlow.steps,
                MANUFACTURER_CMS_LIMITS.MAX_DATA_FLOW_STEPS,
                'Step',
                (steps) =>
                  setDraft((p) => ({
                    ...p,
                    salesDataFlow: { ...p.salesDataFlow, steps },
                  })),
              )}
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Privacy &amp; Trust Guarantee Callout Title
                </label>
                <input
                  type="text"
                  placeholder="Privacy & Trust Guarantee"
                  value={draft.salesDataFlow.privacyTitle}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      salesDataFlow: { ...p.salesDataFlow, privacyTitle: e.target.value },
                    }))
                  }
                  className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              {renderCardsEditor(
                draft.salesDataFlow.privacyPoints,
                MANUFACTURER_CMS_LIMITS.MAX_PRIVACY_POINTS,
                'Guarantee',
                (privacyPoints) =>
                  setDraft((p) => ({
                    ...p,
                    salesDataFlow: { ...p.salesDataFlow, privacyPoints },
                  })),
              )}
            </>
          )}

          {section === 'privacyFirewall' && (
            <>
              <div className="flex justify-between items-center">
                <h2 className="text-base font-semibold text-slate-900">Two-Tier Privacy Firewall</h2>
                <label className="text-xs font-semibold flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.privacyFirewall.visible}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        privacyFirewall: { ...p.privacyFirewall, visible: e.target.checked },
                      }))
                    }
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                value={draft.privacyFirewall.title}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, privacyFirewall: { ...p.privacyFirewall, title: e.target.value } }))
                }
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              <textarea
                rows={2}
                value={draft.privacyFirewall.subtitle}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, privacyFirewall: { ...p.privacyFirewall, subtitle: e.target.value } }))
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg resize-none"
              />
              {renderCardsEditor(
                draft.privacyFirewall.pillars,
                MANUFACTURER_CMS_LIMITS.MAX_PILLARS,
                'Pillar',
                (pillars) => setDraft((p) => ({ ...p, privacyFirewall: { ...p.privacyFirewall, pillars } })),
              )}
            </>
          )}

          {section === 'analyticsShowcase' && (
            <>
              <div className="flex justify-between items-center">
                <h2 className="text-base font-semibold text-slate-900">Architecture Metrics</h2>
                <label className="text-xs font-semibold flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.analyticsShowcase.visible}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        analyticsShowcase: { ...p.analyticsShowcase, visible: e.target.checked },
                      }))
                    }
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                value={draft.analyticsShowcase.title}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, analyticsShowcase: { ...p.analyticsShowcase, title: e.target.value } }))
                }
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              {renderCardsEditor(
                draft.analyticsShowcase.metrics,
                MANUFACTURER_CMS_LIMITS.MAX_METRICS,
                'Metric',
                (metrics) => setDraft((p) => ({ ...p, analyticsShowcase: { ...p.analyticsShowcase, metrics } })),
              )}
            </>
          )}

          {section === 'howItWorks' && (
            <>
              <div className="flex justify-between items-center">
                <h2 className="text-base font-semibold text-slate-900">Onboarding Steps</h2>
                <label className="text-xs font-semibold flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.howItWorks.visible}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, howItWorks: { ...p.howItWorks, visible: e.target.checked } }))
                    }
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                value={draft.howItWorks.title}
                onChange={(e) => setDraft((p) => ({ ...p, howItWorks: { ...p.howItWorks, title: e.target.value } }))}
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              {renderCardsEditor(
                draft.howItWorks.steps,
                MANUFACTURER_CMS_LIMITS.MAX_STEPS,
                'Step',
                (steps) => setDraft((p) => ({ ...p, howItWorks: { ...p.howItWorks, steps } })),
              )}
            </>
          )}

          {section === 'inquiry' && (
            <>
              <div className="flex justify-between items-center">
                <h2 className="text-base font-semibold text-slate-900">B2B Inquiry Form</h2>
                <label className="text-xs font-semibold flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.inquiry.visible}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, inquiry: { ...p.inquiry, visible: e.target.checked } }))
                    }
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                value={draft.inquiry.title}
                onChange={(e) => setDraft((p) => ({ ...p, inquiry: { ...p.inquiry, title: e.target.value } }))}
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              <textarea
                rows={2}
                value={draft.inquiry.subtitle}
                onChange={(e) => setDraft((p) => ({ ...p, inquiry: { ...p.inquiry, subtitle: e.target.value } }))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg resize-none"
              />
              <textarea
                rows={2}
                value={draft.inquiry.successMessage}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, inquiry: { ...p.inquiry, successMessage: e.target.value } }))
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg resize-none"
              />
            </>
          )}

          {section === 'faqs' && (
            <>
              <div className="flex justify-between items-center">
                <h2 className="text-base font-semibold text-slate-900">Manufacturer FAQs</h2>
                <label className="text-xs font-semibold flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.faqs.visible}
                    onChange={(e) => setDraft((p) => ({ ...p, faqs: { ...p.faqs, visible: e.target.checked } }))}
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                value={draft.faqs.title}
                onChange={(e) => setDraft((p) => ({ ...p, faqs: { ...p.faqs, title: e.target.value } }))}
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              {renderFaqsEditor(draft.faqs.items, (items) =>
                setDraft((p) => ({ ...p, faqs: { ...p.faqs, items } })),
              )}
            </>
          )}

          {section === 'ctaBanner' && (
            <>
              <h2 className="text-base font-semibold text-slate-900">Bottom CTA Banner</h2>
              <input
                type="text"
                value={draft.ctaBanner.headline}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, ctaBanner: { ...p.ctaBanner, headline: e.target.value } }))
                }
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
              <textarea
                rows={2}
                value={draft.ctaBanner.subtext}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, ctaBanner: { ...p.ctaBanner, subtext: e.target.value } }))
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg resize-none"
              />
              <input
                type="text"
                value={draft.ctaBanner.buttonLabel}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, ctaBanner: { ...p.ctaBanner, buttonLabel: e.target.value } }))
                }
                className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg"
              />
            </>
          )}
        </section>
      </div>

      {previewOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-950/90 overflow-y-auto">
          <div className="sticky top-0 z-50 bg-slate-900 text-white border-b border-slate-700 px-6 h-12 flex items-center justify-between">
            <span className="text-xs font-semibold">Live Draft Preview — Manufacturer B2B Landing Page</span>
            <button
              type="button"
              onClick={() => setPreviewOpen(false)}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 bg-white rounded-md"
            >
              <X className="w-3.5 h-3.5" />
              Close Preview
            </button>
          </div>
          <ManufacturerLandingPage
            previewConfig={draft}
            isPreview
            onBackHome={() => setPreviewOpen(false)}
            onOpenAuth={() => {}}
          />
        </div>
      )}
    </div>
  );
}
