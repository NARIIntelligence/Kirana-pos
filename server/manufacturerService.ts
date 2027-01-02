import { getFirestore, type Firestore, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { getAdminApp, getFirebaseAppletConfig, type AuthenticatedManufacturer } from './authGuard.ts';
import { KeyedTtlCache, sharedProductImageCache, TtlCache } from './ttlCache.ts';
import { stableFilterCacheKey } from '../src/utils/aiIntent.ts';
import { stripDiacritics } from '../src/utils/companyExtractor.ts';
import { resolveRetailerState, normalizePincode, parsePincodeList } from '../src/utils/indianGeo.ts';
import {
  isTimestampLikeObject,
  safeTimestampToIso,
  safeTimestampToMillis,
} from '../src/utils/timestamp.ts';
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
import {
  computeStockIntelligence,
  DEFAULT_LOW_STOCK_THRESHOLD,
  STOCK_VELOCITY_WINDOW_DAYS,
  type StockFilterStatus,
  type StockIntelligenceResponse,
  type StockRecordInput,
} from '../src/utils/stockIntelligence.ts';
import {
  computePricingCompliance,
  type PricingComplianceResponse,
  type PricingFilterStatus,
  type PricingObservationInput,
} from '../src/utils/pricingIntelligence.ts';
import {
  computePeerCompanyInsights,
  findForbiddenPeerFields,
  normalizeCompanyKey,
  type PeerCatalogProductInput,
  type PeerInsightsResponse,
  type PeerInternalSignalsInput,
} from '../src/utils/peerInsights.ts';
import { sanitizeProductAttributes } from '../src/utils/productSanitizer.ts';
import { sanitizeHttpsUrl } from '../src/utils/blinkitNormalizer.ts';
import { sanitizeBarcode } from '../src/utils/inventory.ts';
import {
  decideManufacturerImageMutation,
  sanitizeManufacturerCatalogProduct,
} from '../src/utils/manufacturerImageMask.ts';
import {
  FIELD_LIMITS,
  type CatalogApprovalImageAction,
  type ProposedGlobalProduct,
} from '../src/types/models.ts';
import {
  submitManufacturerBulkProposals,
  submitManufacturerCatalogProposal,
  type ManufacturerProposalInput,
} from './catalogApprovalService.ts';

export class ManufacturerServiceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let cachedAdminDb: Firestore | null = null;
export function getAdminDb(): Firestore {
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
  updatedAt: string | null;
  createdAt?: string | null;
  lastUpdatedByRole?: string;
}

export interface ManufacturerCatalogItem extends ServerGlobalProduct {
  matchedKeyword: string;
  storesStocking?: number;
  totalUnitsOnShelf?: number;
  avgRetailPrice?: number | null;
  mrpRealizationPct?: number | null;
  unitsSold30d?: number;
  revenue30d?: number;
  isDormant?: boolean;
}

export interface ManufacturerCatalogResponse {
  items: ManufacturerCatalogItem[];
  catalogVersion: number;
  syncedAtMs: number;
  syncedAt: string;
  approvedKeywords: string[];
  excludedKeywords: string[];
}

const globalCatalogCache = new TtlCache<Map<string, ServerGlobalProduct>>(60 * 1000);
const telemetryCache = new TtlCache<{
  records: MarketSalesDailyRecord[];
  sourceNote: string;
}>(2 * 60 * 1000);

const stockTelemetryCache = new TtlCache<{
  records: StockRecordInput[];
  source: 'market_stock_current' | 'overrides_fallback' | 'hybrid';
}>(2 * 60 * 1000);

export function invalidateGlobalProductsCache(barcode?: string): void {
  globalCatalogCache.invalidate();
  stockTelemetryCache.invalidate();
  if (barcode) {
    sharedProductImageCache.deleteByPrefix(`${sanitizeBarcode(barcode)}::`);
  } else {
    sharedProductImageCache.clear();
  }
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

const TIMESTAMP_FIELD_KEYS = new Set(['updatedAt', 'lastStockUpdate', 'lastSaleDate', 'createdAt']);

function sanitizeResponseTimestamps<T>(value: T): T {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeResponseTimestamps(item)) as unknown as T;
  }
  if (isTimestampLikeObject(value)) {
    return safeTimestampToIso(value) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (TIMESTAMP_FIELD_KEYS.has(k)) {
        out[k] = v === undefined || v === null ? null : safeTimestampToIso(v);
      } else {
        out[k] = sanitizeResponseTimestamps(v);
      }
    }
    return out as T;
  }
  return value;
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
      updatedAtMs: safeTimestampToMillis(d.updatedAt ?? d.updatedAtMs),
    };
  } catch {
    return { version: 0, updatedAtMs: 0 };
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
    updatedAtMs: safeTimestampToMillis(d.updatedAt ?? d.updatedAtMs),
    updatedAt: safeTimestampToIso(d.updatedAt ?? d.updatedAtMs),
    ...(d.createdAt !== undefined ? { createdAt: safeTimestampToIso(d.createdAt) } : {}),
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

    // Best-effort live shelf & 30d POS adoption enrichment per approved SKU
    interface SkuAdoptionAcc {
      storesStocking: Set<string>;
      totalUnitsOnShelf: number;
      listedPrices: number[];
      unitsSold30d: number;
      revenue30d: number;
    }
    const adoptionByBarcode = new Map<string, SkuAdoptionAcc>();
    const getAdoptionAcc = (barcode: string): SkuAdoptionAcc => {
      let a = adoptionByBarcode.get(barcode);
      if (!a) {
        a = {
          storesStocking: new Set(),
          totalUnitsOnShelf: 0,
          listedPrices: [],
          unitsSold30d: 0,
          revenue30d: 0,
        };
        adoptionByBarcode.set(barcode, a);
      }
      return a;
    };

    try {
      const [{ records: stockRecs }, { records: salesRecs }] = await Promise.all([
        loadEnrichedStockRecords(db, forceRefresh),
        loadEnrichedMarketSalesRecords(db, forceRefresh),
      ]);
      for (const s of stockRecs) {
        const gp = map.get(s.barcode);
        if (
          !matchesApprovedKeywords(
            {
              name: s.productName,
              productName: s.productName,
              companyName: s.companyName,
              brand: s.brand,
              variantLabel: gp?.variantLabel,
              attributes: gp?.attributes,
            },
            profile,
          ).matched
        ) {
          continue;
        }
        const acc = getAdoptionAcc(s.barcode);
        if (s.stockQty > 0) {
          acc.storesStocking.add(s.retailerUid);
          acc.totalUnitsOnShelf += s.stockQty;
        }
        if (typeof s.sellingPrice === 'number' && Number.isFinite(s.sellingPrice) && s.sellingPrice > 0) {
          acc.listedPrices.push(s.sellingPrice);
        }
      }
      const { startDate: start30, endDate: end30 } = resolveDateWindows('30d');
      for (const sr of salesRecs) {
        if (sr.dateKey < start30 || sr.dateKey > end30) continue;
        if (
          !matchesApprovedKeywords(
            {
              name: sr.productName,
              productName: sr.productName,
              companyName: sr.companyName,
              brand: sr.brand,
              variantLabel: sr.variantLabel,
              attributes: sr.attributes,
            },
            profile,
          ).matched
        ) {
          continue;
        }
        const acc = getAdoptionAcc(sr.barcode);
        acc.unitsSold30d += Math.max(0, sr.unitsSold);
        acc.revenue30d += Math.max(0, sr.revenue);
      }
    } catch {
      // Non-fatal: catalog items still load cleanly without adoption telemetry
    }

    const items: ManufacturerCatalogItem[] = [];
    for (const prod of map.values()) {
      const match = matchesApprovedKeywords(prod, profile);
      if (!match.matched) continue;
      const adoption = adoptionByBarcode.get(prod.barcode);
      const unitsSold30d = adoption ? round2(adoption.unitsSold30d) : 0;
      const revenue30d = adoption ? round2(adoption.revenue30d) : 0;
      const avgRetailPrice =
        unitsSold30d > 0 && revenue30d > 0
          ? round2(revenue30d / unitsSold30d)
          : adoption && adoption.listedPrices.length > 0
            ? round2(adoption.listedPrices.reduce((a, b) => a + b, 0) / adoption.listedPrices.length)
            : null;
      const mrpRealizationPct =
        avgRetailPrice !== null && prod.mrp > 0
          ? Math.round((avgRetailPrice / prod.mrp) * 1000) / 10
          : null;

      items.push(
        sanitizeManufacturerCatalogProduct({
          ...prod,
          matchedKeyword: match.matchedKeyword || manufacturer.assignedCompanyName || prod.brand,
          storesStocking: adoption ? adoption.storesStocking.size : 0,
          totalUnitsOnShelf: adoption ? round2(adoption.totalUnitsOnShelf) : 0,
          avgRetailPrice,
          mrpRealizationPct,
          unitsSold30d,
          revenue30d,
          isDormant: unitsSold30d <= 0,
        }),
      );
    }
    items.sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.name.localeCompare(b.name));
    const syncedAtMs = Date.now();
    return sanitizeResponseTimestamps({
      items,
      catalogVersion: version,
      syncedAtMs,
      syncedAt: safeTimestampToIso(syncedAtMs) || new Date(syncedAtMs).toISOString(),
      approvedKeywords: getEffectiveApprovedKeywords(profile),
      excludedKeywords: manufacturer.excludedKeywords,
    });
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

function snapshotFromServerProd(
  existingProd?: ServerGlobalProduct,
): Partial<ProposedGlobalProduct> | null {
  if (!existingProd) return null;
  return {
    barcode: existingProd.barcode,
    name: existingProd.name,
    brand: existingProd.brand,
    ...(existingProd.companyName ? { companyName: existingProd.companyName } : {}),
    category: existingProd.category,
    ...(existingProd.subCategory ? { subCategory: existingProd.subCategory } : {}),
    mrp: existingProd.mrp,
    basePrice: existingProd.basePrice,
    mfgDate: existingProd.mfgDate,
    expiryDate: existingProd.expiryDate,
    unit: existingProd.unit,
    ...(existingProd.variantLabel ? { variantLabel: existingProd.variantLabel } : {}),
    ...(existingProd.shelfLife ? { shelfLife: existingProd.shelfLife } : {}),
    ...(existingProd.description ? { description: existingProd.description } : {}),
    ...(existingProd.imageUrl ? { imageUrl: existingProd.imageUrl } : {}),
    ...(existingProd.images ? { images: existingProd.images } : {}),
  };
}

function buildValidatedManufacturerProposal(
  raw: Record<string, unknown>,
  manufacturer: AuthenticatedManufacturer,
  existingProd?: ServerGlobalProduct,
): {
  barcode: string;
  proposedProduct: ProposedGlobalProduct;
  imageAction: CatalogApprovalImageAction;
  matchedKeyword: string;
} {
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

  const rawAttrs =
    raw.attributes && typeof raw.attributes === 'object'
      ? sanitizeProductAttributes(raw.attributes as Record<string, string>)
      : undefined;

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

  const proposedProduct: ProposedGlobalProduct = {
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
  };

  const imageDecision = decideManufacturerImageMutation({
    rawImageUrl: raw.imageUrl,
    rawImages: raw.images,
    removeImage: raw.removeImage,
    existingImages: existingProd?.images,
    sanitizeHttps: sanitizeHttpsUrl,
  });

  if (imageDecision.action === 'replace') {
    proposedProduct.imageUrl = imageDecision.imageUrl;
    proposedProduct.images = imageDecision.images;
  }

  if (Array.isArray(raw.highlights)) {
    const highlights = raw.highlights
      .map((h) => clamp(h, FIELD_LIMITS.HIGHLIGHT_MAX))
      .filter(Boolean)
      .slice(0, FIELD_LIMITS.MAX_HIGHLIGHTS);
    if (highlights.length > 0) proposedProduct.highlights = highlights;
  }

  if (rawAttrs && Object.keys(rawAttrs).length > 0) {
    proposedProduct.attributes = rawAttrs;
  }

  return {
    barcode,
    proposedProduct,
    imageAction: imageDecision.action === 'preserve' ? 'keep' : imageDecision.action,
    matchedKeyword: match.matchedKeyword || brand || companyName,
  };
}

export async function saveManufacturerCatalogItem(
  manufacturer: AuthenticatedManufacturer,
  rawBody: Record<string, unknown>,
): Promise<{
  status: 'pending_approval';
  proposalId: string;
  actionType: 'create' | 'update';
  barcode: string;
  message: string;
}> {
  const db = getAdminDb();
  const profile = toScopeProfile(manufacturer);
  const rawBarcode = sanitizeBarcode(String(rawBody.barcode ?? ''));
  if (!rawBarcode || rawBarcode.length > FIELD_LIMITS.BARCODE_MAX || !FIELD_LIMITS.BARCODE_REGEX.test(rawBarcode)) {
    throw new ManufacturerServiceError(400, `Invalid barcode "${rawBarcode || '(empty)'}".`);
  }

  try {
    const docRef = db.collection('global_products').doc(rawBarcode);
    const existing = await docRef.get();
    let existingProd: ServerGlobalProduct | undefined;
    if (existing.exists) {
      existingProd = mapDocToServerProduct(rawBarcode, (existing.data() ?? {}) as Record<string, unknown>);
      if (!matchesApprovedKeywords(existingProd, profile).matched) {
        throw new ManufacturerServiceError(
          403,
          `Barcode ${rawBarcode} belongs to another company outside your approved scope and cannot be modified.`,
        );
      }
    }

    const { barcode, proposedProduct, imageAction, matchedKeyword } =
      buildValidatedManufacturerProposal(rawBody, manufacturer, existingProd);

    const submitted = await submitManufacturerCatalogProposal({
      manufacturerUid: manufacturer.uid,
      manufacturerEmail: manufacturer.email,
      submittedByCompany: manufacturer.assignedCompanyName || proposedProduct.companyName || proposedProduct.brand,
      matchedKeyword,
      barcode,
      proposedProduct,
      imageAction,
      currentGlobal: snapshotFromServerProd(existingProd),
    });

    return {
      status: 'pending_approval',
      proposalId: submitted.proposalId,
      actionType: submitted.actionType,
      barcode,
      message: 'Submitted for Super Admin approval before syncing to Global Inventory.',
    };
  } catch (err) {
    if (err instanceof ManufacturerServiceError) throw err;
    if (isPermissionDeniedError(err)) {
      throw new ManufacturerServiceError(403, 'Server lacks Firestore write permission for catalog proposals.');
    }
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Failed to submit product for approval.',
    );
  }
}

export async function bulkSaveManufacturerCatalog(
  manufacturer: AuthenticatedManufacturer,
  rawBody: Record<string, unknown>,
): Promise<{
  status: 'pending_approval';
  submittedCount: number;
  savedCount: number;
  rejected: Array<{ barcode: string; reason: string }>;
  message: string;
}> {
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

  const valid: ManufacturerProposalInput[] = [];
  const rejected: Array<{ barcode: string; reason: string }> = [];

  for (const rawRow of rows) {
    if (!rawRow || typeof rawRow !== 'object') continue;
    const row = rawRow as Record<string, unknown>;
    try {
      const preBarcode = sanitizeBarcode(String(row.barcode ?? ''));
      const existing = preBarcode ? existingMap.get(preBarcode) : undefined;
      if (existing && !matchesApprovedKeywords(existing, profile).matched) {
        rejected.push({
          barcode: existing.barcode,
          reason: 'Barcode belongs to another company outside your approved scope.',
        });
        continue;
      }
      const built = buildValidatedManufacturerProposal(
        { ...row, source: 'excel' },
        manufacturer,
        existing,
      );
      valid.push({
        manufacturerUid: manufacturer.uid,
        manufacturerEmail: manufacturer.email,
        submittedByCompany:
          manufacturer.assignedCompanyName || built.proposedProduct.companyName || built.proposedProduct.brand,
        matchedKeyword: built.matchedKeyword,
        barcode: built.barcode,
        proposedProduct: built.proposedProduct,
        imageAction: built.imageAction,
        currentGlobal: snapshotFromServerProd(existing),
      });
    } catch (err) {
      rejected.push({
        barcode: String(row.barcode ?? '(empty)'),
        reason: err instanceof Error ? err.message : 'Validation failed.',
      });
    }
  }

  try {
    const { submittedCount } = await submitManufacturerBulkProposals(valid);
    return {
      status: 'pending_approval',
      submittedCount,
      savedCount: submittedCount,
      rejected,
      message:
        submittedCount > 0
          ? `${submittedCount} SKU(s) submitted for Super Admin approval before syncing to Global Inventory.`
          : 'No valid SKUs were submitted for approval.',
    };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw new ManufacturerServiceError(403, 'Server lacks Firestore write permission for bulk catalog proposals.');
    }
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Bulk catalog submission failed.',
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
      const createdMs = safeTimestampToMillis(b.createdAt ?? b.createdAtMs);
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
        const unitSellingPrice = round2(Math.max(0, Number(item.sellingPrice ?? 0)));
        const lineTotal = Math.max(0, Number(item.lineTotal ?? qty * unitSellingPrice));
        const effectiveUnitPrice = qty > 0 ? round2(lineTotal / qty) : unitSellingPrice;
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
          minSellingPrice: effectiveUnitPrice,
          maxSellingPrice: effectiveUnitPrice,
          priceDiscountValue: 0,
          variantLabel: globalProd.variantLabel,
          attributes: globalProd.attributes,
        };

        existing.unitsSold += qty;
        existing.revenue += lineTotal;
        existing.mrpValue += mrpValue;
        existing.priceDiscountValue = round2(existing.mrpValue - existing.revenue);
        if (effectiveUnitPrice > 0) {
          existing.minSellingPrice =
            existing.minSellingPrice && existing.minSellingPrice > 0
              ? Math.min(existing.minSellingPrice, effectiveUnitPrice)
              : effectiveUnitPrice;
          existing.maxSellingPrice = Math.max(existing.maxSellingPrice ?? 0, effectiveUnitPrice);
        }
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
      const rawDateKey =
        typeof d.dateKey === 'string'
          ? d.dateKey
          : safeTimestampToIso(d.dateKey)?.slice(0, 10) ?? '';
      const mrpValue = Math.max(0, Number(d.mrpValue ?? mrp * unitsSold));
      const avgSellingPrice =
        unitsSold > 0 ? round2(revenue / unitsSold) : Number(d.avgSellingPrice ?? 0);
      const minSellingPrice =
        Number.isFinite(Number(d.minSellingPrice)) && Number(d.minSellingPrice) > 0
          ? round2(Number(d.minSellingPrice))
          : avgSellingPrice;
      const maxSellingPrice =
        Number.isFinite(Number(d.maxSellingPrice)) && Number(d.maxSellingPrice) > 0
          ? round2(Number(d.maxSellingPrice))
          : avgSellingPrice;
      const priceDiscountValue = Number.isFinite(Number(d.priceDiscountValue))
        ? round2(Number(d.priceDiscountValue))
        : round2(mrpValue - revenue);
      return {
        dateKey: rawDateKey,
        monthKey: String(d.monthKey ?? rawDateKey.slice(0, 7)),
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
        mrpValue,
        billCount: Math.max(0, Number(d.billCount ?? 1)),
        avgSellingPrice,
        minSellingPrice,
        maxSellingPrice,
        priceDiscountValue,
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

const MANUFACTURER_QUERY_CACHE_TTL_MS = 45 * 1000;
const manufacturerQueryCache = new KeyedTtlCache<unknown>(MANUFACTURER_QUERY_CACHE_TTL_MS, 150);

export async function queryManufacturerIntelligence(
  manufacturer: AuthenticatedManufacturer,
  rawFilters: Record<string, unknown>,
): Promise<MarketIntelligenceResponse> {
  const filters = sanitizeFilters(rawFilters);
  const forceRefresh = Boolean(rawFilters.forceRefresh);
  const cacheKey = stableFilterCacheKey(manufacturer.uid, 'intel', filters);
  if (!forceRefresh) {
    const cached = manufacturerQueryCache.get(cacheKey) as MarketIntelligenceResponse | undefined;
    if (cached) return cached;
  }
  const db = getAdminDb();

  try {
    const { records, sourceNote } = await loadEnrichedMarketSalesRecords(db, forceRefresh);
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

    // Attach compact own-brand stock KPIs inside overview/intelligence response
    try {
      const stockRes = await queryManufacturerStockIntelligence(manufacturer, {
        states: filters.states,
        cities: filters.cities,
        districts: filters.districts,
        pincodes: filters.pincodes,
        brand: filters.brand,
        category: filters.category,
        approvedKeyword: filters.approvedKeyword,
        forceRefresh,
      });
      result.stockSummary = stockRes.kpis;
    } catch {
      // Non-fatal: keep sales telemetry working even if stock rollup read fails
    }

    const response = sanitizeResponseTimestamps({
      ...result,
      retailerBreakdown: result.retailerBreakdown.map((r) => ({
        ...r,
        lastSaleDate: safeTimestampToIso(r.lastSaleDate) || '',
      })),
    });
    manufacturerQueryCache.set(cacheKey, response);
    return response;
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
    return sanitizeResponseTimestamps({
      rows: rows.map((r) => ({
        ...r,
        lastSaleDate: safeTimestampToIso(r.lastSaleDate) || '',
      })),
      startDate,
      endDate,
    });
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

// ---------------------------------------------------------------------------
// Live Retailer Stock Units Intelligence (with overrides fallback)
// ---------------------------------------------------------------------------

function parseSafeStockNumber(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export async function loadEnrichedStockRecords(
  db: Firestore,
  forceRefresh = false,
): Promise<{
  records: StockRecordInput[];
  source: 'market_stock_current' | 'overrides_fallback' | 'hybrid';
  globalMap: Map<string, ServerGlobalProduct>;
}> {
  const { map: globalMap } = await loadGlobalProductsMap(db, forceRefresh);
  if (!forceRefresh) {
    const cached = stockTelemetryCache.get('all');
    if (cached) {
      return { ...cached, globalMap };
    }
  }

  interface UserGeoProfile {
    shopName: string;
    shopCategory: string;
    state: string;
    city: string;
    pincode: string;
  }

  const userGeoByUid = new Map<string, UserGeoProfile>();
  let usersErr: unknown = null;
  try {
    const usersSnap = await db.collection('users').where('role', '==', 'retailer').limit(1000).get();
    for (const userDoc of usersSnap.docs) {
      const u = userDoc.data();
      const pincode = normalizePincode(String(u.pincode ?? ''));
      userGeoByUid.set(userDoc.id, {
        shopName: String(u.shopName ?? '').trim() || 'Retail Store',
        shopCategory: String(u.shopCategory ?? '').trim(),
        city: String(u.city ?? '').trim(),
        pincode,
        state: resolveRetailerState(String(u.state ?? ''), pincode),
      });
    }
  } catch (err) {
    usersErr = err;
  }

  const recordByKey = new Map<string, StockRecordInput>();
  let fromRollup = 0;
  let fromOverrides = 0;
  let rollupErr: unknown = null;
  let overridesErr: unknown = null;

  // 1. Read market_stock_current rollup
  try {
    const rollupSnap = await db.collection('market_stock_current').limit(8000).get();
    for (const d of rollupSnap.docs) {
      const data = d.data();
      const retailerUid = String(data.retailerUid ?? '').trim();
      const barcode = String(data.barcode ?? '').trim();
      if (!retailerUid || !barcode) continue;
      const gp = globalMap.get(barcode);
      const userGeo = userGeoByUid.get(retailerUid);
      const pincode = normalizePincode(String(userGeo?.pincode || data.pincode || ''));
      const rawState = String(userGeo?.state || data.state || '');
      const key = `${retailerUid}__${barcode}`;
      const mrp = Number(gp?.mrp ?? data.mrp ?? 0) || 0;
      const rawSelling = Number(data.sellingPrice);
      const sellingPrice =
        Number.isFinite(rawSelling) && rawSelling >= 0 ? round2(rawSelling) : mrp;
      recordByKey.set(key, {
        retailerUid,
        shopName: userGeo?.shopName || String(data.shopName ?? '').trim() || 'Retail Store',
        shopCategory: userGeo?.shopCategory || String(data.shopCategory ?? '').trim(),
        state: resolveRetailerState(rawState, pincode),
        city: userGeo?.city || String(data.city ?? '').trim(),
        area: '',
        pincode,
        barcode,
        productName: gp?.name || String(data.productName ?? barcode),
        brand: gp?.brand || String(data.brand ?? ''),
        companyName: gp?.companyName || String(data.companyName ?? ''),
        category: gp?.category || String(data.category ?? ''),
        subCategory: gp?.subCategory || String(data.subCategory ?? ''),
        unit: gp?.unit || String(data.unit ?? 'pcs'),
        mrp,
        sellingPrice,
        stockQty: parseSafeStockNumber(data.stockQty ?? data.stock ?? 0),
        lowStockThreshold:
          Number(data.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD) || DEFAULT_LOW_STOCK_THRESHOLD,
        updatedAtMs: safeTimestampToMillis(data.updatedAt ?? data.updatedAtMs),
      });
      fromRollup += 1;
    }
  } catch (err) {
    rollupErr = err;
  }

  // 2. Read live retailers/{uid}/overrides via collectionGroup (with per-UID fallback) and merge freshest state
  const collectedOverrides: Array<{ uid: string; doc: QueryDocumentSnapshot }> = [];
  let collectionGroupSucceeded = false;

  try {
    const cgSnap = await db.collectionGroup('overrides').limit(8000).get();
    collectionGroupSucceeded = true;
    for (const oDoc of cgSnap.docs) {
      const uid = oDoc.ref.parent.parent?.id?.trim() || '';
      if (!uid) continue;
      collectedOverrides.push({ uid, doc: oDoc });
    }
  } catch (err) {
    overridesErr = err;
  }

  // Fallback or supplement if collectionGroup failed or returned empty despite retailer users existing
  if ((!collectionGroupSucceeded || collectedOverrides.length === 0) && userGeoByUid.size > 0) {
    try {
      const uids = Array.from(userGeoByUid.keys());
      const seenPaths = new Set(collectedOverrides.map((x) => x.doc.ref.path));
      for (let i = 0; i < uids.length; i += 20) {
        const chunk = uids.slice(i, i + 20);
        const snaps = await Promise.all(
          chunk.map((uid) =>
            db.collection('retailers').doc(uid).collection('overrides').limit(500).get(),
          ),
        );
        for (let idx = 0; idx < snaps.length; idx++) {
          const uid = chunk[idx];
          for (const oDoc of snaps[idx].docs) {
            if (seenPaths.has(oDoc.ref.path)) continue;
            seenPaths.add(oDoc.ref.path);
            collectedOverrides.push({ uid, doc: oDoc });
          }
        }
      }
      overridesErr = null;
    } catch (err) {
      if (!overridesErr) overridesErr = err;
    }
  }

  // Fetch any missing users/{uid} metadata for override/rollup UIDs not returned by role==retailer query
  const missingUids = Array.from(
    new Set([
      ...collectedOverrides.map((o) => o.uid),
      ...Array.from(recordByKey.values()).map((r) => r.retailerUid),
    ]),
  ).filter((uid) => !userGeoByUid.has(uid));

  if (missingUids.length > 0) {
    try {
      for (let i = 0; i < missingUids.length; i += 100) {
        const refs = missingUids.slice(i, i + 100).map((uid) => db.collection('users').doc(uid));
        const userDocs = await db.getAll(...refs);
        for (const uDoc of userDocs) {
          if (!uDoc.exists) continue;
          const u = uDoc.data() ?? {};
          const pincode = normalizePincode(String(u.pincode ?? ''));
          userGeoByUid.set(uDoc.id, {
            shopName: String(u.shopName ?? '').trim() || 'Retail Store',
            shopCategory: String(u.shopCategory ?? '').trim(),
            city: String(u.city ?? '').trim(),
            pincode,
            state: resolveRetailerState(String(u.state ?? ''), pincode),
          });
        }
      }
    } catch {
      // Non-fatal: continue with default labels
    }
  }

  for (const { uid, doc: oDoc } of collectedOverrides) {
    const od = oDoc.data();
    const barcode = String(od.barcode ?? oDoc.id).trim();
    if (!barcode) continue;
    const gp = globalMap.get(barcode);
    if (!gp) continue; // Only global catalog products belong in manufacturer telemetry

    const userGeo = userGeoByUid.get(uid);
    const key = `${uid}__${barcode}`;
    const overrideUpdatedMs = safeTimestampToMillis(od.updatedAt ?? od.updatedAtMs);
    const overrideStock = parseSafeStockNumber(od.stockQty ?? od.stock ?? 0);
    const hasOverrideSelling =
      od.sellingPrice !== undefined &&
      od.sellingPrice !== null &&
      Number.isFinite(Number(od.sellingPrice)) &&
      Number(od.sellingPrice) >= 0;
    const overrideSellingPrice = hasOverrideSelling
      ? round2(Number(od.sellingPrice))
      : round2(Number(gp.mrp ?? 0));
    const existing = recordByKey.get(key);

    if (!existing) {
      recordByKey.set(key, {
        retailerUid: uid,
        shopName: userGeo?.shopName || 'Retail Store',
        shopCategory: userGeo?.shopCategory || '',
        state: userGeo?.state || '',
        city: userGeo?.city || '',
        area: '',
        pincode: userGeo?.pincode || '',
        barcode,
        productName: gp.name,
        brand: gp.brand,
        companyName: gp.companyName,
        category: gp.category,
        subCategory: gp.subCategory,
        unit: gp.unit || 'pcs',
        mrp: gp.mrp || 0,
        sellingPrice: overrideSellingPrice,
        stockQty: overrideStock,
        lowStockThreshold: DEFAULT_LOW_STOCK_THRESHOLD,
        updatedAtMs: overrideUpdatedMs,
      });
      fromOverrides += 1;
    } else {
      // Refresh store geo & global catalog attributes cleanly
      if (userGeo) {
        if (userGeo.shopName) existing.shopName = userGeo.shopName;
        if (userGeo.shopCategory) existing.shopCategory = userGeo.shopCategory;
        if (userGeo.pincode) existing.pincode = userGeo.pincode;
        if (userGeo.city) existing.city = userGeo.city;
        if (userGeo.state) existing.state = userGeo.state;
      }
      existing.productName = gp.name || existing.productName;
      existing.brand = gp.brand || existing.brand;
      existing.companyName = gp.companyName || existing.companyName;
      existing.category = gp.category || existing.category;
      existing.subCategory = gp.subCategory || existing.subCategory;
      existing.unit = gp.unit || existing.unit;
      existing.mrp = Number(gp.mrp ?? existing.mrp) || 0;

      // Prefer fresher override timestamp (or when rollup timestamp is 0)
      if (overrideUpdatedMs >= existing.updatedAtMs || existing.updatedAtMs === 0) {
        existing.stockQty = overrideStock;
        if (hasOverrideSelling) {
          existing.sellingPrice = overrideSellingPrice;
        } else if (existing.sellingPrice === undefined) {
          existing.sellingPrice = existing.mrp;
        }
        existing.updatedAtMs = Math.max(existing.updatedAtMs, overrideUpdatedMs);
        fromOverrides += 1;
      }
    }
  }

  if (
    fromRollup === 0 &&
    fromOverrides === 0 &&
    (isPermissionDeniedError(rollupErr) ||
      isPermissionDeniedError(overridesErr) ||
      isPermissionDeniedError(usersErr))
  ) {
    throw rollupErr || overridesErr || usersErr;
  }

  const records = Array.from(recordByKey.values());

  // Enrich canonical area / city(district) / state using India Pincode API cache
  const uniquePins = Array.from(new Set(records.map((r) => r.pincode).filter((p) => p.length === 6)));
  if (uniquePins.length > 0) {
    try {
      const resolvedMap = await resolvePincodesBatch(uniquePins);
      for (const rec of records) {
        const meta = resolvedMap.get(rec.pincode);
        if (!meta) continue;
        if (meta.primaryLocality) rec.area = meta.primaryLocality;
        if (meta.district) rec.city = meta.district;
        if (meta.state) rec.state = meta.state;
      }
    } catch {
      // Non-fatal: keep retailer profile geo values
    }
  }

  const source: 'market_stock_current' | 'overrides_fallback' | 'hybrid' =
    fromRollup > 0 && fromOverrides > 0
      ? 'hybrid'
      : fromRollup > 0
        ? 'market_stock_current'
        : 'overrides_fallback';

  const result = { records, source };
  stockTelemetryCache.set(result, 'all');
  return { ...result, globalMap };
}

function matchesStockGeoAndBrandFilters(
  rec: StockRecordInput,
  filters: {
    statesLower: Set<string>;
    citiesLower: Set<string>;
    pincodesSet: Set<string>;
    brandLower: string;
    categoryLower: string;
  },
): boolean {
  if (filters.statesLower.size > 0 && !filters.statesLower.has(rec.state.trim().toLowerCase())) {
    return false;
  }
  if (filters.citiesLower.size > 0 && !filters.citiesLower.has(rec.city.trim().toLowerCase())) {
    return false;
  }
  if (filters.pincodesSet.size > 0 && !filters.pincodesSet.has(rec.pincode.trim())) {
    return false;
  }
  if (filters.brandLower && rec.brand.trim().toLowerCase() !== filters.brandLower) {
    return false;
  }
  if (filters.categoryLower && rec.category.trim().toLowerCase() !== filters.categoryLower) {
    return false;
  }
  return true;
}

async function resolveFilterPincodeSet(rawBody: Record<string, unknown>): Promise<{
  statesLower: Set<string>;
  citiesLower: Set<string>;
  pincodesSet: Set<string>;
  brandLower: string;
  categoryLower: string;
  approvedKeywordFilter: string;
}> {
  const statesArr = Array.isArray(rawBody.states)
    ? rawBody.states.map((s) => String(s).trim()).filter(Boolean)
    : typeof rawBody.state === 'string' && rawBody.state.trim()
      ? [rawBody.state.trim()]
      : [];
  const citiesArr = Array.isArray(rawBody.cities)
    ? rawBody.cities.map((s) => String(s).trim()).filter(Boolean)
    : typeof rawBody.city === 'string' && rawBody.city.trim()
      ? [rawBody.city.trim()]
      : [];
  let pincodesArr = Array.isArray(rawBody.pincodes)
    ? rawBody.pincodes.map((p) => normalizePincode(String(p))).filter(Boolean)
    : typeof rawBody.pincodes === 'string'
      ? parsePincodeList(rawBody.pincodes)
      : [];

  if (Array.isArray(rawBody.districts) && rawBody.districts.length > 0 && pincodesArr.length === 0) {
    const districts = rawBody.districts.filter(
      (d): d is DistrictFilterSelection =>
        Boolean(d && typeof d === 'object' && 'stateSlug' in d && 'districtSlug' in d),
    );
    const distResults = await Promise.all(
      districts.slice(0, 5).map((d) => fetchDistrictPincodesServer(d.stateSlug, d.districtSlug)),
    );
    const seen = new Set<string>();
    for (const list of distResults) {
      for (const p of list) {
        if (p.pincode) seen.add(p.pincode);
      }
    }
    pincodesArr = Array.from(seen);
  }

  return {
    statesLower: new Set(statesArr.map((s) => s.toLowerCase())),
    citiesLower: new Set(citiesArr.map((s) => s.toLowerCase())),
    pincodesSet: new Set(pincodesArr),
    brandLower: typeof rawBody.brand === 'string' ? rawBody.brand.trim().toLowerCase() : '',
    categoryLower: typeof rawBody.category === 'string' ? rawBody.category.trim().toLowerCase() : '',
    approvedKeywordFilter:
      typeof rawBody.approvedKeyword === 'string' ? rawBody.approvedKeyword.trim().toLowerCase() : '',
  };
}

export async function queryManufacturerStockIntelligence(
  manufacturer: AuthenticatedManufacturer,
  rawBody: Record<string, unknown> = {},
): Promise<StockIntelligenceResponse> {
  const db = getAdminDb();
  const scopeProfile = toScopeProfile(manufacturer);
  const forceRefresh = Boolean(rawBody.forceRefresh);
  const cacheKey = stableFilterCacheKey(manufacturer.uid, 'stock', rawBody);
  if (!forceRefresh) {
    const cached = manufacturerQueryCache.get(cacheKey) as StockIntelligenceResponse | undefined;
    if (cached) return cached;
  }

  try {
    const [{ records, source, globalMap }, { records: salesRecords }, filterSets] = await Promise.all([
      loadEnrichedStockRecords(db, forceRefresh),
      loadEnrichedMarketSalesRecords(db, forceRefresh),
      resolveFilterPincodeSet(rawBody),
    ]);

    const rawStatus = String(rawBody.stockStatus ?? 'all').trim().toLowerCase();
    const stockStatusFilter: StockFilterStatus =
      rawStatus === 'oos' || rawStatus === 'low' || rawStatus === 'healthy' ? rawStatus : 'all';

    // Strict Super Admin-approved keyword scope filter
    const scopedStock: StockRecordInput[] = [];
    for (const rec of records) {
      const gp = globalMap.get(rec.barcode);
      const match = matchesApprovedKeywords(
        {
          name: rec.productName,
          productName: rec.productName,
          companyName: rec.companyName,
          brand: rec.brand,
          variantLabel: gp?.variantLabel,
          attributes: gp?.attributes,
        },
        scopeProfile,
      );
      if (!match.matched) continue;
      if (
        filterSets.approvedKeywordFilter &&
        stripDiacritics(match.matchedKeyword || '').toLowerCase() !==
          stripDiacritics(filterSets.approvedKeywordFilter).toLowerCase()
      ) {
        continue;
      }
      if (!matchesStockGeoAndBrandFilters(rec, filterSets)) continue;
      scopedStock.push(rec);
    }

    // Build 30-day own-brand units sold map per store+SKU for DOI calculation
    const now = new Date();
    const endKey = toDateKey(now);
    const startDateObj = new Date(now.getTime() - (STOCK_VELOCITY_WINDOW_DAYS - 1) * 86_400_000);
    const startKey = toDateKey(startDateObj);

    const storeSkuUnitsSold = new Map<string, number>();
    for (const sr of salesRecords) {
      if (sr.dateKey < startKey || sr.dateKey > endKey) continue;
      const match = matchesApprovedKeywords(
        {
          name: sr.productName,
          productName: sr.productName,
          companyName: sr.companyName,
          brand: sr.brand,
          variantLabel: sr.variantLabel,
          attributes: sr.attributes,
        },
        scopeProfile,
      );
      if (!match.matched) continue;
      const key = `${sr.retailerUid}__${sr.barcode}`;
      storeSkuUnitsSold.set(key, (storeSkuUnitsSold.get(key) || 0) + Math.max(0, sr.unitsSold));
    }

    const response = sanitizeResponseTimestamps(
      computeStockIntelligence({
        records: scopedStock,
        storeSkuUnitsSold,
        velocityWindowDays: STOCK_VELOCITY_WINDOW_DAYS,
        stockStatusFilter,
        source,
      }),
    );
    manufacturerQueryCache.set(cacheKey, response);
    return response;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw new ManufacturerServiceError(
        403,
        'Server lacks Firestore read permission for retailer stock intelligence.',
      );
    }
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Stock intelligence query failed.',
    );
  }
}

// ---------------------------------------------------------------------------
// Privacy-Safe Cross-Company Peer Insights (ZERO Competitor Sales Exposed)
// ---------------------------------------------------------------------------

export async function queryPeerCompanyInsights(
  manufacturer: AuthenticatedManufacturer,
  rawBody: Record<string, unknown> = {},
): Promise<PeerInsightsResponse> {
  const db = getAdminDb();
  const scopeProfile = toScopeProfile(manufacturer);
  const forceRefresh = Boolean(rawBody.forceRefresh);
  const cacheKey = stableFilterCacheKey(manufacturer.uid, 'peer', rawBody);
  if (!forceRefresh) {
    const cached = manufacturerQueryCache.get(cacheKey) as PeerInsightsResponse | undefined;
    if (cached) return cached;
  }

  try {
    const [{ records: stockRecords, globalMap }, { records: salesRecords }, filterSets] =
      await Promise.all([
        loadEnrichedStockRecords(db, forceRefresh),
        loadEnrichedMarketSalesRecords(db, forceRefresh),
        resolveFilterPincodeSet(rawBody),
      ]);

    const ownProducts: PeerCatalogProductInput[] = [];
    const allCatalogProducts: PeerCatalogProductInput[] = [];
    const ownCompanyKeys = new Set<string>();
    const ownName = manufacturer.assignedCompanyName || getEffectiveApprovedKeywords(scopeProfile)[0] || '';
    if (ownName) ownCompanyKeys.add(normalizeCompanyKey(ownName));

    for (const prod of globalMap.values()) {
      const catItem: PeerCatalogProductInput = {
        barcode: prod.barcode,
        companyName: prod.companyName,
        brand: prod.brand,
        category: prod.category,
        mrp: prod.mrp,
        unit: prod.unit,
      };
      if (filterSets.categoryLower && prod.category.trim().toLowerCase() !== filterSets.categoryLower) {
        continue;
      }
      allCatalogProducts.push(catItem);
      if (matchesApprovedKeywords(prod, scopeProfile).matched) {
        ownProducts.push(catItem);
        if (prod.companyName) ownCompanyKeys.add(normalizeCompanyKey(prod.companyName));
      }
    }

    // Internal-only rolling period windows for directional momentum bands (30d vs prior 30d)
    const now = new Date();
    const currStartKey = toDateKey(new Date(now.getTime() - 29 * 86_400_000));
    const prevEndKey = toDateKey(new Date(now.getTime() - 30 * 86_400_000));
    const prevStartKey = toDateKey(new Date(now.getTime() - 59 * 86_400_000));

    interface InternalAcc {
      stores: Set<string>;
      states: Set<string>;
      districts: Set<string>;
      inStockRecords: number;
      totalStockRecords: number;
      currActivity: number;
      prevActivity: number;
    }

    const accByCompany = new Map<string, InternalAcc>();
    const categoryStoresTotalSet = new Set<string>();
    const ownCategoriesLower = new Set(ownProducts.map((p) => p.category.trim().toLowerCase()).filter(Boolean));

    const getAcc = (companyKey: string): InternalAcc => {
      let a = accByCompany.get(companyKey);
      if (!a) {
        a = {
          stores: new Set(),
          states: new Set(),
          districts: new Set(),
          inStockRecords: 0,
          totalStockRecords: 0,
          currActivity: 0,
          prevActivity: 0,
        };
        accByCompany.set(companyKey, a);
      }
      return a;
    };

    for (const sr of salesRecords) {
      if (filterSets.statesLower.size > 0 && !filterSets.statesLower.has(sr.state.trim().toLowerCase())) continue;
      if (filterSets.citiesLower.size > 0 && !filterSets.citiesLower.has(sr.city.trim().toLowerCase())) continue;
      if (filterSets.pincodesSet.size > 0 && !filterSets.pincodesSet.has(sr.pincode.trim())) continue;
      if (ownCategoriesLower.size > 0 && !ownCategoriesLower.has(sr.category.trim().toLowerCase())) continue;

      const label = (sr.companyName || sr.brand || '').trim();
      const cKey = normalizeCompanyKey(label);
      if (!cKey) continue;

      if (sr.dateKey >= currStartKey) {
        categoryStoresTotalSet.add(sr.retailerUid);
        const acc = getAcc(cKey);
        acc.stores.add(sr.retailerUid);
        if (sr.state) acc.states.add(sr.state);
        if (sr.city) acc.districts.add(sr.city);
        acc.currActivity += Math.max(0, sr.billCount || 1);
      } else if (sr.dateKey >= prevStartKey && sr.dateKey <= prevEndKey) {
        const acc = getAcc(cKey);
        acc.prevActivity += Math.max(0, sr.billCount || 1);
      }
    }

    for (const rec of stockRecords) {
      if (!matchesStockGeoAndBrandFilters(rec, { ...filterSets, brandLower: '' })) continue;
      if (ownCategoriesLower.size > 0 && !ownCategoriesLower.has(rec.category.trim().toLowerCase())) continue;
      const label = (rec.companyName || rec.brand || '').trim();
      const cKey = normalizeCompanyKey(label);
      if (!cKey) continue;

      const acc = getAcc(cKey);
      acc.stores.add(rec.retailerUid);
      categoryStoresTotalSet.add(rec.retailerUid);
      if (rec.state) acc.states.add(rec.state);
      if (rec.city) acc.districts.add(rec.city);
      acc.totalStockRecords += 1;
      if (rec.stockQty > 0) acc.inStockRecords += 1;
    }

    const internalSignalsByCompanyKey = new Map<string, PeerInternalSignalsInput>();
    for (const [cKey, acc] of accByCompany.entries()) {
      internalSignalsByCompanyKey.set(cKey, {
        companyKey: cKey,
        activeStoreCount: acc.stores.size,
        statesCoveredCount: acc.states.size,
        districtsCoveredCount: acc.districts.size,
        inStockRecordCount: acc.inStockRecords,
        totalStockRecordCount: acc.totalStockRecords,
        currentPeriodActivityIndex: acc.currActivity,
        priorPeriodActivityIndex: acc.prevActivity,
        categoryActiveStoresTotal: categoryStoresTotalSet.size,
      });
    }

    const selectedPeerCompanies = Array.isArray(rawBody.peerCompanies)
      ? rawBody.peerCompanies.map((s) => String(s).trim()).filter(Boolean)
      : typeof rawBody.peerCompany === 'string' && rawBody.peerCompany.trim()
        ? [rawBody.peerCompany.trim()]
        : [];

    const response = computePeerCompanyInsights({
      ownCompanyName: ownName || 'Your Company',
      ownProducts,
      allCatalogProducts,
      internalSignalsByCompanyKey,
      selectedPeerCompanies,
      excludeCompanyKeys: ownCompanyKeys,
    });

    // Runtime firewall assertion guard
    const leaks = findForbiddenPeerFields(response);
    if (leaks.length > 0) {
      throw new ManufacturerServiceError(500, 'Privacy firewall blocked unexpected fields in peer response.');
    }

    const safeResponse = sanitizeResponseTimestamps(response);
    manufacturerQueryCache.set(cacheKey, safeResponse);
    return safeResponse;
  } catch (err) {
    if (err instanceof ManufacturerServiceError) throw err;
    if (isPermissionDeniedError(err)) {
      throw new ManufacturerServiceError(
        403,
        'Server lacks Firestore read permission for peer catalog intelligence.',
      );
    }
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Peer insights query failed.',
    );
  }
}

// ---------------------------------------------------------------------------
// Retailer Selling Price vs. MRP Compliance Intelligence
// ---------------------------------------------------------------------------

export async function queryManufacturerPricingIntelligence(
  manufacturer: AuthenticatedManufacturer,
  rawBody: Record<string, unknown> = {},
): Promise<PricingComplianceResponse> {
  const db = getAdminDb();
  const scopeProfile = toScopeProfile(manufacturer);
  const filters = sanitizeFilters(rawBody);
  const forceRefresh = Boolean(rawBody.forceRefresh);
  const cacheKey = stableFilterCacheKey(manufacturer.uid, 'pricing', rawBody);
  if (!forceRefresh) {
    const cached = manufacturerQueryCache.get(cacheKey) as PricingComplianceResponse | undefined;
    if (cached) return cached;
  }

  try {
    const [
      { records: stockRecords, globalMap },
      { records: salesRecords },
      filterSets,
    ] = await Promise.all([
      loadEnrichedStockRecords(db, forceRefresh),
      loadEnrichedMarketSalesRecords(db, forceRefresh),
      resolveFilterPincodeSet(rawBody),
    ]);

    const { startDate, endDate } = resolveDateWindows(
      filters.dateRange,
      filters.startDate,
      filters.endDate,
    );

    const rawPricingStatus = String(rawBody.pricingStatus ?? 'all').trim().toLowerCase();
    const statusFilter: PricingFilterStatus =
      rawPricingStatus === 'below_mrp' ||
      rawPricingStatus === 'at_mrp' ||
      rawPricingStatus === 'above_mrp'
        ? rawPricingStatus
        : 'all';

    interface MergedPricingAcc {
      retailerUid: string;
      shopName: string;
      shopCategory: string;
      state: string;
      city: string;
      area: string;
      pincode: string;
      barcode: string;
      productName: string;
      brand: string;
      companyName: string;
      category: string;
      unit: string;
      mrp: number;
      listedSellingPrice: number | null;
      stockQty: number | null;
      unitsSold: number;
      revenue: number;
      fallbackAvgBilledSum: number;
      fallbackAvgBilledCount: number;
      minBilledPrice: number | null;
      maxBilledPrice: number | null;
      lastUpdatedMs: number;
      matchedKeyword: string;
    }

    const obsMap = new Map<string, MergedPricingAcc>();

    for (const s of stockRecords) {
      const gp = globalMap.get(s.barcode);
      const match = matchesApprovedKeywords(
        {
          name: s.productName,
          productName: s.productName,
          companyName: s.companyName,
          brand: s.brand,
          variantLabel: gp?.variantLabel,
          attributes: gp?.attributes,
        },
        scopeProfile,
      );
      if (!match.matched) continue;
      if (
        filterSets.approvedKeywordFilter &&
        stripDiacritics(match.matchedKeyword || '').toLowerCase() !==
          stripDiacritics(filterSets.approvedKeywordFilter).toLowerCase()
      ) {
        continue;
      }
      if (!matchesStockGeoAndBrandFilters(s, filterSets)) continue;

      const key = `${s.retailerUid}__${s.barcode}`;
      obsMap.set(key, {
        retailerUid: s.retailerUid,
        shopName: s.shopName,
        shopCategory: s.shopCategory,
        state: s.state,
        city: s.city,
        area: s.area,
        pincode: s.pincode,
        barcode: s.barcode,
        productName: s.productName,
        brand: s.brand,
        companyName: s.companyName,
        category: s.category,
        unit: s.unit,
        mrp: s.mrp,
        listedSellingPrice:
          typeof s.sellingPrice === 'number' && Number.isFinite(s.sellingPrice) && s.sellingPrice >= 0
            ? s.sellingPrice
            : null,
        stockQty: s.stockQty,
        unitsSold: 0,
        revenue: 0,
        fallbackAvgBilledSum: 0,
        fallbackAvgBilledCount: 0,
        minBilledPrice: null,
        maxBilledPrice: null,
        lastUpdatedMs: safeTimestampToMillis(s.updatedAtMs),
        matchedKeyword: match.matchedKeyword || s.brand,
      });
    }

    for (const sr of salesRecords) {
      if (sr.dateKey < startDate || sr.dateKey > endDate) continue;
      const gp = globalMap.get(sr.barcode);
      const match = matchesApprovedKeywords(
        {
          name: sr.productName,
          productName: sr.productName,
          companyName: sr.companyName,
          brand: sr.brand,
          variantLabel: sr.variantLabel ?? gp?.variantLabel,
          attributes: sr.attributes ?? gp?.attributes,
        },
        scopeProfile,
      );
      if (!match.matched) continue;
      if (
        filterSets.approvedKeywordFilter &&
        stripDiacritics(match.matchedKeyword || '').toLowerCase() !==
          stripDiacritics(filterSets.approvedKeywordFilter).toLowerCase()
      ) {
        continue;
      }

      const cityCanonical = (sr.district || sr.city || '').trim();
      if (
        filterSets.statesLower.size > 0 &&
        !filterSets.statesLower.has(sr.state.trim().toLowerCase())
      ) {
        continue;
      }
      if (
        filterSets.citiesLower.size > 0 &&
        !filterSets.citiesLower.has(sr.city.trim().toLowerCase()) &&
        !filterSets.citiesLower.has(cityCanonical.toLowerCase())
      ) {
        continue;
      }
      if (filterSets.pincodesSet.size > 0 && !filterSets.pincodesSet.has(sr.pincode.trim())) {
        continue;
      }
      if (filterSets.brandLower && sr.brand.trim().toLowerCase() !== filterSets.brandLower) {
        continue;
      }
      if (filterSets.categoryLower && sr.category.trim().toLowerCase() !== filterSets.categoryLower) {
        continue;
      }

      const key = `${sr.retailerUid}__${sr.barcode}`;
      let acc = obsMap.get(key);
      const saleMs = safeTimestampToMillis(sr.dateKey);
      if (!acc) {
        acc = {
          retailerUid: sr.retailerUid,
          shopName: sr.shopName || 'Retail Store',
          shopCategory: sr.shopCategory || '',
          state: sr.state,
          city: cityCanonical || sr.city,
          area: sr.locality || '',
          pincode: sr.pincode,
          barcode: sr.barcode,
          productName: gp?.name || sr.productName,
          brand: gp?.brand || sr.brand,
          companyName: gp?.companyName || sr.companyName,
          category: gp?.category || sr.category,
          unit: gp?.unit || sr.unit,
          mrp: Number(gp?.mrp ?? sr.mrp ?? 0) || 0,
          listedSellingPrice: null,
          stockQty: null,
          unitsSold: 0,
          revenue: 0,
          fallbackAvgBilledSum: 0,
          fallbackAvgBilledCount: 0,
          minBilledPrice: null,
          maxBilledPrice: null,
          lastUpdatedMs: saleMs,
          matchedKeyword: match.matchedKeyword || sr.brand,
        };
        obsMap.set(key, acc);
      }

      acc.unitsSold += Math.max(0, sr.unitsSold);
      acc.revenue += Math.max(0, sr.revenue);
      const dayAvg =
        sr.unitsSold > 0 ? round2(sr.revenue / sr.unitsSold) : round2(sr.avgSellingPrice || 0);
      if (dayAvg > 0) {
        acc.fallbackAvgBilledSum += dayAvg;
        acc.fallbackAvgBilledCount += 1;
      }
      const lo =
        sr.minSellingPrice && sr.minSellingPrice > 0 ? sr.minSellingPrice : dayAvg;
      const hi =
        sr.maxSellingPrice && sr.maxSellingPrice > 0 ? sr.maxSellingPrice : dayAvg;
      if (lo > 0) {
        acc.minBilledPrice = acc.minBilledPrice === null ? lo : Math.min(acc.minBilledPrice, lo);
      }
      if (hi > 0) {
        acc.maxBilledPrice = acc.maxBilledPrice === null ? hi : Math.max(acc.maxBilledPrice, hi);
      }
      if (saleMs > acc.lastUpdatedMs) acc.lastUpdatedMs = saleMs;
      if (!acc.area && sr.locality) acc.area = sr.locality;
      if (!acc.city && cityCanonical) acc.city = cityCanonical;
    }

    const observations: PricingObservationInput[] = Array.from(obsMap.values()).map((acc) => ({
      retailerUid: acc.retailerUid,
      shopName: acc.shopName,
      shopCategory: acc.shopCategory,
      state: acc.state,
      city: acc.city,
      area: acc.area,
      pincode: acc.pincode,
      barcode: acc.barcode,
      productName: acc.productName,
      brand: acc.brand,
      companyName: acc.companyName,
      category: acc.category,
      unit: acc.unit,
      mrp: acc.mrp,
      listedSellingPrice: acc.listedSellingPrice,
      stockQty: acc.stockQty,
      unitsSold: round2(acc.unitsSold),
      revenue: round2(acc.revenue),
      avgBilledPrice:
        acc.unitsSold > 0
          ? round2(acc.revenue / acc.unitsSold)
          : acc.fallbackAvgBilledCount > 0
            ? round2(acc.fallbackAvgBilledSum / acc.fallbackAvgBilledCount)
            : null,
      minBilledPrice: acc.minBilledPrice,
      maxBilledPrice: acc.maxBilledPrice,
      lastUpdatedMs: acc.lastUpdatedMs,
      matchedKeyword: acc.matchedKeyword,
    }));

    const response = sanitizeResponseTimestamps(computePricingCompliance(observations, statusFilter));
    manufacturerQueryCache.set(cacheKey, response);
    return response;
  } catch (err) {
    if (err instanceof ManufacturerServiceError) throw err;
    if (isPermissionDeniedError(err)) {
      throw new ManufacturerServiceError(
        403,
        'Server lacks Firestore read permission for retailer pricing intelligence.',
      );
    }
    throw new ManufacturerServiceError(
      500,
      err instanceof Error ? err.message : 'Pricing compliance query failed.',
    );
  }
}

// ---------------------------------------------------------------------------
// Unified Multi-Sheet Excel Export Bundle
// ---------------------------------------------------------------------------

export async function queryManufacturerExportBundle(
  manufacturer: AuthenticatedManufacturer,
  rawBody: Record<string, unknown> = {},
): Promise<{
  generatedAt: string;
  companyName: string;
  approvedKeywords: string[];
  intelligence: MarketIntelligenceResponse;
  pricing: PricingComplianceResponse;
  stock: StockIntelligenceResponse;
  catalog: ManufacturerCatalogResponse;
  peerInsights: PeerInsightsResponse;
}> {
  const forceRefresh = Boolean(rawBody.forceRefresh);
  const [intelligence, pricing, stock, catalog, peerInsights] = await Promise.all([
    queryManufacturerIntelligence(manufacturer, rawBody),
    queryManufacturerPricingIntelligence(manufacturer, rawBody),
    queryManufacturerStockIntelligence(manufacturer, rawBody),
    listManufacturerCatalog(manufacturer, forceRefresh),
    queryPeerCompanyInsights(manufacturer, rawBody),
  ]);

  const leaks = findForbiddenPeerFields(peerInsights);
  if (leaks.length > 0) {
    throw new ManufacturerServiceError(
      500,
      'Privacy firewall blocked unexpected fields in export bundle peer section.',
    );
  }

  return sanitizeResponseTimestamps({
    generatedAt: safeTimestampToIso(Date.now()) || new Date().toISOString(),
    companyName:
      manufacturer.assignedCompanyName || manufacturer.assignedBrands?.[0] || 'Manufacturer',
    approvedKeywords: getEffectiveApprovedKeywords(toScopeProfile(manufacturer)),
    intelligence,
    pricing,
    stock,
    catalog,
    peerInsights,
  });
}


