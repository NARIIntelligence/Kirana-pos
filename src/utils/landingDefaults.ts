import { LANDING_LIMITS, LandingCmsCardItem, LandingPageConfig } from '../types/models';
import { clampText } from './format';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const DEFAULT_LANDING_CONFIG: LandingPageConfig = {
  brand: {
    appName: 'QuickBill POS',
    tagline: 'Fast Barcode & Loose-Item POS for Indian Retail Shops',
    supportEmail: 'support@quickbillpos.in',
    supportWhatsapp: '+91 98765 43210',
    footerText: 'Built for Indian Kirana, Cosmetics, General Stores & Mini-Marts',
  },
  announcement: {
    enabled: false,
    text: '',
  },
  hero: {
    badge: 'Built for Kirana, Cosmetics & Retail Counters',
    headline: 'Fast Barcode & Loose-Item POS Billing for Your Retail Shop.',
    subheadline:
      'Scan packed goods with your phone camera or USB scanner, auto-calculate loose items like Atta, Maida & Oil in grams or kg, print 80mm thermal receipts or share bills on WhatsApp, and track wholesale stock & daily Profit & Loss.',
    primaryCta: 'Start Free as Retailer',
    secondaryCta: 'Explore POS Features',
  },
  retailers: {
    visible: true,
    badge: 'For Indian Kirana, Cosmetics, General Stores & Mini-Marts',
    title: 'Everything Your Billing Counter Needs — Fast, Simple & Mobile-Ready',
    subtitle:
      'Start billing in under 2 minutes with a pre-loaded barcode catalog, built-in loose weight calculation, automatic stock deduction, and live daily Profit & Loss.',
    items: [
      {
        id: 'ret-1',
        title: 'Camera & USB Barcode Scanning',
        description:
          'Scan packed goods immediately with your phone camera or any USB/Bluetooth hardware scanner—thousands of Indian grocery, FMCG, and cosmetics barcodes are pre-loaded.',
      },
      {
        id: 'ret-2',
        title: 'Loose & Weight Billing (g / kg / ml / ltr)',
        description:
          'Bill Atta, Maida, Rava, Sugar, Dal, or Oil effortlessly. Type "Maida 250 g" or "Oil 250 ml" to auto-calculate exact rupee totals and deduct fractional stock.',
      },
      {
        id: 'ret-3',
        title: '80mm Thermal Receipts & WhatsApp Share',
        description:
          'Print crisp 80mm thermal cash memos or A4 invoices in one tap, or enter an optional customer mobile number to share itemized bills directly on WhatsApp.',
      },
      {
        id: 'ret-4',
        title: 'Wholesale Purchase & Stock Control',
        description:
          'Log distributor invoices to automatically update stock quantities and purchase costs, set your own selling prices, and keep loose and custom inventory synced.',
      },
      {
        id: 'ret-5',
        title: 'Live Daily Profit & Loss Tracking',
        description:
          'Track Cash, UPI, and Card sales, cost of goods sold, and real net store profit across today, this month, or any custom date range.',
      },
      {
        id: 'ret-6',
        title: 'Phone, Tablet & Desktop Ready',
        description:
          'Install as a lightweight mobile-first web app with offline-resilient catalog sync so your counter keeps moving smoothly on any device.',
      },
    ],
  },
  manufacturers: {
    visible: false,
    badge: 'Catalog Reference',
    title: 'Product Catalog Format',
    subtitle: 'Standard catalog fields used for product barcodes and MRP details.',
    items: [
      {
        id: 'mfg-1',
        title: 'Verified Barcodes',
        description: 'Standard EAN and UPC barcodes ready for counter scanning.',
      },
      {
        id: 'mfg-2',
        title: 'Accurate MRP Details',
        description: 'Pack sizes, categories, and official MRP metadata.',
      },
      {
        id: 'mfg-3',
        title: 'Pack Size Variations',
        description: 'Consistent units across grams, kilograms, ml, litres, and pieces.',
      },
      {
        id: 'mfg-4',
        title: 'Synced Store Catalog',
        description: 'Lightweight delta sync keeps retailer counters fast and up to date.',
      },
    ],
    excelColumns: [
      'Barcode / EAN',
      'Product Name',
      'Brand',
      'Category',
      'MRP',
      'Base / Wholesale Price',
      'Unit / Pack Size',
      'Mfg Date',
      'Expiry Date',
    ],
    showInquiryForm: false,
    inquirySuccessMessage: 'Thank you for your submission.',
  },
  howItWorks: {
    visible: true,
    title: 'Start Billing Customers in Three Simple Steps.',
    steps: [
      {
        id: 'step-1',
        title: 'Sign In & Set Up Your Shop',
        description:
          'Create your retailer account in seconds with your shop name, city, and receipt footer—works cleanly on mobile phones, tablets, and desktops.',
      },
      {
        id: 'step-2',
        title: 'Scan Barcodes or Enter Loose Weights',
        description:
          'Scan pre-loaded packed products with your phone camera or USB scanner, and enter loose items like "Maida 250 g" or custom SKUs with automatic price calculation.',
      },
      {
        id: 'step-3',
        title: 'Print Receipts, Share on WhatsApp & Track Profit',
        description:
          'Complete bills in Cash, UPI, or Card, print 80mm receipts or share via WhatsApp, auto-deduct stock, and monitor live daily Profit & Loss.',
      },
    ],
  },
};

export function clampUtf8(val: string | undefined | null, maxBytes: number): string {
  const trimmed = clampText(val, maxBytes);
  if (!trimmed) return '';
  const encoder = new TextEncoder();
  if (encoder.encode(trimmed).length <= maxBytes) return trimmed;
  let result = '';
  let bytes = 0;
  for (const ch of trimmed) {
    const chBytes = encoder.encode(ch).length;
    if (bytes + chBytes > maxBytes) break;
    result += ch;
    bytes += chBytes;
  }
  return result;
}

function str(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== 'string') return fallback;
  return clampUtf8(val, maxLen);
}

function mergeCardItems(
  raw: unknown,
  fallback: LandingCmsCardItem[],
  maxItems: number,
  prefix: string,
): LandingCmsCardItem[] {
  if (!Array.isArray(raw)) {
    return fallback.map((item) => ({ ...item }));
  }
  const result: LandingCmsCardItem[] = [];
  for (let i = 0; i < Math.min(raw.length, maxItems); i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? clampUtf8(rec.id, 40)
        : `${prefix}-${i + 1}`;
    const title = typeof rec.title === 'string' ? clampUtf8(rec.title, LANDING_LIMITS.TITLE_MAX) : '';
    const description =
      typeof rec.description === 'string'
        ? clampUtf8(rec.description, LANDING_LIMITS.BODY_MAX)
        : '';
    result.push({ id: id || `${prefix}-${i + 1}`, title, description });
  }
  return result;
}

function mergeStringArray(raw: unknown, fallback: string[], maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < raw.length && out.length < maxItems; i++) {
    if (typeof raw[i] !== 'string') continue;
    const cleaned = clampUtf8(raw[i], maxLen);
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

/**
 * Safely merges partial Firestore or cached config with DEFAULT_LANDING_CONFIG.
 */
export function mergeLandingConfig(
  partial?: Partial<LandingPageConfig> | null,
): LandingPageConfig {
  const src = partial && typeof partial === 'object' ? partial : {};
  const b = src.brand && typeof src.brand === 'object' ? src.brand : ({} as Partial<LandingPageConfig['brand']>);
  const a =
    src.announcement && typeof src.announcement === 'object'
      ? src.announcement
      : ({} as Partial<LandingPageConfig['announcement']>);
  const h = src.hero && typeof src.hero === 'object' ? src.hero : ({} as Partial<LandingPageConfig['hero']>);
  const r =
    src.retailers && typeof src.retailers === 'object'
      ? src.retailers
      : ({} as Partial<LandingPageConfig['retailers']>);
  const m =
    src.manufacturers && typeof src.manufacturers === 'object'
      ? src.manufacturers
      : ({} as Partial<LandingPageConfig['manufacturers']>);
  const hw =
    src.howItWorks && typeof src.howItWorks === 'object'
      ? src.howItWorks
      : ({} as Partial<LandingPageConfig['howItWorks']>);

  return {
    brand: {
      appName: str(b.appName, DEFAULT_LANDING_CONFIG.brand.appName, LANDING_LIMITS.SHORT_MAX) || DEFAULT_LANDING_CONFIG.brand.appName,
      tagline: str(b.tagline, DEFAULT_LANDING_CONFIG.brand.tagline, LANDING_LIMITS.TITLE_MAX),
      supportEmail:
        str(b.supportEmail, DEFAULT_LANDING_CONFIG.brand.supportEmail, LANDING_LIMITS.EMAIL_MAX) ||
        DEFAULT_LANDING_CONFIG.brand.supportEmail,
      supportWhatsapp:
        str(b.supportWhatsapp, DEFAULT_LANDING_CONFIG.brand.supportWhatsapp, LANDING_LIMITS.PHONE_MAX) ||
        DEFAULT_LANDING_CONFIG.brand.supportWhatsapp,
      footerText: str(b.footerText, DEFAULT_LANDING_CONFIG.brand.footerText, LANDING_LIMITS.TITLE_MAX),
    },
    announcement: {
      enabled: typeof a.enabled === 'boolean' ? a.enabled : DEFAULT_LANDING_CONFIG.announcement.enabled,
      text: typeof a.text === 'string' ? clampText(a.text, LANDING_LIMITS.TITLE_MAX) : DEFAULT_LANDING_CONFIG.announcement.text,
    },
    hero: {
      badge: str(h.badge, DEFAULT_LANDING_CONFIG.hero.badge, LANDING_LIMITS.SHORT_MAX),
      headline: str(h.headline, DEFAULT_LANDING_CONFIG.hero.headline, LANDING_LIMITS.TITLE_MAX) || DEFAULT_LANDING_CONFIG.hero.headline,
      subheadline: str(h.subheadline, DEFAULT_LANDING_CONFIG.hero.subheadline, LANDING_LIMITS.BODY_MAX),
      primaryCta: str(h.primaryCta, DEFAULT_LANDING_CONFIG.hero.primaryCta, LANDING_LIMITS.CTA_MAX) || DEFAULT_LANDING_CONFIG.hero.primaryCta,
      secondaryCta: str(h.secondaryCta, DEFAULT_LANDING_CONFIG.hero.secondaryCta, LANDING_LIMITS.CTA_MAX) || DEFAULT_LANDING_CONFIG.hero.secondaryCta,
    },
    retailers: {
      visible: typeof r.visible === 'boolean' ? r.visible : DEFAULT_LANDING_CONFIG.retailers.visible,
      badge: str(r.badge, DEFAULT_LANDING_CONFIG.retailers.badge, LANDING_LIMITS.SHORT_MAX),
      title: str(r.title, DEFAULT_LANDING_CONFIG.retailers.title, LANDING_LIMITS.TITLE_MAX),
      subtitle: str(r.subtitle, DEFAULT_LANDING_CONFIG.retailers.subtitle, LANDING_LIMITS.BODY_MAX),
      items: mergeCardItems(
        r.items,
        DEFAULT_LANDING_CONFIG.retailers.items,
        LANDING_LIMITS.MAX_CARDS,
        'ret',
      ),
    },
    manufacturers: {
      visible: typeof m.visible === 'boolean' ? m.visible : DEFAULT_LANDING_CONFIG.manufacturers.visible,
      badge: str(m.badge, DEFAULT_LANDING_CONFIG.manufacturers.badge, LANDING_LIMITS.SHORT_MAX),
      title: str(m.title, DEFAULT_LANDING_CONFIG.manufacturers.title, LANDING_LIMITS.TITLE_MAX),
      subtitle: str(m.subtitle, DEFAULT_LANDING_CONFIG.manufacturers.subtitle, LANDING_LIMITS.BODY_MAX),
      items: mergeCardItems(
        m.items,
        DEFAULT_LANDING_CONFIG.manufacturers.items,
        LANDING_LIMITS.MAX_CARDS,
        'mfg',
      ),
      excelColumns: mergeStringArray(
        m.excelColumns,
        DEFAULT_LANDING_CONFIG.manufacturers.excelColumns,
        LANDING_LIMITS.MAX_EXCEL_COLUMNS,
        LANDING_LIMITS.COL_MAX,
      ),
      showInquiryForm:
        typeof m.showInquiryForm === 'boolean'
          ? m.showInquiryForm
          : DEFAULT_LANDING_CONFIG.manufacturers.showInquiryForm,
      inquirySuccessMessage:
        str(
          m.inquirySuccessMessage,
          DEFAULT_LANDING_CONFIG.manufacturers.inquirySuccessMessage,
          LANDING_LIMITS.BODY_MAX,
        ) || DEFAULT_LANDING_CONFIG.manufacturers.inquirySuccessMessage,
    },
    howItWorks: {
      visible: typeof hw.visible === 'boolean' ? hw.visible : DEFAULT_LANDING_CONFIG.howItWorks.visible,
      title: str(hw.title, DEFAULT_LANDING_CONFIG.howItWorks.title, LANDING_LIMITS.TITLE_MAX),
      steps: mergeCardItems(
        hw.steps,
        DEFAULT_LANDING_CONFIG.howItWorks.steps,
        LANDING_LIMITS.MAX_STEPS,
        'step',
      ),
    },
    updatedAt: src.updatedAt,
    updatedBy: typeof src.updatedBy === 'string' ? clampText(src.updatedBy, LANDING_LIMITS.EMAIL_MAX) : undefined,
  };
}

export function stripLandingConfigForCompare(config: LandingPageConfig): Omit<LandingPageConfig, 'updatedAt' | 'updatedBy'> {
  return {
    brand: { ...config.brand },
    announcement: { ...config.announcement },
    hero: { ...config.hero },
    retailers: {
      ...config.retailers,
      items: config.retailers.items.map((item) => ({ ...item })),
    },
    manufacturers: {
      ...config.manufacturers,
      items: config.manufacturers.items.map((item) => ({ ...item })),
      excelColumns: [...config.manufacturers.excelColumns],
    },
    howItWorks: {
      ...config.howItWorks,
      steps: config.howItWorks.steps.map((step) => ({ ...step })),
    },
  };
}

export function validateLandingConfig(
  config: LandingPageConfig,
): { ok: true; data: Omit<LandingPageConfig, 'updatedAt' | 'updatedBy'> } | { ok: false; error: string } {
  const appName = clampText(config.brand.appName, LANDING_LIMITS.SHORT_MAX);
  if (!appName) return { ok: false, error: 'App Name cannot be empty.' };

  const supportEmail = clampText(config.brand.supportEmail, LANDING_LIMITS.EMAIL_MAX);
  if (!supportEmail || !EMAIL_REGEX.test(supportEmail)) {
    return { ok: false, error: 'Enter a valid Support Email address.' };
  }

  const supportWhatsapp = clampText(config.brand.supportWhatsapp, LANDING_LIMITS.PHONE_MAX);
  if (supportWhatsapp.replace(/\D/g, '').length < 7) {
    return { ok: false, error: 'Enter a valid Support WhatsApp number.' };
  }

  const announcementText = clampText(config.announcement.text, LANDING_LIMITS.TITLE_MAX);
  if (config.announcement.enabled && !announcementText) {
    return { ok: false, error: 'Enter Announcement Banner text or turn the banner off.' };
  }

  const headline = clampText(config.hero.headline, LANDING_LIMITS.TITLE_MAX);
  if (!headline) return { ok: false, error: 'Hero Headline cannot be empty.' };

  const primaryCta = clampText(config.hero.primaryCta, LANDING_LIMITS.CTA_MAX);
  if (!primaryCta) return { ok: false, error: 'Primary CTA button text cannot be empty.' };

  const secondaryCta = clampText(config.hero.secondaryCta, LANDING_LIMITS.CTA_MAX);
  if (!secondaryCta) return { ok: false, error: 'Secondary CTA button text cannot be empty.' };

  if (config.retailers.visible) {
    if (!clampText(config.retailers.title, LANDING_LIMITS.TITLE_MAX)) {
      return { ok: false, error: 'For Retailers title cannot be empty while the section is visible.' };
    }
    for (const item of config.retailers.items) {
      if (!clampText(item.title, LANDING_LIMITS.TITLE_MAX) || !clampText(item.description, LANDING_LIMITS.BODY_MAX)) {
        return { ok: false, error: 'Every Retailer feature card needs both a title and description.' };
      }
    }
  }

  if (config.manufacturers.visible) {
    if (!clampText(config.manufacturers.title, LANDING_LIMITS.TITLE_MAX)) {
      return { ok: false, error: 'For Manufacturers title cannot be empty while the section is visible.' };
    }
    for (const item of config.manufacturers.items) {
      if (!clampText(item.title, LANDING_LIMITS.TITLE_MAX) || !clampText(item.description, LANDING_LIMITS.BODY_MAX)) {
        return { ok: false, error: 'Every Manufacturer benefit card needs both a title and description.' };
      }
    }
    if (!clampText(config.manufacturers.inquirySuccessMessage, LANDING_LIMITS.BODY_MAX)) {
      return { ok: false, error: 'Inquiry success message cannot be empty.' };
    }
  }

  if (config.howItWorks.visible) {
    if (!clampText(config.howItWorks.title, LANDING_LIMITS.TITLE_MAX)) {
      return { ok: false, error: 'How It Works title cannot be empty while the section is visible.' };
    }
    for (const step of config.howItWorks.steps) {
      if (!clampText(step.title, LANDING_LIMITS.TITLE_MAX) || !clampText(step.description, LANDING_LIMITS.BODY_MAX)) {
        return { ok: false, error: 'Every How It Works step needs both a title and description.' };
      }
    }
  }

  return {
    ok: true,
    data: {
      brand: {
        appName: clampUtf8(appName, LANDING_LIMITS.SHORT_MAX),
        tagline: clampUtf8(config.brand.tagline, LANDING_LIMITS.TITLE_MAX),
        supportEmail: clampUtf8(supportEmail, LANDING_LIMITS.EMAIL_MAX),
        supportWhatsapp: clampUtf8(supportWhatsapp, LANDING_LIMITS.PHONE_MAX),
        footerText: clampUtf8(config.brand.footerText, LANDING_LIMITS.TITLE_MAX),
      },
      announcement: {
        enabled: Boolean(config.announcement.enabled),
        text: clampUtf8(announcementText, LANDING_LIMITS.TITLE_MAX),
      },
      hero: {
        badge: clampUtf8(config.hero.badge, LANDING_LIMITS.SHORT_MAX),
        headline: clampUtf8(headline, LANDING_LIMITS.TITLE_MAX),
        subheadline: clampUtf8(config.hero.subheadline, LANDING_LIMITS.BODY_MAX),
        primaryCta: clampUtf8(primaryCta, LANDING_LIMITS.CTA_MAX),
        secondaryCta: clampUtf8(secondaryCta, LANDING_LIMITS.CTA_MAX),
      },
      retailers: {
        visible: Boolean(config.retailers.visible),
        badge: clampUtf8(config.retailers.badge, LANDING_LIMITS.SHORT_MAX),
        title: clampUtf8(config.retailers.title, LANDING_LIMITS.TITLE_MAX),
        subtitle: clampUtf8(config.retailers.subtitle, LANDING_LIMITS.BODY_MAX),
        items: config.retailers.items.slice(0, LANDING_LIMITS.MAX_CARDS).map((item, idx) => ({
          id: clampUtf8(item.id || `ret-${idx + 1}`, 40) || `ret-${idx + 1}`,
          title: clampUtf8(item.title, LANDING_LIMITS.TITLE_MAX),
          description: clampUtf8(item.description, LANDING_LIMITS.BODY_MAX),
        })),
      },
      manufacturers: {
        visible: Boolean(config.manufacturers.visible),
        badge: clampUtf8(config.manufacturers.badge, LANDING_LIMITS.SHORT_MAX),
        title: clampUtf8(config.manufacturers.title, LANDING_LIMITS.TITLE_MAX),
        subtitle: clampUtf8(config.manufacturers.subtitle, LANDING_LIMITS.BODY_MAX),
        items: config.manufacturers.items.slice(0, LANDING_LIMITS.MAX_CARDS).map((item, idx) => ({
          id: clampUtf8(item.id || `mfg-${idx + 1}`, 40) || `mfg-${idx + 1}`,
          title: clampUtf8(item.title, LANDING_LIMITS.TITLE_MAX),
          description: clampUtf8(item.description, LANDING_LIMITS.BODY_MAX),
        })),
        excelColumns: mergeStringArray(
          config.manufacturers.excelColumns,
          [],
          LANDING_LIMITS.MAX_EXCEL_COLUMNS,
          LANDING_LIMITS.COL_MAX,
        ).map((col) => clampUtf8(col, LANDING_LIMITS.COL_MAX)),
        showInquiryForm: Boolean(config.manufacturers.showInquiryForm),
        inquirySuccessMessage: clampUtf8(
          config.manufacturers.inquirySuccessMessage,
          LANDING_LIMITS.BODY_MAX,
        ),
      },
      howItWorks: {
        visible: Boolean(config.howItWorks.visible),
        title: clampUtf8(config.howItWorks.title, LANDING_LIMITS.TITLE_MAX),
        steps: config.howItWorks.steps.slice(0, LANDING_LIMITS.MAX_STEPS).map((step, idx) => ({
          id: clampUtf8(step.id || `step-${idx + 1}`, 40) || `step-${idx + 1}`,
          title: clampUtf8(step.title, LANDING_LIMITS.TITLE_MAX),
          description: clampUtf8(step.description, LANDING_LIMITS.BODY_MAX),
        })),
      },
    },
  };
}

export function formatWhatsappDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

const LEGACY_MANUFACTURER_COPY_RE = /\b(manufacturers?|list your brand|share product excel)\b/i;

/**
 * Ensures the public retailer home landing page never renders legacy manufacturer-centric
 * copy left over in an older Firestore `site_config/landing_page` document.
 */
export function resolveRetailerLandingCopy(config: LandingPageConfig): LandingPageConfig {
  const hasLegacyHeroSub = LEGACY_MANUFACTURER_COPY_RE.test(config.hero.subheadline);
  const hasLegacySecondaryCta = LEGACY_MANUFACTURER_COPY_RE.test(config.hero.secondaryCta);
  const hasLegacyTagline = LEGACY_MANUFACTURER_COPY_RE.test(config.brand.tagline);
  const hasLegacyFooter = LEGACY_MANUFACTURER_COPY_RE.test(config.brand.footerText);
  const hasLegacyHowItWorks = config.howItWorks.steps.some(
    (s) => LEGACY_MANUFACTURER_COPY_RE.test(s.title) || LEGACY_MANUFACTURER_COPY_RE.test(s.description),
  );
  const hasLegacyRetailerItems = config.retailers.items.some((item) =>
    LEGACY_MANUFACTURER_COPY_RE.test(item.description),
  );

  return {
    ...config,
    brand: {
      ...config.brand,
      tagline: hasLegacyTagline ? DEFAULT_LANDING_CONFIG.brand.tagline : config.brand.tagline,
      footerText: hasLegacyFooter ? DEFAULT_LANDING_CONFIG.brand.footerText : config.brand.footerText,
    },
    hero: {
      ...config.hero,
      subheadline: hasLegacyHeroSub ? DEFAULT_LANDING_CONFIG.hero.subheadline : config.hero.subheadline,
      secondaryCta: hasLegacySecondaryCta
        ? DEFAULT_LANDING_CONFIG.hero.secondaryCta
        : config.hero.secondaryCta,
    },
    retailers: {
      ...config.retailers,
      items: hasLegacyRetailerItems
        ? DEFAULT_LANDING_CONFIG.retailers.items
        : config.retailers.items,
    },
    manufacturers: {
      ...config.manufacturers,
      visible: false,
      showInquiryForm: false,
    },
    howItWorks: hasLegacyHowItWorks
      ? {
          ...config.howItWorks,
          title: DEFAULT_LANDING_CONFIG.howItWorks.title,
          steps: DEFAULT_LANDING_CONFIG.howItWorks.steps,
        }
      : config.howItWorks,
  };
}

