import { FIELD_LIMITS } from '../types/models.ts';
import type {
  BlinkitEnrichedItem,
  BlinkitSearchResponse,
  BlinkitSearchRow,
} from '../types/models.ts';
import { extractCompanyName } from './companyExtractor.ts';
import { clampText, parseSafeNumber, round2 } from './format.ts';
import {
  extractVariantGroupSlug,
  sanitizeProductAttributes,
} from './productSanitizer.ts';

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }

  // IPv4 literal check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // IPv6 private/link-local check
  if (host.includes(':')) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
      return true;
    }
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice(7);
      return isPrivateOrLocalHostname(mapped);
    }
  }

  return false;
}

export function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed || trimmed.length > FIELD_LIMITS.URL_MAX) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    if (isPrivateOrLocalHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function sanitizeHttpsUrl(rawUrl: unknown): string {
  const trimmed = clampText(typeof rawUrl === 'string' ? rawUrl : '', FIELD_LIMITS.URL_MAX);
  return isSafeExternalHttpsUrl(trimmed) ? trimmed : '';
}

export function sanitizeImageList(rawImages: unknown): string[] {
  if (!Array.isArray(rawImages)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawImages) {
    const clean = sanitizeHttpsUrl(item);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= FIELD_LIMITS.MAX_IMAGES) break;
    }
  }
  return out;
}

export function extractShelfLifeAndAttributes(rawDetails: unknown): {
  shelfLife: string;
  attributes: Record<string, string>;
} {
  const entries: Array<[string, string]> = [];

  if (Array.isArray(rawDetails)) {
    for (const item of rawDetails) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const k = clampText(
          String(rec.key ?? rec.name ?? rec.label ?? rec.title ?? ''),
          FIELD_LIMITS.ATTR_KEY_MAX,
        );
        const v = clampText(
          String(rec.value ?? rec.val ?? rec.text ?? ''),
          FIELD_LIMITS.ATTR_VAL_MAX,
        );
        if (k && v) entries.push([k, v]);
      }
    }
  } else if (rawDetails && typeof rawDetails === 'object') {
    for (const [rawKey, rawVal] of Object.entries(rawDetails as Record<string, unknown>)) {
      const k = clampText(rawKey, FIELD_LIMITS.ATTR_KEY_MAX);
      const valStr =
        typeof rawVal === 'string'
          ? rawVal
          : typeof rawVal === 'number' || typeof rawVal === 'boolean'
            ? String(rawVal)
            : '';
      const v = clampText(valStr, FIELD_LIMITS.ATTR_VAL_MAX);
      if (k && v) entries.push([k, v]);
    }
  }

  let shelfLife = '';
  const attributes: Record<string, string> = {};

  for (const [k, v] of entries) {
    if (!shelfLife && /shelf\s*life|best\s*before|expiry/i.test(k)) {
      shelfLife = clampText(v, FIELD_LIMITS.SHELF_LIFE_MAX);
    }
    if (Object.keys(attributes).length < FIELD_LIMITS.MAX_ATTRIBUTES) {
      attributes[k] = v;
    }
  }

  const sanitized = sanitizeProductAttributes(attributes);
  if (!shelfLife) {
    for (const [k, v] of Object.entries(sanitized)) {
      if (/shelf\s*life|best\s*before|expiry/i.test(k)) {
        shelfLife = clampText(v, FIELD_LIMITS.SHELF_LIFE_MAX);
        break;
      }
    }
  }

  return { shelfLife, attributes: sanitized };
}

export interface DiscoveredBlinkitSibling {
  product_id: string;
  variant_id?: string;
  url: string;
  label: string;
  mrp?: number;
  price?: number;
  imageUrl?: string;
}

/**
 * Inspects a raw DataBlue Blinkit product detail payload for sibling pack variations
 * under keys such as variants, variations, units, options, variant_options, or sibling_products.
 */
export function extractBlinkitSiblingVariations(
  rawPayload: unknown,
  parentInfo: { product_id: string; brand: string; title: string; unit?: string },
): {
  variantGroupId: string;
  parentVariantLabel: string;
  siblings: DiscoveredBlinkitSibling[];
} {
  const root =
    rawPayload && typeof rawPayload === 'object' ? (rawPayload as Record<string, unknown>) : {};
  const d =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root.product && typeof root.product === 'object' && !Array.isArray(root.product)
        ? (root.product as Record<string, unknown>)
        : root;

  const explicitGroupId = asString(
    d.group_id ?? d.groupId ?? d.parent_product_id ?? d.parentProductId ?? d.family_id ?? d.familyId,
  );
  const variantGroupId = extractVariantGroupSlug(parentInfo.brand, parentInfo.title, explicitGroupId);
  const parentVariantLabel = clampText(
    asString(parentInfo.unit ?? d.unit ?? d.quantity ?? d.pack_size ?? d.variant_label ?? 'Standard'),
    FIELD_LIMITS.VARIANT_LABEL_MAX,
  );

  const candidateLists: unknown[] = [
    d.variants,
    d.variations,
    d.units,
    d.options,
    d.variant_options,
    d.sibling_products,
    root.variants,
    root.variations,
    root.sibling_products,
  ];

  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const parentPid = String(parentInfo.product_id ?? '').trim();
  if (parentPid) seenIds.add(parentPid);

  const siblings: DiscoveredBlinkitSibling[] = [];

  for (const list of candidateLists) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const pid = clampText(
        asString(rec.product_id ?? rec.productId ?? rec.id ?? rec.prid),
        FIELD_LIMITS.SOURCE_ID_MAX,
      );
      const vid = clampText(
        asString(rec.variant_id ?? rec.variantId),
        FIELD_LIMITS.SOURCE_ID_MAX,
      );
      const url = sanitizeHttpsUrl(rec.url ?? rec.product_url ?? rec.sourceUrl ?? rec.link);
      const label = clampText(
        asString(rec.unit ?? rec.quantity ?? rec.pack_size ?? rec.label ?? rec.value ?? rec.size ?? rec.title ?? rec.name),
        FIELD_LIMITS.VARIANT_LABEL_MAX,
      );

      if (!pid && !url) continue;
      if (pid && seenIds.has(pid)) continue;
      if (!pid && url && seenUrls.has(url)) continue;

      if (pid) seenIds.add(pid);
      if (url) seenUrls.add(url);

      const mrpNum = parseSafeNumber(rec.mrp, -1);
      const priceNum = parseSafeNumber(rec.price ?? rec.selling_price ?? rec.offer_price, -1);
      const imageUrl = sanitizeHttpsUrl(rec.image_url ?? rec.imageUrl ?? rec.image ?? rec.thumbnail);

      siblings.push({
        product_id: pid,
        variant_id: vid || undefined,
        url,
        label: label || 'Variant',
        mrp: mrpNum >= 0 ? round2(mrpNum) : undefined,
        price: priceNum >= 0 ? round2(priceNum) : undefined,
        imageUrl: imageUrl || undefined,
      });
    }
  }

  return { variantGroupId, parentVariantLabel, siblings };
}

function asString(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

export function normalizeBlinkitSearchRow(raw: unknown): BlinkitSearchRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const title = clampText(asString(r.title || r.name), FIELD_LIMITS.NAME_MAX);
  const name = clampText(asString(r.name || r.title), FIELD_LIMITS.NAME_MAX);
  const productId = clampText(asString(r.product_id ?? r.productId ?? r.id), FIELD_LIMITS.SOURCE_ID_MAX);
  const url = sanitizeHttpsUrl(r.url ?? r.product_url ?? r.sourceUrl);

  if (!title && !productId && !url) return null;

  const images = sanitizeImageList(r.images);
  const imageUrl =
    sanitizeHttpsUrl(r.image_url ?? r.imageUrl ?? r.image ?? r.thumbnail) || images[0] || '';

  const price = round2(Math.max(0, parseSafeNumber(r.price ?? r.selling_price ?? r.offer_price, 0)));
  const mrpRaw = parseSafeNumber(r.mrp ?? r.price, price);
  const mrp = round2(Math.max(0, mrpRaw));

  return {
    product_id: productId,
    variant_id: clampText(asString(r.variant_id ?? r.variantId), FIELD_LIMITS.SOURCE_ID_MAX),
    name: name || title,
    title: title || name,
    brand: clampText(asString(r.brand ?? r.brand_name), FIELD_LIMITS.BRAND_MAX),
    mrp,
    price,
    quantity: clampText(asString(r.quantity ?? r.unit ?? r.pack_size) || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
    in_stock: r.in_stock === undefined ? true : Boolean(r.in_stock),
    url,
    imageUrl,
    subCategory: clampText(asString(r.sub_category ?? r.subCategory), FIELD_LIMITS.SUBCATEGORY_MAX),
    has_more: typeof r.has_more === 'boolean' ? r.has_more : undefined,
    page: typeof r.page === 'number' ? r.page : undefined,
    city: asString(r.city) || undefined,
    requested_location: asString(r.requested_location) || undefined,
  };
}

export function normalizeBlinkitSearchResponse(payload: unknown): BlinkitSearchResponse {
  if (Array.isArray(payload)) {
    const items = payload
      .map(normalizeBlinkitSearchRow)
      .filter((item): item is BlinkitSearchRow => item !== null);
    const first = items[0];
    return {
      items,
      has_more: Boolean(first?.has_more),
      page: first?.page ?? 1,
      city: first?.city ?? '',
      requested_location: first?.requested_location ?? '',
    };
  }

  const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rawList = Array.isArray(obj.items)
    ? obj.items
    : Array.isArray(obj.products)
      ? obj.products
      : Array.isArray(obj.results)
        ? obj.results
        : Array.isArray(obj.data)
          ? obj.data
          : [];

  const items = rawList
    .map(normalizeBlinkitSearchRow)
    .filter((item): item is BlinkitSearchRow => item !== null);
  const first = items[0];

  return {
    items,
    has_more: typeof obj.has_more === 'boolean' ? obj.has_more : Boolean(first?.has_more),
    page: typeof obj.page === 'number' ? obj.page : (first?.page ?? 1),
    city: asString(obj.city) || first?.city || '',
    requested_location: asString(obj.requested_location) || first?.requested_location || '',
    location_key: asString(obj.location_key) || undefined,
    serviceable: typeof obj.serviceable === 'boolean' ? obj.serviceable : null,
  };
}

export function normalizeBlinkitProductDetail(
  rawPayload: unknown,
  extras?: {
    fallbackProductId?: string;
    fallbackUrl?: string;
    decodedBarcode?: string | null;
    barcodeImageUrl?: string | null;
    barcodeMethod?: BlinkitEnrichedItem['barcodeMethod'];
    ocrCandidates?: string[];
    variantGroupId?: string;
    variantLabel?: string;
    isVariation?: boolean;
    parentProductId?: string;
  },
): BlinkitEnrichedItem {
  const root =
    rawPayload && typeof rawPayload === 'object' ? (rawPayload as Record<string, unknown>) : {};
  const d =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root.product && typeof root.product === 'object' && !Array.isArray(root.product)
        ? (root.product as Record<string, unknown>)
        : root;

  const images = sanitizeImageList(d.images ?? d.image_urls);
  const primaryImg = sanitizeHttpsUrl(d.image_url ?? d.imageUrl ?? d.image);
  if (primaryImg && !images.includes(primaryImg)) {
    images.unshift(primaryImg);
  }

  const breadcrumbs = Array.isArray(d.breadcrumbs)
    ? d.breadcrumbs
        .map((b) =>
          typeof b === 'string'
            ? b.trim()
            : b && typeof b === 'object'
              ? asString((b as Record<string, unknown>).name ?? (b as Record<string, unknown>).title)
              : '',
        )
        .filter(Boolean)
        .slice(0, 10)
    : [];

  const category = clampText(
    asString(d.category) || breadcrumbs[0] || asString(d.l0_category),
    FIELD_LIMITS.CATEGORY_MAX,
  );
  const subCategory = clampText(
    asString(d.sub_category ?? d.subCategory) || breadcrumbs[1] || asString(d.l1_category),
    FIELD_LIMITS.SUBCATEGORY_MAX,
  );

  const highlights = Array.isArray(d.highlights)
    ? d.highlights
        .map((h) => clampText(asString(h), FIELD_LIMITS.HIGHLIGHT_MAX))
        .filter(Boolean)
        .slice(0, FIELD_LIMITS.MAX_HIGHLIGHTS)
    : [];

  const rawDetailsObj: Record<string, string> = {};
  const { shelfLife, attributes } = extractShelfLifeAndAttributes(d.details ?? d.attributes);
  for (const [k, v] of Object.entries(attributes)) {
    rawDetailsObj[k] = v;
  }

  const price = round2(Math.max(0, parseSafeNumber(d.price ?? d.selling_price, 0)));
  const mrp = round2(Math.max(0, parseSafeNumber(d.mrp ?? d.price, price)));
  const companyName = extractCompanyName(attributes) || undefined;

  return {
    product_id: clampText(
      asString(d.product_id ?? d.productId ?? d.id) || extras?.fallbackProductId || '',
      FIELD_LIMITS.SOURCE_ID_MAX,
    ),
    variant_id: clampText(asString(d.variant_id ?? d.variantId), FIELD_LIMITS.SOURCE_ID_MAX),
    title: clampText(asString(d.title ?? d.name), FIELD_LIMITS.NAME_MAX),
    brand: clampText(asString(d.brand ?? d.brand_name), FIELD_LIMITS.BRAND_MAX),
    companyName,
    unit: clampText(asString(d.unit ?? d.quantity ?? d.pack_size) || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
    price,
    mrp,
    images: images.slice(0, FIELD_LIMITS.MAX_IMAGES),
    category,
    sub_category: subCategory,
    breadcrumbs,
    highlights,
    description: clampText(asString(d.description), FIELD_LIMITS.DESCRIPTION_MAX),
    details: rawDetailsObj,
    attributes,
    shelfLife,
    decodedBarcode: extras?.decodedBarcode ?? null,
    barcodeImageUrl: extras?.barcodeImageUrl ? sanitizeHttpsUrl(extras.barcodeImageUrl) || null : null,
    barcodeMethod: extras?.barcodeMethod,
    ocrCandidates: extras?.ocrCandidates,
    variantGroupId: extras?.variantGroupId,
    variantLabel: extras?.variantLabel,
    isVariation: extras?.isVariation,
    parentProductId: extras?.parentProductId,
    sourceUrl: sanitizeHttpsUrl(d.url ?? d.product_url) || sanitizeHttpsUrl(extras?.fallbackUrl),
  };
}
