/**
 * Pure sanitization and variation grouping helpers for catalog products.
 * Node 22 strip-types compatible (no runtime imports from TS-only modules).
 */

const BLOCKED_ATTRIBUTE_KEY_PATTERNS: ReadonlyArray<RegExp> = [
  /\breturn\s*policy\b/i,
  /\bseller\b/i,
  /\bseller\s*fssai\b/i,
  /\bseller\s*name\b/i,
  /\bseller\s*address\b/i,
  /\bmarketed\s*by\s*seller\b/i,
  /\bblinkit\b/i,
  /\bzomato\b/i,
  /\bhyperpure\b/i,
  /\bmarketplace\b/i,
  /\bsource\s*url\b/i,
  /\bcatalog\s*source\b/i,
];

const MARKETPLACE_MENTION_PATTERN = /\b(blinkit|zomato|hyperpure|marketplace|third[\s-]?party|liability|accuracy|seller)\b/i;

/**
 * Returns true if an attribute key (and optionally value) must be stripped
 * so third-party marketplace, seller, and return policy metadata is never stored or rendered.
 */
export function isBlockedProductAttribute(key: string, value = ''): boolean {
  const normalizedKey = key.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  if (!normalizedKey) return true;

  for (const pattern of BLOCKED_ATTRIBUTE_KEY_PATTERNS) {
    if (pattern.test(normalizedKey)) {
      return true;
    }
  }

  if (/\bdisclaimer\b/i.test(normalizedKey)) {
    const val = String(value ?? '');
    // Strip marketplace/liability disclaimers (and generic empty/long boilerplate disclaimers)
    if (!val.trim() || MARKETPLACE_MENTION_PATTERN.test(val) || /actual\s+product\s+packaging|images?\s+are\s+for\s+representation|may\s+contain\s+more/i.test(val)) {
      return true;
    }
    return true;
  }

  // Strip Customer Care attributes referencing third-party marketplaces (keep clean brand customer care & manufacturer address)
  if (/\bcustomer\s*care\b/i.test(normalizedKey) && /(blinkit(?:\.com)?|zomato|hyperpure)/i.test(String(value ?? ''))) {
    return true;
  }

  // Also strip attributes whose value directly advertises third-party marketplace names
  if (/(blinkit\.com|\b(blinkit|zomato|hyperpure)\b)/i.test(String(value ?? '')) && !/\bfssai\b/i.test(normalizedKey)) {
    return true;
  }

  return false;
}

/**
 * Strips blocked seller, return policy, disclaimer, and third-party marketplace keys
 * from a product's key-value attributes map. Safe to call on both import and render.
 */
export function sanitizeProductAttributes(
  attributes?: Record<string, string> | null
): Record<string, string> {
  if (!attributes || typeof attributes !== 'object') {
    return {};
  }

  const cleaned: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(attributes)) {
    const key = String(rawKey ?? '').trim();
    const value = String(rawValue ?? '').trim();
    if (!key || !value) continue;
    if (isBlockedProductAttribute(key, value)) continue;
    cleaned[key] = value;
  }
  return cleaned;
}

/**
 * Strips any trailing pack size / quantity / multi-pack expressions from a product title
 * so sibling variations like "Amul Taaza Milk 500 ml" and "Amul Taaza Milk 1 ltr"
 * normalize to the same base product name.
 */
export function stripPackSizeFromTitle(title: string): string {
  let base = String(title ?? '').trim();
  if (!base) return '';

  // Remove parenthetical pack details at the end, e.g. "(500 ml)" or "(Pack of 2)"
  base = base.replace(/\s*\([^)]*\b(ml|l|ltr|litre|liter|g|gm|gms|gram|grams|kg|kgs|pc|pcs|piece|pieces|pack|pouch|bottle|jar|box|can|sachet|unit|units|tab|tabs|cap|caps|x)\b[^)]*\)\s*$/gi, '');
  // Remove trailing "- 500 ml", "| 1 kg", ", 200 g" or bare trailing size tokens
  base = base.replace(/\s*[-|,]\s*(pack\s+of\s+\d+|\d+(?:\.\d+)?\s*(?:ml|l|ltr|litre|liter|g|gm|gms|gram|grams|kg|kgs|pc|pcs|piece|pieces|sachets?|units?|pack|pouches?|bottles?|cans?|jars?|boxes?)(?:\s*x\s*\d+)?)\s*$/gi, '');
  base = base.replace(/\s+(pack\s+of\s+\d+|\d+(?:\.\d+)?\s*(?:ml|l|ltr|litre|liter|g|gm|gms|gram|grams|kg|kgs|pc|pcs|piece|pieces|sachets?|units?)(?:\s*(?:pack|pouch|bottle|tetra|jar|box|can|combo))?(?:\s*x\s*\d+)?)\s*$/gi, '');
  base = base.replace(/\s+/g, ' ').trim();

  return base || String(title ?? '').trim();
}

/**
 * Builds a deterministic, bounded `variantGroupId` slug (max 120 chars).
 */
export function extractVariantGroupSlug(
  brand: string,
  title: string,
  explicitGroupId?: string
): string {
  const cleanExplicit = String(explicitGroupId ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (cleanExplicit) {
    return `grp-${cleanExplicit}`.slice(0, 120);
  }

  const baseTitle = stripPackSizeFromTitle(title);
  const cleanBrand = String(brand ?? '').trim();
  const combined =
    cleanBrand && !baseTitle.toLowerCase().startsWith(cleanBrand.toLowerCase())
      ? `${cleanBrand} ${baseTitle}`
      : baseTitle;

  const slug = combined
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return (slug || 'variant-group').slice(0, 120);
}
