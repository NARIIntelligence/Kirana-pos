import type {
  LandingCmsCardItem,
  ManufacturerCmsConfig,
  ResellerFaqItem,
} from '../types/models';
import { LANDING_LIMITS, MANUFACTURER_CMS_LIMITS } from '../types/models';
import { clampText } from './format';
import { clampUtf8 } from './landingDefaults';

export const DEFAULT_MANUFACTURER_CMS_CONFIG: ManufacturerCmsConfig = {
  hero: {
    badge: 'B2B Retail Intelligence · Privacy-First POS Network',
    headline: 'Live Retail Sell-Out & Market Share Intelligence for Your Brands.',
    subheadline:
      'Track SKU-level movement, MRP realization, and pincode-level white-space across independent Indian retailers—powered by real POS scans and protected by a zero-competitor-exposure privacy firewall.',
    primaryCta: 'Request Brand Access',
    secondaryCta: 'Manufacturer Sign In',
    trustNote: 'Super Admin-verified brand & keyword scoping · Zero competitor SKU leaks · Real-time catalog sync',
  },
  capabilities: {
    visible: true,
    badge: 'Enterprise Capabilities',
    title: 'Built for FMCG, Cosmetics & Consumer Brand Teams',
    subtitle:
      'One executive workspace uniting global barcode catalog sync, hyperlocal retail telemetry, and grounded AI market analysis.',
    items: [
      {
        id: 'mcap-1',
        title: 'Hyperlocal Sell-Out Tracking',
        description:
          'Analyze real POS bill volume, revenue, velocity per store, and period-over-period growth by State, City, single Pincode, or custom Pincode Cluster.',
      },
      {
        id: 'mcap-2',
        title: 'MRP Realization & Discount Alerts',
        description:
          'Spot retailers selling heavily below MRP or above pack price across your approved brand SKUs before channel erosion impacts distribution.',
      },
      {
        id: 'mcap-3',
        title: 'White-Space Distribution Discovery',
        description:
          'Identify active stores selling your product category that do not yet carry your brand—tiered by volume without exposing any competitor names.',
      },
      {
        id: 'mcap-4',
        title: 'Instant Global Catalog Sync',
        description:
          'Update pack sizes, MRPs, descriptions, and imagery across your assigned SKUs once and push changes live to every connected retailer billing counter.',
      },
      {
        id: 'mcap-5',
        title: 'Keyword-Scoped Governance',
        description:
          'Super Admin approves exact company names, brands, and boundary-matched keywords with exclusion rules so your team always sees every matching listing automatically.',
      },
      {
        id: 'mcap-6',
        title: 'Tool-Grounded AI Market Analyst',
        description:
          'Ask plain-English questions about your top SKUs, underperforming pincodes, or dormant listings. Every number is queried directly from your privacy-scoped ledger.',
      },
    ],
  },
  privacyFirewall: {
    visible: true,
    badge: 'Hard Confidentiality Architecture',
    title: 'Two-Tier Privacy Firewall Built Into Every Query',
    subtitle:
      'Designed so competing FMCG manufacturers can share the same retail POS infrastructure with complete mathematical confidence.',
    pillars: [
      {
        id: 'mpil-1',
        title: 'Tier 1: Strictly Scoped Own-Brand View',
        description:
          'Store-level, SKU-level, and MRP realization drilldowns return exclusively products matching your Super Admin-approved keywords, brands, and legal entity.',
      },
      {
        id: 'mpil-2',
        title: 'Tier 2: k-Anonymity Category Benchmarks',
        description:
          'Market share, category rank, and Weighted ACV appear only when at least 3 distinct companies and 3 active stores participate in the selected geography.',
      },
      {
        id: 'mpil-3',
        title: 'Zero Competitor Exposure Guarantee',
        description:
          'Competitor brand names, SKU names, barcodes, and individual store revenues are stripped server-side before payloads reach charts, CSV exports, or the AI analyst.',
      },
    ],
  },
  analyticsShowcase: {
    visible: true,
    title: 'Decision-Grade Views Designed for Wide-Screen Analysis',
    subtitle:
      'Switch effortlessly between Executive Overview, Territory Benchmarks, Retailer & SKU Drilldowns, and your Global Catalog.',
    metrics: [
      {
        id: 'mmet-1',
        title: 'State · City · Pincode',
        description: 'Multi-level geographic slicing with saved custom Pincode Clusters for sales territories.',
      },
      {
        id: 'mmet-2',
        title: '≥ 3 Companies & Stores',
        description: 'Automatic benchmark suppression whenever a narrow filter could reveal another brand.',
      },
      {
        id: 'mmet-3',
        title: 'Barcode-Level Precision',
        description: 'Variant-aware tracking across individual pack sizes, units, and EAN codes.',
      },
      {
        id: 'mmet-4',
        title: 'Structured AI Audit Trail',
        description: 'Every AI Analyst response includes the exact tools queried, date window, and suppression status.',
      },
    ],
  },
  howItWorks: {
    visible: true,
    title: 'From Brand Inquiry to Live Territory Intelligence',
    subtitle: 'Three verified onboarding steps—zero technical integration required.',
    steps: [
      {
        id: 'mstep-1',
        title: 'Submit Brand Onboarding Request',
        description:
          'Share your company name, primary categories, and approximate SKU count. Create your Manufacturer Portal login to prepare your workspace.',
      },
      {
        id: 'mstep-2',
        title: 'Super Admin Verification & Keyword Scoping',
        description:
          'QuickBill Admin verifies your brand ownership and configures your approved company, brand, and keyword scope (plus any exclusions) with instant match preview.',
      },
      {
        id: 'mstep-3',
        title: 'Monitor Live POS Demand & Manage Catalog',
        description:
          'Log in to review sell-out velocity, click into retailer-level SKU movement, manage your global listings, and query the AI Market Analyst.',
      },
    ],
  },
  inquiry: {
    visible: true,
    title: 'Request Manufacturer Portal Access',
    subtitle:
      'Tell us about your company and SKU portfolio. Our admin team verifies brand ownership before activating live analytics access.',
    successMessage:
      'Thank you! Your brand onboarding request has been submitted to the QuickBill Admin team for verification.',
  },
  faqs: {
    visible: true,
    title: 'Frequently Asked Questions',
    items: [
      {
        id: 'mfaq-1',
        question: 'Can another manufacturer ever see our brand sales or SKU pricing?',
        answer:
          'No. Server-side authorization enforces approved keyword and company isolation before any query executes. Competitor brand names, SKU names, and store-level competitor sales are never returned to client payloads, exports, or AI prompts.',
      },
      {
        id: 'mfaq-2',
        question: 'How do new products added by QuickBill Admin appear in our portal?',
        answer:
          'Whenever Admin adds or updates products matching your Super Admin-approved keywords, your Global Catalog view and POS sales analytics sync automatically in real time.',
      },
      {
        id: 'mfaq-3',
        question: 'What happens if a narrow pincode has fewer than 3 companies or 3 stores?',
        answer:
          'Your own-brand sales and store drilldowns remain visible, while cross-company category share benchmarks are automatically suppressed until you widen to a Pincode Cluster, City, or State.',
      },
      {
        id: 'mfaq-4',
        question: 'Can our brand team update MRPs or pack details directly?',
        answer:
          'Yes. Active manufacturers can add or update products strictly inside their approved scope, and changes sync immediately to connected retail counters.',
      },
    ],
  },
  ctaBanner: {
    headline: 'Bring real-time retail visibility to your brand portfolio.',
    subtext:
      'Join QuickBill as a verified manufacturer partner to manage your global SKU catalog and analyze privacy-safe POS sell-out across Indian territories.',
    buttonLabel: 'Request Brand Access',
  },
};

function str(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== 'string') return fallback;
  return clampUtf8(val, maxLen);
}

function mergeCards(
  raw: unknown,
  fallback: LandingCmsCardItem[],
  maxItems: number,
  prefix: string,
): LandingCmsCardItem[] {
  if (!Array.isArray(raw)) return fallback.map((x) => ({ ...x }));
  const out: LandingCmsCardItem[] = [];
  for (let i = 0; i < Math.min(raw.length, maxItems); i++) {
    const rec = raw[i] as Record<string, unknown> | null;
    if (!rec || typeof rec !== 'object') continue;
    out.push({
      id: str(rec.id, `${prefix}-${i + 1}`, 40) || `${prefix}-${i + 1}`,
      title: str(rec.title, '', LANDING_LIMITS.TITLE_MAX),
      description: str(rec.description, '', LANDING_LIMITS.BODY_MAX),
    });
  }
  return out;
}

function mergeFaqs(raw: unknown): ResellerFaqItem[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_MANUFACTURER_CMS_CONFIG.faqs.items.map((f) => ({ ...f }));
  }
  const out: ResellerFaqItem[] = [];
  for (let i = 0; i < Math.min(raw.length, MANUFACTURER_CMS_LIMITS.MAX_FAQS); i++) {
    const rec = raw[i] as Record<string, unknown> | null;
    if (!rec || typeof rec !== 'object') continue;
    out.push({
      id: str(rec.id, `mfaq-${i + 1}`, 40) || `mfaq-${i + 1}`,
      question: str(rec.question, '', LANDING_LIMITS.TITLE_MAX),
      answer: str(rec.answer, '', LANDING_LIMITS.BODY_MAX),
    });
  }
  return out;
}

export function mergeManufacturerCmsConfig(
  raw?: Partial<ManufacturerCmsConfig> | null,
): ManufacturerCmsConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_MANUFACTURER_CMS_CONFIG;
  const h = src.hero && typeof src.hero === 'object' ? src.hero : ({} as Partial<ManufacturerCmsConfig['hero']>);
  const cap =
    src.capabilities && typeof src.capabilities === 'object'
      ? src.capabilities
      : ({} as Partial<ManufacturerCmsConfig['capabilities']>);
  const pf =
    src.privacyFirewall && typeof src.privacyFirewall === 'object'
      ? src.privacyFirewall
      : ({} as Partial<ManufacturerCmsConfig['privacyFirewall']>);
  const sh =
    src.analyticsShowcase && typeof src.analyticsShowcase === 'object'
      ? src.analyticsShowcase
      : ({} as Partial<ManufacturerCmsConfig['analyticsShowcase']>);
  const hw =
    src.howItWorks && typeof src.howItWorks === 'object'
      ? src.howItWorks
      : ({} as Partial<ManufacturerCmsConfig['howItWorks']>);
  const inq =
    src.inquiry && typeof src.inquiry === 'object'
      ? src.inquiry
      : ({} as Partial<ManufacturerCmsConfig['inquiry']>);
  const fq =
    src.faqs && typeof src.faqs === 'object'
      ? src.faqs
      : ({} as Partial<ManufacturerCmsConfig['faqs']>);
  const cta =
    src.ctaBanner && typeof src.ctaBanner === 'object'
      ? src.ctaBanner
      : ({} as Partial<ManufacturerCmsConfig['ctaBanner']>);

  return {
    hero: {
      badge: str(h.badge, d.hero.badge, LANDING_LIMITS.SHORT_MAX),
      headline: str(h.headline, d.hero.headline, LANDING_LIMITS.TITLE_MAX) || d.hero.headline,
      subheadline: str(h.subheadline, d.hero.subheadline, LANDING_LIMITS.BODY_MAX),
      primaryCta: str(h.primaryCta, d.hero.primaryCta, LANDING_LIMITS.CTA_MAX) || d.hero.primaryCta,
      secondaryCta:
        str(h.secondaryCta, d.hero.secondaryCta, LANDING_LIMITS.CTA_MAX) || d.hero.secondaryCta,
      trustNote: str(h.trustNote, d.hero.trustNote, LANDING_LIMITS.TITLE_MAX),
    },
    capabilities: {
      visible: typeof cap.visible === 'boolean' ? cap.visible : d.capabilities.visible,
      badge: str(cap.badge, d.capabilities.badge, LANDING_LIMITS.SHORT_MAX),
      title: str(cap.title, d.capabilities.title, LANDING_LIMITS.TITLE_MAX),
      subtitle: str(cap.subtitle, d.capabilities.subtitle, LANDING_LIMITS.BODY_MAX),
      items: mergeCards(cap.items, d.capabilities.items, MANUFACTURER_CMS_LIMITS.MAX_CAPABILITIES, 'mcap'),
    },
    privacyFirewall: {
      visible: typeof pf.visible === 'boolean' ? pf.visible : d.privacyFirewall.visible,
      badge: str(pf.badge, d.privacyFirewall.badge, LANDING_LIMITS.SHORT_MAX),
      title: str(pf.title, d.privacyFirewall.title, LANDING_LIMITS.TITLE_MAX),
      subtitle: str(pf.subtitle, d.privacyFirewall.subtitle, LANDING_LIMITS.BODY_MAX),
      pillars: mergeCards(
        pf.pillars,
        d.privacyFirewall.pillars,
        MANUFACTURER_CMS_LIMITS.MAX_PILLARS,
        'mpil',
      ),
    },
    analyticsShowcase: {
      visible: typeof sh.visible === 'boolean' ? sh.visible : d.analyticsShowcase.visible,
      title: str(sh.title, d.analyticsShowcase.title, LANDING_LIMITS.TITLE_MAX),
      subtitle: str(sh.subtitle, d.analyticsShowcase.subtitle, LANDING_LIMITS.BODY_MAX),
      metrics: mergeCards(
        sh.metrics,
        d.analyticsShowcase.metrics,
        MANUFACTURER_CMS_LIMITS.MAX_METRICS,
        'mmet',
      ),
    },
    howItWorks: {
      visible: typeof hw.visible === 'boolean' ? hw.visible : d.howItWorks.visible,
      title: str(hw.title, d.howItWorks.title, LANDING_LIMITS.TITLE_MAX),
      subtitle: str(hw.subtitle, d.howItWorks.subtitle, LANDING_LIMITS.BODY_MAX),
      steps: mergeCards(hw.steps, d.howItWorks.steps, MANUFACTURER_CMS_LIMITS.MAX_STEPS, 'mstep'),
    },
    inquiry: {
      visible: typeof inq.visible === 'boolean' ? inq.visible : d.inquiry.visible,
      title: str(inq.title, d.inquiry.title, LANDING_LIMITS.TITLE_MAX),
      subtitle: str(inq.subtitle, d.inquiry.subtitle, LANDING_LIMITS.BODY_MAX),
      successMessage:
        str(inq.successMessage, d.inquiry.successMessage, LANDING_LIMITS.BODY_MAX) ||
        d.inquiry.successMessage,
    },
    faqs: {
      visible: typeof fq.visible === 'boolean' ? fq.visible : d.faqs.visible,
      title: str(fq.title, d.faqs.title, LANDING_LIMITS.TITLE_MAX),
      items: mergeFaqs(fq.items),
    },
    ctaBanner: {
      headline: str(cta.headline, d.ctaBanner.headline, LANDING_LIMITS.TITLE_MAX) || d.ctaBanner.headline,
      subtext: str(cta.subtext, d.ctaBanner.subtext, LANDING_LIMITS.BODY_MAX),
      buttonLabel:
        str(cta.buttonLabel, d.ctaBanner.buttonLabel, LANDING_LIMITS.CTA_MAX) ||
        d.ctaBanner.buttonLabel,
    },
    updatedAt: src.updatedAt,
    updatedBy: typeof src.updatedBy === 'string' ? clampText(src.updatedBy, LANDING_LIMITS.EMAIL_MAX) : undefined,
  };
}

export function stripManufacturerCmsForCompare(
  config: ManufacturerCmsConfig,
): Omit<ManufacturerCmsConfig, 'updatedAt' | 'updatedBy'> {
  return {
    hero: { ...config.hero },
    capabilities: { ...config.capabilities, items: config.capabilities.items.map((x) => ({ ...x })) },
    privacyFirewall: {
      ...config.privacyFirewall,
      pillars: config.privacyFirewall.pillars.map((x) => ({ ...x })),
    },
    analyticsShowcase: {
      ...config.analyticsShowcase,
      metrics: config.analyticsShowcase.metrics.map((x) => ({ ...x })),
    },
    howItWorks: { ...config.howItWorks, steps: config.howItWorks.steps.map((x) => ({ ...x })) },
    inquiry: { ...config.inquiry },
    faqs: { ...config.faqs, items: config.faqs.items.map((x) => ({ ...x })) },
    ctaBanner: { ...config.ctaBanner },
  };
}

export function validateManufacturerCmsConfig(
  config: ManufacturerCmsConfig,
):
  | { ok: true; data: Omit<ManufacturerCmsConfig, 'updatedAt' | 'updatedBy'> }
  | { ok: false; error: string } {
  if (!clampText(config.hero.headline, LANDING_LIMITS.TITLE_MAX)) {
    return { ok: false, error: 'Manufacturer hero headline cannot be empty.' };
  }
  if (!clampText(config.hero.primaryCta, LANDING_LIMITS.CTA_MAX)) {
    return { ok: false, error: 'Primary CTA text cannot be empty.' };
  }
  if (!clampText(config.inquiry.successMessage, LANDING_LIMITS.BODY_MAX)) {
    return { ok: false, error: 'Inquiry success message cannot be empty.' };
  }
  const stripped = stripManufacturerCmsForCompare(config);
  return { ok: true, data: stripped };
}
