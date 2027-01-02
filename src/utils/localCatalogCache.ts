import type { CustomProduct, GlobalProduct, RetailerOverride } from '../types/models';
import { isLooseProduct } from './billing';

const IDB_NAME = 'quickbill_offline_cache_v1';
const IDB_STORE = 'kv';
const IDB_VERSION = 1;

export const GLOBAL_CATALOG_CACHE_KEY = 'quickbill_catalog_cache';

export function retailerCacheKey(uid: string): string {
  return `quickbill_retailer_cache_${uid}`;
}

export function telemetryQueueCacheKey(uid: string): string {
  return `quickbill_telemetry_queue_${uid}`;
}

export interface CachedGlobalCatalogEntry {
  version: number;
  etag?: string;
  items: GlobalProduct[];
  savedAtMs: number;
}

export interface CachedRetailerDataEntry {
  overrides: Record<string, RetailerOverride>;
  overridesLastSyncMs: number;
  customProducts: Record<string, CustomProduct>;
  customLastSyncMs: number;
  savedAtMs: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openCacheDb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbSet<T>(key: string, value: T): Promise<boolean> {
  const db = await openCacheDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function idbDelete(key: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadCachedGlobalCatalog(): Promise<CachedGlobalCatalogEntry | null> {
  const entry = await idbGet<CachedGlobalCatalogEntry>(GLOBAL_CATALOG_CACHE_KEY);
  if (entry && Array.isArray(entry.items)) {
    return entry;
  }
  return null;
}

export async function saveCachedGlobalCatalog(entry: CachedGlobalCatalogEntry): Promise<void> {
  await idbSet(GLOBAL_CATALOG_CACHE_KEY, entry);
}

export async function loadCachedRetailerData(uid: string): Promise<CachedRetailerDataEntry | null> {
  if (!uid) return null;
  const entry = await idbGet<CachedRetailerDataEntry>(retailerCacheKey(uid));
  if (entry && typeof entry.overrides === 'object' && typeof entry.customProducts === 'object') {
    const hydratedCustomProducts: Record<string, CustomProduct> = {};
    for (const [key, item] of Object.entries(entry.customProducts)) {
      if (!item || typeof item !== 'object') continue;
      const itemKind = isLooseProduct(item)
        ? 'loose'
        : item.itemKind === 'standard'
          ? 'standard'
          : undefined;
      hydratedCustomProducts[key] = {
        ...item,
        ...(itemKind ? { itemKind } : {}),
      };
    }
    return {
      ...entry,
      customProducts: hydratedCustomProducts,
    };
  }
  return null;
}

export async function saveCachedRetailerData(
  uid: string,
  entry: CachedRetailerDataEntry,
): Promise<void> {
  if (!uid) return;
  await idbSet(retailerCacheKey(uid), entry);
}
