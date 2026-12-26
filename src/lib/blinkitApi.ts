import type {
  BlinkitEnrichedItem,
  BlinkitSearchResponse,
  OcrBarcodeResult,
} from '../types/models';
import { auth } from './firebase';

export interface BlinkitSearchParams {
  query?: string;
  queries?: string[];
  start_url?: string;
  location?: string;
  location_key?: string;
  num_results?: number;
  page?: number;
  brandFilterTerms?: string[];
}

export interface BlinkitEnrichParams {
  items: Array<{ product_id?: string; url?: string }>;
  decodeBarcode?: boolean;
  barcodeMode?: 'fast' | 'auto';
  includeVariations?: boolean;
  skipProductIds?: string[];
  location?: string;
  location_key?: string;
}

async function postSuperAdminApi<T>(
  endpoint: string,
  payload: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in as Super Admin to run catalog actions.');
  }
  const idToken = await user.getIdToken();

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
    signal,
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errMsg =
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status}).`;
    throw new Error(errMsg);
  }

  return data as T;
}

export function searchBlinkitCatalog(
  params: BlinkitSearchParams,
  signal?: AbortSignal,
): Promise<BlinkitSearchResponse> {
  return postSuperAdminApi<BlinkitSearchResponse>('/api/admin/blinkit/search', params, signal);
}

export function enrichBlinkitCatalog(
  params: BlinkitEnrichParams,
  signal?: AbortSignal,
): Promise<{ items: BlinkitEnrichedItem[]; skippedProductIds?: string[] }> {
  return postSuperAdminApi<{ items: BlinkitEnrichedItem[]; skippedProductIds?: string[] }>(
    '/api/admin/blinkit/enrich',
    params,
    signal,
  );
}

export function extractBarcodeOcr(
  params: { imageUrl?: string; imageUrls?: string[] },
  signal?: AbortSignal,
): Promise<OcrBarcodeResult> {
  return postSuperAdminApi<OcrBarcodeResult>('/api/admin/blinkit/ocr-barcode', params, signal);
}
