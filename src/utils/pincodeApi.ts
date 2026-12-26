/**
 * Pure normalizers, formatters, and cached client helpers for the static
 * India Pincode API (https://aniket-thapa.github.io/india-pincode-api).
 * Kept free of Firebase SDK imports so unit tests run directly under node:test.
 */
import { getStateFromPincode, normalizePincode } from './indianGeo.ts';

export const INDIA_PINCODE_API_BASE = 'https://aniket-thapa.github.io/india-pincode-api';
export const PINCODE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const PINCODE_FETCH_TIMEOUT_MS = 4000;

export interface IndiaStateItem {
  name: string;
  slug: string;
  districtCount?: number;
  officeCount?: number;
}

export interface IndiaDistrictItem {
  name: string;
  slug: string;
  stateName: string;
  stateSlug: string;
  officeCount?: number;
  pincodeCount?: number;
}

export interface IndiaPincodeSummary {
  pincode: string;
  locality: string;
  district: string;
  state: string;
  offices: string[];
}

export interface IndiaPincodeDetail {
  pincode: string;
  state: string;
  district: string;
  primaryLocality: string;
  offices: string[];
}

const PINCODE_VALID_RE = /^[1-9][0-9]{5}$/;
const SMALL_WORDS = new Set(['and', 'of', 'the', 'in', 'at']);

export function isValidIndiaPincode(raw: string | null | undefined): boolean {
  const clean = normalizePincode(raw ?? '');
  return PINCODE_VALID_RE.test(clean);
}

export function slugifyGeoName(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function toGeoTitleCase(raw: string | null | undefined): string {
  const collapsed = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!collapsed) return '';
  return collapsed
    .split(' ')
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && SMALL_WORDS.has(lower)) return lower;
      if (word.includes('-')) {
        return word
          .split('-')
          .map((part) => (part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : ''))
          .join('-');
      }
      if (word.length <= 2 && /^[A-Z]+$/.test(word)) return word; // e.g. "HO", "SO" if kept
      return lower[0].toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/**
 * Cleans an India Post office name into a concise human-readable locality label
 * (e.g., "Gomti Nagar Extension SO Lucknow" -> "Gomti Nagar Extension", "Vishwas Khand SO" -> "Vishwas Khand").
 */
export function cleanLocalityName(officeName: string | null | undefined, district?: string): string {
  let clean = String(officeName ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';

  // Remove trailing postal office type markers (and optional trailing district name)
  if (district) {
    const escapedDist = district.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (escapedDist) {
      clean = clean.replace(new RegExp(`\\s+(?:S\\.?O\\.?|B\\.?O\\.?|H\\.?O\\.?|P\\.?O\\.?)\\s+${escapedDist}$`, 'i'), '');
    }
  }
  clean = clean.replace(/\s+(?:S\.?O\.?|B\.?O\.?|H\.?O\.?|P\.?O\.?|G\.?P\.?O\.?)$/i, '').trim();
  clean = clean.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return toGeoTitleCase(clean);
}

function pickPrimaryLocality(offices: string[], district?: string): string {
  if (offices.length === 0) return district ? toGeoTitleCase(district) : '';
  // Prefer SO / HO / PO over BO when picking primary locality, and skip cryptic abbreviations
  const candidates = offices
    .map((o) => cleanLocalityName(o, district))
    .filter((label) => label.length >= 3 && !/^[A-Z]\s[A-Z]\s/i.test(label));
  return candidates[0] || cleanLocalityName(offices[0], district) || '';
}

function extractArray(payload: unknown, keys: string[]): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    for (const k of keys) {
      if (Array.isArray(rec[k])) return rec[k] as unknown[];
    }
  }
  return [];
}

function pickString(rec: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const val = rec[k];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function pickNumber(rec: Record<string, unknown>, keys: string[]): number | undefined {
  for (const k of keys) {
    const val = rec[k];
    const n = typeof val === 'number' ? val : Number(val);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return undefined;
}

export function normalizeStatesPayload(payload: unknown): IndiaStateItem[] {
  const arr = extractArray(payload, ['states', 'data', 'items']);
  const seen = new Set<string>();
  const out: IndiaStateItem[] = [];

  for (const entry of arr) {
    if (typeof entry === 'string') {
      const name = toGeoTitleCase(entry);
      const slug = slugifyGeoName(name);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push({ name, slug });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const rawName = pickString(rec, ['name', 'state', 'stateName', 'state_name']);
    const rawSlug = pickString(rec, ['slug', 'stateSlug', 'state_slug']) || slugifyGeoName(rawName);
    const name = toGeoTitleCase(rawName || rawSlug.replace(/-/g, ' '));
    if (!name || !rawSlug || seen.has(rawSlug)) continue;
    seen.add(rawSlug);
    const districtCount = pickNumber(rec, ['districtCount', 'district_count', 'districtsCount']);
    const officeCount = pickNumber(rec, ['officeCount', 'office_count', 'officesCount']);
    out.push({
      name,
      slug: rawSlug,
      ...(districtCount !== undefined ? { districtCount } : {}),
      ...(officeCount !== undefined ? { officeCount } : {}),
    });
  }

  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function normalizeStateDistrictsPayload(
  payload: unknown,
  fallbackStateSlug = '',
): IndiaDistrictItem[] {
  const recRoot = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : {};
  const stateNameRaw = pickString(recRoot, ['name', 'state', 'stateName', 'state_name']);
  const stateSlug =
    pickString(recRoot, ['slug', 'stateSlug', 'state_slug']) ||
    fallbackStateSlug ||
    slugifyGeoName(stateNameRaw);
  const stateName = toGeoTitleCase(stateNameRaw || stateSlug.replace(/-/g, ' '));

  const arr = extractArray(payload, ['districts', 'data', 'items']);
  const seen = new Set<string>();
  const out: IndiaDistrictItem[] = [];

  for (const entry of arr) {
    if (typeof entry === 'string') {
      const name = toGeoTitleCase(entry);
      const slug = slugifyGeoName(name);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push({ name, slug, stateName, stateSlug });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const rawName = pickString(rec, ['name', 'district', 'districtName', 'district_name']);
    const rawSlug = pickString(rec, ['slug', 'districtSlug', 'district_slug']) || slugifyGeoName(rawName);
    const name = toGeoTitleCase(rawName || rawSlug.replace(/-/g, ' '));
    if (!name || !rawSlug || seen.has(rawSlug)) continue;
    seen.add(rawSlug);
    const officeCount = pickNumber(rec, ['officeCount', 'office_count', 'officesCount']);
    const pincodeCount = pickNumber(rec, ['pincodeCount', 'pincode_count', 'pincodesCount']);
    out.push({
      name,
      slug: rawSlug,
      stateName: toGeoTitleCase(pickString(rec, ['stateName', 'state_name', 'state']) || stateName),
      stateSlug: pickString(rec, ['stateSlug', 'state_slug']) || stateSlug,
      ...(officeCount !== undefined ? { officeCount } : {}),
      ...(pincodeCount !== undefined ? { pincodeCount } : {}),
    });
  }

  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function normalizeDistrictPincodesPayload(
  payload: unknown,
  fallbackDistrict = '',
  fallbackState = '',
): IndiaPincodeSummary[] {
  const recRoot = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : {};
  const state = toGeoTitleCase(
    pickString(recRoot, ['state', 'stateName', 'state_name']) || fallbackState,
  );
  const district = toGeoTitleCase(
    pickString(recRoot, ['district', 'districtName', 'district_name']) || fallbackDistrict,
  );

  // If API already returns summarized pincodes[]
  const directPincodes =
    recRoot && Array.isArray(recRoot.pincodes) ? (recRoot.pincodes as unknown[]) : null;
  if (directPincodes && directPincodes.length > 0) {
    const out: IndiaPincodeSummary[] = [];
    const seen = new Set<string>();
    for (const item of directPincodes) {
      if (typeof item === 'string' || typeof item === 'number') {
        const pin = normalizePincode(String(item));
        if (!PINCODE_VALID_RE.test(pin) || seen.has(pin)) continue;
        seen.add(pin);
        out.push({ pincode: pin, locality: district, district, state, offices: [] });
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const pin = normalizePincode(pickString(rec, ['pincode', 'pin', 'code']));
      if (!PINCODE_VALID_RE.test(pin) || seen.has(pin)) continue;
      seen.add(pin);
      const officesRaw = Array.isArray(rec.offices)
        ? rec.offices.map((o) => (typeof o === 'string' ? o.trim() : '')).filter(Boolean)
        : [];
      const rowDist = toGeoTitleCase(pickString(rec, ['district', 'districtName', 'district_name']) || district);
      const rowState = toGeoTitleCase(pickString(rec, ['state', 'stateName', 'state_name']) || state);
      const locality =
        pickString(rec, ['locality', 'primaryLocality', 'primary_locality', 'area', 'name']) ||
        pickPrimaryLocality(officesRaw, rowDist);
      out.push({
        pincode: pin,
        locality: toGeoTitleCase(locality) || rowDist,
        district: rowDist,
        state: rowState,
        offices: officesRaw,
      });
    }
    return out.sort((a, b) => a.pincode.localeCompare(b.pincode));
  }

  // Standard India Pincode API shape: `{ state, district, offices: [{ officeName, pincode, ... }] }`
  const officesArr = extractArray(payload, ['offices', 'post_offices', 'postOffices', 'data']);
  const grouped = new Map<string, { state: string; district: string; offices: Set<string> }>();

  for (const entry of officesArr) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const pin = normalizePincode(pickString(rec, ['pincode', 'pin', 'Pincode']));
    if (!PINCODE_VALID_RE.test(pin)) continue;
    const officeName = pickString(rec, ['officeName', 'office_name', 'name', 'Name']);
    const rowState = toGeoTitleCase(pickString(rec, ['stateName', 'state_name', 'state']) || state);
    const rowDist = toGeoTitleCase(pickString(rec, ['districtName', 'district_name', 'district']) || district);

    const bucket = grouped.get(pin) ?? {
      state: rowState || getStateFromPincode(pin),
      district: rowDist,
      offices: new Set<string>(),
    };
    if (officeName) bucket.offices.add(officeName);
    grouped.set(pin, bucket);
  }

  return Array.from(grouped.entries())
    .map(([pincode, bucket]) => {
      const offices = Array.from(bucket.offices).slice(0, 20);
      return {
        pincode,
        locality: pickPrimaryLocality(offices, bucket.district) || bucket.district,
        district: bucket.district,
        state: bucket.state,
        offices,
      };
    })
    .sort((a, b) => a.pincode.localeCompare(b.pincode));
}

export function normalizePincodeDetailPayload(
  pincode: string,
  payload: unknown,
): IndiaPincodeDetail | null {
  const cleanPin = normalizePincode(pincode);
  if (!PINCODE_VALID_RE.test(cleanPin)) return null;
  if (!payload || typeof payload !== 'object') return null;

  const rec = payload as Record<string, unknown>;
  const officesRaw = extractArray(payload, ['offices', 'post_offices', 'postOffices', 'data']);
  const offices: string[] = [];
  let state = pickString(rec, ['state', 'stateName', 'state_name']);
  let district = pickString(rec, ['district', 'districtName', 'district_name']);

  for (const entry of officesRaw) {
    if (typeof entry === 'string') {
      if (entry.trim()) offices.push(entry.trim());
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const oRec = entry as Record<string, unknown>;
    const name = pickString(oRec, ['officeName', 'office_name', 'name', 'Name']);
    if (name && !offices.includes(name)) offices.push(name);
    if (!state) state = pickString(oRec, ['stateName', 'state_name', 'state', 'State']);
    if (!district) district = pickString(oRec, ['districtName', 'district_name', 'district', 'District']);
  }

  const normalizedState = toGeoTitleCase(state) || getStateFromPincode(cleanPin);
  const normalizedDistrict = toGeoTitleCase(district);
  if (!normalizedState && !normalizedDistrict && offices.length === 0) return null;

  const explicitLocality = pickString(rec, ['primaryLocality', 'primary_locality', 'locality']);
  const primaryLocality = explicitLocality
    ? toGeoTitleCase(explicitLocality)
    : pickPrimaryLocality(offices, normalizedDistrict) || normalizedDistrict;

  return {
    pincode: cleanPin,
    state: normalizedState,
    district: normalizedDistrict,
    primaryLocality,
    offices: offices.slice(0, 20),
  };
}

/**
 * Formats human-readable pincode labels like "226010 · Gomti Nagar, Lucknow".
 */
export function formatPincodeLabel(
  input: {
    pincode?: string | null;
    locality?: string | null;
    primaryLocality?: string | null;
    district?: string | null;
    city?: string | null;
  },
  includeDistrict = true,
): string {
  const pin = normalizePincode(input.pincode ?? '');
  const locality = (input.primaryLocality || input.locality || '').trim();
  const dist = (input.district || input.city || '').trim();

  const parts: string[] = [];
  if (locality) parts.push(locality);
  if (includeDistrict && dist && dist.toLowerCase() !== locality.toLowerCase()) {
    parts.push(dist);
  }
  if (parts.length === 0) return pin || '';
  if (!pin) return parts.join(', ');
  return `${pin} · ${parts.join(', ')}`;
}

// ---------------------------------------------------------------------------
// Browser-side cached REST client (routes via /api/geo/* with 24h localStorage cache)
// ---------------------------------------------------------------------------

const CLIENT_CACHE_PREFIX = 'qb_geo_v1_';
const memoryCache = new Map<string, { value: unknown; expiresAt: number }>();

function readClientCache<T>(key: string): T | null {
  const mem = memoryCache.get(key);
  if (mem && Date.now() < mem.expiresAt) return mem.value as T;
  if (mem) memoryCache.delete(key);

  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(CLIENT_CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { value: T; expiresAt: number };
    if (Date.now() > parsed.expiresAt) {
      window.localStorage.removeItem(CLIENT_CACHE_PREFIX + key);
      return null;
    }
    memoryCache.set(key, parsed);
    return parsed.value;
  } catch {
    return null;
  }
}

function writeClientCache<T>(key: string, value: T, ttlMs = PINCODE_CACHE_TTL_MS): void {
  const record = { value, expiresAt: Date.now() + ttlMs };
  memoryCache.set(key, record);
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(CLIENT_CACHE_PREFIX + key, JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }
}

async function fetchJsonWithTimeout(url: string, token?: string | null): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), PINCODE_FETCH_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const resp = await fetch(url, { headers, signal: controller.signal });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function fetchAllStates(token?: string | null): Promise<IndiaStateItem[]> {
  const cacheKey = 'states';
  const cached = readClientCache<IndiaStateItem[]>(cacheKey);
  if (cached && cached.length > 0) return cached;

  const data = await fetchJsonWithTimeout('/api/geo/states', token);
  const normalized = normalizeStatesPayload(data);
  if (normalized.length > 0) {
    writeClientCache(cacheKey, normalized);
  }
  return normalized;
}

export async function fetchStateDistricts(
  stateSlug: string,
  token?: string | null,
): Promise<IndiaDistrictItem[]> {
  const slug = slugifyGeoName(stateSlug);
  if (!slug) return [];
  const cacheKey = `st_${slug}`;
  const cached = readClientCache<IndiaDistrictItem[]>(cacheKey);
  if (cached && cached.length > 0) return cached;

  const data = await fetchJsonWithTimeout(`/api/geo/states/${encodeURIComponent(slug)}`, token);
  const normalized = normalizeStateDistrictsPayload(data, slug);
  if (normalized.length > 0) {
    writeClientCache(cacheKey, normalized);
  }
  return normalized;
}

export async function fetchDistrictPincodes(
  stateSlug: string,
  districtSlug: string,
  token?: string | null,
): Promise<IndiaPincodeSummary[]> {
  const sSlug = slugifyGeoName(stateSlug);
  const dSlug = slugifyGeoName(districtSlug);
  if (!sSlug || !dSlug) return [];
  const cacheKey = `dt_${sSlug}_${dSlug}`;
  const cached = readClientCache<IndiaPincodeSummary[]>(cacheKey);
  if (cached && cached.length > 0) return cached;

  const data = await fetchJsonWithTimeout(
    `/api/geo/districts/${encodeURIComponent(sSlug)}/${encodeURIComponent(dSlug)}`,
    token,
  );
  const normalized = normalizeDistrictPincodesPayload(data, dSlug.replace(/-/g, ' '), sSlug.replace(/-/g, ' '));
  if (normalized.length > 0) {
    writeClientCache(cacheKey, normalized);
  }
  return normalized;
}

export async function fetchPincodeDetails(
  pincode: string,
  token?: string | null,
): Promise<IndiaPincodeDetail | null> {
  const cleanPin = normalizePincode(pincode);
  if (!PINCODE_VALID_RE.test(cleanPin)) return null;
  const cacheKey = `pin_${cleanPin}`;
  const cached = readClientCache<IndiaPincodeDetail>(cacheKey);
  if (cached) return cached;

  const data = await fetchJsonWithTimeout(`/api/geo/pincodes/${encodeURIComponent(cleanPin)}`, token);
  const normalized = normalizePincodeDetailPayload(cleanPin, data);
  if (normalized) {
    writeClientCache(cacheKey, normalized);
    return normalized;
  }
  const fallbackState = getStateFromPincode(cleanPin);
  return fallbackState
    ? { pincode: cleanPin, state: fallbackState, district: '', primaryLocality: '', offices: [] }
    : null;
}
