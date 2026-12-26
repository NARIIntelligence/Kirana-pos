/**
 * Pure, dictionary-free company name normalization, extraction, and matching utilities.
 * Node 22 strip-types compatible. Zero hardcoded brand or company dictionaries.
 */

const COMPANY_MAX_LEN = 160;

// Trailing corporate/legal entity suffixes stripped dynamically when forming search queries
const LEGAL_SUFFIX_PATTERN =
  /(?:,|\s)+(?:p\.?\s*ltd\.?|pvt\.?\s*ltd\.?|private\s+limited|public\s+limited|limited|ltd\.?|l\.?\s*l\.?\s*p\.?|inc\.?|incorporated|corp\.?|corporation|co\.?|company|plc|gmbh)\s*$/i;

const ADDRESS_INDICATOR_PATTERN =
  /\s+(?:plot\s*(?:no\.?)?|survey\s*(?:no\.?)?|door\s*(?:no\.?)?|sr\.?\s*no\.?|sy\.?\s*no\.?|gut\s*no\.?|khasra\s*no\.?|building\s*(?:no\.?)?|tower|floor|block\s*(?:no\.?|[a-z0-9]+)|sector|phase|industrial\s+(?:area|estate)|regd\.?\s*office|corporate\s*office|head\s*office|unit\s*(?:no\.?)|gidc|midc|village|taluka|tehsil|dist\.?|district|pin(?:\s*code)?|\d{6})\b/i;

const VALUE_PREFIX_LABEL_PATTERN =
  /^(?:manufactured\s*by|mfd\.?\s*by|mfg\.?\s*by|manufacturer|marketed\s*by|mktd\.?\s*by|packed\s*by|packer)\s*[:\-–]?\s+/i;

const PLACEHOLDER_COMPANY_PATTERN =
  /^(?:n\/?a|none|null|unknown|-+|na|not\s+available|refer\s+(?:pack|packaging)|see\s+(?:pack|packaging)|as\s+(?:mentioned|printed)\s+on\s+pack)$/i;

/**
 * Strips Unicode combining diacritical marks (e.g. "Nestlé" -> "Nestle", "L'Oréal" -> "L'Oreal").
 */
export function stripDiacritics(raw: string): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Normalizes a text string for matching (strip diacritics, lowercase, remove punctuation noise, collapse spaces).
 */
export function normalizeMatchToken(raw: string): string {
  return stripDiacritics(raw)
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips trailing corporate legal suffixes (Private Limited, Pvt Ltd, Limited, Ltd, LLP, Inc, Corp, etc.)
 * from a single company name while preserving the core brand/company name.
 */
export function stripCompanyLegalSuffix(rawCompany: string): string {
  let clean = String(rawCompany ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:-]+|[\s,;:-]+$/g, '')
    .trim();
  if (!clean) return '';

  // Repeat up to 3 times in case of chained suffixes like "Foods India Pvt. Ltd."
  for (let i = 0; i < 3; i++) {
    const next = clean.replace(LEGAL_SUFFIX_PATTERN, '').replace(/[\s,.;:-]+$/g, '').trim();
    if (!next || next === clean) break;
    clean = next;
  }

  return clean || String(rawCompany ?? '').trim();
}

/**
 * Takes any user-entered company name (single or comma/newline-separated),
 * dynamically strips generic legal suffixes, and returns clean, deduplicated search terms.
 * Example: "Hindustan Unilever Limited, Marico Limited" -> ["Hindustan Unilever", "Marico"]
 */
export function normalizeCompanySearchTerms(input: string): string[] {
  const parts = String(input ?? '')
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const terms: string[] = [];

  for (const part of parts) {
    const stripped = stripCompanyLegalSuffix(part) || part;
    const key = stripped.toLowerCase();
    if (stripped && !seen.has(key)) {
      seen.add(key);
      terms.push(stripped);
    }
  }

  return terms;
}

function cleanExtractedCompanySegment(rawValue: string): string {
  let val = String(rawValue ?? '')
    .replace(/\r?\n+/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!val) return '';

  val = val.replace(VALUE_PREFIX_LABEL_PATTERN, '').trim();
  if (!val) return '';

  // Take text before first comma (unless comma is immediately before "Ltd"/"Inc"/etc., e.g. "Acme, Inc.")
  const commaParts = val.split(',');
  let candidate = (commaParts[0] ?? '').trim();
  const secondPart = (commaParts[1] ?? '').trim();
  if (
    candidate &&
    secondPart &&
    /^(?:p\.?\s*ltd\.?|pvt\.?\s*ltd\.?|private\s+limited|limited|ltd\.?|llp|inc\.?|corp\.?)$/i.test(
      secondPart,
    )
  ) {
    candidate = `${candidate} ${secondPart}`;
  }

  // Also trim before street/address markers if no comma separated the company name from address
  const addrMatch = ADDRESS_INDICATOR_PATTERN.exec(candidate);
  if (addrMatch && addrMatch.index > 2) {
    candidate = candidate.slice(0, addrMatch.index).trim();
  }

  candidate = candidate.replace(/^[\s,;:-]+|[\s,;:-]+$/g, '').trim();
  if (!candidate || candidate.length < 2 || PLACEHOLDER_COMPANY_PATTERN.test(candidate)) {
    return '';
  }

  return candidate.slice(0, COMPANY_MAX_LEN).trim();
}

function isManufacturerKey(key: string): boolean {
  const norm = key.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!norm || /\bfssai\b|\bseller\b/i.test(norm)) return false;
  return /\b(?:manufacturer'?s?|manufactured\s*by|mfg\.?\s*by)\b/i.test(norm);
}

function isMarketerKey(key: string): boolean {
  const norm = key.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!norm || /\bfssai\b|\bseller\b/i.test(norm)) return false;
  return /\b(?:marketed\s*by|mktd\.?\s*by|marketer)\b/i.test(norm);
}

function isPackerKey(key: string): boolean {
  const norm = key.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!norm || /\bfssai\b|\bseller\b/i.test(norm)) return false;
  return /\b(?:packed\s*by|packer)\b/i.test(norm);
}

/**
 * Extracts a clean legal company name from product attributes
 * (prioritizing Manufacturer -> Marketed By -> Packer), returning "" if none is present.
 */
export function extractCompanyName(attributes?: Record<string, string> | null): string {
  if (!attributes || typeof attributes !== 'object') return '';

  const entries = Object.entries(attributes).filter(
    ([k, v]) => typeof k === 'string' && typeof v === 'string' && v.trim().length > 0,
  );
  if (entries.length === 0) return '';

  const buckets = [
    entries.filter(([k]) => isManufacturerKey(k)),
    entries.filter(([k]) => isMarketerKey(k)),
    entries.filter(([k]) => isPackerKey(k)),
  ];

  for (const bucket of buckets) {
    for (const [, val] of bucket) {
      const cleaned = cleanExtractedCompanySegment(val);
      if (cleaned) return cleaned;
    }
  }

  return '';
}

/**
 * Returns normalized searchable text of Manufacturer / Marketed By / Packer attributes
 * for filtering already-saved inventory items by company.
 */
export function getManufacturerAttributeSearchText(
  attributes?: Record<string, string> | null,
): string {
  if (!attributes || typeof attributes !== 'object') return '';
  const values: string[] = [];
  for (const [k, v] of Object.entries(attributes)) {
    if (typeof v !== 'string' || !v.trim()) continue;
    if (isManufacturerKey(k) || isMarketerKey(k) || isPackerKey(k)) {
      values.push(v.trim());
    }
  }
  return values.join(' ');
}

function containsBoundaryTokenPhrase(haystackNorm: string, phraseNorm: string): boolean {
  if (!haystackNorm || !phraseNorm) return false;
  return ` ${haystackNorm} `.includes(` ${phraseNorm} `);
}

/**
 * Case-insensitive normalized check whether targetCompany (or its suffix-stripped core name)
 * matches `extractedCompany` or manufacturer/marketed-by attribute fields.
 * Supports single or comma-separated target company inputs.
 */
export function matchesCompanyName(
  targetCompany: string,
  extractedCompany?: string | null,
  attributes?: Record<string, string> | null,
): boolean {
  const rawTargets = String(targetCompany ?? '')
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (rawTargets.length === 0) return true;

  const extractedRaw = String(extractedCompany ?? '').trim();
  const attrCompany = extractCompanyName(attributes);
  const attrText = getManufacturerAttributeSearchText(attributes);

  const candidatesNorm = [
    normalizeMatchToken(extractedRaw),
    normalizeMatchToken(stripCompanyLegalSuffix(extractedRaw)),
    normalizeMatchToken(attrCompany),
    normalizeMatchToken(stripCompanyLegalSuffix(attrCompany)),
    normalizeMatchToken(attrText),
  ].filter(Boolean);

  if (candidatesNorm.length === 0) return false;

  for (const target of rawTargets) {
    const fullNorm = normalizeMatchToken(target);
    const coreNorm = normalizeMatchToken(stripCompanyLegalSuffix(target));

    for (const candNorm of candidatesNorm) {
      if (fullNorm && containsBoundaryTokenPhrase(candNorm, fullNorm)) return true;
      if (coreNorm && containsBoundaryTokenPhrase(candNorm, coreNorm)) return true;
      if (coreNorm && coreNorm.length >= 3 && containsBoundaryTokenPhrase(coreNorm, candNorm)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Generic word-boundary-safe brand/title matcher (no hardcoded dictionaries).
 */
export function matchesBrandFilterTerms(
  item: { brand?: string; name?: string; title?: string },
  terms: string[],
): boolean {
  const cleanTerms = terms.map(normalizeMatchToken).filter(Boolean);
  if (cleanTerms.length === 0) return true;

  const brandNorm = normalizeMatchToken(item.brand ?? '');
  const titleNorm = normalizeMatchToken(item.title || item.name || '');
  const haystack = `${brandNorm} ${titleNorm}`.trim();
  if (!haystack) return false;

  const paddedHaystack = ` ${haystack} `;
  for (const term of cleanTerms) {
    if (term.length <= 4) {
      if (paddedHaystack.includes(` ${term} `)) return true;
    } else if (paddedHaystack.includes(` ${term}`) || haystack.includes(term)) {
      return true;
    }
  }
  return false;
}
