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
