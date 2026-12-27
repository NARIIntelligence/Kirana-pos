import crypto from 'node:crypto';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getAdminApp, getFirebaseAppletConfig } from './authGuard.ts';
import { TtlCache } from './ttlCache.ts';
import { safeTimestampToMillis } from '../src/utils/timestamp.ts';
import type { GlobalProduct, InlineVariant } from '../src/types/models.ts';

export class CatalogBundleError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface CachedCatalogBundle {
  version: number;
  updatedAtMs: number;
  count: number;
  etag: string;
  jsonPayload: string;
}

const BUNDLE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const META_TTL_MS = 20 * 1000; // 20 seconds for versionless requests
const MAX_GLOBAL_PRODUCTS = 2500;

// In-memory cache keyed by site_config/catalog_meta.version
const bundleCache = new TtlCache<CachedCatalogBundle>(BUNDLE_TTL_MS);
const metaCache = new TtlCache<{ version: number; updatedAtMs: number }>(META_TTL_MS);

let inFlightRefresh: Promise<CachedCatalogBundle> | null = null;

function getAdminDb(): Firestore {
  const { firestoreDatabaseId } = getFirebaseAppletConfig();
  const app = getAdminApp();
  return firestoreDatabaseId && firestoreDatabaseId !== '(default)'
    ? getFirestore(app, firestoreDatabaseId)
    : getFirestore(app);
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const message = String((err as { message?: unknown }).message ?? '');
  return code === 7 || code === 'permission-denied' || /PERMISSION_DENIED/i.test(message);
}

function mapDocToBundleProduct(id: string, d: Record<string, unknown>): GlobalProduct {
  const item: GlobalProduct = {
    barcode: typeof d.barcode === 'string' && d.barcode ? d.barcode : id,
    name: String(d.name ?? ''),
    brand: String(d.brand ?? ''),
    category: String(d.category ?? ''),
    mrp: Number(d.mrp ?? 0) || 0,
    basePrice: Number(d.basePrice ?? 0) || 0,
    mfgDate: String(d.mfgDate ?? ''),
    expiryDate: String(d.expiryDate ?? ''),
    unit: String(d.unit ?? 'pcs'),
    updatedAtMs: safeTimestampToMillis(d.updatedAt ?? d.updatedAtMs),
  };

  if (typeof d.companyName === 'string' && d.companyName) item.companyName = d.companyName;
  if (typeof d.subCategory === 'string' && d.subCategory) item.subCategory = d.subCategory;
  if (typeof d.imageUrl === 'string' && d.imageUrl) item.imageUrl = d.imageUrl;
  if (Array.isArray(d.images) && d.images.length > 0) {
    item.images = d.images.filter((v): v is string => typeof v === 'string' && Boolean(v));
  }
  if (typeof d.description === 'string' && d.description) item.description = d.description;
  if (Array.isArray(d.highlights) && d.highlights.length > 0) {
    item.highlights = d.highlights.filter((v): v is string => typeof v === 'string' && Boolean(v));
  }
  if (d.attributes && typeof d.attributes === 'object' && !Array.isArray(d.attributes)) {
    const entries = Object.entries(d.attributes as Record<string, unknown>).filter(
      ([k, v]) => typeof k === 'string' && typeof v === 'string',
    ) as Array<[string, string]>;
    if (entries.length > 0) item.attributes = Object.fromEntries(entries);
  }
  if (typeof d.shelfLife === 'string' && d.shelfLife) item.shelfLife = d.shelfLife;
  if (d.source === 'manual' || d.source === 'excel' || d.source === 'blinkit_datablue') {
    item.source = d.source;
  }
  if (
    d.barcodeStatus === 'verified_ean' ||
    d.barcodeStatus === 'manual' ||
    d.barcodeStatus === 'missing'
  ) {
    item.barcodeStatus = d.barcodeStatus;
  }
  if (typeof d.variantGroupId === 'string' && d.variantGroupId) {
    item.variantGroupId = d.variantGroupId;
  }
  if (typeof d.variantLabel === 'string' && d.variantLabel) {
    item.variantLabel = d.variantLabel;
  }
  if (Array.isArray(d.inlineVariants) && d.inlineVariants.length > 0) {
    item.inlineVariants = d.inlineVariants
      .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
      .map((v): InlineVariant => ({
        label: String(v.label ?? ''),
        mrp: Number(v.mrp ?? 0) || 0,
        basePrice: Number(v.basePrice ?? 0) || 0,
        ...(typeof v.unit === 'string' && v.unit ? { unit: v.unit } : {}),
        ...(typeof v.imageUrl === 'string' && v.imageUrl ? { imageUrl: v.imageUrl } : {}),
      }));
  }

  // Intentionally strips debug/internal fields:
  // sourceUrl, sourceProductId, sourceVariantId, lastUpdatedByRole, lastUpdatedByEmail, lastUpdatedByUid
  return item;
}

async function readCatalogMeta(db: Firestore): Promise<{ version: number; updatedAtMs: number }> {
  const snap = await db.collection('site_config').doc('catalog_meta').get();
  if (!snap.exists) return { version: 0, updatedAtMs: 0 };
  const d = snap.data() ?? {};
  const meta = {
    version: Math.max(0, Math.floor(Number(d.version ?? 0) || 0)),
    updatedAtMs: safeTimestampToMillis(d.updatedAt ?? d.updatedAtMs),
  };
  metaCache.set(meta);
  return meta;
}

async function loadFreshCatalogBundle(): Promise<CachedCatalogBundle> {
  const db = getAdminDb();
  const [meta, snap] = await Promise.all([
    readCatalogMeta(db),
    db.collection('global_products').limit(MAX_GLOBAL_PRODUCTS).get(),
  ]);

  const items: GlobalProduct[] = snap.docs
    .map((docSnap) => mapDocToBundleProduct(docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>))
    .sort((a, b) => a.name.localeCompare(b.name));

  const payloadObj = {
    version: meta.version,
    updatedAtMs: meta.updatedAtMs,
    count: items.length,
    items,
  };
  const jsonPayload = JSON.stringify(payloadObj);
  const hash = crypto.createHash('sha256').update(jsonPayload).digest('hex').slice(0, 12);
  const etag = `"qbg-cat-v${meta.version}-${hash}"`;

  const bundle: CachedCatalogBundle = {
    version: meta.version,
    updatedAtMs: meta.updatedAtMs,
    count: items.length,
    etag,
    jsonPayload,
  };

  bundleCache.set(bundle, String(meta.version));
  return bundle;
}

/**
 * Clears the in-memory serialized global catalog bundle cache.
 * Called immediately on any backend global_products write (e.g., Manufacturer Portal).
 */
export function invalidateGlobalCatalogBundleCache(): void {
  bundleCache.invalidate();
  metaCache.invalidate();
}

/**
 * Returns the cached serialized global catalog bundle keyed by `site_config/catalog_meta.version`.
 * - When `requestedVersion` matches the cached versionTag, serves directly from RAM (0 Firestore reads).
 * - Coalesces concurrent misses so only one Firestore scan runs per version bump.
 */
export async function getGlobalCatalogBundle(requestedVersion?: string): Promise<CachedCatalogBundle> {
  const parsedRequested =
    requestedVersion !== undefined && /^\d+$/.test(requestedVersion.trim())
      ? Number(requestedVersion.trim())
      : null;

  if (parsedRequested !== null && parsedRequested > 0) {
    const exactHit = bundleCache.get(String(parsedRequested));
    if (exactHit) return exactHit;
  } else {
    const recentMeta = metaCache.get();
    if (recentMeta) {
      const hit = bundleCache.get(String(recentMeta.version));
      if (hit) return hit;
    }
  }

  try {
    if (!inFlightRefresh) {
      inFlightRefresh = loadFreshCatalogBundle().finally(() => {
        inFlightRefresh = null;
      });
    }
    return await inFlightRefresh;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw new CatalogBundleError(
        503,
        'Server catalog bundle cache is unavailable (missing Firestore read permission).',
      );
    }
    throw new CatalogBundleError(
      500,
      err instanceof Error ? err.message : 'Failed to build global catalog bundle.',
    );
  }
}
