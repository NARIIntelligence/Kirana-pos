import { TtlCache } from './ttlCache.ts';
import { getStateFromPincode, normalizePincode } from '../src/utils/indianGeo.ts';
import {
  INDIA_PINCODE_API_BASE,
  isValidIndiaPincode,
  normalizeDistrictPincodesPayload,
  normalizePincodeDetailPayload,
  normalizeStateDistrictsPayload,
  normalizeStatesPayload,
  PINCODE_CACHE_TTL_MS,
  PINCODE_FETCH_TIMEOUT_MS,
  slugifyGeoName,
  type IndiaDistrictItem,
  type IndiaPincodeDetail,
  type IndiaPincodeSummary,
  type IndiaStateItem,
} from '../src/utils/pincodeApi.ts';

const MAX_PINCODE_CACHE_SIZE = 2000;

const statesCache = new TtlCache<IndiaStateItem[]>(PINCODE_CACHE_TTL_MS);
const stateDistrictsCache = new Map<string, { value: IndiaDistrictItem[]; expiresAt: number }>();
const districtPincodesCache = new Map<string, { value: IndiaPincodeSummary[]; expiresAt: number }>();
const pincodeDetailCache = new Map<string, { value: IndiaPincodeDetail | null; expiresAt: number }>();

function getBoundedCache<T>(map: Map<string, { value: T; expiresAt: number }>, key: string): T | undefined {
  const entry = map.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    map.delete(key);
    return undefined;
  }
  return entry.value;
}

function setBoundedCache<T>(
  map: Map<string, { value: T; expiresAt: number }>,
  key: string,
  value: T,
  maxSize: number,
  ttlMs = PINCODE_CACHE_TTL_MS,
): void {
  if (map.size >= maxSize && !map.has(key)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function fetchUpstreamJson(path: string): Promise<unknown | null> {
  try {
    const resp = await fetch(`${INDIA_PINCODE_API_BASE}${path}`, {
      signal: AbortSignal.timeout(PINCODE_FETCH_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

export async function fetchAllStatesServer(): Promise<IndiaStateItem[]> {
  const cached = statesCache.get();
  if (cached && cached.length > 0) return cached;

  const raw = await fetchUpstreamJson('/states.json');
  const normalized = normalizeStatesPayload(raw);
  if (normalized.length > 0) {
    statesCache.set(normalized);
  }
  return normalized;
}

export async function fetchStateDistrictsServer(stateSlug: string): Promise<IndiaDistrictItem[]> {
  const slug = slugifyGeoName(stateSlug);
  if (!slug) return [];
  const cached = getBoundedCache(stateDistrictsCache, slug);
  if (cached !== undefined) return cached;

  const raw = await fetchUpstreamJson(`/states/${encodeURIComponent(slug)}.json`);
  const normalized = normalizeStateDistrictsPayload(raw, slug);
  if (normalized.length > 0) {
    setBoundedCache(stateDistrictsCache, slug, normalized, 100);
  }
  return normalized;
}

export async function fetchDistrictPincodesServer(
  stateSlug: string,
  districtSlug: string,
): Promise<IndiaPincodeSummary[]> {
  const sSlug = slugifyGeoName(stateSlug);
  const dSlug = slugifyGeoName(districtSlug);
  if (!sSlug || !dSlug) return [];
  const key = `${sSlug}/${dSlug}`;
  const cached = getBoundedCache(districtPincodesCache, key);
  if (cached !== undefined) return cached;

  const raw = await fetchUpstreamJson(
    `/districts/${encodeURIComponent(sSlug)}/${encodeURIComponent(dSlug)}.json`,
  );
  const normalized = normalizeDistrictPincodesPayload(
    raw,
    dSlug.replace(/-/g, ' '),
    sSlug.replace(/-/g, ' '),
  );
  if (normalized.length > 0) {
    setBoundedCache(districtPincodesCache, key, normalized, 500);
  }
  return normalized;
}

export async function fetchPincodeDetailsServer(pincode: string): Promise<IndiaPincodeDetail | null> {
  const cleanPin = normalizePincode(pincode);
  if (!isValidIndiaPincode(cleanPin)) return null;

  const cached = getBoundedCache(pincodeDetailCache, cleanPin);
  if (cached !== undefined) return cached;

  const raw = await fetchUpstreamJson(`/pincodes/${encodeURIComponent(cleanPin)}.json`);
  const normalized = normalizePincodeDetailPayload(cleanPin, raw);
  if (normalized) {
    setBoundedCache(pincodeDetailCache, cleanPin, normalized, MAX_PINCODE_CACHE_SIZE);
    return normalized;
  }

  // Fallback to static prefix map for state (cache misses for shorter 30m so transient outages retry)
  const fallbackState = getStateFromPincode(cleanPin);
  const fallback: IndiaPincodeDetail | null = fallbackState
    ? { pincode: cleanPin, state: fallbackState, district: '', primaryLocality: '', offices: [] }
    : null;
  setBoundedCache(pincodeDetailCache, cleanPin, fallback, MAX_PINCODE_CACHE_SIZE, 30 * 60 * 1000);
  return fallback;
}

/**
 * Resolves a batch of unique 6-digit pincodes with bounded concurrency (default 6).
 */
export async function resolvePincodesBatch(
  pincodes: string[],
  concurrency = 6,
): Promise<Map<string, IndiaPincodeDetail>> {
  const unique = Array.from(
    new Set(pincodes.map((p) => normalizePincode(p)).filter((p) => isValidIndiaPincode(p))),
  );
  const result = new Map<string, IndiaPincodeDetail>();
  if (unique.length === 0) return result;

  const queue = [...unique];
  const workerCount = Math.min(Math.max(1, concurrency), queue.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (queue.length > 0) {
      const pin = queue.shift();
      if (!pin) break;
      const detail = await fetchPincodeDetailsServer(pin);
      if (detail) result.set(pin, detail);
    }
  });
  await Promise.all(workers);
  return result;
}

/**
 * Finds a matching Indian state by natural-language name or slug.
 */
export async function findIndianStateByName(queryName: string): Promise<IndiaStateItem | null> {
  const target = slugifyGeoName(queryName);
  if (!target) return null;
  const states = await fetchAllStatesServer();
  return (
    states.find((s) => s.slug === target) ||
    states.find((s) => s.slug.includes(target) || target.includes(s.slug)) ||
    null
  );
}

/**
 * Finds a matching Indian district inside a given state slug (or searches across cached/common states if omitted).
 */
export async function findIndianDistrictByName(
  districtName: string,
  stateNameOrSlug?: string,
): Promise<IndiaDistrictItem | null> {
  const target = slugifyGeoName(districtName.replace(/\bdistrict\b/gi, ''));
  if (!target) return null;

  if (stateNameOrSlug) {
    const st = await findIndianStateByName(stateNameOrSlug);
    if (st) {
      const dists = await fetchStateDistrictsServer(st.slug);
      return (
        dists.find((d) => d.slug === target) ||
        dists.find((d) => d.slug.includes(target) || target.includes(d.slug)) ||
        null
      );
    }
  }

  // Search all states quickly in parallel batches (24h cached in memory once loaded)
  const states = await fetchAllStatesServer();
  for (let i = 0; i < states.length; i += 8) {
    const chunk = states.slice(i, i + 8);
    const matches = await Promise.all(
      chunk.map(async (st) => {
        const dists = await fetchStateDistrictsServer(st.slug);
        return (
          dists.find((d) => d.slug === target) ||
          dists.find((d) => d.slug.startsWith(target)) ||
          null
        );
      }),
    );
    const found = matches.find(Boolean);
    if (found) return found;
  }
  return null;
}
