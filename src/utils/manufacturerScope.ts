/**
 * Pure brand & company ownership matcher enforced client-side, server-side,
 * and mirrored in firestore.rules.
 */
import { normalizeMatchToken, stripCompanyLegalSuffix, stripDiacritics } from './companyExtractor.ts';

export interface ProductScopeFields {
  name?: string | null;
  productName?: string | null;
  companyName?: string | null;
  brand?: string | null;
  variantLabel?: string | null;
  attributes?: Record<string, string> | null;
}

export interface ManufacturerScopeProfile {
  role?: string | null;
  manufacturerStatus?: string | null;
  assignedCompanyName?: string | null;
  assignedBrands?: string[] | null;
  approvedKeywords?: string[] | null;
  excludedKeywords?: string[] | null;
}

export interface KeywordMatchResult {
  matched: boolean;
  matchedKeyword: string | null;
}

export function normalizeBrandList(brands?: string[] | null): string[] {
  if (!Array.isArray(brands)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of brands) {
    const clean = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const key = normalizeMatchToken(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function normalizeKeywordList(keywords?: string[] | null): string[] {
  if (!Array.isArray(keywords)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of keywords) {
    const clean = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (clean.length < 2) continue;
    const key = stripDiacritics(clean).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean.slice(0, 64));
  }
  return out;
}

export function getEffectiveApprovedKeywords(profile?: ManufacturerScopeProfile | null): string[] {
  if (!profile) return [];
  const combined: string[] = [
    ...normalizeKeywordList(profile.approvedKeywords),
    ...normalizeBrandList(profile.assignedBrands),
  ];
  const company = String(profile.assignedCompanyName ?? '').trim();
  if (company) combined.push(company);
  return normalizeKeywordList(combined);
}

export function isActiveManufacturerProfile(profile?: ManufacturerScopeProfile | null): boolean {
  if (!profile) return false;
  return (
    profile.role === 'manufacturer' &&
    profile.manufacturerStatus === 'active' &&
    (Boolean(String(profile.assignedCompanyName ?? '').trim()) ||
      normalizeBrandList(profile.assignedBrands).length > 0 ||
      normalizeKeywordList(profile.approvedKeywords).length > 0)
  );
}

/**
 * Checks whether a single brand string matches one of the manufacturer's assignedBrands (case-insensitive normalized).
 */
export function isBrandAssignedToManufacturer(
  brand: string | null | undefined,
  assignedBrands?: string[] | null,
): boolean {
  const target = normalizeMatchToken(brand ?? '');
  if (!target) return false;
  for (const owned of normalizeBrandList(assignedBrands)) {
    if (normalizeMatchToken(owned) === target) return true;
  }
  return false;
}

function findAssignedBrandExactLabel(
  brand: string | null | undefined,
  assignedBrands?: string[] | null,
): string | null {
  const target = normalizeMatchToken(brand ?? '');
  if (!target) return null;
  for (const owned of normalizeBrandList(assignedBrands)) {
    if (normalizeMatchToken(owned) === target) return owned;
  }
  return null;
}

/**
 * Checks exact normalized legal-company equality after stripping corporate suffixes
 * (e.g. "Hindustan Unilever Limited" === "Hindustan Unilever Pvt. Ltd.").
 * Intentionally stricter than substring search so cross-company leaks cannot happen.
 */
export function companiesMatchExactly(
  productCompany: string | null | undefined,
  assignedCompany: string | null | undefined,
): boolean {
  const pRaw = String(productCompany ?? '').trim();
  const aRaw = String(assignedCompany ?? '').trim();
  if (!pRaw || !aRaw) return false;

  const pFull = normalizeMatchToken(pRaw);
  const aFull = normalizeMatchToken(aRaw);
  if (pFull && aFull && pFull === aFull) return true;

  const pCore = normalizeMatchToken(stripCompanyLegalSuffix(pRaw));
  const aCore = normalizeMatchToken(stripCompanyLegalSuffix(aRaw));
  if (pCore && aCore && pCore === aCore) return true;

  return false;
}

function escapeRegexLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const regexCache = new Map<string, RegExp>();

/**
 * Compiles a token-boundary case-insensitive regex so short FMCG words like
 * "Rin" do NOT match "Drink", "Lux" does NOT match "Deluxe", and "Hit" does NOT match "White".
 * Multi-word phrases (e.g. "surf excel") match across flexible internal whitespace.
 */
export function buildKeywordBoundaryRegex(keyword: string): RegExp | null {
  const clean = stripDiacritics(String(keyword ?? ''))
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length < 2) return null;
  const cacheKey = clean.toLowerCase();
  const existing = regexCache.get(cacheKey);
  if (existing) return existing;
  const parts = clean.split(' ').map(escapeRegexLiteral);
  const pattern = `(?:^|[^a-z0-9])${parts.join('\\s+')}(?:$|[^a-z0-9])`;
  const compiled = new RegExp(pattern, 'i');
  if (regexCache.size > 500) regexCache.clear();
  regexCache.set(cacheKey, compiled);
  return compiled;
}

function buildSearchableProductText(product: ProductScopeFields): string {
  const attrs = product.attributes && typeof product.attributes === 'object' ? product.attributes : {};
  const attrValues: string[] = [];
  for (const [k, v] of Object.entries(attrs)) {
    if (!v) continue;
    if (/manufacturer|marketed\s*by|packed\s*by|brand|company/i.test(k)) {
      attrValues.push(String(v));
    }
  }
  return stripDiacritics(
    [
      product.name ?? '',
      product.productName ?? '',
      product.brand ?? '',
      product.companyName ?? '',
      product.variantLabel ?? '',
      ...attrValues,
    ]
      .map((s) => String(s).trim())
      .filter(Boolean)
      .join(' | '),
  );
}

/**
 * Evaluates whether a product or sales record matches the manufacturer's Super Admin-approved
 * scope (`excludedKeywords` checked FIRST, then exact company/brand, then word-boundary `approvedKeywords`).
 */
export function matchesApprovedKeywords(
  product: ProductScopeFields,
  profile: ManufacturerScopeProfile | null | undefined,
): KeywordMatchResult {
  if (!profile) return { matched: false, matchedKeyword: null };

  const searchable = buildSearchableProductText(product);
  const excluded = normalizeKeywordList(profile.excludedKeywords);
  if (searchable && excluded.length > 0) {
    for (const ex of excluded) {
      const re = buildKeywordBoundaryRegex(ex);
      if (re && re.test(searchable)) {
        return { matched: false, matchedKeyword: null };
      }
    }
  }

  // 1. Exact legal company match
  const assignedCompany = String(profile.assignedCompanyName ?? '').trim();
  if (assignedCompany && companiesMatchExactly(product.companyName, assignedCompany)) {
    return { matched: true, matchedKeyword: assignedCompany };
  }

  // 2. Exact assigned brand match
  const exactBrand = findAssignedBrandExactLabel(product.brand, profile.assignedBrands);
  if (exactBrand) {
    return { matched: true, matchedKeyword: exactBrand };
  }

  // 3. Super Admin-approved keyword match (token-boundary regex across name, brand, company, variant, manufacturer attrs)
  if (searchable) {
    const approved = normalizeKeywordList(profile.approvedKeywords);
    for (const kw of approved) {
      const re = buildKeywordBoundaryRegex(kw);
      if (re && re.test(searchable)) {
        return { matched: true, matchedKeyword: kw };
      }
    }
  }

  return { matched: false, matchedKeyword: null };
}

/**
 * Canonical ownership predicate for manufacturer catalog scoping and sales analytics isolation.
 * Checks excludedKeywords, exact company/brand match, and Super Admin-approved keywords.
 */
export function isProductOwnedByManufacturer(
  product: ProductScopeFields,
  profile: ManufacturerScopeProfile | null | undefined,
): boolean {
  return matchesApprovedKeywords(product, profile).matched;
}

/**
 * Returns a canonical lowercase grouping key for a company when counting distinct companies
 * for k-anonymity benchmarks. Never exposed to manufacturer clients.
 */
export function canonicalCompanyKey(companyName?: string | null, brand?: string | null): string {
  const cCore = normalizeMatchToken(stripCompanyLegalSuffix(String(companyName ?? '').trim()));
  if (cCore) return `c:${cCore}`;
  const bNorm = normalizeMatchToken(String(brand ?? '').trim());
  if (bNorm) return `b:${bNorm}`;
  return '';
}

/**
 * Resolves the canonical brand name from the manufacturer's assigned list (preserving casing)
 * or returns null if the brand is not owned by the manufacturer.
 */
export function resolveAssignedBrandExact(
  requestedBrand: string | null | undefined,
  assignedBrands?: string[] | null,
): string | null {
  const reqNorm = normalizeMatchToken(requestedBrand ?? '');
  if (!reqNorm) return null;
  for (const owned of normalizeBrandList(assignedBrands)) {
    if (normalizeMatchToken(owned) === reqNorm) return owned;
  }
  return null;
}

/**
 * Resolves a requested approved keyword against the manufacturer's effective approved list.
 */
export function resolveApprovedKeywordExact(
  requestedKeyword: string | null | undefined,
  profile: ManufacturerScopeProfile | null | undefined,
): string | null {
  const target = stripDiacritics(String(requestedKeyword ?? ''))
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!target) return null;
  for (const kw of getEffectiveApprovedKeywords(profile)) {
    if (stripDiacritics(kw).replace(/\s+/g, ' ').trim().toLowerCase() === target) return kw;
  }
  return null;
}

export function extractDistinctCatalogSuggestions(
  products: Array<{ brand?: string; companyName?: string }>,
): { companies: string[]; brands: string[] } {
  const companyMap = new Map<string, string>();
  const brandMap = new Map<string, string>();
  for (const p of products) {
    const c = String(p.companyName ?? '').trim();
    if (c) {
      const k = normalizeMatchToken(c);
      if (k && !companyMap.has(k)) companyMap.set(k, c);
    }
    const b = String(p.brand ?? '').trim();
    if (b) {
      const k = normalizeMatchToken(b);
      if (k && !brandMap.has(k)) brandMap.set(k, b);
    }
  }
  return {
    companies: Array.from(companyMap.values()).sort((a, b) => a.localeCompare(b)),
    brands: Array.from(brandMap.values()).sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * Generates dynamic, dictionary-free keyword suggestions from actual Global Catalog entries
 * matching a typed company/brand seed (useful in Super Admin manufacturer setup).
 */
export function extractKeywordSuggestions(
  products: Array<{ brand?: string; companyName?: string; name?: string }>,
  companySeed?: string,
  limit = 20,
): string[] {
  const seed = normalizeMatchToken(stripCompanyLegalSuffix(String(companySeed ?? '').trim()));
  const counts = new Map<string, { label: string; count: number }>();

  for (const p of products) {
    const brand = String(p.brand ?? '').trim();
    const company = String(p.companyName ?? '').trim();
    if (seed) {
      const cCore = normalizeMatchToken(stripCompanyLegalSuffix(company));
      const bNorm = normalizeMatchToken(brand);
      const nNorm = normalizeMatchToken(String(p.name ?? ''));
      if (!cCore.includes(seed) && !bNorm.includes(seed) && !nNorm.includes(seed)) {
        continue;
      }
    }
    if (brand && brand.length >= 2) {
      const key = brand.toLowerCase();
      const prev = counts.get(key) ?? { label: brand, count: 0 };
      prev.count += 1;
      counts.set(key, prev);
    }
  }

  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit)
    .map((x) => x.label);
}
