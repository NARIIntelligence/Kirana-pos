import type { GlobalProduct } from '../types/models.ts';
import { formatINR, round2 } from './format.ts';
import { sanitizeProductAttributes } from './productSanitizer.ts';

export type CatalogDiffStatus = 'new' | 'changed' | 'unchanged';

export interface CatalogFieldChange {
  field: string;
  label: string;
  oldValue: string;
  newValue: string;
}

export interface CatalogDiffResult {
  status: CatalogDiffStatus;
  existingProduct: GlobalProduct | null;
  changes: CatalogFieldChange[];
}

export interface CatalogDiffCandidate {
  barcode?: string | null;
  sourceProductId?: string | null;
  sourceVariantId?: string | null;
  name?: string;
  brand?: string;
  companyName?: string;
  category?: string;
  subCategory?: string;
  unit?: string;
  variantLabel?: string;
  mrp?: number;
  basePrice?: number;
  shelfLife?: string;
  imageUrl?: string;
  images?: string[];
  description?: string;
  highlights?: string[];
  attributes?: Record<string, string>;
  /**
   * Set to `true` for full enriched payloads (Step 2).
   * When `false` (lightweight Step 1 search rows), description/highlights/attributes/shelfLife
   * are ignored so missing detail fields never trigger false changes.
   */
  isEnriched?: boolean;
}

export interface CatalogLookupIndex {
  byBarcode: Map<string, GlobalProduct>;
  bySourceKey: Map<string, GlobalProduct>;
  bySourceProductId: Map<string, GlobalProduct>;
  bySoftKey: Map<string, GlobalProduct>;
}

export function normalizeWeightUnit(raw?: string | null): string {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!s) return '';

  // Normalize common Indian retail unit aliases without altering numbers:
  // "200 g" == "200g" == "200 gm" == "200 grams"
  // "1 l" == "1 ltr" == "1 litre" == "1 liter" == "1l"
  const compact = s.replace(/\s+/g, '');
  const m = /^(\d+(?:\.\d+)?)(gms?|grams?|g|kgs?|kilograms?|ml|ltrs?|litres?|liters?|l|pcs?|pieces?|units?|tabs?|caps?|pack|packs|pouches?|pouch|bottles?|bottle|sachets?|sachet|boxes?|box|cans?|can|jars?|jar)(.*)$/.exec(
    compact,
  );
  if (m) {
    const qty = String(Number(m[1]));
    const rawUnit = m[2];
    const rest = m[3] ? ` ${m[3].trim()}` : '';
    let canonical = rawUnit;
    if (/^(gms?|grams?|g)$/.test(rawUnit)) canonical = 'g';
    else if (/^(kgs?|kilograms?)$/.test(rawUnit)) canonical = 'kg';
    else if (/^(ltrs?|litres?|liters?|l)$/.test(rawUnit)) canonical = 'l';
    else if (/^(pcs?|pieces?)$/.test(rawUnit)) canonical = 'pcs';
    else if (/^units?$/.test(rawUnit)) canonical = 'unit';
    else if (/^packs?$/.test(rawUnit)) canonical = 'pack';
    else if (/^pouches?$/.test(rawUnit)) canonical = 'pouch';
    else if (/^bottles?$/.test(rawUnit)) canonical = 'bottle';
    else if (/^sachets?$/.test(rawUnit)) canonical = 'sachet';
    else if (/^boxes?$/.test(rawUnit)) canonical = 'box';
    else if (/^cans?$/.test(rawUnit)) canonical = 'can';
    else if (/^jars?$/.test(rawUnit)) canonical = 'jar';
    return `${qty}${canonical}${rest}`;
  }

  return s.replace(/\s+/g, ' ');
}

export function normalizeCompareText(raw?: string | null): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function buildSoftKey(brand?: string, name?: string, unit?: string): string {
  const b = normalizeCompareText(brand);
  const n = normalizeCompareText(name);
  const u = normalizeWeightUnit(unit);
  if (!n) return '';
  return `${b}|${n}|${u}`;
}

export function buildCatalogLookupIndex(products: GlobalProduct[]): CatalogLookupIndex {
  const byBarcode = new Map<string, GlobalProduct>();
  const bySourceKey = new Map<string, GlobalProduct>();
  const bySourceProductId = new Map<string, GlobalProduct>();
  const bySoftKey = new Map<string, GlobalProduct>();

  for (const p of products) {
    if (p.barcode) {
      byBarcode.set(p.barcode.trim(), p);
    }
    const pid = p.sourceProductId?.trim() || '';
    const vid = p.sourceVariantId?.trim() || '';
    if (pid) {
      if (vid) bySourceKey.set(`${pid}:${vid}`, p);
      if (!bySourceProductId.has(pid)) bySourceProductId.set(pid, p);
    }
    const soft = buildSoftKey(p.brand, p.name, p.unit);
    if (soft && !bySoftKey.has(soft)) {
      bySoftKey.set(soft, p);
    }
  }

  return { byBarcode, bySourceKey, bySourceProductId, bySoftKey };
}

export function findMatchingGlobalProduct(
  index: CatalogLookupIndex,
  incoming: CatalogDiffCandidate,
): GlobalProduct | null {
  // 1. Exact barcode match (primary)
  const barcode = String(incoming.barcode ?? '').trim();
  if (barcode && index.byBarcode.has(barcode)) {
    return index.byBarcode.get(barcode) ?? null;
  }

  // 2. Exact sourceProductId (+ sourceVariantId when present) match
  const pid = String(incoming.sourceProductId ?? '').trim();
  const vid = String(incoming.sourceVariantId ?? '').trim();
  if (pid) {
    if (vid && index.bySourceKey.has(`${pid}:${vid}`)) {
      return index.bySourceKey.get(`${pid}:${vid}`) ?? null;
    }
    if (index.bySourceProductId.has(pid)) {
      return index.bySourceProductId.get(pid) ?? null;
    }
  }

  // 3. Soft fallback match on normalized brand + name + unit
  const soft = buildSoftKey(incoming.brand, incoming.name, incoming.unit);
  if (soft && index.bySoftKey.has(soft)) {
    return index.bySoftKey.get(soft) ?? null;
  }

  return null;
}

function formatAttributesSnapshot(attrs?: Record<string, string>): string {
  const cleaned = sanitizeProductAttributes(attrs);
  const keys = Object.keys(cleaned).sort();
  if (keys.length === 0) return '';
  return keys.map((k) => `${k}: ${cleaned[k]}`).join(' | ');
}

/**
 * Pure deterministic diff engine comparing an incoming product (search row or enriched item)
 * against the existing live `global_products` catalog.
 */
export function diffGlobalProduct(
  existing: GlobalProduct | null,
  incoming: CatalogDiffCandidate,
): CatalogDiffResult {
  if (!existing) {
    return { status: 'new', existingProduct: null, changes: [] };
  }

  const changes: CatalogFieldChange[] = [];
  const isEnriched = Boolean(incoming.isEnriched);

  // 1. MRP
  if (incoming.mrp !== undefined && Number.isFinite(Number(incoming.mrp))) {
    const oldMrp = round2(Math.max(0, Number(existing.mrp) || 0));
    const newMrp = round2(Math.max(0, Number(incoming.mrp) || 0));
    if (oldMrp !== newMrp) {
      changes.push({
        field: 'mrp',
        label: 'MRP',
        oldValue: formatINR(oldMrp),
        newValue: formatINR(newMrp),
      });
    }
  }

  // 2. Base Price
  if (incoming.basePrice !== undefined && Number.isFinite(Number(incoming.basePrice))) {
    const oldBase = round2(Math.max(0, Number(existing.basePrice) || 0));
    const newBase = round2(Math.max(0, Number(incoming.basePrice) || 0));
    if (oldBase !== newBase) {
      changes.push({
        field: 'basePrice',
        label: 'Base Price',
        oldValue: formatINR(oldBase),
        newValue: formatINR(newBase),
      });
    }
  }

  // 3. Unit / Weight (normalized so "200 g" == "200g" == "200 gm")
  const incomingUnit = String(incoming.unit ?? '').trim();
  if (incomingUnit) {
    const oldUnitNorm = normalizeWeightUnit(existing.unit);
    const newUnitNorm = normalizeWeightUnit(incomingUnit);
    if (oldUnitNorm !== newUnitNorm) {
      changes.push({
        field: 'unit',
        label: 'Weight',
        oldValue: existing.unit || '—',
        newValue: incomingUnit,
      });
    }
  }

  // 4. Variant Label (only when enriched or explicitly provided and existing already has one)
  if (isEnriched && incoming.variantLabel) {
    const oldLabel = normalizeWeightUnit(existing.variantLabel);
    const newLabel = normalizeWeightUnit(incoming.variantLabel);
    if (oldLabel && oldLabel !== newLabel && newLabel !== normalizeWeightUnit(existing.unit)) {
      changes.push({
        field: 'variantLabel',
        label: 'Variant',
        oldValue: existing.variantLabel || '—',
        newValue: incoming.variantLabel,
      });
    }
  }

  // 5. Name / Title
  const incomingName = String(incoming.name ?? '').trim();
  if (incomingName && normalizeCompareText(existing.name) !== normalizeCompareText(incomingName)) {
    changes.push({
      field: 'name',
      label: 'Name',
      oldValue: existing.name || '—',
      newValue: incomingName,
    });
  }

  // 6. Brand (when incoming is non-empty)
  const incomingBrand = String(incoming.brand ?? '').trim();
  if (
    incomingBrand &&
    normalizeCompareText(existing.brand) !== normalizeCompareText(incomingBrand)
  ) {
    changes.push({
      field: 'brand',
      label: 'Brand',
      oldValue: existing.brand || '—',
      newValue: incomingBrand,
    });
  }

  // 6b. Company Name (when incoming is non-empty)
  const incomingCompany = String(incoming.companyName ?? '').trim();
  if (
    incomingCompany &&
    normalizeCompareText(existing.companyName) !== normalizeCompareText(incomingCompany)
  ) {
    changes.push({
      field: 'companyName',
      label: 'Company',
      oldValue: existing.companyName || '—',
      newValue: incomingCompany,
    });
  }

  // 7. Category & Sub-Category (only when non-empty on incoming)
  const incomingCategory = String(incoming.category ?? '').trim();
  if (
    incomingCategory &&
    normalizeCompareText(existing.category) !== normalizeCompareText(incomingCategory)
  ) {
    changes.push({
      field: 'category',
      label: 'Category',
      oldValue: existing.category || '—',
      newValue: incomingCategory,
    });
  }

  const incomingSubCategory = String(incoming.subCategory ?? '').trim();
  if (
    incomingSubCategory &&
    normalizeCompareText(existing.subCategory) !== normalizeCompareText(incomingSubCategory)
  ) {
    changes.push({
      field: 'subCategory',
      label: 'Sub-Category',
      oldValue: existing.subCategory || '—',
      newValue: incomingSubCategory,
    });
  }

  // 8. Image URL (only if incoming provides a non-empty changed URL)
  const incomingImageUrl = String(incoming.imageUrl ?? '').trim();
  if (incomingImageUrl && incomingImageUrl !== String(existing.imageUrl ?? '').trim()) {
    changes.push({
      field: 'imageUrl',
      label: 'Image',
      oldValue: existing.imageUrl ? 'Updated photo' : 'None',
      newValue: 'New photo',
    });
  }

  // Full detail fields are ONLY compared after Step 2 enrichment
  if (isEnriched) {
    const incomingShelf = String(incoming.shelfLife ?? '').trim();
    if (
      incomingShelf &&
      normalizeCompareText(existing.shelfLife) !== normalizeCompareText(incomingShelf)
    ) {
      changes.push({
        field: 'shelfLife',
        label: 'Shelf Life',
        oldValue: existing.shelfLife || '—',
        newValue: incomingShelf,
      });
    }

    if (Array.isArray(incoming.images) && incoming.images.length > 0) {
      const oldImgs = (existing.images ?? []).filter(Boolean).join('|');
      const newImgs = incoming.images.filter(Boolean).join('|');
      if (oldImgs !== newImgs && !changes.some((c) => c.field === 'imageUrl')) {
        changes.push({
          field: 'images',
          label: 'Gallery',
          oldValue: `${existing.images?.length ?? 0} photos`,
          newValue: `${incoming.images.length} photos`,
        });
      }
    }

    const incomingDesc = String(incoming.description ?? '').trim();
    if (
      incomingDesc &&
      normalizeCompareText(existing.description) !== normalizeCompareText(incomingDesc)
    ) {
      changes.push({
        field: 'description',
        label: 'Description',
        oldValue: existing.description ? 'Previous copy' : 'Empty',
        newValue: 'Updated copy',
      });
    }

    if (Array.isArray(incoming.highlights) && incoming.highlights.length > 0) {
      const oldH = (existing.highlights ?? []).map(normalizeCompareText).join('|');
      const newH = incoming.highlights.map(normalizeCompareText).join('|');
      if (oldH !== newH) {
        changes.push({
          field: 'highlights',
          label: 'Highlights',
          oldValue: `${existing.highlights?.length ?? 0} items`,
          newValue: `${incoming.highlights.length} items`,
        });
      }
    }

    if (incoming.attributes && Object.keys(sanitizeProductAttributes(incoming.attributes)).length > 0) {
      const oldAttrs = formatAttributesSnapshot(existing.attributes);
      const newAttrs = formatAttributesSnapshot(incoming.attributes);
      if (oldAttrs !== newAttrs) {
        const countOld = Object.keys(sanitizeProductAttributes(existing.attributes)).length;
        const countNew = Object.keys(sanitizeProductAttributes(incoming.attributes)).length;
        changes.push({
          field: 'attributes',
          label: 'Specs',
          oldValue: `${countOld} fields`,
          newValue: `${countNew} fields`,
        });
      }
    }
  }

  return {
    status: changes.length > 0 ? 'changed' : 'unchanged',
    existingProduct: existing,
    changes,
  };
}
