/**
 * Minimal in-memory TTL cache for server-side Firestore reads (catalog & rollups).
 */
export class TtlCache<T> {
  private entry: { value: T; expiresAt: number; versionTag?: string } | null = null;
  private readonly ttlMs: number;

  constructor(ttlMs: number) {
    this.ttlMs = ttlMs;
  }

  get(versionTag?: string): T | null {
    if (!this.entry) return null;
    if (Date.now() > this.entry.expiresAt) {
      this.entry = null;
      return null;
    }
    if (versionTag !== undefined && this.entry.versionTag !== versionTag) {
      return null;
    }
    return this.entry.value;
  }

  set(value: T, versionTag?: string): void {
    this.entry = {
      value,
      expiresAt: Date.now() + this.ttlMs,
      versionTag,
    };
  }

  invalidate(): void {
    this.entry = null;
  }
}

/**
 * Bounded key-value TTL cache (Map insertion-order eviction) for server-side URL/API caches.
 */
export class KeyedTtlCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs: number, maxEntries = 500) {
    this.ttlMs = Math.max(1000, ttlMs);
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) {
        this.store.delete(oldest);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + this.ttlMs,
    });
  }

  delete(key: string): boolean {
    return this.store.delete(key);
  }

  deleteByPrefix(prefix: string): void {
    for (const k of this.store.keys()) {
      if (k.startsWith(prefix)) {
        this.store.delete(k);
      }
    }
  }

  clear(): void {
    this.store.clear();
  }
}

export const sharedProductImageCache = new KeyedTtlCache<{
  buffer: Buffer;
  contentType: string;
}>(15 * 60 * 1000, 300);

