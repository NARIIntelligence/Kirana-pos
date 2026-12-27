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

  const rawText = await res.text();
  let data: unknown = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    if (
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof (data as { error?: unknown }).error === 'string' &&
      (data as { error: string }).error.trim()
    ) {
      throw new Error((data as { error: string }).error);
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error(
        `Backend service temporarily unavailable (HTTP ${res.status}). Wait 15 seconds and retry, or check Cloud Run logs and DATABLUE_API_KEY.`,
      );
    }
    throw new Error(`Request failed (${res.status}).`);
  }

  if (data === null) {
    throw new Error('Unexpected non-JSON response from server. Please retry.');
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
