/**
 * Pure URL masking & image update helpers for the Manufacturer Portal.
 * Keeps third-party CDN URLs (e.g. grofers.com / blinkit.com) out of
 * Manufacturer API payloads, UI state, DOM attributes, and Excel exports
 * while preserving existing Firestore images for Retailer POS & Super Admin.
 */

export const PRODUCT_IMAGE_PROXY_PREFIX = '/api/media/product-image/';
export const STRIPPED_INTERNAL_SOURCE_KEYS = [
  'sourceUrl',
  'blinkitProductId',
  'blinkitUrl',
  'rawSource',
] as const;

const THIRD_PARTY_MARKETPLACE_PATTERN = /(?:cdn\.)?(?:grofers|blinkit|zomato|hyperpure)\.com/i;
const THIRD_PARTY_URL_REGEX = /https?:\/\/[^\s"'<>]*(?:grofers|blinkit|zomato|hyperpure)\.com[^\s"'<>]*/gi;
const SAFE_DATA_IMAGE_REGEX = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]{16,700000}$/i;

export function isProxyImageUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  return trimmed.startsWith(PRODUCT_IMAGE_PROXY_PREFIX) && trimmed.length > PRODUCT_IMAGE_PROXY_PREFIX.length;
}

export function buildProxyImageUrl(barcode: string, index = 0): string {
  const cleanBarcode = String(barcode ?? '').trim();
  if (!cleanBarcode) return '';
  const safeIdx = Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0;
  return `${PRODUCT_IMAGE_PROXY_PREFIX}${encodeURIComponent(cleanBarcode)}/${safeIdx}`;
}

export function containsThirdPartyMarketplaceUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim()) return false;
  return THIRD_PARTY_MARKETPLACE_PATTERN.test(value);
}

export function scrubThirdPartyUrlsInText(text: unknown): string {
  if (typeof text !== 'string') return '';
  return text.replace(THIRD_PARTY_URL_REGEX, '').replace(/\s{2,}/g, ' ').trim();
}

export function isValidDataImageUri(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false;
  return SAFE_DATA_IMAGE_REGEX.test(rawUrl.trim());
}

export function resolveTargetProductImage(
  imageUrl?: unknown,
  images?: unknown,
  index = 0,
): string | null {
  const safeIdx = Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0;
  const list = Array.isArray(images)
    ? images.filter((u): u is string => typeof u === 'string' && u.trim().length > 0).map((u) => u.trim())
    : [];

  if (safeIdx < list.length) {
    return list[safeIdx];
  }
  if (safeIdx === 0 && typeof imageUrl === 'string' && imageUrl.trim()) {
    return imageUrl.trim();
  }
  return null;
}

export function maskProductImagesForManufacturer(
  barcode: string,
  imageUrl?: unknown,
  images?: unknown,
): { imageUrl: string; images: string[]; hasImage: boolean } {
  const list = Array.isArray(images)
    ? images.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
    : [];
  const hasPrimary = typeof imageUrl === 'string' && imageUrl.trim().length > 0;
  const count = list.length > 0 ? list.length : hasPrimary ? 1 : 0;

  if (count === 0 || !String(barcode ?? '').trim()) {
    return { imageUrl: '', images: [], hasImage: false };
  }

  const maskedList = Array.from({ length: count }, (_, idx) => buildProxyImageUrl(barcode, idx));
  return {
    imageUrl: maskedList[0],
    images: maskedList,
    hasImage: true,
  };
}

export function sanitizeManufacturerCatalogProduct<T extends Record<string, unknown>>(prod: T): T {
  const clone: Record<string, unknown> = { ...prod };
  for (const key of STRIPPED_INTERNAL_SOURCE_KEYS) {
    delete clone[key];
  }

  const barcode = String(clone.barcode ?? '').trim();
  const masked = maskProductImagesForManufacturer(barcode, clone.imageUrl, clone.images);
  clone.imageUrl = masked.imageUrl;
  clone.images = masked.images;

  if (typeof clone.description === 'string') {
    clone.description = scrubThirdPartyUrlsInText(clone.description);
  }
  if (Array.isArray(clone.highlights)) {
    clone.highlights = clone.highlights
      .map((h) => scrubThirdPartyUrlsInText(h))
      .filter(Boolean);
  }
  if (clone.attributes && typeof clone.attributes === 'object' && !Array.isArray(clone.attributes)) {
    const cleanAttrs: Record<string, string> = {};
    for (const [k, v] of Object.entries(clone.attributes as Record<string, unknown>)) {
      const valStr = String(v ?? '').trim();
      if (!valStr || containsThirdPartyMarketplaceUrl(k) || containsThirdPartyMarketplaceUrl(valStr)) {
        continue;
      }
      cleanAttrs[k] = valStr;
    }
    if (Object.keys(cleanAttrs).length > 0) {
      clone.attributes = cleanAttrs;
    } else {
      delete clone.attributes;
    }
  }
  if (Array.isArray(clone.inlineVariants)) {
    clone.inlineVariants = clone.inlineVariants.map((iv) => {
      if (!iv || typeof iv !== 'object') return iv;
      const copy = { ...(iv as Record<string, unknown>) };
      if (typeof copy.imageUrl === 'string' && copy.imageUrl.trim()) {
        copy.imageUrl = masked.imageUrl;
      }
      return copy;
    });
  }

  return clone as T;
}

export type ImageMutationDecision =
  | { action: 'preserve' }
  | { action: 'remove' }
  | { action: 'replace'; imageUrl: string; images: string[] };

export function decideManufacturerImageMutation(input: {
  rawImageUrl?: unknown;
  rawImages?: unknown;
  removeImage?: unknown;
  existingImages?: string[];
  sanitizeHttps: (url: unknown) => string;
}): ImageMutationDecision {
  if (input.removeImage === true) {
    return { action: 'remove' };
  }

  const rawSingle = typeof input.rawImageUrl === 'string' ? input.rawImageUrl.trim() : '';
  const explicitSingle =
    rawSingle && !isProxyImageUrl(rawSingle)
      ? isValidDataImageUri(rawSingle)
        ? rawSingle
        : input.sanitizeHttps(rawSingle)
      : '';

  const explicitArray: string[] = [];
  if (Array.isArray(input.rawImages)) {
    for (const item of input.rawImages) {
      const s = typeof item === 'string' ? item.trim() : '';
      if (!s || isProxyImageUrl(s)) continue;
      const clean = isValidDataImageUri(s) ? s : input.sanitizeHttps(s);
      if (clean && !explicitArray.includes(clean)) {
        explicitArray.push(clean);
      }
    }
  }

  if (explicitSingle) {
    const tailExisting = Array.isArray(input.existingImages)
      ? input.existingImages.filter((u) => u && u !== explicitSingle).slice(0, 7)
      : [];
    const mergedImages =
      explicitArray.length > 0
        ? Array.from(new Set([explicitSingle, ...explicitArray])).slice(0, 8)
        : [explicitSingle, ...tailExisting].slice(0, 8);
    return {
      action: 'replace',
      imageUrl: explicitSingle,
      images: mergedImages,
    };
  }

  if (explicitArray.length > 0) {
    return {
      action: 'replace',
      imageUrl: explicitArray[0],
      images: explicitArray.slice(0, 8),
    };
  }

  // Blank or proxied path echoed back -> preserve existing Firestore imageUrl/images[]
  return { action: 'preserve' };
}
