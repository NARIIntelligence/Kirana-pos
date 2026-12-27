import type {
  BlinkitEnrichedItem,
  BlinkitSearchResponse,
  OcrBarcodeResult,
} from '../src/types/models.ts';
import {
  extractBlinkitSiblingVariations,
  isSafeExternalHttpsUrl,
  normalizeBlinkitProductDetail,
  normalizeBlinkitSearchResponse,
} from '../src/utils/blinkitNormalizer.ts';
import {
  extractCompanyName,
  matchesBrandFilterTerms,
} from '../src/utils/companyExtractor.ts';
import { sanitizeProductAttributes } from '../src/utils/productSanitizer.ts';
import { extractBarcodeFromImages } from './barcodeExtractor.ts';
import { KeyedTtlCache } from './ttlCache.ts';

const DATABLUE_BASE_URL = 'https://api.datablue.dev/v1/data/blinkit';
const DATABLUE_SEARCH_TIMEOUT_MS = 20000;
const DATABLUE_DETAIL_TIMEOUT_MS = 10000;
const DATABLUE_RETRY_DELAY_MS = 1200;

function isTransientGatewayStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

async function fetchDataBlueWithRetry(
  url: string,
  apiKey: string,
  body: Record<string, unknown>,
  timeoutMs: number,
): Promise<Response> {
  const makeRequest = () =>
    fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

  const first = await makeRequest();
  if (!isTransientGatewayStatus(first.status)) {
    return first;
  }

  // Drain first response body cleanly before retrying once after 1200ms
  await first.text().catch(() => '');
  await new Promise((resolve) => setTimeout(resolve, DATABLUE_RETRY_DELAY_MS));
  return makeRequest();
}

const MAX_ENRICH_ITEMS = 50;
const MAX_VARIATIONS_PER_PARENT = 6;
const MAX_TOTAL_ENRICHED_ITEMS = 60;
const ENRICH_CONCURRENCY = 4;

const PRODUCT_CACHE_TTL_MS = 10 * 60 * 1000;
const PRODUCT_CACHE_MAX_ENTRIES = 500;

// In-memory short-TTL cache (10 min, max 500 entries) keyed by product_id/url + location
const productPayloadCache = new KeyedTtlCache<unknown>(PRODUCT_CACHE_TTL_MS, PRODUCT_CACHE_MAX_ENTRIES);

export class BlinkitServiceError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function getDataBlueApiKey(): string {
  const key = (process.env.DATABLUE_API_KEY || '').trim();
  if (!key || key === 'your_datablue_api_key_here') {
    throw new BlinkitServiceError(
      503,
      'DATABLUE_API_KEY is not configured on the server. Add it to your environment secrets and restart.',
    );
  }
  return key;
}

export interface SearchBlinkitInput {
  query?: string;
  queries?: string[];
  start_url?: string;
  location?: string;
  location_key?: string;
  num_results?: number;
  page?: number;
  brandFilterTerms?: string[];
}

export async function searchBlinkitProducts(
  input: SearchBlinkitInput,
): Promise<BlinkitSearchResponse> {
  const apiKey = getDataBlueApiKey();

  const query = typeof input.query === 'string' ? input.query.trim() : '';
  const queries = Array.isArray(input.queries)
    ? input.queries.map((q) => String(q).trim()).filter(Boolean).slice(0, 10)
    : [];
  const startUrl =
    typeof input.start_url === 'string' && isSafeExternalHttpsUrl(input.start_url)
      ? input.start_url.trim()
      : '';

  if (!query && queries.length === 0 && !startUrl) {
    throw new BlinkitServiceError(
      400,
      'Provide a search query, queries list, or valid catalog start_url.',
    );
  }

  const location = typeof input.location === 'string' ? input.location.trim() : '';
  const locationKey = typeof input.location_key === 'string' ? input.location_key.trim() : '';
  const numResultsRaw = Number(input.num_results ?? 20);
  const numResults = Number.isFinite(numResultsRaw)
    ? Math.max(1, Math.min(50, Math.round(numResultsRaw)))
    : 20;
  const pageRaw = Number(input.page ?? 1);
  const page = Number.isFinite(pageRaw) ? Math.max(1, Math.min(50, Math.round(pageRaw))) : 1;

  const payload: Record<string, unknown> = {
    num_results: numResults,
    page,
  };

  if (queries.length > 0) {
    payload.queries = queries;
  } else if (startUrl) {
    payload.start_url = startUrl;
  } else {
    payload.query = query;
  }

  if (location) {
    payload.location = location;
  } else if (locationKey) {
    payload.location_key = locationKey;
  } else {
    payload.location_key = 'blr_koramangala';
  }

  let response: Response;
  try {
    response = await fetchDataBlueWithRetry(
      `${DATABLUE_BASE_URL}/products`,
      apiKey,
      payload,
      DATABLUE_SEARCH_TIMEOUT_MS,
    );
  } catch (err) {
    if (isTimeoutError(err)) {
      throw new BlinkitServiceError(
        504,
        'DataBlue search API timed out. Please retry in a few seconds.',
      );
    }
    const msg = err instanceof Error ? err.message : 'Unable to reach DataBlue search API.';
    throw new BlinkitServiceError(502, `DataBlue search API unreachable: ${msg}`);
  }

  const text = await response.text();
  let jsonBody: unknown = null;
  try {
    jsonBody = text ? JSON.parse(text) : null;
  } catch {
    jsonBody = null;
  }

  if (!response.ok) {
    let errMsg = isTransientGatewayStatus(response.status)
      ? `DataBlue search API temporarily unavailable (HTTP ${response.status}). Please retry in a few seconds.`
      : `DataBlue search API failed (${response.status}).`;
    if (jsonBody && typeof jsonBody === 'object') {
      const obj = jsonBody as { error?: unknown; message?: unknown };
      if (typeof obj.error === 'string' && obj.error.trim()) {
        errMsg = obj.error;
      } else if (typeof obj.message === 'string' && obj.message.trim()) {
        errMsg = obj.message;
      }
    }
    throw new BlinkitServiceError(response.status >= 400 ? response.status : 502, errMsg);
  }

  const normalized = normalizeBlinkitSearchResponse(jsonBody);
  const brandFilterTerms = Array.isArray(input.brandFilterTerms)
    ? input.brandFilterTerms.map((t) => String(t ?? '').trim()).filter(Boolean).slice(0, 40)
    : [];

  if (brandFilterTerms.length > 0) {
    return {
      ...normalized,
      items: normalized.items.filter((item) => matchesBrandFilterTerms(item, brandFilterTerms)),
    };
  }

  return normalized;
}

export interface EnrichBlinkitRequestItem {
  product_id?: string;
  url?: string;
}

export interface EnrichBlinkitInput {
  items: EnrichBlinkitRequestItem[];
  decodeBarcode?: boolean;
  barcodeMode?: 'fast' | 'auto';
  includeVariations?: boolean;
  skipProductIds?: string[];
  location?: string;
  location_key?: string;
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'TimeoutError' ||
    err.name === 'AbortError' ||
    /timeout|timed\s*out|aborted/i.test(err.message)
  );
}

async function fetchRawProductPayload(
  item: EnrichBlinkitRequestItem,
  location: string,
  locationKey: string,
): Promise<{ ok: true; payload: unknown } | { ok: false; error: string }> {
  const apiKey = getDataBlueApiKey();
  const productId = typeof item.product_id === 'string' ? item.product_id.trim() : '';
  const url = typeof item.url === 'string' && isSafeExternalHttpsUrl(item.url) ? item.url.trim() : '';

  if (!productId && !url) {
    return { ok: false, error: 'Missing product ID and URL.' };
  }

  const effectiveLoc = location || locationKey || 'blr_koramangala';
  const cacheKey = `${productId || url}::${effectiveLoc.toLowerCase()}`;
  const cached = productPayloadCache.get(cacheKey);
  if (cached !== undefined) {
    return { ok: true, payload: cached };
  }

  const reqPayload: Record<string, unknown> = {};
  if (url) reqPayload.url = url;
  if (productId) reqPayload.product_id = productId;
  if (location) reqPayload.location = location;
  else reqPayload.location_key = effectiveLoc;

  try {
    const res = await fetchDataBlueWithRetry(
      `${DATABLUE_BASE_URL}/product`,
      apiKey,
      reqPayload,
      DATABLUE_DETAIL_TIMEOUT_MS,
    );

    const text = await res.text();
    let jsonBody: unknown = null;
    try {
      jsonBody = text ? JSON.parse(text) : null;
    } catch {
      jsonBody = null;
    }

    if (!res.ok) {
      return { ok: false, error: `Detail fetch failed (${res.status}) — retry` };
    }

    productPayloadCache.set(cacheKey, jsonBody);
    return { ok: true, payload: jsonBody };
  } catch (err) {
    if (isTimeoutError(err)) {
      return { ok: false, error: 'Detail timeout — retry' };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to fetch product details.',
    };
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx], idx);
    }
  }

  const count = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: count }, () => worker()));
  return results;
}

async function enrichSingleResolvedItem(
  baseDetail: BlinkitEnrichedItem,
  decodeBarcode: boolean,
  barcodeMode: 'fast' | 'auto',
): Promise<BlinkitEnrichedItem> {
  const sanitizedAttrs = sanitizeProductAttributes(baseDetail.attributes);
  const companyName = extractCompanyName(sanitizedAttrs) || baseDetail.companyName || undefined;
  const cleanedDetail: BlinkitEnrichedItem = {
    ...baseDetail,
    companyName,
    attributes: sanitizedAttrs,
    details: sanitizedAttrs,
  };

  if (!decodeBarcode) {
    return {
      ...cleanedDetail,
      barcodeMethod: 'none',
      ocrCandidates: [],
    };
  }

  const extraction = await extractBarcodeFromImages(cleanedDetail.images, {
    mode: barcodeMode,
  });
  return {
    ...cleanedDetail,
    decodedBarcode: extraction.decodedBarcode,
    barcodeImageUrl: extraction.barcodeImageUrl,
    barcodeMethod: extraction.barcodeMethod,
    ocrCandidates: extraction.ocrCandidates,
  };
}

export async function enrichBlinkitItems(
  input: EnrichBlinkitInput,
): Promise<{ items: BlinkitEnrichedItem[]; skippedProductIds: string[] }> {
  getDataBlueApiKey();

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new BlinkitServiceError(400, 'Select at least one product to fetch details.');
  }

  const boundedItems = input.items.slice(0, MAX_ENRICH_ITEMS);
  const decodeBarcode = input.decodeBarcode !== false;
  const barcodeMode: 'fast' | 'auto' = input.barcodeMode === 'auto' ? 'auto' : 'fast';
  const includeVariations = input.includeVariations === true;
  const location = typeof input.location === 'string' ? input.location.trim() : '';
  const locationKey = typeof input.location_key === 'string' ? input.location_key.trim() : '';

  const skipIdsSet = new Set<string>(
    Array.isArray(input.skipProductIds)
      ? input.skipProductIds.map((id) => String(id ?? '').trim()).filter(Boolean)
      : [],
  );

  const seenProductKeys = new Set<string>();
  const skippedProductIds: string[] = [];
  const keyFor = (productId?: string, url?: string) => {
    const pid = String(productId ?? '').trim();
    if (pid) return `id:${pid}`;
    const u = String(url ?? '').trim();
    if (u) return `url:${u}`;
    return '';
  };

  const itemsToFetch = boundedItems.filter((item) => {
    const pid = typeof item.product_id === 'string' ? item.product_id.trim() : '';
    if (pid && skipIdsSet.has(pid)) {
      skippedProductIds.push(pid);
      return false;
    }
    return true;
  });

  if (itemsToFetch.length === 0) {
    return { items: [], skippedProductIds };
  }

  // Phase 1: fetch parent payloads (concurrency 4, 10s timeout, cached 10 min)
  const parentResponses = await runWithConcurrency(itemsToFetch, ENRICH_CONCURRENCY, async (item) => {
    const productId = typeof item.product_id === 'string' ? item.product_id.trim() : '';
    const url = typeof item.url === 'string' && isSafeExternalHttpsUrl(item.url) ? item.url.trim() : '';
    const rawKey = keyFor(productId, url);
    if (rawKey) seenProductKeys.add(rawKey);
    const res = await fetchRawProductPayload(item, location, locationKey);
    return { productId, url, res };
  });

  // Phase 2: build ordered groups (parent + up to 6 deduplicated sibling variations)
  const output: BlinkitEnrichedItem[] = [];

  for (const parentEntry of parentResponses) {
    if (output.length >= MAX_TOTAL_ENRICHED_ITEMS) break;

    if (!parentEntry.res.ok) {
      const errorItem = normalizeBlinkitProductDetail(
        {},
        { fallbackProductId: parentEntry.productId, fallbackUrl: parentEntry.url },
      );
      errorItem.error = parentEntry.res.error;
      output.push(errorItem);
      continue;
    }

    const parentBase = normalizeBlinkitProductDetail(parentEntry.res.payload, {
      fallbackProductId: parentEntry.productId,
      fallbackUrl: parentEntry.url,
    });
    if (parentBase.product_id) {
      seenProductKeys.add(`id:${parentBase.product_id}`);
      skipIdsSet.add(parentBase.product_id);
    }

    const discovery = extractBlinkitSiblingVariations(parentEntry.res.payload, {
      product_id: parentBase.product_id,
      brand: parentBase.brand,
      title: parentBase.title,
      unit: parentBase.unit,
    });

    const siblingsToFetch = includeVariations
      ? discovery.siblings
          .filter((sib) => {
            if (sib.product_id && skipIdsSet.has(sib.product_id)) return false;
            if (sib.product_id && sib.product_id === parentBase.product_id) return false;
            const k = keyFor(sib.product_id, sib.url);
            if (!k || seenProductKeys.has(k)) return false;
            seenProductKeys.add(k);
            if (sib.product_id) skipIdsSet.add(sib.product_id);
            return true;
          })
          .slice(
            0,
            Math.min(
              MAX_VARIATIONS_PER_PARENT,
              Math.max(0, MAX_TOTAL_ENRICHED_ITEMS - output.length - 1),
            ),
          )
      : [];

    const hasGroup = siblingsToFetch.length > 0;
    const parentWithGroup: BlinkitEnrichedItem = {
      ...parentBase,
      variantGroupId: hasGroup ? discovery.variantGroupId : undefined,
      variantLabel: hasGroup ? discovery.parentVariantLabel : parentBase.unit,
      isVariation: false,
      parentProductId: parentBase.product_id || undefined,
    };

    // Run parent barcode extraction + sibling detail fetches in parallel for minimum latency
    const [enrichedParent, enrichedSiblings] = await Promise.all([
      enrichSingleResolvedItem(parentWithGroup, decodeBarcode, barcodeMode),
      siblingsToFetch.length > 0
        ? runWithConcurrency(siblingsToFetch, ENRICH_CONCURRENCY, async (sib) => {
            const sibRes = await fetchRawProductPayload(
              { product_id: sib.product_id, url: sib.url },
              location,
              locationKey,
            );

            if (!sibRes.ok) {
              const fallbackItem: BlinkitEnrichedItem = {
                ...parentBase,
                product_id: sib.product_id || parentBase.product_id,
                variant_id: sib.variant_id || '',
                title:
                  sib.label && !parentBase.title.includes(sib.label)
                    ? `${parentBase.title} (${sib.label})`
                    : parentBase.title,
                unit: sib.label || parentBase.unit,
                mrp: sib.mrp ?? parentBase.mrp,
                price: sib.price ?? parentBase.price,
                images: sib.imageUrl ? [sib.imageUrl] : parentBase.images,
                decodedBarcode: null,
                barcodeImageUrl: null,
                barcodeMethod: 'none',
                ocrCandidates: [],
                variantGroupId: discovery.variantGroupId,
                variantLabel: sib.label,
                isVariation: true,
                parentProductId: parentBase.product_id || undefined,
                sourceUrl: sib.url,
                error: sibRes.error,
              };
              return fallbackItem;
            }

            const sibBase = normalizeBlinkitProductDetail(sibRes.payload, {
              fallbackProductId: sib.product_id,
              fallbackUrl: sib.url,
              variantGroupId: discovery.variantGroupId,
              variantLabel: sib.label || undefined,
              isVariation: true,
              parentProductId: parentBase.product_id || undefined,
            });

            if (!sibBase.variantLabel) {
              sibBase.variantLabel = sibBase.unit || sib.label || 'Variant';
            }

            return enrichSingleResolvedItem(sibBase, decodeBarcode, barcodeMode);
          })
        : Promise.resolve([] as BlinkitEnrichedItem[]),
    ]);

    output.push(enrichedParent);
    for (const s of enrichedSiblings) {
      if (output.length >= MAX_TOTAL_ENRICHED_ITEMS) break;
      output.push(s);
    }
  }

  return { items: output, skippedProductIds };
}

export async function runOnDemandBarcodeOcr(input: {
  imageUrl?: string;
  imageUrls?: string[];
}): Promise<OcrBarcodeResult> {
  const urls: string[] = [];
  if (Array.isArray(input.imageUrls)) {
    for (const u of input.imageUrls) {
      if (typeof u === 'string' && u.trim()) urls.push(u.trim());
    }
  }
  if (typeof input.imageUrl === 'string' && input.imageUrl.trim()) {
    const single = input.imageUrl.trim();
    if (!urls.includes(single)) urls.push(single);
  }

  if (urls.length === 0) {
    throw new BlinkitServiceError(400, 'Provide at least one valid HTTPS image URL to scan.');
  }

  const safeUrls = urls.filter((u) => isSafeExternalHttpsUrl(u));
  if (safeUrls.length === 0) {
    throw new BlinkitServiceError(400, 'No valid public HTTPS image URLs were provided.');
  }

  return extractBarcodeFromImages(safeUrls, { mode: 'ocr' });
}
