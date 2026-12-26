import { useEffect, useMemo, useState } from 'react';
import { Eye, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { useResellerCmsConfig } from '../../hooks/useResellerCmsConfig';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import { resetResellerCmsConfig, saveResellerCmsConfig } from '../../lib/firestoreOps';
import {
  LANDING_LIMITS,
  RESELLER_CMS_LIMITS,
  type ResellerCmsConfig,
} from '../../types/models';
import { formatDateTime } from '../../utils/format';
import {
  DEFAULT_RESELLER_CMS_CONFIG,
  stripResellerCmsForCompare,
  validateResellerCmsConfig,
} from '../../utils/resellerCmsDefaults';
import { ResellerLandingPage } from '../ResellerLandingPage';

type SectionId = 'hero' | 'calculator' | 'benefits' | 'howItWorks' | 'training' | 'faqs' | 'cta';

interface ResellerCmsEditorProps {
  adminEmail: string;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'hero', label: 'Hero Banner' },
  { id: 'calculator', label: 'Earnings Calculator' },
  { id: 'benefits', label: 'Benefits Grid' },
  { id: 'howItWorks', label: 'Payout Steps' },
  { id: 'training', label: 'Training Video Text' },
  { id: 'faqs', label: 'FAQs' },
  { id: 'cta', label: 'Bottom CTA' },
];

export function ResellerCmsEditor({ adminEmail, onNotify }: ResellerCmsEditorProps) {
  const { config: liveConfig, lastUpdatedMs, hasPublishedDoc } = useResellerCmsConfig();
  const [section, setSection] = useState<SectionId>('hero');
  const [draft, setDraft] = useState<ResellerCmsConfig>(liveConfig);
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const isDirty = useMemo(
    () =>
      JSON.stringify(stripResellerCmsForCompare(liveConfig)) !==
      JSON.stringify(stripResellerCmsForCompare(draft)),
    [liveConfig, draft],
  );

  useEffect(() => {
    if (!isDirty) setDraft(liveConfig);
  }, [liveConfig, isDirty]);

  const handlePublish = async () => {
    setErrorMsg('');
    const check = validateResellerCmsConfig(draft);
    if (!check.ok) {
      setErrorMsg(check.error);
      onNotify('error', check.error);
      return;
    }
    setSaving(true);
    try {
      await saveResellerCmsConfig(draft, adminEmail);
      onNotify('success', 'Reseller Partner page published live.');
    } catch (err) {
      const msg = parseReadableFirestoreError(err);
      setErrorMsg(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    try {
      await resetResellerCmsConfig(adminEmail);
      setDraft(DEFAULT_RESELLER_CMS_CONFIG);
      setConfirmReset(false);
      onNotify('success', 'Reseller Partner page reset to default copy.');
    } catch (err) {
      const msg = parseReadableFirestoreError(err);
      setErrorMsg(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className={`font-semibold ${isDirty ? 'text-amber-700' : 'text-emerald-700'}`}>
              {isDirty ? 'Unsaved changes' : 'Published & synced'}
            </span>
            <span className="text-slate-400">·</span>
            <span className="font-mono text-slate-500">
              {hasPublishedDoc && lastUpdatedMs
                ? `Last published: ${formatDateTime(lastUpdatedMs)}`
                : 'Using default copy'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              <Eye className="h-3.5 w-3.5" />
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
              className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-red-700 bg-white border border-slate-300 rounded-lg"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handlePublish}
              className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Publishing...' : 'Save & Publish'}
            </button>
          </div>
        </div>

        {confirmReset && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-900">
            <span>Reset Reseller Partner page to default copy immediately?</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="rounded bg-red-600 px-3 py-1 font-semibold text-white"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Main Editor Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <aside className="lg:col-span-3">
          <div className="flex lg:flex-col overflow-x-auto gap-1 rounded-xl border border-slate-200 bg-white p-2">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSection(s.id)}
                className={`px-3.5 py-2.5 text-left text-xs sm:text-sm font-medium rounded-lg whitespace-nowrap shrink-0 ${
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

        <section className="lg:col-span-9 rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          {section === 'hero' && (
            <>
              <h2 className="text-base font-bold text-slate-900">Partner Page Hero Banner</h2>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Badge</label>
                <input
                  type="text"
                  maxLength={LANDING_LIMITS.SHORT_MAX}
                  value={draft.hero.badge}
                  onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, badge: e.target.value } }))}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Headline</label>
                <input
                  type="text"
                  maxLength={LANDING_LIMITS.TITLE_MAX}
                  value={draft.hero.headline}
                  onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, headline: e.target.value } }))}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Subheadline</label>
                <textarea
                  rows={3}
                  maxLength={LANDING_LIMITS.BODY_MAX}
                  value={draft.hero.subheadline}
                  onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, subheadline: e.target.value } }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Primary Button</label>
                  <input
                    type="text"
                    maxLength={LANDING_LIMITS.CTA_MAX}
                    value={draft.hero.primaryCta}
                    onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, primaryCta: e.target.value } }))}
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Secondary Button</label>
                  <input
                    type="text"
                    maxLength={LANDING_LIMITS.CTA_MAX}
                    value={draft.hero.secondaryCta}
                    onChange={(e) => setDraft((p) => ({ ...p, hero: { ...p.hero, secondaryCta: e.target.value } }))}
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
              </div>
            </>
          )}

          {section === 'calculator' && (
            <>
              <h2 className="text-base font-bold text-slate-900">Earnings Calculator Content &amp; Team Presets</h2>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Heading</label>
                <input
                  type="text"
                  maxLength={LANDING_LIMITS.TITLE_MAX}
                  value={draft.calculator.heading}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, calculator: { ...p.calculator, heading: e.target.value } }))
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Subtext</label>
                <textarea
                  rows={2}
                  maxLength={LANDING_LIMITS.BODY_MAX}
                  value={draft.calculator.subtext}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, calculator: { ...p.calculator, subtext: e.target.value } }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Slider Label</label>
                <input
                  type="text"
                  maxLength={LANDING_LIMITS.SHORT_MAX}
                  value={draft.calculator.sliderLabel}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, calculator: { ...p.calculator, sliderLabel: e.target.value } }))
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              <div className="space-y-2.5 border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-500">
                    Team Size Presets ({draft.calculator.teamPresets.length}/{RESELLER_CMS_LIMITS.MAX_TEAM_PRESETS})
                  </span>
                  <button
                    type="button"
                    disabled={draft.calculator.teamPresets.length >= RESELLER_CMS_LIMITS.MAX_TEAM_PRESETS}
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        calculator: {
                          ...p.calculator,
                          teamPresets: [
                            ...p.calculator.teamPresets,
                            { id: `preset-${Date.now().toString(36)}`, label: 'New team', min: 1, max: 50, defaultValue: 10 },
                          ],
                        },
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800 disabled:opacity-45"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Preset
                  </button>
                </div>
                {draft.calculator.teamPresets.map((preset, idx) => (
                  <div key={preset.id} className="grid grid-cols-12 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 items-end">
                    <div className="col-span-5">
                      <label className="text-[11px] font-medium text-slate-600">Label</label>
                      <input
                        type="text"
                        value={preset.label}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            calculator: {
                              ...p.calculator,
                              teamPresets: p.calculator.teamPresets.map((item, i) =>
                                i === idx ? { ...item, label: e.target.value } : item,
                              ),
                            },
                          }))
                        }
                        className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="text-[11px] font-medium text-slate-600">Min</label>
                      <input
                        type="number"
                        value={preset.min}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            calculator: {
                              ...p.calculator,
                              teamPresets: p.calculator.teamPresets.map((item, i) =>
                                i === idx ? { ...item, min: Number(e.target.value) } : item,
                              ),
                            },
                          }))
                        }
                        className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="text-[11px] font-medium text-slate-600">Max</label>
                      <input
                        type="number"
                        value={preset.max}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            calculator: {
                              ...p.calculator,
                              teamPresets: p.calculator.teamPresets.map((item, i) =>
                                i === idx ? { ...item, max: Number(e.target.value) } : item,
                              ),
                            },
                          }))
                        }
                        className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="text-[11px] font-medium text-slate-600">Default</label>
                      <input
                        type="number"
                        value={preset.defaultValue}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            calculator: {
                              ...p.calculator,
                              teamPresets: p.calculator.teamPresets.map((item, i) =>
                                i === idx ? { ...item, defaultValue: Number(e.target.value) } : item,
                              ),
                            },
                          }))
                        }
                        className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs"
                      />
                    </div>
                    <div className="col-span-1 flex justify-end">
                      <button
                        type="button"
                        disabled={draft.calculator.teamPresets.length <= 1}
                        onClick={() =>
                          setDraft((p) => ({
                            ...p,
                            calculator: {
                              ...p.calculator,
                              teamPresets: p.calculator.teamPresets.filter((_, i) => i !== idx),
                            },
                          }))
                        }
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded disabled:opacity-30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {section === 'benefits' && (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Benefits Grid</h2>
                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={draft.benefits.visible}
                    onChange={(e) => setDraft((p) => ({ ...p, benefits: { ...p.benefits, visible: e.target.checked } }))}
                    className="h-4 w-4 accent-emerald-700"
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                value={draft.benefits.title}
                onChange={(e) => setDraft((p) => ({ ...p, benefits: { ...p.benefits, title: e.target.value } }))}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
                placeholder="Section title"
              />
              <textarea
                rows={2}
                value={draft.benefits.subtitle}
                onChange={(e) => setDraft((p) => ({ ...p, benefits: { ...p.benefits, subtitle: e.target.value } }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                placeholder="Section subtitle"
              />
              <div className="space-y-3 border-t border-slate-200 pt-3">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-bold uppercase text-slate-500">Benefit Cards</span>
                  <button
                    type="button"
                    disabled={draft.benefits.items.length >= RESELLER_CMS_LIMITS.MAX_BENEFITS}
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        benefits: {
                          ...p.benefits,
                          items: [
                            ...p.benefits.items,
                            { id: `ben-${Date.now().toString(36)}`, title: 'New Benefit', description: '' },
                          ],
                        },
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Card
                  </button>
                </div>
                {draft.benefits.items.map((item, idx) => (
                  <div key={item.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                    <div className="flex justify-between">
                      <span className="text-xs font-mono text-slate-500">#{idx + 1}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((p) => ({
                            ...p,
                            benefits: {
                              ...p.benefits,
                              items: p.benefits.items.filter((_, i) => i !== idx),
                            },
                          }))
                        }
                        className="text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={item.title}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          benefits: {
                            ...p.benefits,
                            items: p.benefits.items.map((it, i) => (i === idx ? { ...it, title: e.target.value } : it)),
                          },
                        }))
                      }
                      className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs font-semibold"
                    />
                    <textarea
                      rows={2}
                      value={item.description}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          benefits: {
                            ...p.benefits,
                            items: p.benefits.items.map((it, i) =>
                              i === idx ? { ...it, description: e.target.value } : it,
                            ),
                          },
                        }))
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    />
                  </div>
                ))}
              </div>
            </>
          )}

          {section === 'howItWorks' && (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">How Payouts Work Steps</h2>
                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={draft.howItWorks.visible}
                    onChange={(e) => setDraft((p) => ({ ...p, howItWorks: { ...p.howItWorks, visible: e.target.checked } }))}
                    className="h-4 w-4 accent-emerald-700"
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                value={draft.howItWorks.title}
                onChange={(e) => setDraft((p) => ({ ...p, howItWorks: { ...p.howItWorks, title: e.target.value } }))}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
              {draft.howItWorks.steps.map((step, idx) => (
                <div key={step.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="flex justify-between">
                    <span className="text-xs font-bold text-slate-600">Step {idx + 1}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((p) => ({
                          ...p,
                          howItWorks: { ...p.howItWorks, steps: p.howItWorks.steps.filter((_, i) => i !== idx) },
                        }))
                      }
                      className="text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={step.title}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        howItWorks: {
                          ...p.howItWorks,
                          steps: p.howItWorks.steps.map((s, i) => (i === idx ? { ...s, title: e.target.value } : s)),
                        },
                      }))
                    }
                    className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs font-semibold"
                  />
                  <textarea
                    rows={2}
                    value={step.description}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        howItWorks: {
                          ...p.howItWorks,
                          steps: p.howItWorks.steps.map((s, i) =>
                            i === idx ? { ...s, description: e.target.value } : s,
                          ),
                        },
                      }))
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
              ))}
              {draft.howItWorks.steps.length < RESELLER_CMS_LIMITS.MAX_STEPS && (
                <button
                  type="button"
                  onClick={() =>
                    setDraft((p) => ({
                      ...p,
                      howItWorks: {
                        ...p.howItWorks,
                        steps: [...p.howItWorks.steps, { id: `rstep-${Date.now().toString(36)}`, title: 'New Step', description: '' }],
                      },
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-800"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Step
                </button>
              )}
            </>
          )}

          {section === 'training' && (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Training Video Section Copy</h2>
                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={draft.training.visible}
                    onChange={(e) => setDraft((p) => ({ ...p, training: { ...p.training, visible: e.target.checked } }))}
                    className="h-4 w-4 accent-emerald-700"
                  />
                  Visible
                </label>
              </div>
              <p className="text-xs text-slate-500">
                Set the YouTube video URL inside <strong>Subscriptions &amp; Resellers → Plan, UPI &amp; Training</strong>.
              </p>
              <input
                type="text"
                value={draft.training.title}
                onChange={(e) => setDraft((p) => ({ ...p, training: { ...p.training, title: e.target.value } }))}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
              <textarea
                rows={3}
                value={draft.training.description}
                onChange={(e) => setDraft((p) => ({ ...p, training: { ...p.training, description: e.target.value } }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </>
          )}

          {section === 'faqs' && (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">FAQs Accordion</h2>
                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={draft.faqs.visible}
                    onChange={(e) => setDraft((p) => ({ ...p, faqs: { ...p.faqs, visible: e.target.checked } }))}
                    className="h-4 w-4 accent-emerald-700"
                  />
                  Visible
                </label>
              </div>
              <input
                type="text"
                value={draft.faqs.title}
                onChange={(e) => setDraft((p) => ({ ...p, faqs: { ...p.faqs, title: e.target.value } }))}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
              />
              {draft.faqs.items.map((faq, idx) => (
                <div key={faq.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="flex justify-between">
                    <span className="text-xs font-bold text-slate-600">FAQ #{idx + 1}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((p) => ({ ...p, faqs: { ...p.faqs, items: p.faqs.items.filter((_, i) => i !== idx) } }))
                      }
                      className="text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={faq.question}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        faqs: {
                          ...p.faqs,
                          items: p.faqs.items.map((f, i) => (i === idx ? { ...f, question: e.target.value } : f)),
                        },
                      }))
                    }
                    className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs font-semibold"
                    placeholder="Question"
                  />
                  <textarea
                    rows={2}
                    value={faq.answer}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        faqs: {
                          ...p.faqs,
                          items: p.faqs.items.map((f, i) => (i === idx ? { ...f, answer: e.target.value } : f)),
                        },
                      }))
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    placeholder="Answer"
                  />
                </div>
              ))}
              {draft.faqs.items.length < RESELLER_CMS_LIMITS.MAX_FAQS && (
                <button
                  type="button"
                  onClick={() =>
                    setDraft((p) => ({
                      ...p,
                      faqs: {
                        ...p.faqs,
                        items: [...p.faqs.items, { id: `faq-${Date.now().toString(36)}`, question: '', answer: '' }],
                      },
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-800"
                >
                  <Plus className="h-3.5 w-3.5" /> Add FAQ
                </button>
              )}
            </>
          )}

          {section === 'cta' && (
            <>
              <h2 className="text-base font-bold text-slate-900">Bottom Call-to-Action Banner</h2>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Headline</label>
                <input
                  type="text"
                  value={draft.ctaBanner.headline}
                  onChange={(e) => setDraft((p) => ({ ...p, ctaBanner: { ...p.ctaBanner, headline: e.target.value } }))}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Subtext</label>
                <textarea
                  rows={2}
                  value={draft.ctaBanner.subtext}
                  onChange={(e) => setDraft((p) => ({ ...p, ctaBanner: { ...p.ctaBanner, subtext: e.target.value } }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Button Label</label>
                <input
                  type="text"
                  value={draft.ctaBanner.buttonLabel}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, ctaBanner: { ...p.ctaBanner, buttonLabel: e.target.value } }))
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </div>
            </>
          )}
        </section>
      </div>

      {/* Live Preview Modal */}
      {previewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/75 overflow-y-auto"
        >
          <div className="sticky top-0 z-50 bg-slate-900 text-white px-4 h-12 flex items-center justify-between">
            <span className="text-xs font-semibold">
              Live Reseller Partner Page Preview
            </span>
            <button
              type="button"
              onClick={() => setPreviewOpen(false)}
              className="inline-flex items-center gap-1 rounded bg-white px-3 py-1 text-xs font-semibold text-slate-900"
            >
              <X className="h-3.5 w-3.5" /> Close Preview
            </button>
          </div>
          <ResellerLandingPage
            previewConfig={draft}
            isPreview
            onOpenResellerAuth={() => {}}
            onBackToRetailer={() => {}}
          />
        </div>
      )}
    </div>
  );
}
