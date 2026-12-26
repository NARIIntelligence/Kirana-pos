import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getAdminApp, getFirebaseAppletConfig, type AuthenticatedManufacturer } from './authGuard.ts';
import { TtlCache } from './ttlCache.ts';
import { resolveRetailerState, normalizePincode, parsePincodeList } from '../src/utils/indianGeo.ts';
import {
  getEffectiveApprovedKeywords,
  matchesApprovedKeywords,
  type ManufacturerScopeProfile,
} from '../src/utils/manufacturerScope.ts';
import {
  computeDistrictCoverage,
  computeMarketIntelligence,
  computeOwnSkuDrilldown,
  formatMonthKey,
  resolveDateWindows,
  toDateKey,
  type DistrictFilterSelection,
  type IntelligenceDateRange,
  type IntelligenceGeoLevel,
  type IntelligenceQueryFilters,
  type MarketIntelligenceResponse,
  type MarketSalesDailyRecord,
  type RetailerSkuDrilldownRow,
} from '../src/utils/marketIntelligence.ts';
import {
  fetchDistrictPincodesServer,
  resolvePincodesBatch,
} from './pincodeService.ts';
import { sanitizeProductAttributes } from '../src/utils/productSanitizer.ts';
import { sanitizeHttpsUrl, sanitizeImageList } from '../src/utils/blinkitNormalizer.ts';
import { sanitizeBarcode } from '../src/utils/inventory.ts';
import { FIELD_LIMITS } from '../src/types/models.ts';

export class ManufacturerServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let cachedAdminDb: Firestore | null = null;
function getAdminDb(): Firestore {
  if (cachedAdminDb) return cachedAdminDb;
  const app = getAdminApp();
  const { firestoreDatabaseId } = getFirebaseAppletConfig();
  cachedAdminDb =
    firestoreDatabaseId && firestoreDatabaseId !== '(default)'
      ? getFirestore(app, firestoreDatabaseId)
      : getFirestore(app);
  return cachedAdminDb;
}

export interface ServerGlobalProduct {
  barcode: string;
  name: string;
  brand: string;
  companyName: string;
  category: string;
  subCategory: string;
  mrp: number;
  basePrice: number;
  mfgDate: string;
  expiryDate: string;
  unit: string;
  imageUrl?: string;
  images?: string[];
  description?: string;
  highlights?: string[];
  attributes?: Record<string, string>;
  shelfLife?: string;
  variantGroupId?: string;
  variantLabel?: string;
  source?: string;
  barcodeStatus?: string;
  updatedAtMs: number;
  lastUpdatedByRole?: string;
}

export interface ManufacturerCatalogItem extends ServerGlobalProduct {
  matchedKeyword: string;
}

export interface ManufacturerCatalogResponse {
  items: ManufacturerCatalogItem[];
  catalogVersion: number;
  syncedAtMs: number;
  approvedKeywords: string[];
  excludedKeywords: string[];
}

const globalCatalogCache = new TtlCache<Map<string, ServerGlobalProduct>>(60 * 1000);
const telemetryCache = new TtlCache<{
  records: MarketSalesDailyRecord[];
  sourceNote: string;
}>(2 * 60 * 1000);

export function invalidateGlobalProductsCache(): void {
  globalCatalogCache.invalidate();
}

export function toScopeProfile(manufacturer: AuthenticatedManufacturer): ManufacturerScopeProfile {
  return {
    role: 'manufacturer',
    manufacturerStatus: 'active',
    assignedCompanyName: manufacturer.assignedCompanyName,
    assignedBrands: manufacturer.assignedBrands,
    approvedKeywords: manufacturer.approvedKeywords,
    excludedKeywords: manufacturer.excludedKeywords,
  };
}

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  const message = String((err as { message?: unknown }).message ?? '');
  return (
    code === 7 ||
    code === 'permission-denied' ||
    /PERMISSION_DENIED|Missing or insufficient permissions/i.test(message)
  );
}

function timestampValueToMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'object' && val !== null) {
    const rec = val as { toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') return rec.toMillis();
    if (typeof rec.seconds === 'number') return rec.seconds * 1000;
  }
  if (typeof val === 'number') return val;
  return 0;
}

function clamp(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

async function readCatalogMetaVersion(db: Firestore): Promise<{ version: number; updatedAtMs: number }> {
  try {
    const snap = await db.collection('site_config').doc('catalog_meta').get();
    if (!snap.exists) return { version: 0, updatedAtMs: 0 };
    const d = snap.data() ?? {};
    return {
      version: Number(d.version ?? 0) || 0,
      updatedAtMs: timestampValueToMs(d.updatedAt) || Number(d.updatedAtMs ?? 0) || 0,
    };
  } catch {
    return { version: 0, updatedAtMs: 0 };
  }
}

async function bumpServerCatalogMeta(
  db: Firestore,
  lastAction: string,
  email: string,
): Promise<void> {
  try {
    await db
      .collection('site_config')
      .doc('catalog_meta')
      .set(
        {
          version: FieldValue.increment(1),
          updatedAtMs: Date.now(),
          updatedAt: FieldValue.serverTimestamp(),
          lastAction: clamp(lastAction, 120),
          updatedByRole: 'manufacturer',
          updatedByEmail: clamp(email, 254),
        },
        { merge: true },
      );
  } catch {
    // Non-fatal metadata bump
  }
}

function mapDocToServerProduct(id: string, d: Record<string, unknown>): ServerGlobalProduct {
  const attrsRaw = d.attributes && typeof d.attributes === 'object' ? (d.attributes as Record<string, unknown>) : undefined;
  const attributes: Record<string, string> | undefined = attrsRaw
    ? Object.fromEntries(
        Object.entries(attrsRaw)
          .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
          .map(([k, v]) => [k, String(v)]),
      )
    : undefined;

  return {
    barcode: String(d.barcode ?? id),
    name: String(d.name ?? ''),
    brand: String(d.brand ?? ''),
    companyName: String(d.companyName ?? ''),
    category: String(d.category ?? ''),
    subCategory: String(d.subCategory ?? ''),
    mrp: Number(d.mrp ?? 0),
    basePrice: Number(d.basePrice ?? 0),
    mfgDate: String(d.mfgDate ?? ''),
    expiryDate: String(d.expiryDate ?? ''),
    unit: String(d.unit ?? 'pcs') || 'pcs',
    ...(d.imageUrl ? { imageUrl: String(d.imageUrl) } : {}),
    ...(Array.isArray(d.images)
      ? { images: d.images.filter((x): x is string => typeof x === 'string') }
      : {}),
    ...(d.description ? { description: String(d.description) } : {}),
    ...(Array.isArray(d.highlights)
      ? { highlights: d.highlights.filter((x): x is string => typeof x === 'string') }
      : {}),
    ...(attributes && Object.keys(attributes).length > 0 ? { attributes } : {}),
    ...(d.shelfLife ? { shelfLife: String(d.shelfLife) } : {}),
    ...(d.variantGroupId ? { variantGroupId: String(d.variantGroupId) } : {}),
    ...(d.variantLabel ? { variantLabel: String(d.variantLabel) } : {}),
    ...(d.source ? { source: String(d.source) } : {}),
    ...(d.barcodeStatus ? { barcodeStatus: String(d.barcodeStatus) } : {}),
    updatedAtMs: timestampValueToMs(d.updatedAt),
    ...(d.lastUpdatedByRole ? { lastUpdatedByRole: String(d.lastUpdatedByRole) } : {}),
  };
}

export async function loadGlobalProductsMap(
  db: Firestore,
  forceRefresh = false,
): Promise<{ map: Map<string, ServerGlobalProduct>; version: number; updatedAtMs: number }> {
  const meta = await readCatalogMetaVersion(db);
  const versionTag = String(meta.version);
  if (!forceRefresh) {
    const cached = globalCatalogCache.get(versionTag);
    if (cached) return { map: cached, version: meta.version, updatedAtMs: meta.updatedAtMs };
  }

  const snap = await db.collection('global_products').limit(8000).get();
  const map = new Map<string, ServerGlobalProduct>();
  for (const docSnap of snap.docs) {
    const prod = mapDocToServerProduct(docSnap.id, docSnap.data() as Record<string, unknown>);
    map.set(prod.barcode, prod);
  }
  globalCatalogCache.set(map, versionTag);
  return { map, version: meta.version, updatedAtMs: meta.updatedAtMs };
}

function sanitizeFilters(rawBody: Record<string, unknown>): IntelligenceQueryFilters {
  const validRanges: IntelligenceDateRange[] = [
    '7d',
    '30d',
    '90d',
    'this_month',
    'last_month',
    'custom',
  ];
  const rawRange = String(rawBody.dateRange ?? '30d');
  const dateRange: IntelligenceDateRange = validRanges.includes(rawRange as IntelligenceDateRange)
    ? (rawRange as IntelligenceDateRange)
    : '30d';

  const validLevels: IntelligenceGeoLevel[] = [
    'all',
    'state',
    'city',
    'pincode',
    'pincode_cluster',
  ];
  const rawLevel = String(rawBody.geoLevel ?? 'all');
  const geoLevel: IntelligenceGeoLevel = validLevels.includes(rawLevel as IntelligenceGeoLevel)
    ? (rawLevel as IntelligenceGeoLevel)
    : 'all';

  const states = Array.isArray(rawBody.states)
    ? rawBody.states.map((s) => String(s ?? '').trim()).filter(Boolean).slice(0, 40)
    : [];
  const cities = Array.isArray(rawBody.cities)
    ? rawBody.cities.map((c) => String(c ?? '').trim()).filter(Boolean).slice(0, 100)
    : [];
  const rawPins = Array.isArray(rawBody.pincodes)
    ? rawBody.pincodes.map((p) => String(p ?? '')).join(',')
    : typeof rawBody.pincodes === 'string'
      ? rawBody.pincodes
      : '';
  const pincodes = parsePincodeList(rawPins).slice(0, 500);

  const districts: DistrictFilterSelection[] = Array.isArray(rawBody.districts)
    ? rawBody.districts
        .filter((d): d is Record<string, unknown> => Boolean(d) && typeof d === 'object')
        .map((d) => ({
          stateSlug: String(d.stateSlug ?? '').trim().slice(0, 80),
          districtSlug: String(d.districtSlug ?? '').trim().slice(0, 80),
          name: String(d.name ?? '').trim().slice(0, 80),
        }))
        .filter((d) => d.stateSlug && d.districtSlug)
        .slice(0, 10)
    : [];

  return {
    dateRange,
    startDate: typeof rawBody.startDate === 'string' ? rawBody.startDate.trim() : undefined,
    endDate: typeof rawBody.endDate === 'string' ? rawBody.endDate.trim() : undefined,
    geoLevel,
    states,
    cities,
    districts,
    pincodes,
    brand: typeof rawBody.brand === 'string' ? rawBody.brand.trim() : undefined,
    category: typeof rawBody.category === 'string' ? rawBody.category.trim() : undefined,
    approvedKeyword:
      typeof rawBody.approvedKeyword === 'string' ? rawBody.approvedKeyword.trim() : undefined,
  };
}

/**
 * Lists all Global Catalog SKUs matching the authenticated manufacturer's Super Admin-approved
 * keywords, assigned brands, or assigned company (NEVER exposes non-matching products).
 */
export async function listManufacturerCatalog(
  manufacturer: AuthenticatedManufacturer,
  forceRefresh = false,
): Promise<ManufacturerCatalogResponse> {
  const db = getAdminDb();
  const profile = toScopeProfile(manufacturer);
  try {
    const { map, version } = await loadGlobalProductsMap(db, forceRefresh);
    const items: ManufacturerCatalogItem[] = [];
    for (const prod of map.values()) {
      const match = matchesApprovedKeywords(prod, profile);
      if (!match.matched) continue;
      items.push({
        ...prod,
        matchedKeyword: match.matchedKeyword || manufacturer.assignedCompanyName || prod.brand,
      });
    }
    items.sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.name.localeCompare(b.name));
    return {
      items,
      catalogVersion: version,
      syncedAtMs: Date.now(),
      approvedKeywords: getEffectiveApprovedKeywords(profile),
      excludedKeywords: manufacturer.excludedKeywords,
    };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw new ManufacturerServiceError(
        403,
        'Server-side Firestore catalog access requires IAM role roles/datastore.viewer on this Firebase project.',
      );
    }
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Failed to load manufacturer catalog.',
    );
  }
}

function buildValidatedManufacturerProductPayload(
  raw: Record<string, unknown>,
  manufacturer: AuthenticatedManufacturer,
): { barcode: string; payload: Record<string, unknown>; matchedKeyword: string } {
  const barcode = sanitizeBarcode(String(raw.barcode ?? ''));
  if (!barcode || barcode.length > FIELD_LIMITS.BARCODE_MAX || !FIELD_LIMITS.BARCODE_REGEX.test(barcode)) {
    throw new ManufacturerServiceError(400, `Invalid barcode "${barcode || '(empty)'}".`);
  }

  const name = clamp(raw.name, FIELD_LIMITS.NAME_MAX);
  if (!name) throw new ManufacturerServiceError(400, `Product name is required for ${barcode}.`);

  const brand = clamp(raw.brand, FIELD_LIMITS.BRAND_MAX);
  const companyName = clamp(raw.companyName || manufacturer.assignedCompanyName, FIELD_LIMITS.COMPANY_MAX);
  const category = clamp(raw.category, FIELD_LIMITS.CATEGORY_MAX);
  const subCategory = clamp(raw.subCategory, FIELD_LIMITS.SUBCATEGORY_MAX);
  const unit = clamp(raw.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs';
  const variantLabel = clamp(raw.variantLabel, FIELD_LIMITS.VARIANT_LABEL_MAX);

  const rawAttrs = raw.attributes && typeof raw.attributes === 'object' ? sanitizeProductAttributes(raw.attributes as Record<string, string>) : undefined;

  const match = matchesApprovedKeywords(
    { name, brand, companyName, variantLabel, attributes: rawAttrs },
    toScopeProfile(manufacturer),
  );
  if (!match.matched) {
    throw new ManufacturerServiceError(
      403,
      `Product "${name}" (${brand || 'unbranded'}) does not match your Super Admin-approved company, brand, or keywords.`,
    );
  }

  const payload: Record<string, unknown> = {
    barcode,
    name,
    brand,
    ...(companyName ? { companyName } : {}),
    category,
    ...(subCategory ? { subCategory } : {}),
    mrp: round2(Math.max(0, Number(raw.mrp) || 0)),
    basePrice: round2(Math.max(0, Number(raw.basePrice) || 0)),
    mfgDate: clamp(raw.mfgDate, FIELD_LIMITS.DATE_MAX),
    expiryDate: clamp(raw.expiryDate, FIELD_LIMITS.DATE_MAX),
    unit,
    ...(variantLabel ? { variantLabel } : {}),
    ...(raw.variantGroupId ? { variantGroupId: clamp(raw.variantGroupId, FIELD_LIMITS.VARIANT_GROUP_MAX) } : {}),
    ...(raw.shelfLife ? { shelfLife: clamp(raw.shelfLife, FIELD_LIMITS.SHELF_LIFE_MAX) } : {}),
    ...(raw.description ? { description: clamp(raw.description, FIELD_LIMITS.DESCRIPTION_MAX) } : {}),
    source: raw.source === 'excel' ? 'excel' : 'manual',
    lastUpdatedByRole: 'manufacturer',
    updatedAt: FieldValue.serverTimestamp(),
  };

  const imageUrl = sanitizeHttpsUrl(typeof raw.imageUrl === 'string' ? raw.imageUrl : undefined);
  if (imageUrl) payload.imageUrl = imageUrl;

  if (Array.isArray(raw.images)) {
    const imgs = sanitizeImageList(raw.images.filter((x): x is string => typeof x === 'string'));
    if (imgs.length > 0) {
      payload.images = imgs;
      if (!payload.imageUrl) payload.imageUrl = imgs[0];
    }
  }

  if (Array.isArray(raw.highlights)) {
    const highlights = raw.highlights
      .map((h) => clamp(h, FIELD_LIMITS.HIGHLIGHT_MAX))
      .filter(Boolean)
      .slice(0, FIELD_LIMITS.MAX_HIGHLIGHTS);
    if (highlights.length > 0) payload.highlights = highlights;
  }

  if (rawAttrs && Object.keys(rawAttrs).length > 0) {
    payload.attributes = rawAttrs;
  }

  return { barcode, payload, matchedKeyword: match.matchedKeyword || brand || companyName };
}

export async function saveManufacturerCatalogItem(
  manufacturer: AuthenticatedManufacturer,
  rawBody: Record<string, unknown>,
): Promise<{ item: ManufacturerCatalogItem }> {
  const db = getAdminDb();
  const profile = toScopeProfile(manufacturer);
  const { barcode, payload, matchedKeyword } = buildValidatedManufacturerProductPayload(
    rawBody,
    manufacturer,
  );

  try {
    const docRef = db.collection('global_products').doc(barcode);
    const existing = await docRef.get();
    if (existing.exists) {
      const existingProd = mapDocToServerProduct(barcode, (existing.data() ?? {}) as Record<string, unknown>);
      if (!matchesApprovedKeywords(existingProd, profile).matched) {
        throw new ManufacturerServiceError(
          403,
          `Barcode ${barcode} belongs to another company outside your approved scope and cannot be modified.`,
        );
      }
    }

    await docRef.set(payload, { merge: true });
    invalidateGlobalProductsCache();
    await bumpServerCatalogMeta(db, `manufacturer_save:${barcode}`, manufacturer.email);

    const savedSnap = await docRef.get();
    const savedProd = mapDocToServerProduct(barcode, (savedSnap.data() ?? {}) as Record<string, unknown>);
    return { item: { ...savedProd, matchedKeyword } };
  } catch (err) {
    if (err instanceof ManufacturerServiceError) throw err;
    if (isPermissionDeniedError(err)) {
      throw new ManufacturerServiceError(403, 'Server lacks Firestore write permission for catalog updates.');
    }
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Failed to save product.',
    );
  }
}

export async function bulkSaveManufacturerCatalog(
  manufacturer: AuthenticatedManufacturer,
  rawBody: Record<string, unknown>,
): Promise<{ savedCount: number; rejected: Array<{ barcode: string; reason: string }> }> {
  const rows = Array.isArray(rawBody.items) ? rawBody.items : [];
  if (rows.length === 0) {
    throw new ManufacturerServiceError(400, 'No catalog rows provided.');
  }
  if (rows.length > 500) {
    throw new ManufacturerServiceError(400, 'Maximum 500 rows allowed per bulk import request.');
  }

  const db = getAdminDb();
  const profile = toScopeProfile(manufacturer);
  const { map: existingMap } = await loadGlobalProductsMap(db, true);

  const valid: Array<{ barcode: string; payload: Record<string, unknown> }> = [];
  const rejected: Array<{ barcode: string; reason: string }> = [];

  for (const rawRow of rows) {
    if (!rawRow || typeof rawRow !== 'object') continue;
    const row = rawRow as Record<string, unknown>;
    try {
      const built = buildValidatedManufacturerProductPayload({ ...row, source: 'excel' }, manufacturer);
      const existing = existingMap.get(built.barcode);
      if (existing && !matchesApprovedKeywords(existing, profile).matched) {
        rejected.push({
          barcode: built.barcode,
          reason: 'Barcode belongs to another company outside your approved scope.',
        });
        continue;
      }
      valid.push({ barcode: built.barcode, payload: built.payload });
    } catch (err) {
      rejected.push({
        barcode: String(row.barcode ?? '(empty)'),
        reason: err instanceof Error ? err.message : 'Validation failed.',
      });
    }
  }

  let savedCount = 0;
  try {
    for (let i = 0; i < valid.length; i += 350) {
      const chunk = valid.slice(i, i + 350);
      const batch = db.batch();
      for (const entry of chunk) {
        batch.set(db.collection('global_products').doc(entry.barcode), entry.payload, { merge: true });
      }
      await batch.commit();
      savedCount += chunk.length;
    }

    if (savedCount > 0) {
      invalidateGlobalProductsCache();
      await bumpServerCatalogMeta(db, `manufacturer_bulk:${savedCount}`, manufacturer.email);
    }
    return { savedCount, rejected };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw new ManufacturerServiceError(403, 'Server lacks Firestore write permission for bulk catalog updates.');
    }
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Bulk catalog save failed.',
    );
  }
}

async function loadBackfillFromSalesBills(
  db: Firestore,
  globalMap: Map<string, ServerGlobalProduct>,
): Promise<MarketSalesDailyRecord[]> {
  const usersSnap = await db.collection('users').where('role', '==', 'retailer').limit(1000).get();
  const agg = new Map<string, MarketSalesDailyRecord>();

  for (const userDoc of usersSnap.docs) {
    const u = userDoc.data();
    const uid = userDoc.id;
    const shopName = String(u.shopName ?? 'Retail Store');
    const shopCategory = String(u.shopCategory ?? '');
    const city = String(u.city ?? '');
    const pincode = normalizePincode(String(u.pincode ?? ''));
    const state = resolveRetailerState(String(u.state ?? ''), pincode);

    const billsSnap = await db
      .collection('retailers')
      .doc(uid)
      .collection('sales_bills')
      .orderBy('createdAt', 'desc')
      .limit(500)
      .get();

    for (const billDoc of billsSnap.docs) {
      const b = billDoc.data();
      const createdMs = timestampValueToMs(b.createdAt);
      if (createdMs <= 0) continue;
      const dateKey = toDateKey(new Date(createdMs));
      const monthKey = formatMonthKey(dateKey);
      const items = Array.isArray(b.items) ? b.items : [];
      const seenBarcodesInBill = new Set<string>();

      for (const rawItem of items) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const item = rawItem as Record<string, unknown>;
        const barcode = String(item.barcode ?? '').trim();
        const globalProd = globalMap.get(barcode);
        if (!globalProd) continue;

        const qty = Math.max(0, Number(item.qty ?? 0));
        if (qty <= 0) continue;
        const lineTotal = Math.max(0, Number(item.lineTotal ?? qty * Number(item.sellingPrice ?? 0)));
        const mrp = Math.max(0, Number(item.mrp ?? globalProd.mrp));
        const mrpValue = mrp * qty;

        const key = `${dateKey}_${uid}_${barcode}`;
        const existing = agg.get(key) ?? {
          dateKey,
          monthKey,
          retailerUid: uid,
          shopName,
          shopCategory,
          state,
          city,
          pincode,
          barcode,
          productName: globalProd.name || String(item.name ?? ''),
          brand: globalProd.brand,
          companyName: globalProd.companyName,
          category: globalProd.category,
          subCategory: globalProd.subCategory,
          unit: globalProd.unit,
          mrp,
          unitsSold: 0,
          revenue: 0,
          mrpValue: 0,
          billCount: 0,
          avgSellingPrice: 0,
          variantLabel: globalProd.variantLabel,
          attributes: globalProd.attributes,
        };

        existing.unitsSold += qty;
        existing.revenue += lineTotal;
        existing.mrpValue += mrpValue;
        if (!seenBarcodesInBill.has(barcode)) {
          existing.billCount += 1;
          seenBarcodesInBill.add(barcode);
        }
        existing.avgSellingPrice = existing.unitsSold > 0 ? round2(existing.revenue / existing.unitsSold) : 0;
        agg.set(key, existing);
      }
    }
  }

  return Array.from(agg.values());
}

/**
 * Loads daily POS sales records enriched with live `global_products` metadata
 * (including manufacturer/marketed-by attributes so Super Admin-approved keywords match accurately).
 */
export async function loadEnrichedMarketSalesRecords(
  db: Firestore,
  forceRefresh = false,
): Promise<{ records: MarketSalesDailyRecord[]; sourceNote: string; globalMap: Map<string, ServerGlobalProduct> }> {
  const { map: globalMap, version } = await loadGlobalProductsMap(db, forceRefresh);
  const versionTag = String(version);
  if (!forceRefresh) {
    const cached = telemetryCache.get(versionTag);
    if (cached) {
      return { ...cached, globalMap };
    }
  }

  const rollupSnap = await db.collection('market_sales_daily').limit(20000).get();
  let records: MarketSalesDailyRecord[] = [];
  let sourceNote = 'Aggregated from live QuickBill daily market telemetry.';

  if (!rollupSnap.empty) {
    records = rollupSnap.docs.map((docSnap) => {
      const d = docSnap.data();
      const barcode = String(d.barcode ?? '');
      const liveProd = globalMap.get(barcode);
      const unitsSold = Math.max(0, Number(d.unitsSold ?? 0));
      const revenue = Math.max(0, Number(d.revenue ?? 0));
      const mrp = Math.max(0, Number(d.mrp ?? liveProd?.mrp ?? 0));
      const pincode = normalizePincode(String(d.pincode ?? ''));
      return {
        dateKey: String(d.dateKey ?? ''),
        monthKey: String(d.monthKey ?? ''),
        retailerUid: String(d.retailerUid ?? ''),
        shopName: String(d.shopName ?? ''),
        shopCategory: String(d.shopCategory ?? ''),
        state: resolveRetailerState(String(d.state ?? ''), pincode),
        city: String(d.city ?? ''),
        pincode,
        barcode,
        productName: liveProd?.name || String(d.productName ?? ''),
        brand: liveProd?.brand || String(d.brand ?? ''),
        companyName: liveProd?.companyName || String(d.companyName ?? ''),
        category: liveProd?.category || String(d.category ?? ''),
        subCategory: liveProd?.subCategory || String(d.subCategory ?? ''),
        unit: liveProd?.unit || String(d.unit ?? 'pcs'),
        mrp,
        unitsSold,
        revenue,
        mrpValue: Math.max(0, Number(d.mrpValue ?? mrp * unitsSold)),
        billCount: Math.max(0, Number(d.billCount ?? 1)),
        avgSellingPrice: unitsSold > 0 ? round2(revenue / unitsSold) : Number(d.avgSellingPrice ?? 0),
        variantLabel: liveProd?.variantLabel,
        attributes: liveProd?.attributes,
      };
    });
  } else {
    records = await loadBackfillFromSalesBills(db, globalMap);
    sourceNote =
      records.length > 0
        ? 'Derived from historical POS sales bills joined with live Global Catalog metadata.'
        : 'No retail POS sales recorded yet for global catalog products.';
  }

  // Standardize every unique 6-digit retailer pincode via 24h-cached India Pincode API
  const uniquePins = records.map((r) => r.pincode).filter(Boolean);
  if (uniquePins.length > 0) {
    const resolvedMap = await resolvePincodesBatch(uniquePins, 6);
    for (const r of records) {
      const detail = resolvedMap.get(r.pincode);
      if (!detail) continue;
      if (detail.state) r.state = detail.state;
      if (detail.district) r.district = detail.district;
      if (detail.primaryLocality) r.locality = detail.primaryLocality;
    }
  }

  telemetryCache.set({ records, sourceNote }, versionTag);
  return { records, sourceNote, globalMap };
}

export async function queryManufacturerIntelligence(
  manufacturer: AuthenticatedManufacturer,
  rawFilters: Record<string, unknown>,
): Promise<MarketIntelligenceResponse> {
  const filters = sanitizeFilters(rawFilters);
  const db = getAdminDb();

  try {
    const { records, sourceNote } = await loadEnrichedMarketSalesRecords(db);
    const scopeProfile = toScopeProfile(manufacturer);

    // If one or more official districts are selected, resolve all official pincodes in those districts
    const officialDistrictPincodes: Array<{
      pincode: string;
      locality: string;
      district: string;
      state: string;
    }> = [];
    if (filters.districts && filters.districts.length > 0) {
      const distResults = await Promise.all(
        filters.districts.map((d) => fetchDistrictPincodesServer(d.stateSlug, d.districtSlug)),
      );
      const seenPins = new Set<string>();
      for (const list of distResults) {
        for (const p of list) {
          if (seenPins.has(p.pincode)) continue;
          seenPins.add(p.pincode);
          officialDistrictPincodes.push({
            pincode: p.pincode,
            locality: p.locality,
            district: p.district,
            state: p.state,
          });
        }
      }
      if (officialDistrictPincodes.length > 0) {
        const mergedPins = Array.from(
          new Set([...(filters.pincodes ?? []), ...officialDistrictPincodes.map((p) => p.pincode)]),
        );
        // If user hasn't manually narrowed pincodes, filter strictly to the district's official pincodes
        if (!filters.pincodes || filters.pincodes.length === 0) {
          filters.pincodes = mergedPins;
          filters.geoLevel = 'pincode_cluster';
        }
      }
    }

    const result = computeMarketIntelligence(records, scopeProfile, filters, {
      dataSourceNote: sourceNote,
    });

    if (officialDistrictPincodes.length > 0) {
      result.districtCoverage = computeDistrictCoverage(
        officialDistrictPincodes,
        records,
        scopeProfile,
        {
          startDate: result.scope.startDate,
          endDate: result.scope.endDate,
          categoryFilter: result.scope.categoryFilter,
        },
      );
    }

    return result;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw new ManufacturerServiceError(
        403,
        'Server-side Firestore telemetry access requires IAM role roles/datastore.viewer on this Firebase project so sales can be aggregated privately behind the k-anonymity firewall.',
      );
    }
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Failed to load market telemetry.',
    );
  }
}

export async function queryOwnSkuDrilldown(
  manufacturer: AuthenticatedManufacturer,
  rawBody: Record<string, unknown>,
): Promise<{ rows: RetailerSkuDrilldownRow[]; startDate: string; endDate: string }> {
  const db = getAdminDb();
  const validRanges: IntelligenceDateRange[] = ['7d', '30d', '90d', 'this_month', 'last_month', 'custom'];
  const rawRange = String(rawBody.dateRange ?? '30d');
  const dateRange: IntelligenceDateRange = validRanges.includes(rawRange as IntelligenceDateRange)
    ? (rawRange as IntelligenceDateRange)
    : '30d';
  const { startDate, endDate } = resolveDateWindows(
    dateRange,
    typeof rawBody.startDate === 'string' ? rawBody.startDate : undefined,
    typeof rawBody.endDate === 'string' ? rawBody.endDate : undefined,
  );

  try {
    const { records } = await loadEnrichedMarketSalesRecords(db);
    const rows = computeOwnSkuDrilldown(records, toScopeProfile(manufacturer), {
      startDate,
      endDate,
      retailerUid: typeof rawBody.retailerUid === 'string' ? rawBody.retailerUid.trim() : undefined,
      pincode: typeof rawBody.pincode === 'string' ? rawBody.pincode.trim() : undefined,
      state: typeof rawBody.state === 'string' ? rawBody.state.trim() : undefined,
      city: typeof rawBody.city === 'string' ? rawBody.city.trim() : undefined,
    });
    return { rows, startDate, endDate };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw new ManufacturerServiceError(403, 'Server lacks Firestore read permission for drilldown.');
    }
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Drilldown query failed.',
    );
  }
}

export async function getDormantCatalogSkus(
  manufacturer: AuthenticatedManufacturer,
  dateRange: IntelligenceDateRange = '30d',
): Promise<Array<{ barcode: string; name: string; brand: string; category: string; unit: string; mrp: number; matchedKeyword: string }>> {
  const db = getAdminDb();
  const profile = toScopeProfile(manufacturer);
  const { startDate, endDate } = resolveDateWindows(dateRange);
  const { records, globalMap } = await loadEnrichedMarketSalesRecords(db);

  const soldBarcodes = new Set<string>();
  for (const r of records) {
    if (r.dateKey < startDate || r.dateKey > endDate) continue;
    if (r.unitsSold <= 0) continue;
    if (
      matchesApprovedKeywords(
        {
          name: r.productName,
          productName: r.productName,
          companyName: r.companyName,
          brand: r.brand,
          variantLabel: r.variantLabel,
          attributes: r.attributes,
        },
        profile,
      ).matched
    ) {
      soldBarcodes.add(r.barcode);
    }
  }

  const dormant: Array<{ barcode: string; name: string; brand: string; category: string; unit: string; mrp: number; matchedKeyword: string }> = [];
  for (const prod of globalMap.values()) {
    const match = matchesApprovedKeywords(prod, profile);
    if (!match.matched) continue;
    if (soldBarcodes.has(prod.barcode)) continue;
    dormant.push({
      barcode: prod.barcode,
      name: prod.name,
      brand: prod.brand,
      category: prod.category,
      unit: prod.unit,
      mrp: prod.mrp,
      matchedKeyword: match.matchedKeyword || prod.brand,
    });
  }
  return dormant.sort((a, b) => a.name.localeCompare(b.name));
}
