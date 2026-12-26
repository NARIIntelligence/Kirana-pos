/**
 * Pure defensive timestamp utilities shared across server and client code.
 * Handles Admin SDK `{ _seconds, _nanoseconds }`, Client SDK `{ seconds, nanoseconds }`,
 * live Firestore Timestamp instances (`toMillis` / `toDate`), `Date`, numbers, ISO strings,
 * and null/undefined/malformed objects without ever throwing or detaching `this`.
 */

export function safeTimestampToMillis(value: unknown): number {
  if (value == null) return 0;

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0;
    return value > 1e12 ? value : value * 1000;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }

  if (typeof value === 'object') {
    const obj = value as {
      toMillis?: () => unknown;
      toDate?: () => unknown;
      _seconds?: unknown;
      _nanoseconds?: unknown;
      seconds?: unknown;
      nanoseconds?: unknown;
    };

    if (typeof obj.toMillis === 'function') {
      try {
        const ms = obj.toMillis();
        if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
          return ms;
        }
      } catch {
        // Fall through to _seconds / seconds inspection
      }
    }

    if (typeof obj.toDate === 'function') {
      try {
        const d = obj.toDate();
        if (d instanceof Date) {
          const ms = d.getTime();
          if (Number.isFinite(ms) && ms > 0) return ms;
        }
      } catch {
        // Fall through to _seconds / seconds inspection
      }
    }

    const secs =
      typeof obj._seconds === 'number' && Number.isFinite(obj._seconds)
        ? obj._seconds
        : typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)
          ? obj.seconds
          : null;

    if (secs !== null) {
      const nanos =
        typeof obj._nanoseconds === 'number' && Number.isFinite(obj._nanoseconds)
          ? obj._nanoseconds
          : typeof obj.nanoseconds === 'number' && Number.isFinite(obj.nanoseconds)
            ? obj.nanoseconds
            : 0;
      const ms = secs * 1000 + Math.floor(nanos / 1e6);
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
  }

  return 0;
}

export function safeTimestampToIso(value: unknown): string | null {
  if (value == null) return null;
  const ms = safeTimestampToMillis(value);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  try {
    return new Date(ms).toISOString();
  } catch {
    return null;
  }
}

export function isTimestampLikeObject(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (value instanceof Date) return true;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.toMillis === 'function' ||
    typeof rec.toDate === 'function' ||
    typeof rec._seconds === 'number' ||
    typeof rec.seconds === 'number'
  );
}
