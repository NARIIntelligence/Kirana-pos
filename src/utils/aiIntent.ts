import { normalizeMatchToken } from './companyExtractor.ts';

export type PublicInfoTopicKey =
  | 'retailer_pos'
  | 'manufacturer_intelligence'
  | 'pricing_plans'
  | 'reseller_partner'
  | 'privacy_firewall'
  | 'how_it_works';

export interface ManufacturerAiIntents {
  pricing: boolean;
  stock: boolean;
  peer: boolean;
  sales: boolean;
  dormant: boolean;
  needsGeoTool: boolean;
  pincodes: string[];
}

const KNOWN_INDIAN_STATES = [
  'andhra pradesh',
  'arunachal pradesh',
  'assam',
  'bihar',
  'chhattisgarh',
  'goa',
  'gujarat',
  'haryana',
  'himachal pradesh',
  'jharkhand',
  'karnataka',
  'kerala',
  'madhya pradesh',
  'maharashtra',
  'manipur',
  'meghalaya',
  'mizoram',
  'nagaland',
  'odisha',
  'orissa',
  'punjab',
  'rajasthan',
  'sikkim',
  'tamil nadu',
  'telangana',
  'tripura',
  'uttar pradesh',
  'uttarakhand',
  'west bengal',
  'delhi',
  'jammu and kashmir',
  'ladakh',
  'chandigarh',
  'puducherry',
];

const PUBLIC_STOPWORDS = new Set([
  'the', 'is', 'are', 'am', 'be', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'with',
  'a', 'an', 'at', 'by', 'from', 'about', 'what', 'which', 'who', 'whom', 'whose',
  'where', 'when', 'why', 'how', 'can', 'could', 'would', 'should', 'will', 'shall',
  'do', 'does', 'did', 'have', 'has', 'had', 'this', 'that', 'these', 'those', 'me',
  'my', 'you', 'your', 'we', 'our', 'they', 'their', 'it', 'its', 'there', 'here',
  'tell', 'show', 'list', 'give', 'find', 'check', 'get', 'many', 'much', 'all',
  'any', 'some', 'please', 'hi', 'hello', 'hey', 'hai', 'kya', 'kaise', 'mein',
  'ke', 'ki', 'ka', 'ko', 'se', 'par', 'aur', 'bhi', 'items', 'item', 'products',
  'product', 'listed', 'available', 'catalog', 'catalogue', 'global', 'quickbill',
  'price', 'prices', 'mrp', 'cost', 'brand', 'brands', 'company', 'companies',
  'house', 'houses', 'fmcg', 'data', 'info', 'information', 'details', 'detail',
  'work', 'works', 'working', 'start', 'setup', 'plan', 'plans', 'pricing',
]);

export function extractSixDigitPincodes(text: string): string[] {
  const matches = String(text || '').match(/\b[1-9]\d{5}\b/g);
  if (!matches) return [];
  return Array.from(new Set(matches)).slice(0, 5);
}

export function detectManufacturerAiIntents(
  question: string,
  activeGeoContext?: { states?: string[]; cities?: string[]; districtNames?: string[] },
): ManufacturerAiIntents {
  const q = String(question || '').trim();
  const qLower = q.toLowerCase();
  const pincodes = extractSixDigitPincodes(q);

  const pricing =
    /\b(mrp|price|prices|pricing|discount|discounts|discounting|below|above|overcharg\w*|leakage|realization|selling\s+at|undercut\w*)\b/i.test(
      q,
    );
  const stock =
    /\b(stock|stocks|oos|out\s+of\s+stock|inventory|low\s+stock|restock\w*|replenish\w*|doi|days\s+of\s+inventory|units\s+on\s+hand|shelf\s+availab\w*|availability)\b/i.test(
      q,
    );
  const peer =
    /\b(peer|peers|competitor|competitors|competitive|compare|comparison|versus|\bvs\b|itc|hul|unilever|dabur|marico|nestle|p&g|procter|colgate|fortune|awl|amul|britannia|parle|godrej|assortment)\b/i.test(
      q,
    );
  const dormant =
    /\b(dormant|zero\s+sale\w*|unsold|inactive\s+sku\w*|not\s+selling|dead\s+stock)\b/i.test(q);
  const explicitSales =
    /\b(sales|sell[\s-]*out|sold|revenue|growth|velocity|leaderboard|retailer\w*|store\w*|outlet\w*|white[\s-]*space|whitespace|share|acv|top|best|worst|changed|change|delta|previous|learned|trend\w*|benchmark\w*|category|overview|summary)\b/i.test(
      q,
    );

  // Run sales intelligence if explicitly asked or if none of the specialized domains matched
  const sales = explicitSales || dormant || (!pricing && !stock && !peer);

  // Only enable the multi-round geo lookup tool when the user explicitly names a different
  // Indian State or asks for official district/pincode directory coverage outside active filters.
  const activeLower = new Set<string>(
    [
      ...(activeGeoContext?.states ?? []),
      ...(activeGeoContext?.cities ?? []),
      ...(activeGeoContext?.districtNames ?? []),
    ]
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

  const mentionsUncoveredDirectory =
    /\b(official\s+pincode\w*|uncovered\s+pincode\w*|district\s+coverage|lookup\s+district|taluk|tehsil|all\s+pincodes\s+in)\b/i.test(
      q,
    );
  const mentionsDifferentState = KNOWN_INDIAN_STATES.some(
    (st) => qLower.includes(st) && !activeLower.has(st),
  );

  const needsGeoTool = mentionsUncoveredDirectory || mentionsDifferentState;

  return {
    pricing,
    stock,
    peer,
    sales,
    dormant,
    needsGeoTool,
    pincodes,
  };
}

export function extractPublicSearchKeywords(question: string): string[] {
  const norm = normalizeMatchToken(question);
  if (!norm) return [];
  const tokens = norm.split(' ').filter(Boolean);
  const out: string[] = [];
  for (const tok of tokens) {
    if (tok.length < 2) continue;
    if (PUBLIC_STOPWORDS.has(tok)) continue;
    if (!out.includes(tok)) out.push(tok);
    if (out.length >= 8) break;
  }
  return out;
}

export function detectPublicTopics(question: string): PublicInfoTopicKey[] {
  const topics: PublicInfoTopicKey[] = [];
  if (/\b(pric\w*|plan\w*|subscription|monthly|yearly|annual|trial|free|cost|charge|fee\w*|₹|rs\b|rupee)/i.test(question)) {
    topics.push('pricing_plans');
  }
  if (/\b(reseller|partner|commission|referral|refer|earn|payout|affiliate)/i.test(question)) {
    topics.push('reseller_partner');
  }
  if (/\b(privacy|firewall|anonym\w*|competitor|secret|private|safe|security|between\s+hul|k-anonym|share\s+data)/i.test(question)) {
    topics.push('privacy_firewall');
  }
  if (/\b(kirana|retailer|shop|pos|billing|bill|receipt|thermal|printer|barcode|scanner|gst|5\s+min\w*|pwa|android)/i.test(question)) {
    topics.push('retailer_pos');
  }
  if (/\b(manufactur\w*|brand|fmcg|pincode|excel|workbook|xlsx|compliance|mrp|sell[\s-]*out|oos|stock|analyst|intelligence|dashboard)/i.test(question)) {
    topics.push('manufacturer_intelligence');
  }
  if (topics.length === 0 || /\b(how\s+(?:it|does|quickbill)\s+work|overview|explain|stages|flow)/i.test(question)) {
    topics.push('how_it_works');
  }
  return Array.from(new Set(topics)).slice(0, 2);
}

export function shouldAttachPublicCatalogCards(question: string): boolean {
  return /\b(sku\w*|product\w*|item\w*|mrp|pack|unit|catalog|catalogue|list|show|search|find|hul|unilever|itc|dabur|marico|nestle|p&g|procter|colgate|fortune|awl|amul|britannia|parle|godrej|soap|oil|atta|tea|coffee|toothpaste|biscuit\w*|noodle\w*|shampoo|detergent|cream|paste|honey|ghee|flour|salt|spice\w*|beverage\w*|staple\w*|snack\w*|personal\s+care|home\s+care)\b/i.test(
    question,
  );
}

function canonicalizeForKey(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeForKey(item));
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      if (key === 'forceRefresh') continue;
      const val = record[key];
      if (val === undefined || val === null || val === '') continue;
      if (Array.isArray(val) && val.length === 0) continue;
      sorted[key] = canonicalizeForKey(val);
    }
    return sorted;
  }
  return value;
}

export function stableFilterCacheKey(uid: string, endpoint: string, filters: unknown): string {
  const normalized = JSON.stringify(canonicalizeForKey(filters ?? {}));
  return `${uid}::${endpoint}::${normalized}`;
}

export function buildContextualLoadingText(
  question: string,
  mode: 'public' | 'manufacturer',
): string {
  const pins = extractSixDigitPincodes(question);
  if (mode === 'public') {
    if (/\b(pric\w*|plan\w*|subscription|trial|monthly|yearly)\b/i.test(question)) {
      return 'Checking live subscription plans...';
    }
    if (/\b(reseller|partner|commission|referral)\b/i.test(question)) {
      return 'Loading reseller partner details...';
    }
    if (/\b(privacy|firewall|competitor|anonym\w*)\b/i.test(question)) {
      return 'Reviewing privacy firewall rules...';
    }
    if (/\b(hul|itc|dabur|colgate|fortune|nestle|p&g|sku|mrp|item|product|catalog)\b/i.test(question)) {
      return 'Checking live catalog & MRPs...';
    }
    return 'Checking live catalog...';
  }

  const intents = detectManufacturerAiIntents(question);
  if (pins.length > 0) {
    const pinLabel = pins.slice(0, 2).join(', ');
    if (intents.pricing && intents.stock) return `Reading ${pinLabel} pricing & stock...`;
    if (intents.pricing) return `Reading ${pinLabel} MRP compliance...`;
    if (intents.stock) return `Reading ${pinLabel} stock & OOS...`;
    return `Reading ${pinLabel} intelligence...`;
  }
  if (intents.pricing && intents.stock) return 'Checking pricing & stock alerts...';
  if (intents.pricing) return 'Checking MRP compliance & leakage...';
  if (intents.stock) return 'Checking stock & OOS alerts...';
  if (intents.peer) return 'Comparing privacy-safe peer signals...';
  if (intents.dormant) return 'Scanning dormant catalog SKUs...';
  return 'Analyzing approved-scope data...';
}
