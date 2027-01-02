import { normalizeMatchToken, stripCompanyLegalSuffix } from './companyExtractor';
import { buildProxyImageUrl, containsThirdPartyMarketplaceUrl, scrubThirdPartyUrlsInText } from './manufacturerImageMask';

export interface PublicCatalogRawDoc {
  barcode: string;
  name?: unknown;
  brand?: unknown;
  companyName?: unknown;
  category?: unknown;
  subCategory?: unknown;
  unit?: unknown;
  mrp?: unknown;
  shelfLife?: unknown;
  imageUrl?: unknown;
  images?: unknown;
  attributes?: unknown;
  // Explicitly ignored even if accidentally passed in:
  [extra: string]: unknown;
}

export interface PublicCatalogSampleProduct {
  barcode: string;
  name: string;
  brand: string;
  unit: string;
  mrp: number;
  category: string;
  imageProxyUrl: string;
}

export interface PublicFmcgHouse {
  key: string;
  displayName: string;
  legalName: string;
  monogram: string;
  isFlagship: boolean;
  skuCount: number;
  brands: string[];
  categories: string[];
  sampleProducts: PublicCatalogSampleProduct[];
}

export interface PublicCatalogSummary {
  totalSkus: number;
  totalBrands: number;
  totalCompanies: number;
  totalCategories: number;
  fmcgHouses: PublicFmcgHouse[];
  topCategories: Array<{ name: string; skuCount: number }>;
  updatedAtIso: string;
}

export interface PublicCatalogSearchMatch {
  name: string;
  brand: string;
  companyName: string;
  unit: string;
  mrp: number;
  category: string;
  shelfLife: string;
}

export interface PublicAiActionTarget {
  label: string;
  target: 'retailer_signup' | 'manufacturer_onboard' | 'manufacturer_landing' | 'partner_program';
}

export const FORBIDDEN_PUBLIC_KEYS = [
  'revenue',
  'unitsSold',
  'stockQty',
  'stock',
  'sellingPrice',
  'avgSellingPrice',
  'avgBilledPrice',
  'listedPrice',
  'basePrice',
  'costPrice',
  'retailerUid',
  'retailerId',
  'shopName',
  'storeName',
  'ownerName',
  'phone',
  'gstin',
  'sourceUrl',
  'blinkitUrl',
  'blinkitProductId',
  'rawSource',
  'market_sales_daily',
  'market_stock_current',
  'subscription_payments',
  'reseller_commissions',
  'manufacturer_ai_memory',
] as const;

interface FlagshipHouseDef {
  key: string;
  displayName: string;
  legalName: string;
  monogram: string;
  companyAliases: string[];
  brandAliases: string[];
}

export const FLAGSHIP_FMCG_HOUSES: readonly FlagshipHouseDef[] = [
  {
    key: 'hul',
    displayName: 'Hindustan Unilever (HUL)',
    legalName: 'Hindustan Unilever Limited',
    monogram: 'HUL',
    companyAliases: ['hindustan unilever', 'hul', 'unilever india', 'unilever industries', 'hindustan lever'],
    brandAliases: [
      'dove',
      'surf excel',
      'lux',
      'lifebuoy',
      'ponds',
      'pond s',
      'lakme',
      'vaseline',
      'clinic plus',
      'sunsilk',
      'clear',
      'tresemme',
      'pepsodent',
      'closeup',
      'close up',
      'vim',
      'rin',
      'wheel',
      'comfort',
      'domex',
      'kissan',
      'knorr',
      'brooke bond',
      'red label',
      'taj mahal',
      'brooke bond taaza',
      'bru',
      'horlicks',
      'boost',
      'glow lovely',
      'fair lovely',
      'kwality wall',
      'cornetto',
      'hellmann',
    ],
  },
  {
    key: 'itc',
    displayName: 'ITC Limited',
    legalName: 'ITC Limited',
    monogram: 'ITC',
    companyAliases: ['itc', 'itc foods', 'itc india'],
    brandAliases: [
      'aashirvaad',
      'sunfeast',
      'yippee',
      'bingo',
      'dark fantasy',
      'b natural',
      'fiama',
      'vivel',
      'savlon',
      'engage',
      'charmis',
      'nimyle',
      'classmate',
      'mangaldeep',
      'paperkraft',
      'candyman',
      'mint o',
      'kitchens of india',
      'farmlite',
      'mom s magic',
      'moms magic',
      'dermafique',
    ],
  },
  {
    key: 'dabur',
    displayName: 'Dabur India',
    legalName: 'Dabur India Limited',
    monogram: 'DBR',
    companyAliases: ['dabur', 'dabur india'],
    brandAliases: [
      'dabur',
      'real',
      'chyawanprash',
      'vatika',
      'hajmola',
      'honitus',
      'pudin hara',
      'red paste',
      'meswak',
      'babool',
      'odonil',
      'odomos',
      'odonil',
      'gulabari',
      'fem',
      'anmol',
      'sani fresh',
      'sanifresh',
      'odopic',
    ],
  },
  {
    key: 'pg',
    displayName: 'Procter & Gamble (P&G)',
    legalName: 'Procter & Gamble Hygiene and Health Care Limited',
    monogram: 'P&G',
    companyAliases: [
      'procter gamble',
      'procter and gamble',
      'p g',
      'pg',
      'p and g',
      'gillette india',
    ],
    brandAliases: [
      'tide',
      'ariel',
      'head shoulders',
      'head and shoulders',
      'pantene',
      'pampers',
      'whisper',
      'gillette',
      'vicks',
      'oral b',
      'olay',
      'old spice',
      'ambipur',
      'ambi pur',
      'herbal essences',
      'braun',
    ],
  },
  {
    key: 'colgate',
    displayName: 'Colgate-Palmolive',
    legalName: 'Colgate-Palmolive (India) Limited',
    monogram: 'CP',
    companyAliases: ['colgate palmolive', 'colgate'],
    brandAliases: ['colgate', 'palmolive', 'cibaca', 'maxfresh', 'strong teeth', 'visible white', 'vedshakti'],
  },
  {
    key: 'fortune',
    displayName: 'Fortune Foods (AWL Agri Business)',
    legalName: 'AWL Agri Business Limited (formerly Adani Wilmar)',
    monogram: 'FRT',
    companyAliases: [
      'awl agri business',
      'awl agri',
      'adani wilmar',
      'fortune foods',
      'fortune',
      'wilmar',
    ],
    brandAliases: ['fortune', 'kohinoor', 'king s', 'kings', 'raaga', 'jubilee', 'alpha', 'alife', 'bullet'],
  },
  {
    key: 'nestle',
    displayName: 'Nestle India',
    legalName: 'Nestle India Limited',
    monogram: 'NST',
    companyAliases: ['nestle', 'nestle india'],
    brandAliases: [
      'maggi',
      'nescafe',
      'kitkat',
      'kit kat',
      'munch',
      'milkybar',
      'cerelac',
      'lactogen',
      'nan pro',
      'milkmaid',
      'everyday',
      'nestea',
      'polo',
      'bar one',
      'a plus',
    ],
  },
  {
    key: 'marico',
    displayName: 'Marico Limited',
    legalName: 'Marico Limited',
    monogram: 'MRC',
    companyAliases: ['marico', 'marico india'],
    brandAliases: [
      'parachute',
      'saffola',
      'nihar',
      'hair care',
      'livon',
      'set wet',
      'mediker',
      'revive',
      'beardo',
      'just herbs',
      'true elements',
      'plix',
    ],
  },
] as const;

const FLAGSHIP_PRIORITY = new Map<string, number>(
  FLAGSHIP_FMCG_HOUSES.map((h, idx) => [h.key, idx]),
);

function containsPhrase(haystackNorm: string, phraseNorm: string): boolean {
  if (!haystackNorm || !phraseNorm) return false;
  return ` ${haystackNorm} `.includes(` ${phraseNorm} `);
}

function makeMonogram(name: string): string {
  const words = name
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(limited|ltd|pvt|private|india|foods|co|company|the|and|of)$/i.test(w));
  if (words.length >= 2) {
    return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
  }
  const single = words[0] ?? name.trim();
  return single.slice(0, 3).toUpperCase() || 'FM';
}

export interface ResolvedFmcgHouse {
  key: string;
  displayName: string;
  legalName: string;
  monogram: string;
  isFlagship: boolean;
}

/**
 * Normalizes a catalog item's company/brand metadata into a canonical FMCG house.
 * Merges legal variants such as "Hindustan Unilever Limited" / "HUL" and
 * "Adani Wilmar" / "AWL Agri Business" / "Fortune Foods".
 */
export function resolveFmcgHouse(input: {
  companyName?: string;
  brand?: string;
  name?: string;
}): ResolvedFmcgHouse | null {
  const rawCompany = String(input.companyName ?? '').trim();
  const rawBrand = String(input.brand ?? '').trim();
  const rawName = String(input.name ?? '').trim();

  const companyNorm = normalizeMatchToken(rawCompany);
  const companyCoreNorm = normalizeMatchToken(stripCompanyLegalSuffix(rawCompany));
  const brandNorm = normalizeMatchToken(rawBrand);
  const nameNorm = normalizeMatchToken(rawName);

  for (const house of FLAGSHIP_FMCG_HOUSES) {
    const companyMatched = house.companyAliases.some((alias) => {
      const aNorm = normalizeMatchToken(alias);
      if (!aNorm) return false;
      if (aNorm.length <= 3) {
        return companyNorm === aNorm || companyCoreNorm === aNorm || containsPhrase(companyCoreNorm, aNorm);
      }
      return containsPhrase(companyNorm, aNorm) || containsPhrase(companyCoreNorm, aNorm);
    });
    if (companyMatched) {
      return {
        key: house.key,
        displayName: house.displayName,
        legalName: house.legalName,
        monogram: house.monogram,
        isFlagship: true,
      };
    }

    const brandMatched = house.brandAliases.some((alias) => {
      const aNorm = normalizeMatchToken(alias);
      if (!aNorm) return false;
      if (aNorm === 'real') {
        return brandNorm === 'real' || containsPhrase(brandNorm, 'real fruit');
      }
      if (aNorm === 'clear') {
        return brandNorm === 'clear';
      }
      if (aNorm === 'boost') {
        return brandNorm === 'boost';
      }
      if (aNorm.length <= 3) {
        return brandNorm === aNorm;
      }
      return (
        brandNorm === aNorm ||
        containsPhrase(brandNorm, aNorm) ||
        (!rawCompany && !rawBrand && containsPhrase(nameNorm, aNorm))
      );
    });
    if (brandMatched) {
      return {
        key: house.key,
        displayName: house.displayName,
        legalName: house.legalName,
        monogram: house.monogram,
        isFlagship: true,
      };
    }
  }

  // Fallback: group by stripped company name (skipping noisy address fragments / postal strings)
  const cleanedCompany = stripCompanyLegalSuffix(rawCompany);
  const looksLikeAddressFragment =
    /\d{2,}|\b(?:road|rd|street|st|floor|sector|phase|biswa|plot|survey|khandsa|warehousing|gmbh|maritime|china|1st|2nd|3rd|a-\d|d-\d)\b/i.test(
      cleanedCompany,
    ) || cleanedCompany.length > 42;
  if (cleanedCompany && cleanedCompany.length >= 3 && !looksLikeAddressFragment) {
    const key = normalizeMatchToken(cleanedCompany).replace(/\s+/g, '-');
    if (key) {
      return {
        key,
        displayName: cleanedCompany,
        legalName: rawCompany,
        monogram: makeMonogram(cleanedCompany),
        isFlagship: false,
      };
    }
  }

  return null;
}

function cleanPublicString(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  const scrubbed = scrubThirdPartyUrlsInText(raw);
  if (!scrubbed || containsThirdPartyMarketplaceUrl(scrubbed)) return '';
  return scrubbed.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function cleanPositiveNumber(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100) / 100;
}

function hasAnyImage(doc: PublicCatalogRawDoc): boolean {
  if (typeof doc.imageUrl === 'string' && doc.imageUrl.trim().length > 0) return true;
  if (Array.isArray(doc.images)) {
    return doc.images.some((u) => typeof u === 'string' && u.trim().length > 0);
  }
  return false;
}

/**
 * Strips all non-public fields and third-party CDN URLs from a raw global_products document.
 */
export function sanitizePublicSearchMatch(doc: PublicCatalogRawDoc): PublicCatalogSearchMatch {
  return {
    name: cleanPublicString(doc.name, 140) || 'Catalog Item',
    brand: cleanPublicString(doc.brand, 80),
    companyName: cleanPublicString(doc.companyName, 120),
    unit: cleanPublicString(doc.unit, 40) || 'pcs',
    mrp: cleanPositiveNumber(doc.mrp),
    category: cleanPublicString(doc.category, 60) || 'General',
    shelfLife: cleanPublicString(doc.shelfLife, 60),
  };
}

/**
 * Builds the strictly public, non-sales FMCG catalog summary from raw global_products documents.
 * Always includes core flagship cards (showing live skuCount, or 0 if not yet stocked in catalog).
 */
export function buildPublicCatalogSummary(
  docs: PublicCatalogRawDoc[],
  nowIso = new Date().toISOString(),
): PublicCatalogSummary {
  const allBrands = new Set<string>();
  const allCompanies = new Set<string>();
  const categoryCounts = new Map<string, number>();

  interface HouseBucket {
    meta: ResolvedFmcgHouse;
    skuCount: number;
    brands: Map<string, number>;
    categories: Map<string, number>;
    sampleProducts: PublicCatalogSampleProduct[];
  }

  const buckets = new Map<string, HouseBucket>();

  // Pre-seed the 6 marquee FMCG houses so the showcase always renders an executive grid
  // (live Firestore counts populate each card accurately; 0 displays as "Listed on Catalog" / ready).
  for (const def of FLAGSHIP_FMCG_HOUSES.slice(0, 6)) {
    buckets.set(def.key, {
      meta: {
        key: def.key,
        displayName: def.displayName,
        legalName: def.legalName,
        monogram: def.monogram,
        isFlagship: true,
      },
      skuCount: 0,
      brands: new Map(),
      categories: new Map(),
      sampleProducts: [],
    });
  }

  let totalSkus = 0;

  for (const raw of docs) {
    const barcode = typeof raw.barcode === 'string' ? raw.barcode.trim() : '';
    const name = cleanPublicString(raw.name, 140);
    if (!barcode || !name) continue;

    totalSkus += 1;
    const brand = cleanPublicString(raw.brand, 80);
    const companyName = cleanPublicString(raw.companyName, 120);
    const category = cleanPublicString(raw.category, 60) || 'General';
    const unit = cleanPublicString(raw.unit, 40) || 'pcs';
    const mrp = cleanPositiveNumber(raw.mrp);

    if (brand) allBrands.add(normalizeMatchToken(brand));
    if (companyName) allCompanies.add(normalizeMatchToken(stripCompanyLegalSuffix(companyName)));
    categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);

    const house = resolveFmcgHouse({ companyName, brand, name });
    if (!house) continue;

    let bucket = buckets.get(house.key);
    if (!bucket) {
      bucket = {
        meta: house,
        skuCount: 0,
        brands: new Map(),
        categories: new Map(),
        sampleProducts: [],
      };
      buckets.set(house.key, bucket);
    }

    bucket.skuCount += 1;
    if (brand) bucket.brands.set(brand, (bucket.brands.get(brand) ?? 0) + 1);
    if (category) bucket.categories.set(category, (bucket.categories.get(category) ?? 0) + 1);

    if (bucket.sampleProducts.length < 8) {
      const imageProxyUrl = hasAnyImage(raw) ? buildProxyImageUrl(barcode, 0) : '';
      bucket.sampleProducts.push({
        barcode,
        name,
        brand: brand || house.displayName.split('(')[0].trim(),
        unit,
        mrp,
        category,
        imageProxyUrl,
      });
    }
  }

  const fmcgHouses: PublicFmcgHouse[] = Array.from(buckets.values())
    .sort((a, b) => {
      // Flagship houses with live SKUs first (sorted by SKU count desc),
      // then remaining seeded flagship houses in canonical order, then other houses by SKU count desc.
      const aFlag = a.meta.isFlagship ? 1 : 0;
      const bFlag = b.meta.isFlagship ? 1 : 0;
      if (aFlag !== bFlag) return bFlag - aFlag;
      if (aFlag === 1) {
        const aHas = a.skuCount > 0 ? 1 : 0;
        const bHas = b.skuCount > 0 ? 1 : 0;
        if (aHas !== bHas) return bHas - aHas;
        if (a.skuCount !== b.skuCount) return b.skuCount - a.skuCount;
        return (FLAGSHIP_PRIORITY.get(a.meta.key) ?? 99) - (FLAGSHIP_PRIORITY.get(b.meta.key) ?? 99);
      }
      return b.skuCount - a.skuCount;
    })
    .slice(0, 24)
    .map((bucket) => ({
      key: bucket.meta.key,
      displayName: bucket.meta.displayName,
      legalName: bucket.meta.legalName,
      monogram: bucket.meta.monogram,
      isFlagship: bucket.meta.isFlagship,
      skuCount: bucket.skuCount,
      brands: Array.from(bucket.brands.entries())
        .sort((x, y) => y[1] - x[1])
        .slice(0, 6)
        .map(([label]) => label),
      categories: Array.from(bucket.categories.entries())
        .sort((x, y) => y[1] - x[1])
        .slice(0, 4)
        .map(([label]) => label),
      sampleProducts: bucket.sampleProducts,
    }));

  const topCategories = Array.from(categoryCounts.entries())
    .sort((x, y) => y[1] - x[1])
    .slice(0, 10)
    .map(([name, skuCount]) => ({ name, skuCount }));

  return {
    totalSkus,
    totalBrands: allBrands.size,
    totalCompanies: Math.max(allCompanies.size, fmcgHouses.filter((h) => h.skuCount > 0).length),
    totalCategories: categoryCounts.size,
    fmcgHouses,
    topCategories,
    updatedAtIso: nowIso,
  };
}

/**
 * Recursively scans a JSON-serializable public payload for forbidden sales/store/CDN leaks.
 */
export function findForbiddenPublicPayloadIssues(payload: unknown, path = 'root'): string[] {
  const issues: string[] = [];
  const forbiddenSet = new Set<string>(FORBIDDEN_PUBLIC_KEYS);

  const walk = (val: unknown, currentPath: string) => {
    if (val === null || val === undefined) return;
    if (typeof val === 'string') {
      if (containsThirdPartyMarketplaceUrl(val)) {
        issues.push(`CDN URL leak at ${currentPath}`);
      }
      return;
    }
    if (Array.isArray(val)) {
      val.forEach((item, idx) => walk(item, `${currentPath}[${idx}]`));
      return;
    }
    if (typeof val === 'object') {
      for (const [key, entryVal] of Object.entries(val as Record<string, unknown>)) {
        if (forbiddenSet.has(key)) {
          issues.push(`Forbidden key "${key}" at ${currentPath}.${key}`);
        }
        walk(entryVal, `${currentPath}.${key}`);
      }
    }
  };

  walk(payload, path);
  return issues;
}

/**
 * Sanitizes public AI chat input text and clamps conversation history to bounded turns.
 */
export type PublicAiAudience = 'retailer' | 'manufacturer';
export type PublicAiLanguage = 'en' | 'hi' | 'hinglish';

export function sanitizePublicChatInput(raw: unknown): {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  audience: PublicAiAudience;
  lang: PublicAiLanguage;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as {
    message?: unknown;
    history?: unknown;
    audience?: unknown;
    lang?: unknown;
  };
  const rawMsg = typeof body.message === 'string' ? body.message.trim() : '';
  if (!rawMsg) return null;
  const message = rawMsg.replace(/\s+/g, ' ').slice(0, 600);
  const audience: PublicAiAudience = body.audience === 'manufacturer' ? 'manufacturer' : 'retailer';
  const lang: PublicAiLanguage =
    body.lang === 'hi' || body.lang === 'hinglish' ? body.lang : 'en';

  const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  if (Array.isArray(body.history)) {
    for (const turn of body.history.slice(-6)) {
      if (!turn || typeof turn !== 'object') continue;
      const t = turn as { role?: unknown; content?: unknown };
      if ((t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string') {
        const clean = t.content.trim().slice(0, 600);
        if (clean) history.push({ role: t.role, content: clean });
      }
    }
  }

  return { message, history, audience, lang };
}

/**
 * Detects whether a public prompt asks for private sales, revenue, store stock, or retailer-specific pricing.
 */
export function isPrivateSalesOrStockQuery(message: string): boolean {
  const norm = normalizeMatchToken(message);
  if (!norm) return false;

  const privateIntentPatterns = [
    /\bhow much\b.*\bsold\b/,
    /\bhow many\b.*\bsold\b/,
    /\bsales\s+(?:data|report|figure|figures|number|numbers|total|revenue|in\s+[a-z]+)/,
    /\bsell\s+in\b/,
    /\bselling\s+at\b/,
    /\bwhich\s+(?:shop|store|retailer|kirana)\b.*\b(?:sell|selling|price|stock|discount|cheapest|lowest|below)\b/,
    /\b(?:revenue|turnover|gmv|units\s+sold|daily\s+sales|monthly\s+sales)\b/,
    /\b(?:stock\s+qty|stock\s+units|store\s+stock|live\s+stock\s+of|how\s+much\s+stock)\b/,
    /\b(?:retailer\s+name|store\s+name|shop\s+name|retailer\s+address|phone\s+number)\b.*\b(?:sell|stock|price|list)\b/,
    /\b(?:kitna\s+bika|kitni\s+sale|kis\s+dukaan|dukaan\s+ka\s+naam|bech\s+raha)\b/,
  ];

  // Allow educational "how does/do ... get sales/pricing/stock data" questions!
  const educationalHowItWorks =
    /\b(?:how\s+does|how\s+do|how\s+can|what\s+is|explain|tell\s+me\s+about)\b.*\b(?:get|see|track|view|protect|work|privacy|firewall|anonym|portal|intelligence|dashboard|compliance)\b/.test(
      norm,
    );
  if (educationalHowItWorks) return false;

  return privateIntentPatterns.some((re) => re.test(norm));
}

export function sanitizeSuggestedAction(raw: unknown): PublicAiActionTarget | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { label?: unknown; target?: unknown };
  const target = candidate.target;
  if (
    target !== 'retailer_signup' &&
    target !== 'manufacturer_onboard' &&
    target !== 'manufacturer_landing' &&
    target !== 'partner_program'
  ) {
    return undefined;
  }
  const label = cleanPublicString(candidate.label, 64);
  if (!label) return undefined;
  return { label, target };
}
