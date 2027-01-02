import type {
  LandingCmsCardItem,
  ResellerCmsConfig,
  ResellerFaqItem,
  ResellerTeamPreset,
} from '../types/models';
import { RESELLER_CMS_LIMITS, LANDING_LIMITS } from '../types/models';
import { clampText } from './format';
import { clampUtf8 } from './landingDefaults';

export const DEFAULT_RESELLER_CMS_CONFIG: ResellerCmsConfig = {
  hero: {
    badge: 'QuickBill Partner Program · Direct UPI Payouts',
    headline: 'Earn 60% on First Sale · 50% Ongoing on Every Renewal.',
    subheadline:
      'Help Kirana, Cosmetics, FMCG, and general store owners switch to fast barcode POS billing. Share your unique referral link and earn 60% on their first paid software subscription and 50% ongoing on every renewal (strictly on net ex-GST software revenue; excludes GST & hardware kits).',
    primaryCta: 'Join as Reseller Partner',
    secondaryCta: 'Reseller Login',
  },
  calculator: {
    heading: 'See what you can earn.',
    subtext:
      'Pick your team size, adjust the slider. Estimates show both first-sale (60%) and ongoing renewal (50%) earnings strictly on net ex-GST software subscription revenue.',
    sliderLabel: 'Retailers onboarded per month',
    teamPresets: [
      { id: 'solo', label: 'Just me', min: 1, max: 50, defaultValue: 10 },
      { id: 'small', label: 'Small team', min: 10, max: 200, defaultValue: 40 },
      { id: 'large', label: 'Large team (4+)', min: 25, max: 500, defaultValue: 100 },
    ],
  },
  benefits: {
    visible: true,
    title: 'Why Retail Agents & Field Sales Teams Partner with QuickBill',
    subtitle:
      'Simple referral link tracking, transparent live payouts, and a product shops actually use every day at the billing counter.',
    items: [
      {
        id: 'ben-1',
        title: '60% First Sale · 50% Ongoing Renewals',
        description:
          'Earn 60% on every retailer’s first verified paid software subscription and 50% ongoing on every subsequent renewal—logged live on net ex-GST software revenue for fast UPI settlement.',
      },
      {
        id: 'ben-2',
        title: 'Instant Referral Link & Code',
        description:
          'Register once to get your personal link and referral code. Share it over WhatsApp during shop visits—attribution happens automatically.',
      },
      {
        id: 'ben-3',
        title: 'Real-Time Retailer Dashboard',
        description:
          'Track every onboarded shop, see active vs pending renewals, and audit every commission UTR reference in one clean portal.',
      },
      {
        id: 'ben-4',
        title: 'Easy Pitch for Local Shops',
        description:
          'Pre-loaded global FMCG barcodes, 80mm thermal receipts, wholesale P&L tracking, and affordable monthly or yearly plans make closing simple.',
      },
    ],
  },
  howItWorks: {
    visible: true,
    title: 'How Reseller Payouts Work',
    steps: [
      {
        id: 'rstep-1',
        title: 'Register & Get Your Referral Link',
        description:
          'Sign up in under a minute with your phone, city, and payout UPI ID. Your unique referral code and WhatsApp share link activate right away.',
      },
      {
        id: 'rstep-2',
        title: 'Onboard Retail Shops',
        description:
          'Share your link with shop owners so they sign up tagged to your code and complete their monthly or yearly UPI subscription payment.',
      },
      {
        id: 'rstep-3',
        title: 'Receive Commission to Your UPI',
        description:
          'Once Super Admin verifies the shop’s active software payment, your 60% first-sale or 50% renewal commission (net ex-GST) unlocks in your ledger and settles directly to your UPI ID with a UTR receipt.',
      },
    ],
  },
  training: {
    visible: true,
    title: 'Partner Onboarding & Sales Training Video',
    description:
      'Watch this short walkthrough to learn how to demo QuickBill POS at a retail counter, share your referral link, and track payouts.',
  },
  faqs: {
    visible: true,
    title: 'Frequently Asked Questions',
    items: [
      {
        id: 'faq-1',
        question: 'Is there any joining fee to become a Reseller Partner?',
        answer:
          'No. Partner registration is completely free—just create your reseller account with your payout UPI ID and start sharing your referral link.',
      },
      {
        id: 'faq-2',
        question: 'How does the 60% first-sale and 50% renewal commission work?',
        answer:
          'You earn 60% on a referred retailer’s first approved software subscription payment and 50% ongoing on every subsequent renewal. All commissions are calculated strictly on net ex-GST software revenue (never on GST or gross hardware kit prices) and unlock once active billing is verified.',
      },
      {
        id: 'faq-3',
        question: 'How do I receive my payout?',
        answer:
          'Payouts are sent directly to the UPI ID saved in your Reseller Profile, and the payout UTR number is recorded right inside your Earnings & Payouts tab.',
      },
    ],
  },
  ctaBanner: {
    headline: 'Ready to start earning with local retail shops?',
    subtext:
      'Create your reseller partner account now to unlock your unique referral link, live tracking dashboard, and direct UPI payouts.',
    buttonLabel: 'Join as Reseller Partner',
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

function mergePresets(raw: unknown): ResellerTeamPreset[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_RESELLER_CMS_CONFIG.calculator.teamPresets.map((p) => ({ ...p }));
  }
  const out: ResellerTeamPreset[] = [];
  for (let i = 0; i < Math.min(raw.length, RESELLER_CMS_LIMITS.MAX_TEAM_PRESETS); i++) {
    const rec = raw[i] as Record<string, unknown> | null;
    if (!rec || typeof rec !== 'object') continue;
    const min = Math.max(1, Math.round(Number(rec.min) || 1));
    const max = Math.max(min + 1, Math.round(Number(rec.max) || min + 10));
    const def = Math.min(max, Math.max(min, Math.round(Number(rec.defaultValue) || min)));
    out.push({
      id: str(rec.id, `preset-${i + 1}`, 40) || `preset-${i + 1}`,
      label: str(rec.label, `Team ${i + 1}`, 60) || `Team ${i + 1}`,
      min,
      max,
      defaultValue: def,
    });
  }
  return out.length > 0
    ? out
    : DEFAULT_RESELLER_CMS_CONFIG.calculator.teamPresets.map((p) => ({ ...p }));
}

function mergeFaqs(raw: unknown): ResellerFaqItem[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_RESELLER_CMS_CONFIG.faqs.items.map((f) => ({ ...f }));
  }
  const out: ResellerFaqItem[] = [];
  for (let i = 0; i < Math.min(raw.length, RESELLER_CMS_LIMITS.MAX_FAQS); i++) {
    const rec = raw[i] as Record<string, unknown> | null;
    if (!rec || typeof rec !== 'object') continue;
    out.push({
      id: str(rec.id, `faq-${i + 1}`, 40) || `faq-${i + 1}`,
      question: str(rec.question, '', LANDING_LIMITS.TITLE_MAX),
      answer: str(rec.answer, '', LANDING_LIMITS.BODY_MAX),
    });
  }
  return out;
}

export function mergeResellerCmsConfig(
  raw?: Partial<ResellerCmsConfig> | null,
): ResellerCmsConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const h = src.hero && typeof src.hero === 'object' ? src.hero : ({} as Partial<ResellerCmsConfig['hero']>);
  const c =
    src.calculator && typeof src.calculator === 'object'
      ? src.calculator
      : ({} as Partial<ResellerCmsConfig['calculator']>);
  const b =
    src.benefits && typeof src.benefits === 'object'
      ? src.benefits
      : ({} as Partial<ResellerCmsConfig['benefits']>);
  const hw =
    src.howItWorks && typeof src.howItWorks === 'object'
      ? src.howItWorks
      : ({} as Partial<ResellerCmsConfig['howItWorks']>);
  const t =
    src.training && typeof src.training === 'object'
      ? src.training
      : ({} as Partial<ResellerCmsConfig['training']>);
  const f =
    src.faqs && typeof src.faqs === 'object'
      ? src.faqs
      : ({} as Partial<ResellerCmsConfig['faqs']>);
  const cta =
    src.ctaBanner && typeof src.ctaBanner === 'object'
      ? src.ctaBanner
      : ({} as Partial<ResellerCmsConfig['ctaBanner']>);

  return {
    hero: {
      badge: str(h.badge, DEFAULT_RESELLER_CMS_CONFIG.hero.badge, LANDING_LIMITS.SHORT_MAX),
      headline:
        str(h.headline, DEFAULT_RESELLER_CMS_CONFIG.hero.headline, LANDING_LIMITS.TITLE_MAX) ||
        DEFAULT_RESELLER_CMS_CONFIG.hero.headline,
      subheadline: str(h.subheadline, DEFAULT_RESELLER_CMS_CONFIG.hero.subheadline, LANDING_LIMITS.BODY_MAX),
      primaryCta:
        str(h.primaryCta, DEFAULT_RESELLER_CMS_CONFIG.hero.primaryCta, LANDING_LIMITS.CTA_MAX) ||
        DEFAULT_RESELLER_CMS_CONFIG.hero.primaryCta,
      secondaryCta:
        str(h.secondaryCta, DEFAULT_RESELLER_CMS_CONFIG.hero.secondaryCta, LANDING_LIMITS.CTA_MAX) ||
        DEFAULT_RESELLER_CMS_CONFIG.hero.secondaryCta,
    },
    calculator: {
      heading:
        str(c.heading, DEFAULT_RESELLER_CMS_CONFIG.calculator.heading, LANDING_LIMITS.TITLE_MAX) ||
        DEFAULT_RESELLER_CMS_CONFIG.calculator.heading,
      subtext: str(c.subtext, DEFAULT_RESELLER_CMS_CONFIG.calculator.subtext, LANDING_LIMITS.BODY_MAX),
      sliderLabel:
        str(c.sliderLabel, DEFAULT_RESELLER_CMS_CONFIG.calculator.sliderLabel, LANDING_LIMITS.SHORT_MAX) ||
        DEFAULT_RESELLER_CMS_CONFIG.calculator.sliderLabel,
      teamPresets: mergePresets(c.teamPresets),
    },
    benefits: {
      visible: typeof b.visible === 'boolean' ? b.visible : DEFAULT_RESELLER_CMS_CONFIG.benefits.visible,
      title: str(b.title, DEFAULT_RESELLER_CMS_CONFIG.benefits.title, LANDING_LIMITS.TITLE_MAX),
      subtitle: str(b.subtitle, DEFAULT_RESELLER_CMS_CONFIG.benefits.subtitle, LANDING_LIMITS.BODY_MAX),
      items: mergeCards(
        b.items,
        DEFAULT_RESELLER_CMS_CONFIG.benefits.items,
        RESELLER_CMS_LIMITS.MAX_BENEFITS,
        'ben',
      ),
    },
    howItWorks: {
      visible:
        typeof hw.visible === 'boolean' ? hw.visible : DEFAULT_RESELLER_CMS_CONFIG.howItWorks.visible,
      title: str(hw.title, DEFAULT_RESELLER_CMS_CONFIG.howItWorks.title, LANDING_LIMITS.TITLE_MAX),
      steps: mergeCards(
        hw.steps,
        DEFAULT_RESELLER_CMS_CONFIG.howItWorks.steps,
        RESELLER_CMS_LIMITS.MAX_STEPS,
        'rstep',
      ),
    },
    training: {
      visible: typeof t.visible === 'boolean' ? t.visible : DEFAULT_RESELLER_CMS_CONFIG.training.visible,
      title: str(t.title, DEFAULT_RESELLER_CMS_CONFIG.training.title, LANDING_LIMITS.TITLE_MAX),
      description: str(t.description, DEFAULT_RESELLER_CMS_CONFIG.training.description, LANDING_LIMITS.BODY_MAX),
    },
    faqs: {
      visible: typeof f.visible === 'boolean' ? f.visible : DEFAULT_RESELLER_CMS_CONFIG.faqs.visible,
      title: str(f.title, DEFAULT_RESELLER_CMS_CONFIG.faqs.title, LANDING_LIMITS.TITLE_MAX),
      items: mergeFaqs(f.items),
    },
    ctaBanner: {
      headline:
        str(cta.headline, DEFAULT_RESELLER_CMS_CONFIG.ctaBanner.headline, LANDING_LIMITS.TITLE_MAX) ||
        DEFAULT_RESELLER_CMS_CONFIG.ctaBanner.headline,
      subtext: str(cta.subtext, DEFAULT_RESELLER_CMS_CONFIG.ctaBanner.subtext, LANDING_LIMITS.BODY_MAX),
      buttonLabel:
        str(cta.buttonLabel, DEFAULT_RESELLER_CMS_CONFIG.ctaBanner.buttonLabel, LANDING_LIMITS.CTA_MAX) ||
        DEFAULT_RESELLER_CMS_CONFIG.ctaBanner.buttonLabel,
    },
    updatedAt: src.updatedAt,
    updatedBy: typeof src.updatedBy === 'string' ? clampText(src.updatedBy, LANDING_LIMITS.EMAIL_MAX) : undefined,
  };
}

export function stripResellerCmsForCompare(
  config: ResellerCmsConfig,
): Omit<ResellerCmsConfig, 'updatedAt' | 'updatedBy'> {
  return {
    hero: { ...config.hero },
    calculator: {
      ...config.calculator,
      teamPresets: config.calculator.teamPresets.map((p) => ({ ...p })),
    },
    benefits: {
      ...config.benefits,
      items: config.benefits.items.map((item) => ({ ...item })),
    },
    howItWorks: {
      ...config.howItWorks,
      steps: config.howItWorks.steps.map((s) => ({ ...s })),
    },
    training: { ...config.training },
    faqs: {
      ...config.faqs,
      items: config.faqs.items.map((f) => ({ ...f })),
    },
    ctaBanner: { ...config.ctaBanner },
  };
}

export function validateResellerCmsConfig(
  config: ResellerCmsConfig,
):
  | { ok: true; data: Omit<ResellerCmsConfig, 'updatedAt' | 'updatedBy'> }
  | { ok: false; error: string } {
  if (!clampText(config.hero.headline, LANDING_LIMITS.TITLE_MAX)) {
    return { ok: false, error: 'Reseller Hero headline cannot be empty.' };
  }
  if (!clampText(config.hero.primaryCta, LANDING_LIMITS.CTA_MAX)) {
    return { ok: false, error: 'Primary CTA text cannot be empty.' };
  }
  if (!clampText(config.calculator.heading, LANDING_LIMITS.TITLE_MAX)) {
    return { ok: false, error: 'Earnings calculator heading cannot be empty.' };
  }
  if (config.calculator.teamPresets.length === 0) {
    return { ok: false, error: 'Add at least one team size preset for the calculator.' };
  }
  for (const preset of config.calculator.teamPresets) {
    if (!clampText(preset.label, 60)) {
      return { ok: false, error: 'Every team size preset requires a label.' };
    }
    if (preset.min < 1 || preset.max <= preset.min) {
      return { ok: false, error: `Preset "${preset.label}" must have max greater than min.` };
    }
  }
  if (config.benefits.visible) {
    for (const item of config.benefits.items) {
      if (!clampText(item.title, LANDING_LIMITS.TITLE_MAX) || !clampText(item.description, LANDING_LIMITS.BODY_MAX)) {
        return { ok: false, error: 'Every partner benefit card needs both a title and description.' };
      }
    }
  }
  if (config.howItWorks.visible) {
    for (const step of config.howItWorks.steps) {
      if (!clampText(step.title, LANDING_LIMITS.TITLE_MAX) || !clampText(step.description, LANDING_LIMITS.BODY_MAX)) {
        return { ok: false, error: 'Every payout step needs both a title and description.' };
      }
    }
  }
  if (config.faqs.visible) {
    for (const faq of config.faqs.items) {
      if (!clampText(faq.question, LANDING_LIMITS.TITLE_MAX) || !clampText(faq.answer, LANDING_LIMITS.BODY_MAX)) {
        return { ok: false, error: 'Every FAQ item needs both a question and answer.' };
      }
    }
  }

  return {
    ok: true,
    data: {
      hero: {
        badge: clampUtf8(config.hero.badge, LANDING_LIMITS.SHORT_MAX),
        headline: clampUtf8(config.hero.headline, LANDING_LIMITS.TITLE_MAX),
        subheadline: clampUtf8(config.hero.subheadline, LANDING_LIMITS.BODY_MAX),
        primaryCta: clampUtf8(config.hero.primaryCta, LANDING_LIMITS.CTA_MAX),
        secondaryCta: clampUtf8(config.hero.secondaryCta, LANDING_LIMITS.CTA_MAX) || 'Reseller Login',
      },
      calculator: {
        heading: clampUtf8(config.calculator.heading, LANDING_LIMITS.TITLE_MAX),
        subtext: clampUtf8(config.calculator.subtext, LANDING_LIMITS.BODY_MAX),
        sliderLabel: clampUtf8(config.calculator.sliderLabel, LANDING_LIMITS.SHORT_MAX) || 'Retailers onboarded per month',
        teamPresets: config.calculator.teamPresets.slice(0, RESELLER_CMS_LIMITS.MAX_TEAM_PRESETS).map((p, idx) => {
          const min = Math.max(1, Math.round(Number(p.min) || 1));
          const max = Math.max(min + 1, Math.round(Number(p.max) || min + 10));
          const defaultValue = Math.min(max, Math.max(min, Math.round(Number(p.defaultValue) || min)));
          return {
            id: clampUtf8(p.id || `preset-${idx + 1}`, 40) || `preset-${idx + 1}`,
            label: clampUtf8(p.label, 60),
            min,
            max,
            defaultValue,
          };
        }),
      },
      benefits: {
        visible: Boolean(config.benefits.visible),
        title: clampUtf8(config.benefits.title, LANDING_LIMITS.TITLE_MAX),
        subtitle: clampUtf8(config.benefits.subtitle, LANDING_LIMITS.BODY_MAX),
        items: config.benefits.items.slice(0, RESELLER_CMS_LIMITS.MAX_BENEFITS).map((item, idx) => ({
          id: clampUtf8(item.id || `ben-${idx + 1}`, 40) || `ben-${idx + 1}`,
          title: clampUtf8(item.title, LANDING_LIMITS.TITLE_MAX),
          description: clampUtf8(item.description, LANDING_LIMITS.BODY_MAX),
        })),
      },
      howItWorks: {
        visible: Boolean(config.howItWorks.visible),
        title: clampUtf8(config.howItWorks.title, LANDING_LIMITS.TITLE_MAX),
        steps: config.howItWorks.steps.slice(0, RESELLER_CMS_LIMITS.MAX_STEPS).map((step, idx) => ({
          id: clampUtf8(step.id || `rstep-${idx + 1}`, 40) || `rstep-${idx + 1}`,
          title: clampUtf8(step.title, LANDING_LIMITS.TITLE_MAX),
          description: clampUtf8(step.description, LANDING_LIMITS.BODY_MAX),
        })),
      },
      training: {
        visible: Boolean(config.training.visible),
        title: clampUtf8(config.training.title, LANDING_LIMITS.TITLE_MAX),
        description: clampUtf8(config.training.description, LANDING_LIMITS.BODY_MAX),
      },
      faqs: {
        visible: Boolean(config.faqs.visible),
        title: clampUtf8(config.faqs.title, LANDING_LIMITS.TITLE_MAX),
        items: config.faqs.items.slice(0, RESELLER_CMS_LIMITS.MAX_FAQS).map((f, idx) => ({
          id: clampUtf8(f.id || `faq-${idx + 1}`, 40) || `faq-${idx + 1}`,
          question: clampUtf8(f.question, LANDING_LIMITS.TITLE_MAX),
          answer: clampUtf8(f.answer, LANDING_LIMITS.BODY_MAX),
        })),
      },
      ctaBanner: {
        headline: clampUtf8(config.ctaBanner.headline, LANDING_LIMITS.TITLE_MAX) || DEFAULT_RESELLER_CMS_CONFIG.ctaBanner.headline,
        subtext: clampUtf8(config.ctaBanner.subtext, LANDING_LIMITS.BODY_MAX),
        buttonLabel: clampUtf8(config.ctaBanner.buttonLabel, LANDING_LIMITS.CTA_MAX) || 'Join as Reseller Partner',
      },
    },
  };
}
