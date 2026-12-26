import { LANDING_LIMITS, LandingCmsCardItem, LandingPageConfig } from '../types/models';
import { clampText } from './format';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const DEFAULT_LANDING_CONFIG: LandingPageConfig = {
  brand: {
    appName: 'QuickBill POS',
    tagline: 'Simple Retail POS · Global Manufacturer Catalog',
    supportEmail: 'catalog@quickbillpos.in',
    supportWhatsapp: '+91 98765 43210',
    footerText: 'Fast Barcode POS Billing · Global Manufacturer Catalog',
  },
  announcement: {
    enabled: false,
    text: '',
  },
  hero: {
    badge: 'Just ₹99/month • Save 10% on Yearly Plan',
    headline: 'Fast Barcode POS Billing Powered by One Global Product Catalog.',
    subheadline:
      'Built for Kirana, Cosmetics, FMCG & small retail shops. Scan barcodes, bill in seconds, track wholesale profit & loss—with simple UPI monthly or yearly plans. Manufacturers list once; every retailer bills effortlessly.',
    primaryCta: 'Start Retailer Account',
    secondaryCta: 'List Your Brand / Share Product Excel',
  },
  retailers: {
    visible: true,
    badge: 'For Retailers — Kirana, Cosmetics, FMCG & General Stores',
    title: 'Everything You Need at the Billing Counter — Simple & Affordable',
    subtitle:
      'Open your counter in under a minute. Activate with instant UPI payment and stream verified products straight from the live global catalog.',
    items: [
      {
        id: 'ret-1',
        title: 'Pre-Loaded Global Product List',
        description:
          'Stop typing thousands of product names, MRPs, and barcodes manually—items from manufacturers are ready to scan immediately.',
      },
      {
        id: 'ret-2',
        title: 'Instant USB & Barcode Billing',
        description:
          'Plug in any barcode scanner, scan items, adjust quantity with keyboard shortcuts, and print 80mm thermal receipts in seconds.',
      },
      {
        id: 'ret-3',
        title: 'Your Own Selling Prices',
        description:
          'Keep full control over your shop’s selling price and stock levels while global MRP updates flow live from the catalog.',
      },
      {
        id: 'ret-4',
        title: 'Wholesale Bills & Stock Auto-Update',
        description:
          'Record distributor purchase invoices and automatically increment on-hand inventory and wholesale unit costs.',
      },
      {
        id: 'ret-5',
        title: 'Live Profit & Loss',
        description:
          'Know your exact revenue, cost of goods sold, and net margin across Cash, UPI, and Card bills for any date range.',
      },
      {
        id: 'ret-6',
        title: 'Fast & Installable Web App',
        description:
          'Works smoothly on Desktop and Android with local offline caching, thermal print formatting, and zero setup overhead.',
      },
    ],
  },
  manufacturers: {
    visible: true,
    badge: 'For Manufacturers & Brands',
    title: 'Get Your Products Ready at Every Retail Billing Counter — At Zero Cost.',
    subtitle:
      'No login accounts to maintain, no technical setup, no listing fees. Simply share your official product Excel sheet once—our team lists it to our global catalog so every retailer using QuickBill can scan and bill your products from day one.',
    items: [
      {
        id: 'mfg-1',
        title: 'Zero-Friction Shelf-to-Counter Readiness',
        description:
          'When retailers buy your products from distributors, your barcodes and names are already ready in their POS—speeding up checkout and repeat orders.',
      },
      {
        id: 'mfg-2',
        title: '100% Accurate Brand & MRP Data',
        description:
          'Prevent manual spelling mistakes, wrong MRPs, and outdated pack sizes by keeping your official product details verified at the source.',
      },
      {
        id: 'mfg-3',
        title: 'Instant Global Catalog Updates',
        description:
          'Launch a new SKU or revise an MRP? Share an updated sheet anytime and every connected store receives the update live.',
      },
      {
        id: 'mfg-4',
        title: 'Zero Onboarding Effort',
        description:
          'No portals, passwords, or ERP integrations required. Send an Excel sheet or ask our catalog team to collect it.',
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
    showInquiryForm: true,
    inquirySuccessMessage:
      'Thank you! Our catalog team will contact you to collect your Excel sheet and list your products globally.',
  },
  howItWorks: {
    visible: true,
    title: 'One Shared Catalog. Thousands of Fast Billing Counters.',
    steps: [
      {
        id: 'step-1',
        title: 'Manufacturers Share Product Sheet',
        description:
          'Brands send their official product Excel sheet once—without creating accounts or managing portals.',
      },
      {
        id: 'step-2',
        title: 'Global Inventory Syncs Live',
        description:
          'Verified barcodes, names, brands, MRPs, and expiry details stream immediately to every connected retailer workspace.',
      },
      {
        id: 'step-3',
        title: 'Retailers Scan & Bill Immediately',
        description:
          'Shop owners scan barcodes at the counter, set local prices and stock, print 80mm receipts, and track real P&L.',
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
