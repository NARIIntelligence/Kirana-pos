import { sharedProductImageCache } from './ttlCache.ts';
import { getAdminDb, loadGlobalProductsMap } from './manufacturerService.ts';
import { isSafeExternalHttpsUrl } from '../src/utils/blinkitNormalizer.ts';
import { sanitizeBarcode } from '../src/utils/inventory.ts';
import {
  isValidDataImageUri,
  resolveTargetProductImage,
} from '../src/utils/manufacturerImageMask.ts';

export interface ProxiedImagePayload {
  buffer: Buffer;
  contentType: string;
}

const IMAGE_FETCH_TIMEOUT_MS = 4000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 3;

export function invalidateProxiedImageCache(barcode?: string): void {
  if (!barcode) {
    sharedProductImageCache.clear();
    return;
  }
  const clean = sanitizeBarcode(barcode);
  if (!clean) {
    sharedProductImageCache.clear();
    return;
  }
  sharedProductImageCache.deleteByPrefix(`${clean}::`);
}

function decodeDataImageUri(dataUri: string): ProxiedImagePayload | null {
  if (!isValidDataImageUri(dataUri)) return null;
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(
    dataUri.trim(),
  );
  if (!match) return null;
  const rawType = match[1].toLowerCase();
  const contentType = rawType === 'image/jpg' ? 'image/jpeg' : rawType;
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) return null;
  return { buffer, contentType };
}

async function fetchExternalImageBytes(initialUrl: string): Promise<ProxiedImagePayload | null> {
  let currentUrl = initialUrl.trim();
  const deadline = Date.now() + IMAGE_FETCH_TIMEOUT_MS;

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    if (!isSafeExternalHttpsUrl(currentUrl)) return null;
    const remainingMs = Math.max(400, deadline - Date.now());
    const resp = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(remainingMs),
      headers: {
        Accept: 'image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8',
        'User-Agent': 'QuickBill-MediaProxy/1.0',
      },
    });

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) return null;
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        return null;
      }
      continue;
    }

    if (!resp.ok) return null;

    const rawType = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!rawType.startsWith('image/') || rawType.includes('svg')) {
      return null;
    }

    const declaredLen = Number(resp.headers.get('content-length') || 0);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_IMAGE_BYTES) {
      return null;
    }

    const arrayBuf = await resp.arrayBuffer();
    if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_IMAGE_BYTES) {
      return null;
    }

    return {
      buffer: Buffer.from(arrayBuf),
      contentType: rawType,
    };
  }

  return null;
}

export async function getProxiedProductImage(
  rawBarcode: string,
  rawIndex?: string,
): Promise<ProxiedImagePayload | null> {
  let decodedBarcode = rawBarcode;
  try {
    decodedBarcode = decodeURIComponent(String(rawBarcode ?? ''));
  } catch {
    return null;
  }
  const barcode = sanitizeBarcode(decodedBarcode);
  if (!barcode) return null;

  const parsedIdx =
    rawIndex !== undefined && rawIndex !== '' ? Number.parseInt(String(rawIndex), 10) : 0;
  if (!Number.isFinite(parsedIdx) || parsedIdx < 0 || parsedIdx > 20) {
    return null;
  }

  const cacheKey = `${barcode}::${parsedIdx}`;
  const cached = sharedProductImageCache.get(cacheKey);
  if (cached) return cached;

  try {
    const db = getAdminDb();
    const { map } = await loadGlobalProductsMap(db);
    let prod = map.get(barcode);

    if (!prod) {
      const snap = await db.collection('global_products').doc(barcode).get();
      if (snap.exists) {
        const d = (snap.data() ?? {}) as Record<string, unknown>;
        prod = {
          barcode,
          name: String(d.name ?? ''),
          brand: String(d.brand ?? ''),
          companyName: String(d.companyName ?? ''),
          category: String(d.category ?? ''),
          subCategory: String(d.subCategory ?? ''),
          mrp: Number(d.mrp ?? 0),
          basePrice: Number(d.basePrice ?? 0),
          mfgDate: String(d.mfgDate ?? ''),
          expiryDate: String(d.expiryDate ?? ''),
          unit: String(d.unit ?? 'pcs'),
          imageUrl: typeof d.imageUrl === 'string' ? d.imageUrl : undefined,
          images: Array.isArray(d.images)
            ? d.images.filter((x): x is string => typeof x === 'string')
            : undefined,
          updatedAtMs: 0,
          updatedAt: null,
        };
      }
    }

    if (!prod) return null;
    const targetUrl = resolveTargetProductImage(prod.imageUrl, prod.images, parsedIdx);
    if (!targetUrl) return null;

    const payload = targetUrl.startsWith('data:image/')
      ? decodeDataImageUri(targetUrl)
      : await fetchExternalImageBytes(targetUrl);

    if (!payload) return null;
    sharedProductImageCache.set(cacheKey, payload);
    return payload;
  } catch {
    return null;
  }
}
