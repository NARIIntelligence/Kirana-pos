import {
  FIELD_LIMITS,
  type CatalogApprovalContributor,
  type ProposedGlobalProduct,
} from '../types/models';

export const MIN_CONSENSUS_RETAILERS = 2;

const SYNTHETIC_BARCODE_PREFIXES = ['ADHOC_', 'LOOSE_'];

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function clamp(raw: unknown, max: number): string {
  return String(raw ?? '').trim().slice(0, max);
}

/**
 * Checks whether a barcode is eligible for multi-retailer consensus aggregation.
 * Rejects blank, malformed, or synthetic POS loose/ad-hoc barcodes (`ADHOC_*`, `LOOSE_*`).
 */
export function isEligibleConsensusBarcode(rawBarcode: string): boolean {
  const clean = String(rawBarcode ?? '').trim();
  if (!clean) return false;
  if (clean.length < 3 || clean.length > FIELD_LIMITS.BARCODE_MAX) return false;
  if (!FIELD_LIMITS.BARCODE_REGEX.test(clean)) return false;
  const upper = clean.toUpperCase();
  for (const prefix of SYNTHETIC_BARCODE_PREFIXES) {
    if (upper.startsWith(prefix)) return false;
  }
  return true;
}

export function normalizeConsensusContributor(
  retailerUid: string,
  shopName: string,
  raw: {
    name?: unknown;
    brand?: unknown;
    category?: unknown;
    mrp?: unknown;
    unit?: unknown;
    mfgDate?: unknown;
    expiryDate?: unknown;
  },
  updatedAtMs = Date.now(),
): CatalogApprovalContributor {
  return {
    retailerUid: String(retailerUid).trim(),
    shopName: clamp(shopName || 'Retail Store', FIELD_LIMITS.SHOP_NAME_MAX) || 'Retail Store',
    name: clamp(raw.name, FIELD_LIMITS.NAME_MAX),
    brand: clamp(raw.brand, FIELD_LIMITS.BRAND_MAX),
    category: clamp(raw.category, FIELD_LIMITS.CATEGORY_MAX),
    mrp: round2(Math.max(0, Number(raw.mrp) || 0)),
    unit: clamp(raw.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
    mfgDate: clamp(raw.mfgDate, FIELD_LIMITS.DATE_MAX),
    expiryDate: clamp(raw.expiryDate, FIELD_LIMITS.DATE_MAX),
    updatedAtMs: Number.isFinite(updatedAtMs) ? updatedAtMs : Date.now(),
  };
}

/**
 * Picks the most frequent non-empty string value (case-insensitive grouping),
 * breaking ties by the most recent submission timestamp.
 */
function pickConsensusText(
  contributors: CatalogApprovalContributor[],
  getter: (c: CatalogApprovalContributor) => string,
  fallback = '',
): string {
  const counts = new Map<
    string,
    { count: number; latestMs: number; latestDisplay: string }
  >();

  for (const c of contributors) {
    const val = getter(c).trim();
    if (!val) continue;
    const key = val.toLowerCase();
    const prev = counts.get(key);
    if (!prev) {
      counts.set(key, { count: 1, latestMs: c.updatedAtMs, latestDisplay: val });
    } else {
      prev.count += 1;
      if (c.updatedAtMs >= prev.latestMs) {
        prev.latestMs = c.updatedAtMs;
        prev.latestDisplay = val;
      }
    }
  }

  let best: { count: number; latestMs: number; latestDisplay: string } | null = null;
  for (const entry of counts.values()) {
    if (
      !best ||
      entry.count > best.count ||
      (entry.count === best.count && entry.latestMs > best.latestMs)
    ) {
      best = entry;
    }
  }

  return best ? best.latestDisplay : fallback;
}

/**
 * Computes the median positive MRP across contributors (falling back to 0 if all are 0).
 */
function pickMedianMrp(contributors: CatalogApprovalContributor[]): number {
  const positive = contributors
    .map((c) => round2(Math.max(0, Number(c.mrp) || 0)))
    .filter((v) => v > 0)
    .sort((a, b) => a - b);

  if (positive.length === 0) return 0;
  const mid = Math.floor(positive.length / 2);
  if (positive.length % 2 === 1) {
    return round2(positive[mid]);
  }
  return round2((positive[mid - 1] + positive[mid]) / 2);
}

/**
 * Computes a consensus ProposedGlobalProduct from 2+ distinct retailers' custom SKU submissions.
 */
export function computeConsensusProduct(
  barcode: string,
  contributors: CatalogApprovalContributor[],
): ProposedGlobalProduct | null {
  if (!isEligibleConsensusBarcode(barcode)) return null;
  if (contributors.length === 0) return null;

  const name = pickConsensusText(contributors, (c) => c.name, '');
  if (!name) return null;

  const brand = pickConsensusText(contributors, (c) => c.brand, '');
  const category = pickConsensusText(contributors, (c) => c.category, '');
  const unit = pickConsensusText(contributors, (c) => c.unit, 'pcs') || 'pcs';
  const mfgDate = pickConsensusText(contributors, (c) => c.mfgDate, '');
  const expiryDate = pickConsensusText(contributors, (c) => c.expiryDate, '');
  const mrp = pickMedianMrp(contributors);

  return {
    barcode: barcode.trim(),
    name,
    brand,
    category,
    mrp,
    basePrice: mrp,
    mfgDate,
    expiryDate,
    unit,
    source: 'manual',
  };
}

/**
 * Determines whether a retailer consensus map should enqueue or update a pending Super Admin proposal.
 * Requires >= 2 distinct retailers AND either:
 *   - a pending proposal already exists (refresh it with the latest consensus), OR
 *   - it has never been approved before, OR
 *   - a contributor submitted newer values after `lastApprovedAtMs`.
 */
export function shouldEnqueueConsensusProposal(params: {
  distinctRetailerCount: number;
  latestSubmissionMs: number;
  hasPendingProposal: boolean;
  lastApprovedAtMs?: number;
  minDistinctRetailers?: number;
}): boolean {
  const threshold = params.minDistinctRetailers ?? MIN_CONSENSUS_RETAILERS;
  if (params.distinctRetailerCount < threshold) return false;
  if (params.hasPendingProposal) return true;
  const lastApproved = Number(params.lastApprovedAtMs ?? 0) || 0;
  if (lastApproved <= 0) return true;
  return params.latestSubmissionMs > lastApproved;
}

export interface CatalogFieldDiff {
  field: string;
  label: string;
  currentValue: string;
  proposedValue: string;
  changed: boolean;
}

const DIFF_FIELDS: Array<{
  field: keyof ProposedGlobalProduct;
  label: string;
  isCurrency?: boolean;
}> = [
  { field: 'name', label: 'Product Name' },
  { field: 'brand', label: 'Brand' },
  { field: 'companyName', label: 'Company' },
  { field: 'category', label: 'Category' },
  { field: 'subCategory', label: 'Sub-Category' },
  { field: 'mrp', label: 'MRP (₹)', isCurrency: true },
  { field: 'basePrice', label: 'Base Price (₹)', isCurrency: true },
  { field: 'unit', label: 'Unit / Pack' },
  { field: 'variantLabel', label: 'Variant' },
  { field: 'shelfLife', label: 'Shelf Life' },
  { field: 'mfgDate', label: 'Mfg Date' },
  { field: 'expiryDate', label: 'Expiry Date' },
  { field: 'description', label: 'Description' },
];

function formatDiffVal(val: unknown, isCurrency?: boolean): string {
  if (val === undefined || val === null || val === '') return '—';
  if (isCurrency) {
    const num = Number(val);
    return Number.isFinite(num) ? `₹${round2(num).toFixed(2)}` : '—';
  }
  return String(val).trim() || '—';
}

export function computeCatalogFieldDiffs(
  currentGlobal: Partial<ProposedGlobalProduct> | null | undefined,
  proposedProduct: ProposedGlobalProduct,
): CatalogFieldDiff[] {
  const diffs: CatalogFieldDiff[] = [];
  const isNew = !currentGlobal;

  for (const def of DIFF_FIELDS) {
    const currRaw = currentGlobal ? currentGlobal[def.field] : undefined;
    const propRaw = proposedProduct[def.field];
    const currentValue = formatDiffVal(currRaw, def.isCurrency);
    const proposedValue = formatDiffVal(propRaw, def.isCurrency);

    // Skip optional fields that are blank on both sides
    if (currentValue === '—' && proposedValue === '—') continue;

    const changed = isNew ? proposedValue !== '—' : currentValue !== proposedValue;
    diffs.push({
      field: String(def.field),
      label: def.label,
      currentValue,
      proposedValue,
      changed,
    });
  }

  return diffs;
}
