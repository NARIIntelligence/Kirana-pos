import {
  type BarcodeStatus,
  type CustomProduct,
  FIELD_LIMITS,
  type GlobalProduct,
  type GlobalProductSource,
  type InlineVariant,
  type MergedProduct,
  type ProductItemKind,
  type RetailerOverride,
} from '../types/models.ts';
import { clampText, parseSafeNumber, round2 } from './format.ts';
import { sanitizeHttpsUrl, sanitizeImageList } from './blinkitNormalizer.ts';
import { isLooseProduct, roundQty } from './billing.ts';
import { extractCompanyName, getManufacturerAttributeSearchText } from './companyExtractor.ts';
import { sanitizeProductAttributes } from './productSanitizer.ts';

/**
 * Sanitizes a raw barcode scanner or Excel input into a valid Firestore document ID.
 */
export function sanitizeBarcode(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  const normalized = trimmed.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, FIELD_LIMITS.BARCODE_MAX);
  return normalized;
}

export function isValidBarcode(raw: string): boolean {
  const cleaned = String(raw ?? '').trim();
  return (
    cleaned.length >= 1 &&
    cleaned.length <= FIELD_LIMITS.BARCODE_MAX &&
    FIELD_LIMITS.BARCODE_REGEX.test(cleaned)
  );
}

/**
 * Merges real-time global_products, retailer overrides, and retailer custom_products
 * into a single in-memory Map<barcode, MergedProduct> for O(1) barcode scanning.
 * Super Admin updates to global fields stay live while preserving retailer sellingPrice & stockQty.
 */
export function mergeCatalog(
  globalProducts: GlobalProduct[],
  overrides: RetailerOverride[],
  customProducts: CustomProduct[],
): Map<string, MergedProduct> {
  const overrideMap = new Map<string, RetailerOverride>();
  for (const ov of overrides) {
    overrideMap.set(ov.barcode, ov);
  }

  const merged = new Map<string, MergedProduct>();

  for (const g of globalProducts) {
    const ov = overrideMap.get(g.barcode);
    const hasOverride = Boolean(ov);
    const defaultSelling = g.mrp > 0 ? g.mrp : g.basePrice;
    const sellingPrice = hasOverride ? ov!.sellingPrice : defaultSelling;
    const wholesaleCost = hasOverride ? ov!.wholesaleCost : g.basePrice;
    const stockQty = hasOverride ? ov!.stockQty : 0;

    merged.set(g.barcode, {
      barcode: g.barcode,
      source: 'global',
      name: g.name,
      brand: g.brand,
      companyName: g.companyName,
      category: g.category,
      mrp: g.mrp,
      basePrice: g.basePrice,
      sellingPrice: round2(Math.max(0, sellingPrice)),
      wholesaleCost: round2(Math.max(0, wholesaleCost)),
      stockQty: round2(stockQty),
      mfgDate: g.mfgDate,
      expiryDate: g.expiryDate,
      unit: g.unit || 'pcs',
      hasOverride,
      updatedAtMs: Math.max(g.updatedAtMs || 0, ov?.updatedAtMs || 0),
      subCategory: g.subCategory,
      imageUrl: g.imageUrl,
      images: g.images,
      description: g.description,
      highlights: g.highlights,
      attributes: g.attributes ? sanitizeProductAttributes(g.attributes) : undefined,
      shelfLife: g.shelfLife,
      catalogSource: g.source,
      sourceProductId: g.sourceProductId,
      sourceVariantId: g.sourceVariantId,
      sourceUrl: g.sourceUrl,
      barcodeStatus: g.barcodeStatus,
      variantGroupId: g.variantGroupId,
      variantLabel: g.variantLabel,
      inlineVariants: g.inlineVariants,
    });
  }

  for (const c of customProducts) {
    // Custom products only fill barcodes not present in global catalog unless explicitly custom-only
    const resolvedItemKind: ProductItemKind = isLooseProduct(c)
      ? 'loose'
      : c.itemKind === 'standard'
        ? 'standard'
        : 'standard';
    merged.set(c.barcode, {
      barcode: c.barcode,
      source: 'custom',
      itemKind: resolvedItemKind,
      name: c.name,
      brand: c.brand,
      category: c.category,
      mrp: c.mrp,
      basePrice: c.wholesaleCost,
      sellingPrice: round2(Math.max(0, c.sellingPrice)),
      wholesaleCost: round2(Math.max(0, c.wholesaleCost)),
      stockQty: roundQty(c.stockQty),
      mfgDate: c.mfgDate,
      expiryDate: c.expiryDate,
      unit: c.unit || 'pcs',
      hasOverride: false,
      updatedAtMs: c.updatedAtMs || 0,
    });
  }

  return merged;
}

function matchesSourceFilter(
  product: MergedProduct,
  sourceFilter: 'all' | 'global' | 'custom' | 'loose',
): boolean {
  if (sourceFilter === 'all') return true;
  if (sourceFilter === 'global') return product.source === 'global';
  if (sourceFilter === 'loose') return isLooseProduct(product);
  return product.source === 'custom' && !isLooseProduct(product);
}

export function searchMergedProducts(
  catalog: Map<string, MergedProduct>,
  queryText: string,
  sourceFilter: 'all' | 'global' | 'custom' | 'loose' = 'all',
  limit = 100,
): MergedProduct[] {
  const q = queryText.trim().toLowerCase();
  const exact = q ? catalog.get(queryText.trim()) : undefined;
  const results: MergedProduct[] = [];

  if (exact && matchesSourceFilter(exact, sourceFilter)) {
    results.push(exact);
  }

  for (const product of catalog.values()) {
    if (results.length >= limit) break;
    if (exact && product.barcode === exact.barcode) continue;
    if (!matchesSourceFilter(product, sourceFilter)) continue;

    if (!q) {
      results.push(product);
      continue;
    }

    const attrCompanyText = getManufacturerAttributeSearchText(product.attributes);
    const looseTag = isLooseProduct(product) ? 'loose' : '';
    const haystack = `${product.barcode} ${product.name} ${product.brand} ${product.companyName ?? ''} ${attrCompanyText} ${product.category} ${product.subCategory ?? ''} ${product.unit ?? ''} ${looseTag}`.toLowerCase();
    if (haystack.includes(q)) {
      results.push(product);
    }
  }

  return results.sort((a, b) => a.name.localeCompare(b.name));
}

export interface GlobalProductInput {
  barcode: string;
  name: string;
  brand?: string;
  companyName?: string;
  category?: string;
  mrp: number | string;
  basePrice?: number | string;
  mfgDate?: string;
  expiryDate?: string;
  unit?: string;
  subCategory?: string;
  imageUrl?: string;
  images?: string[];
  description?: string;
  highlights?: string[];
  attributes?: Record<string, string>;
  shelfLife?: string;
  source?: GlobalProductSource;
  sourceProductId?: string;
  sourceVariantId?: string;
  sourceUrl?: string;
  barcodeStatus?: BarcodeStatus;
  variantGroupId?: string;
  variantLabel?: string;
  inlineVariants?: InlineVariant[];
}

function sanitizeInlineVariants(raw?: InlineVariant[]): InlineVariant[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: InlineVariant[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const label = clampText(item.label, FIELD_LIMITS.VARIANT_LABEL_MAX);
    if (!label) continue;
    const mrp = round2(Math.max(0, parseSafeNumber(item.mrp, 0)));
    const basePrice = round2(Math.max(0, parseSafeNumber(item.basePrice, 0)));
    const entry: InlineVariant = { label, mrp, basePrice };
    const unit = clampText(item.unit, FIELD_LIMITS.UNIT_MAX);
    if (unit) entry.unit = unit;
    const imageUrl = sanitizeHttpsUrl(item.imageUrl);
    if (imageUrl) entry.imageUrl = imageUrl;
    out.push(entry);
    if (out.length >= FIELD_LIMITS.MAX_INLINE_VARIANTS) break;
  }
  return out.length > 0 ? out : undefined;
}

function sanitizeAttributes(raw?: Record<string, string>): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const filtered = sanitizeProductAttributes(raw);
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(filtered)) {
    if (Object.keys(out).length >= FIELD_LIMITS.MAX_ATTRIBUTES) break;
    const k = clampText(key, FIELD_LIMITS.ATTR_KEY_MAX);
    const v = clampText(val, FIELD_LIMITS.ATTR_VAL_MAX);
    if (k && v) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeGlobalProduct(
  input: GlobalProductInput,
): { ok: true; data: Omit<GlobalProduct, 'updatedAtMs'> } | { ok: false; error: string } {
  const barcode = sanitizeBarcode(input.barcode);
  if (!barcode || !isValidBarcode(barcode)) {
    return { ok: false, error: 'Barcode must contain 1–64 letters, numbers, hyphens, or underscores.' };
  }
  const name = clampText(input.name, FIELD_LIMITS.NAME_MAX);
  if (!name) {
    return { ok: false, error: 'Product name is required.' };
  }
  const mrp = round2(parseSafeNumber(input.mrp, -1));
  if (mrp < 0) {
    return { ok: false, error: 'MRP must be a non-negative number.' };
  }
  const basePriceRaw = input.basePrice === '' || input.basePrice === undefined ? 0 : input.basePrice;
  const basePrice = round2(parseSafeNumber(basePriceRaw, -1));
  if (basePrice < 0) {
    return { ok: false, error: 'Base price must be a non-negative number.' };
  }

  const data: Omit<GlobalProduct, 'updatedAtMs'> = {
    barcode,
    name,
    brand: clampText(input.brand, FIELD_LIMITS.BRAND_MAX),
    category: clampText(input.category, FIELD_LIMITS.CATEGORY_MAX),
    mrp,
    basePrice,
    mfgDate: clampText(input.mfgDate, FIELD_LIMITS.DATE_MAX),
    expiryDate: clampText(input.expiryDate, FIELD_LIMITS.DATE_MAX),
    unit: clampText(input.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
  };

  const subCategory = clampText(input.subCategory, FIELD_LIMITS.SUBCATEGORY_MAX);
  if (subCategory) data.subCategory = subCategory;

  const images = sanitizeImageList(input.images);
  const imageUrl = sanitizeHttpsUrl(input.imageUrl) || images[0] || '';
  if (imageUrl) data.imageUrl = imageUrl;
  if (images.length > 0) data.images = images;

  const description = clampText(input.description, FIELD_LIMITS.DESCRIPTION_MAX);
  if (description) data.description = description;

  if (Array.isArray(input.highlights)) {
    const cleanHighlights = input.highlights
      .map((h) => clampText(h, FIELD_LIMITS.HIGHLIGHT_MAX))
      .filter(Boolean)
      .slice(0, FIELD_LIMITS.MAX_HIGHLIGHTS);
    if (cleanHighlights.length > 0) data.highlights = cleanHighlights;
  }

  const attributes = sanitizeAttributes(input.attributes);
  if (attributes) data.attributes = attributes;

  const companyName =
    clampText(input.companyName, FIELD_LIMITS.COMPANY_MAX) || extractCompanyName(attributes);
  if (companyName) data.companyName = companyName;

  const shelfLife = clampText(input.shelfLife, FIELD_LIMITS.SHELF_LIFE_MAX);
  if (shelfLife) data.shelfLife = shelfLife;

  if (input.source === 'manual' || input.source === 'excel' || input.source === 'blinkit_datablue') {
    data.source = input.source;
  }

  const sourceProductId = clampText(input.sourceProductId, FIELD_LIMITS.SOURCE_ID_MAX);
  if (sourceProductId) data.sourceProductId = sourceProductId;

  const sourceVariantId = clampText(input.sourceVariantId, FIELD_LIMITS.SOURCE_ID_MAX);
  if (sourceVariantId) data.sourceVariantId = sourceVariantId;

  const sourceUrl = sanitizeHttpsUrl(input.sourceUrl);
  if (sourceUrl) data.sourceUrl = sourceUrl;

  if (
    input.barcodeStatus === 'verified_ean' ||
    input.barcodeStatus === 'manual' ||
    input.barcodeStatus === 'missing'
  ) {
    data.barcodeStatus = input.barcodeStatus;
  }

  const variantGroupId = clampText(input.variantGroupId, FIELD_LIMITS.VARIANT_GROUP_MAX);
  if (variantGroupId) data.variantGroupId = variantGroupId;

  const variantLabel = clampText(input.variantLabel, FIELD_LIMITS.VARIANT_LABEL_MAX);
  if (variantLabel) data.variantLabel = variantLabel;

  const inlineVariants = sanitizeInlineVariants(input.inlineVariants);
  if (inlineVariants) data.inlineVariants = inlineVariants;

  return { ok: true, data };
}

export interface CustomProductInput {
  barcode: string;
  name: string;
  brand?: string;
  category?: string;
  mrp: number | string;
  sellingPrice: number | string;
  wholesaleCost?: number | string;
  mfgDate?: string;
  expiryDate?: string;
  stockQty?: number | string;
  unit?: string;
  itemKind?: ProductItemKind;
}

export function normalizeCustomProduct(
  input: CustomProductInput,
): { ok: true; data: Omit<CustomProduct, 'updatedAtMs'> } | { ok: false; error: string } {
  const barcode = sanitizeBarcode(input.barcode);
  if (!barcode || !isValidBarcode(barcode)) {
    return { ok: false, error: 'Barcode must contain 1–64 letters, numbers, hyphens, or underscores.' };
  }
  const name = clampText(input.name, FIELD_LIMITS.NAME_MAX);
  if (!name) {
    return { ok: false, error: 'Product name is required.' };
  }
  const mrp = round2(parseSafeNumber(input.mrp, -1));
  const sellingPrice = round2(parseSafeNumber(input.sellingPrice, -1));
  const wholesaleCost = round2(parseSafeNumber(input.wholesaleCost ?? 0, -1));
  const stockQty = roundQty(parseSafeNumber(input.stockQty ?? 0, 0));

  if (mrp < 0 || sellingPrice < 0 || wholesaleCost < 0) {
    return { ok: false, error: 'MRP, selling price, and wholesale cost must be 0 or higher.' };
  }

  const category = clampText(input.category, FIELD_LIMITS.CATEGORY_MAX);
  const itemKind: ProductItemKind | undefined = isLooseProduct({
    barcode,
    category,
    itemKind: input.itemKind,
  })
    ? 'loose'
    : input.itemKind === 'standard'
      ? 'standard'
      : undefined;

  return {
    ok: true,
    data: {
      barcode,
      name,
      brand: clampText(input.brand, FIELD_LIMITS.BRAND_MAX),
      category,
      mrp,
      sellingPrice,
      wholesaleCost,
      mfgDate: clampText(input.mfgDate, FIELD_LIMITS.DATE_MAX),
      expiryDate: clampText(input.expiryDate, FIELD_LIMITS.DATE_MAX),
      stockQty,
      unit: clampText(input.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
      ...(itemKind ? { itemKind } : {}),
    },
  };
}
