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
import { useLandingConfig } from '../../hooks/useLandingConfig';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import { resetLandingConfig, saveLandingConfig } from '../../lib/firestoreOps';
import { LANDING_LIMITS, LandingCmsCardItem, LandingPageConfig } from '../../types/models';
import { formatDateTime } from '../../utils/format';
import {
  DEFAULT_LANDING_CONFIG,
  stripLandingConfigForCompare,
  validateLandingConfig,
} from '../../utils/landingDefaults';
import { LandingPage } from '../LandingPage';
import { ResellerCmsEditor } from './ResellerCmsEditor';
import { ManufacturerCmsEditor } from './ManufacturerCmsEditor';

type CmsTarget = 'retailer' | 'reseller' | 'manufacturer';
type CmsSectionId = 'general' | 'hero' | 'retailers' | 'manufacturers' | 'howItWorks';

interface LandingCmsTabProps {
  adminEmail: string;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const SECTIONS: { id: CmsSectionId; label: string }[] = [
  { id: 'general', label: 'General & Contact' },
  { id: 'hero', label: 'Hero Section' },
  { id: 'retailers', label: 'For Retailers' },
  { id: 'manufacturers', label: 'For Manufacturers' },
  { id: 'howItWorks', label: 'How It Works' },
];

export function LandingCmsTab({ adminEmail, onNotify }: LandingCmsTabProps) {
  const { config: liveConfig, lastUpdatedMs, hasPublishedDoc } = useLandingConfig();

  const [cmsTarget, setCmsTarget] = useState<CmsTarget>('retailer');
  const [activeSection, setActiveSection] = useState<CmsSectionId>('general');
  const [draft, setDraft] = useState<LandingPageConfig>(() => liveConfig);
  const [newColumnInput, setNewColumnInput] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState('');

  const liveSerialized = useMemo(
    () => JSON.stringify(stripLandingConfigForCompare(liveConfig)),
    [liveConfig],
  );
  const draftSerialized = useMemo(
    () => JSON.stringify(stripLandingConfigForCompare(draft)),
    [draft],
  );
  const isDirty = liveSerialized !== draftSerialized;

  // Keep draft synced with background Firestore updates only when user has no unsaved edits
  useEffect(() => {
    if (!isDirty) {
      setDraft(liveConfig);
    }
  }, [liveConfig, isDirty]);

  useEffect(() => {
    if (!previewOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewOpen]);

  const handlePublish = async () => {
    setValidationError('');
    const checked = validateLandingConfig(draft);
    if (!checked.ok) {
      setValidationError(checked.error);
      onNotify('error', checked.error);
      return;
    }

    setSaving(true);
    try {
      await saveLandingConfig(draft, adminEmail);
      setConfirmReset(false);
      onNotify('success', 'Landing page changes published live.');
    } catch (err) {
      const msg = parseReadableFirestoreError(err);
      setValidationError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    setDraft(liveConfig);
    setValidationError('');
    setConfirmReset(false);
    onNotify('success', 'Unsaved draft changes discarded.');
  };

  const handleConfirmReset = async () => {
    setSaving(true);
    setValidationError('');
    try {
      await resetLandingConfig(adminEmail);
      setDraft(DEFAULT_LANDING_CONFIG);
      setConfirmReset(false);
      onNotify('success', 'Landing page reset to default copy.');
    } catch (err) {
      const msg = parseReadableFirestoreError(err);
      setValidationError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  // List helpers for Retailers items, Manufacturer benefits, and How It Works steps
  const moveListItem = (list: LandingCmsCardItem[], index: number, delta: -1 | 1): LandingCmsCardItem[] => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= list.length) return list;
    const copy = [...list];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIndex, 0, moved);
    return copy;
  };

  const updateCardList = (
    section: 'retailers' | 'manufacturers' | 'howItWorks',
    updater: (items: LandingCmsCardItem[]) => LandingCmsCardItem[],
  ) => {
    setDraft((prev) => {
      if (section === 'retailers') {
        return { ...prev, retailers: { ...prev.retailers, items: updater(prev.retailers.items) } };
      }
      if (section === 'manufacturers') {
        return {
          ...prev,
          manufacturers: { ...prev.manufacturers, items: updater(prev.manufacturers.items) },
        };
      }
      return {
        ...prev,
        howItWorks: { ...prev.howItWorks, steps: updater(prev.howItWorks.steps) },
      };
    });
  };

  const handleAddExcelColumn = () => {
    const clean = newColumnInput.trim().slice(0, LANDING_LIMITS.COL_MAX);
    if (!clean) return;
    if (draft.manufacturers.excelColumns.length >= LANDING_LIMITS.MAX_EXCEL_COLUMNS) {
      setValidationError(`Maximum ${LANDING_LIMITS.MAX_EXCEL_COLUMNS} Excel columns allowed.`);
      return;
    }
    if (draft.manufacturers.excelColumns.includes(clean)) {
      setNewColumnInput('');
      return;
    }
    setDraft((prev) => ({
      ...prev,
      manufacturers: {
        ...prev.manufacturers,
        excelColumns: [...prev.manufacturers.excelColumns, clean],
      },
    }));
    setNewColumnInput('');
  };

  const handleRemoveExcelColumn = (col: string) => {
    setDraft((prev) => ({
      ...prev,
      manufacturers: {
        ...prev.manufacturers,
        excelColumns: prev.manufacturers.excelColumns.filter((c) => c !== col),
      },
    }));
  };

  const renderCardListEditor = (
    section: 'retailers' | 'manufacturers' | 'howItWorks',
    items: LandingCmsCardItem[],
    maxItems: number,
    noun: string,
  ) => (
    <div className="space-y-3 pt-2 border-t border-slate-200">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          {noun}s ({items.length}/{maxItems})
        </span>
        <button
          type="button"
          disabled={items.length >= maxItems}
          onClick={() =>
            updateCardList(section, (list) => [
              ...list,
              {
                id: `${section}-${Date.now().toString(36)}`,
                title: `New ${noun}`,
                description: '',
              },
            ])
          }
          className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          Add {noun}
        </button>
      </div>

      {items.length === 0 ? (
        <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-4 text-center">
          No {noun.toLowerCase()}s added yet. Click “Add {noun}” to create one.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item, idx) => (
            <div
              key={item.id}
              className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-slate-500">
                  #{idx + 1}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Move ${item.title || noun} up`}
                    disabled={idx === 0}
                    onClick={() => updateCardList(section, (list) => moveListItem(list, idx, -1))}
                    className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-white rounded border border-transparent hover:border-slate-200 disabled:opacity-40"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${item.title || noun} down`}
                    disabled={idx === items.length - 1}
                    onClick={() => updateCardList(section, (list) => moveListItem(list, idx, 1))}
                    className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-white rounded border border-transparent hover:border-slate-200 disabled:opacity-40"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${item.title || noun}`}
                    onClick={() =>
                      updateCardList(section, (list) => list.filter((_, i) => i !== idx))
                    }
                    className="p-1.5 text-red-600 hover:bg-red-50 rounded border border-transparent hover:border-red-200"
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
                  updateCardList(section, (list) =>
                    list.map((entry, i) =>
                      i === idx ? { ...entry, title: e.target.value } : entry,
                    ),
                  )
                }
                placeholder={`${noun} title`}
                className="w-full h-9 px-3 text-sm font-medium bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-emerald-700 outline-none"
              />
              <textarea
                rows={2}
                maxLength={LANDING_LIMITS.BODY_MAX}
                value={item.description}
                onChange={(e) =>
                  updateCardList(section, (list) =>
                    list.map((entry, i) =>
                      i === idx ? { ...entry, description: e.target.value } : entry,
                    ),
                  )
                }
                placeholder={`${noun} description`}
                className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-emerald-700 outline-none resize-none"
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Dual CMS Target Switcher */}
      <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs">
        <button
          type="button"
          onClick={() => setCmsTarget('retailer')}
          className={`rounded-lg px-4 py-2 text-xs font-semibold transition sm:text-sm ${
            cmsTarget === 'retailer'
              ? 'bg-emerald-700 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          Retailer Landing CMS
        </button>
        <button
          type="button"
          onClick={() => setCmsTarget('reseller')}
          className={`rounded-lg px-4 py-2 text-xs font-semibold transition sm:text-sm ${
            cmsTarget === 'reseller'
              ? 'bg-emerald-700 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          Reseller Partner CMS
        </button>
        <button
          type="button"
          onClick={() => setCmsTarget('manufacturer')}
          className={`rounded-lg px-4 py-2 text-xs font-semibold transition sm:text-sm ${
            cmsTarget === 'manufacturer'
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          Manufacturer Landing CMS
        </button>
      </div>

      {cmsTarget === 'reseller' ? (
        <ResellerCmsEditor adminEmail={adminEmail} onNotify={onNotify} />
      ) : cmsTarget === 'manufacturer' ? (
        <ManufacturerCmsEditor adminEmail={adminEmail} onNotify={onNotify} />
      ) : (
      <>
      {/* Sticky Top Action Bar */}
      <div className="sticky top-14 z-20 bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span
              className={`font-semibold ${
                isDirty ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {isDirty ? 'Unsaved changes' : 'Published & synced'}
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-500 font-mono">
              {hasPublishedDoc && lastUpdatedMs
                ? `Last published: ${formatDateTime(lastUpdatedMs)}`
                : 'Using default copy (not yet customized)'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" />
              Preview
            </button>

            <button
              type="button"
              disabled={!isDirty || saving}
              onClick={handleDiscard}
              className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors disabled:opacity-45 whitespace-nowrap"
            >
              Discard
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => setConfirmReset((v) => !v)}
              className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-red-700 bg-white hover:bg-red-50 border border-slate-300 hover:border-red-200 rounded-lg transition-colors disabled:opacity-45 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Defaults
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handlePublish()}
              className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg transition-colors whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Publishing...' : 'Save & Publish'}
            </button>
          </div>
        </div>

        {confirmReset && (
          <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-medium text-red-900">
              Reset all landing page text, links, and cards back to factory defaults and publish immediately?
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmReset(false)}
                className="h-8 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmReset()}
                className="h-8 px-3 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        )}

        {validationError && (
          <div
            role="alert"
            className="px-3.5 py-2 text-xs text-red-900 bg-red-50 border border-red-200 rounded-lg"
          >
            {validationError}
          </div>
        )}
      </div>

      {/* Main Editor Workspace: Left Section Switcher + Right Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="lg:col-span-3">
          <div className="bg-white border border-slate-200 rounded-xl p-2 flex lg:flex-col overflow-x-auto gap-1">
            {SECTIONS.map((sec) => {
              const active = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveSection(sec.id)}
                  className={`px-3.5 py-2.5 text-left text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-emerald-50 text-emerald-900 font-semibold border border-emerald-200'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 border border-transparent'
                  }`}
                >
                  {sec.label}
                </button>
              );
            })}
          </div>
        </aside>

        <section className="lg:col-span-9 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
          {activeSection === 'general' && (
            <>
              <div>
                <h2 className="text-base font-semibold text-slate-900">General, Brand &amp; Contact</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Updates navbar branding, footer copy, WhatsApp/Email links, and the optional announcement strip.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="cms-app-name" className="block text-xs font-medium text-slate-700 mb-1">
                    App Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="cms-app-name"
                    type="text"
                    maxLength={LANDING_LIMITS.SHORT_MAX}
                    value={draft.brand.appName}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, brand: { ...p.brand, appName: e.target.value } }))
                    }
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cms-tagline" className="block text-xs font-medium text-slate-700 mb-1">
                    Tagline
                  </label>
                  <input
                    id="cms-tagline"
                    type="text"
                    maxLength={LANDING_LIMITS.TITLE_MAX}
                    value={draft.brand.tagline}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, brand: { ...p.brand, tagline: e.target.value } }))
                    }
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cms-support-email" className="block text-xs font-medium text-slate-700 mb-1">
                    Support Email <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="cms-support-email"
                    type="email"
                    maxLength={LANDING_LIMITS.EMAIL_MAX}
                    value={draft.brand.supportEmail}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        brand: { ...p.brand, supportEmail: e.target.value },
                      }))
                    }
                    className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cms-support-wa" className="block text-xs font-medium text-slate-700 mb-1">
                    Support WhatsApp Number <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="cms-support-wa"
                    type="text"
                    maxLength={LANDING_LIMITS.PHONE_MAX}
                    value={draft.brand.supportWhatsapp}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        brand: { ...p.brand, supportWhatsapp: e.target.value },
                      }))
                    }
                    className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="cms-footer" className="block text-xs font-medium text-slate-700 mb-1">
                    Footer Text
                  </label>
                  <input
                    id="cms-footer"
                    type="text"
                    maxLength={LANDING_LIMITS.TITLE_MAX}
                    value={draft.brand.footerText}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        brand: { ...p.brand, footerText: e.target.value },
                      }))
                    }
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 space-y-3">
                <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.announcement.enabled}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        announcement: { ...p.announcement, enabled: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 accent-emerald-700 rounded"
                  />
                  Show Top Announcement Banner
                </label>

                <div>
                  <label htmlFor="cms-announcement" className="block text-xs font-medium text-slate-700 mb-1">
                    Announcement Banner Text
                  </label>
                  <input
                    id="cms-announcement"
                    type="text"
                    maxLength={LANDING_LIMITS.TITLE_MAX}
                    value={draft.announcement.text}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        announcement: { ...p.announcement, text: e.target.value },
                      }))
                    }
                    placeholder="e.g. 500+ new FMCG SKUs added to the Global Master Catalog!"
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>
              </div>
            </>
          )}

          {activeSection === 'hero' && (
            <>
              <div>
                <h2 className="text-base font-semibold text-slate-900">Hero Section</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Primary value proposition shown above the fold to incoming retailers and brands.
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <label htmlFor="cms-hero-badge" className="block text-xs font-medium text-slate-700 mb-1">
                    Top Badge
                  </label>
                  <input
                    id="cms-hero-badge"
                    type="text"
                    maxLength={LANDING_LIMITS.SHORT_MAX}
                    value={draft.hero.badge}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, hero: { ...p.hero, badge: e.target.value } }))
                    }
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cms-hero-headline" className="block text-xs font-medium text-slate-700 mb-1">
                    Headline <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="cms-hero-headline"
                    type="text"
                    maxLength={LANDING_LIMITS.TITLE_MAX}
                    value={draft.hero.headline}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, hero: { ...p.hero, headline: e.target.value } }))
                    }
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cms-hero-sub" className="block text-xs font-medium text-slate-700 mb-1">
                    Subheadline
                  </label>
                  <textarea
                    id="cms-hero-sub"
                    rows={3}
                    maxLength={LANDING_LIMITS.BODY_MAX}
                    value={draft.hero.subheadline}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, hero: { ...p.hero, subheadline: e.target.value } }))
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none resize-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="cms-hero-cta1" className="block text-xs font-medium text-slate-700 mb-1">
                      Primary CTA Text <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="cms-hero-cta1"
                      type="text"
                      maxLength={LANDING_LIMITS.CTA_MAX}
                      value={draft.hero.primaryCta}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          hero: { ...p.hero, primaryCta: e.target.value },
                        }))
                      }
                      className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="cms-hero-cta2" className="block text-xs font-medium text-slate-700 mb-1">
                      Secondary CTA Text <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="cms-hero-cta2"
                      type="text"
                      maxLength={LANDING_LIMITS.CTA_MAX}
                      value={draft.hero.secondaryCta}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          hero: { ...p.hero, secondaryCta: e.target.value },
                        }))
                      }
                      className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                    />
                  </div>
                </div>
              </div>
            </>
          )}

          {activeSection === 'retailers' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">For Retailers Section</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Feature grid highlighting lifetime free counter billing tools.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.retailers.visible}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        retailers: { ...p.retailers, visible: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 accent-emerald-700 rounded"
                  />
                  Show Section
                </label>
              </div>

              <div className="space-y-4">
                <div>
                  <label htmlFor="cms-ret-badge" className="block text-xs font-medium text-slate-700 mb-1">
                    Section Badge
                  </label>
                  <input
                    id="cms-ret-badge"
                    type="text"
                    maxLength={LANDING_LIMITS.SHORT_MAX}
                    value={draft.retailers.badge}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        retailers: { ...p.retailers, badge: e.target.value },
                      }))
                    }
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cms-ret-title" className="block text-xs font-medium text-slate-700 mb-1">
                    Section Title
                  </label>
                  <input
                    id="cms-ret-title"
                    type="text"
                    maxLength={LANDING_LIMITS.TITLE_MAX}
                    value={draft.retailers.title}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        retailers: { ...p.retailers, title: e.target.value },
                      }))
                    }
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cms-ret-sub" className="block text-xs font-medium text-slate-700 mb-1">
                    Subtitle
                  </label>
                  <textarea
                    id="cms-ret-sub"
                    rows={2}
                    maxLength={LANDING_LIMITS.BODY_MAX}
                    value={draft.retailers.subtitle}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        retailers: { ...p.retailers, subtitle: e.target.value },
                      }))
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none resize-none"
                  />
                </div>

                {renderCardListEditor(
                  'retailers',
                  draft.retailers.items,
                  LANDING_LIMITS.MAX_CARDS,
                  'Feature Card',
                )}
              </div>
            </>
          )}

          {activeSection === 'manufacturers' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    For Manufacturers Section
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Benefits, standard Excel column specification, and inquiry form settings.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.manufacturers.visible}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        manufacturers: { ...p.manufacturers, visible: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 accent-emerald-700 rounded"
                  />
                  Show Section
                </label>
              </div>

              <div className="space-y-4">
                <div>
                  <label htmlFor="cms-mfg-badge" className="block text-xs font-medium text-slate-700 mb-1">
                    Section Badge
                  </label>
                  <input
                    id="cms-mfg-badge"
                    type="text"
                    maxLength={LANDING_LIMITS.SHORT_MAX}
                    value={draft.manufacturers.badge}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        manufacturers: { ...p.manufacturers, badge: e.target.value },
                      }))
                    }
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cms-mfg-title" className="block text-xs font-medium text-slate-700 mb-1">
                    Section Title
                  </label>
                  <input
                    id="cms-mfg-title"
                    type="text"
                    maxLength={LANDING_LIMITS.TITLE_MAX}
                    value={draft.manufacturers.title}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        manufacturers: { ...p.manufacturers, title: e.target.value },
                      }))
                    }
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="cms-mfg-sub" className="block text-xs font-medium text-slate-700 mb-1">
                    Subtitle
                  </label>
                  <textarea
                    id="cms-mfg-sub"
                    rows={3}
                    maxLength={LANDING_LIMITS.BODY_MAX}
                    value={draft.manufacturers.subtitle}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        manufacturers: { ...p.manufacturers, subtitle: e.target.value },
                      }))
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none resize-none"
                  />
                </div>

                {renderCardListEditor(
                  'manufacturers',
                  draft.manufacturers.items,
                  LANDING_LIMITS.MAX_CARDS,
                  'Benefit Card',
                )}

                {/* Excel Columns Editor */}
                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Shared Excel Column Tags ({draft.manufacturers.excelColumns.length}/
                    {LANDING_LIMITS.MAX_EXCEL_COLUMNS})
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={LANDING_LIMITS.COL_MAX}
                      value={newColumnInput}
                      onChange={(e) => setNewColumnInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddExcelColumn();
                        }
                      }}
                      placeholder="Add column label (e.g. HSN Code)"
                      className="flex-1 h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddExcelColumn}
                      className="h-9 px-3.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      Add Column
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {draft.manufacturers.excelColumns.map((col) => (
                      <span
                        key={col}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono bg-slate-100 border border-slate-200 rounded-md text-slate-800"
                      >
                        {col}
                        <button
                          type="button"
                          aria-label={`Remove column ${col}`}
                          onClick={() => handleRemoveExcelColumn(col)}
                          className="text-slate-400 hover:text-red-600"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>

                {/* Inquiry Form Settings */}
                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.manufacturers.showInquiryForm}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          manufacturers: {
                            ...p.manufacturers,
                            showInquiryForm: e.target.checked,
                          },
                        }))
                      }
                      className="w-4 h-4 accent-emerald-700 rounded"
                    />
                    Show Brand / Catalog Inquiry Form
                  </label>

                  <div>
                    <label htmlFor="cms-mfg-success" className="block text-xs font-medium text-slate-700 mb-1">
                      Inquiry Confirmation Message <span className="text-red-600">*</span>
                    </label>
                    <textarea
                      id="cms-mfg-success"
                      rows={2}
                      maxLength={LANDING_LIMITS.BODY_MAX}
                      value={draft.manufacturers.inquirySuccessMessage}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          manufacturers: {
                            ...p.manufacturers,
                            inquirySuccessMessage: e.target.value,
                          },
                        }))
                      }
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none resize-none"
                    />
                  </div>
                </div>
              </div>
            </>
          )}

          {activeSection === 'howItWorks' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">How It Works Section</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Step-by-step summary explaining the manufacturer-to-retailer sync flow.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.howItWorks.visible}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        howItWorks: { ...p.howItWorks, visible: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 accent-emerald-700 rounded"
                  />
                  Show Section
                </label>
              </div>

              <div className="space-y-4">
                <div>
                  <label htmlFor="cms-hiw-title" className="block text-xs font-medium text-slate-700 mb-1">
                    Section Title
                  </label>
                  <input
                    id="cms-hiw-title"
                    type="text"
                    maxLength={LANDING_LIMITS.TITLE_MAX}
                    value={draft.howItWorks.title}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        howItWorks: { ...p.howItWorks, title: e.target.value },
                      }))
                    }
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:border-emerald-700 outline-none"
                  />
                </div>

                {renderCardListEditor(
                  'howItWorks',
                  draft.howItWorks.steps,
                  LANDING_LIMITS.MAX_STEPS,
                  'Step',
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Live Preview Overlay Modal */}
      {previewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Landing Page Live Preview"
          className="fixed inset-0 z-50 bg-slate-900/75 overflow-y-auto"
        >
          <div className="sticky top-0 z-50 bg-slate-900 text-white border-b border-slate-700 px-4 sm:px-6 h-12 flex items-center justify-between gap-4">
            <span className="text-xs font-semibold">
              Live Draft Preview (Changes are not live until you click Save &amp; Publish)
            </span>
            <button
              type="button"
              onClick={() => setPreviewOpen(false)}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 bg-white hover:bg-slate-100 rounded-md whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              Close Preview
            </button>
          </div>
          <div className="bg-slate-50">
            <LandingPage previewConfig={draft} isPreview onOpenAuth={() => {}} />
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}
