import * as XLSX from 'xlsx';
import {
  type BarcodeStatus,
  FIELD_LIMITS,
  type GlobalProduct,
} from '../types/models.ts';
import { clampText, parseSafeNumber, round2 } from './format.ts';
import {
  type GlobalProductInput,
  isValidBarcode,
  sanitizeBarcode,
} from './inventory.ts';

export type ExcelReviewRowStatus = 'new' | 'update' | 'invalid';

export type MappedColumnField =
  | 'barcode'
  | 'name'
  | 'mrp'
  | 'companyName'
  | 'brand'
  | 'category'
  | 'subCategory'
  | 'unit'
  | 'basePrice'
  | 'shelfLife';

export interface DetectedColumnMapping {
  field: MappedColumnField;
  label: string;
  header: string;
}

export interface GlobalExcelReviewRow {
  rowId: string;
  excelRowNumber: number;
  barcode: string;
  rawBarcode: string;
  name: string;
  companyName: string;
  brand: string;
  category: string;
  subCategory: string;
  unit: string;
  mrp: number;
  basePrice: number | null;
  shelfLife: string;
  rowStatus: ExcelReviewRowStatus;
  invalidReasons: string[];
  selected: boolean;
  isDuplicateInFile: boolean;
  duplicateCountInFile: number;
  existingName?: string;
  existingMrp?: number;
  existingCompanyName?: string;
  existingUnit?: string;
}

export interface GlobalExcelReviewParseResult {
  sheetNames: string[];
  activeSheetName: string;
  headers: string[];
  detectedColumns: DetectedColumnMapping[];
  missingRequiredColumns: ('barcode' | 'name' | 'mrp')[];
  rows: GlobalExcelReviewRow[];
  duplicateBarcodes: string[];
}

function normalizeHeaderKey(header: string): string {
  return String(header ?? '')
    .toLowerCase()
    .replace(/[₹$€£]/g, '')
    .replace(/[()[\]{}]/g, ' ')
    .replace(/[_/.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactHeaderKey(header: string): string {
  return normalizeHeaderKey(header).replace(/[^a-z0-9]/g, '');
}

/**
 * Expands positive scientific notation strings (e.g. "8.906055440087E+12")
 * into exact digit strings without floating-point rounding drift.
 */
function expandScientificIntegerString(input: string): string | null {
  const match = input.match(/^(\d+)(?:\.(\d+))?[eE]\+?(\d+)$/);
  if (!match) return null;
  const intPart = match[1];
  const fracPart = match[2] ?? '';
  const exp = Number.parseInt(match[3], 10);
  if (!Number.isFinite(exp) || exp < 0 || exp > 40) return null;

  const digits = intPart + fracPart;
  const shift = exp - fracPart.length;
  if (shift >= 0) {
    return digits + '0'.repeat(shift);
  }
  const splitAt = digits.length + shift;
  if (splitAt <= 0) return null;
  const whole = digits.slice(0, splitAt);
  const remainder = digits.slice(splitAt);
  if (/^0*$/.test(remainder)) {
    return whole;
  }
  return null;
}

/**
 * Safely converts an Excel/CSV cell value into a clean barcode string so 13-digit
 * numeric EANs like 8906055440087 never become "8.906E+12" or "8906055440087.0".
 */
export function normalizeRawExcelBarcodeCell(rawCell: unknown): string {
  if (rawCell === null || rawCell === undefined) return '';

  if (typeof rawCell === 'number') {
    if (!Number.isFinite(rawCell)) return '';
    if (Number.isInteger(rawCell)) {
      return rawCell.toFixed(0);
    }
    const rounded = Math.round(rawCell);
    if (Math.abs(rawCell - rounded) < 1e-6) {
      return rounded.toFixed(0);
    }
    return String(rawCell).trim();
  }

  let text = String(rawCell).trim();
  if (!text) return '';

  // Remove Excel leading apostrophe used to force text formatting
  if (text.startsWith("'")) {
    text = text.slice(1).trim();
  }

  // Strip trailing .0 / .00 on integer strings (e.g. "8906055440087.0")
  if (/^\d+\.0+$/.test(text)) {
    return text.replace(/\.0+$/, '');
  }

  // Expand scientific notation strings (e.g. "8.906055440087E+12")
  const expanded = expandScientificIntegerString(text);
  if (expanded) {
    return expanded;
  }

  // Collapse internal spaces ONLY if the value is purely spaced digits (e.g. "890 6055 440087")
  if (/^\d+(?:\s+\d+)+$/.test(text)) {
    return text.replace(/\s+/g, '');
  }

  return text;
}

/**
 * Parses currency-formatted MRP/price cells like "₹1,250.50", "₹ 99", or numbers.
 * Returns NaN when empty or non-numeric so invalid rows are flagged reliably.
 */
export function parseExcelPriceCell(rawCell: unknown): number {
  if (rawCell === null || rawCell === undefined) return Number.NaN;
  if (typeof rawCell === 'number') {
    return Number.isFinite(rawCell) ? round2(rawCell) : Number.NaN;
  }
  const cleaned = String(rawCell)
    .replace(/[₹$€£,\s]/g, '')
    .replace(/^(?:rs\.?|inr)/i, '')
    .trim();
  if (!cleaned) return Number.NaN;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? round2(parsed) : Number.NaN;
}

const UNIT_TOKEN_PATTERN =
  'kg|kgs|g|gm|gms|grams?|mg|ml|ltr|ltrs|litres?|liters?|l|pcs?|pieces?|packs?|pouch(?:es)?|tabs?|tablets?|caps?|capsules?|sachets?|units?|bottles?|cans?|bars?|rolls?|sheets?|wipes?|pairs?|dozen';

const PAREN_UNIT_REGEX = new RegExp(
  `\\(\\s*(\\d+(?:\\.\\d+)?(?:\\s*[x×]\\s*\\d+(?:\\.\\d+)?)?)\\s*(${UNIT_TOKEN_PATTERN})\\s*\\)`,
  'i',
);

const INLINE_UNIT_REGEX = new RegExp(
  `(?:^|[\\s,\\-/])(\\d+(?:\\.\\d+)?(?:\\s*[x×]\\s*\\d+(?:\\.\\d+)?)?)\\s*(${UNIT_TOKEN_PATTERN})(?=$|[\\s,\\-/.)])`,
  'i',
);

function normalizeUnitSuffix(rawUnit: string): string {
  const lower = rawUnit.toLowerCase();
  if (lower === 'g' || lower === 'gm' || lower === 'gms' || lower === 'gram' || lower === 'grams') {
    return 'g';
  }
  if (lower === 'kg' || lower === 'kgs') return 'kg';
  if (lower === 'mg') return 'mg';
  if (lower === 'ml') return 'ml';
  if (
    lower === 'l' ||
    lower === 'ltr' ||
    lower === 'ltrs' ||
    lower === 'litre' ||
    lower === 'litres' ||
    lower === 'liter' ||
    lower === 'liters'
  ) {
    return 'L';
  }
  if (lower === 'pc' || lower === 'pcs' || lower === 'piece' || lower === 'pieces') {
    return 'pcs';
  }
  return lower;
}

/**
 * Extracts pack size / unit from product title (e.g. "(500 g)" -> "500 g", "(1 kg)" -> "1 kg").
 * Returns empty string if no pack size pattern is present.
 */
export function extractUnitFromProductName(name: string): string {
  const text = String(name ?? '').trim();
  if (!text) return '';

  const parenMatch = text.match(PAREN_UNIT_REGEX);
  const match = parenMatch ?? text.match(INLINE_UNIT_REGEX);
  if (!match) return '';

  const qty = match[1].replace(/\s*([x×])\s*/gi, 'x').trim();
  const unit = normalizeUnitSuffix(match[2]);
  return clampText(`${qty} ${unit}`, FIELD_LIMITS.UNIT_MAX);
}

interface ColumnAliasSpec {
  field: MappedColumnField;
  label: string;
  normalizedAliases: string[];
  compactAliases: string[];
}

const COLUMN_SPECS: ColumnAliasSpec[] = [
  {
    field: 'barcode',
    label: 'Barcode',
    normalizedAliases: [
      'barcode document id',
      'barcode',
      'ean',
      'ean 13',
      'gtin',
      'upc',
      'sku',
      'document id',
      'doc id',
      'product code',
      'item code',
    ],
    compactAliases: [
      'barcodedocumentid',
      'barcode',
      'ean',
      'ean13',
      'gtin',
      'upc',
      'sku',
      'documentid',
      'docid',
      'productcode',
      'itemcode',
    ],
  },
  {
    field: 'name',
    label: 'Name',
    normalizedAliases: [
      'product name',
      'name',
      'title',
      'item name',
      'product title',
      'sku name',
    ],
    compactAliases: ['productname', 'name', 'title', 'itemname', 'producttitle', 'skuname'],
  },
  {
    field: 'mrp',
    label: 'MRP',
    normalizedAliases: [
      'mrp',
      'mrp inr',
      'mrp rs',
      'max retail price',
      'maximum retail price',
      'price',
      'selling price',
      'base price',
    ],
    compactAliases: [
      'mrp',
      'mrpinr',
      'mrprs',
      'maxretailprice',
      'maximumretailprice',
      'price',
      'sellingprice',
      'baseprice',
    ],
  },
  {
    field: 'companyName',
    label: 'Company',
    normalizedAliases: [
      'company',
      'company name',
      'manufacturer',
      'manufacturer name',
      'manufactured by',
      'marketed by',
    ],
    compactAliases: [
      'company',
      'companyname',
      'manufacturer',
      'manufacturername',
      'manufacturedby',
      'marketedby',
    ],
  },
  {
    field: 'brand',
    label: 'Brand',
    normalizedAliases: ['brand', 'brand name'],
    compactAliases: ['brand', 'brandname'],
  },
  {
    field: 'category',
    label: 'Category',
    normalizedAliases: ['category', 'product category', 'cat', 'department'],
    compactAliases: ['category', 'productcategory', 'cat', 'department'],
  },
  {
    field: 'subCategory',
    label: 'Sub-Category',
    normalizedAliases: ['sub category', 'subcategory', 'sub cat', 'subcat'],
    compactAliases: ['subcategory', 'subcat'],
  },
  {
    field: 'unit',
    label: 'Unit',
    normalizedAliases: [
      'unit',
      'pack size',
      'packsize',
      'size',
      'net weight',
      'weight',
      'volume',
      'uom',
    ],
    compactAliases: ['unit', 'packsize', 'size', 'netweight', 'weight', 'volume', 'uom'],
  },
  {
    field: 'basePrice',
    label: 'Base Price',
    normalizedAliases: [
      'base price',
      'wholesale price',
      'cost price',
      'cost',
      'rate',
      'ptr',
      'landing price',
      'dealer price',
    ],
    compactAliases: [
      'baseprice',
      'wholesaleprice',
      'costprice',
      'cost',
      'rate',
      'ptr',
      'landingprice',
      'dealerprice',
    ],
  },
  {
    field: 'shelfLife',
    label: 'Shelf Life',
    normalizedAliases: ['shelf life', 'shelflife', 'best before'],
    compactAliases: ['shelflife', 'bestbefore'],
  },
];

function detectHeaderMapping(headers: string[]): {
  headerByField: Partial<Record<MappedColumnField, string>>;
  detectedColumns: DetectedColumnMapping[];
} {
  const headerMeta = headers.map((raw) => ({
    raw,
    norm: normalizeHeaderKey(raw),
    compact: compactHeaderKey(raw),
  }));

  const usedHeaders = new Set<string>();
  const headerByField: Partial<Record<MappedColumnField, string>> = {};
  const detectedColumns: DetectedColumnMapping[] = [];

  for (const spec of COLUMN_SPECS) {
    let matchedHeader: string | undefined;

    // Priority pass: try aliases in spec priority order so e.g. "MRP (₹)" beats "Base Price"
    for (let i = 0; i < spec.normalizedAliases.length; i++) {
      const normAlias = spec.normalizedAliases[i];
      const compactAlias = spec.compactAliases[i] ?? normAlias.replace(/[^a-z0-9]/g, '');
      const hit = headerMeta.find(
        (h) => !usedHeaders.has(h.raw) && (h.norm === normAlias || h.compact === compactAlias),
      );
      if (hit) {
        matchedHeader = hit.raw;
        break;
      }
    }

    if (matchedHeader) {
      usedHeaders.add(matchedHeader);
      headerByField[spec.field] = matchedHeader;
      detectedColumns.push({
        field: spec.field,
        label: spec.label,
        header: matchedHeader,
      });
    }
  }

  // If no explicit Company column exists, map Brand to Company as well (per Company/Brand rule)
  if (!headerByField.companyName && headerByField.brand) {
    headerByField.companyName = headerByField.brand;
  }

  return { headerByField, detectedColumns };
}

function validateRowFields(
  rawBarcode: string,
  barcode: string,
  name: string,
  mrp: number,
): string[] {
  const reasons: string[] = [];
  const trimmedRaw = rawBarcode.trim();

  if (!trimmedRaw) {
    reasons.push('Missing barcode');
  } else if (trimmedRaw.length > FIELD_LIMITS.BARCODE_MAX) {
    reasons.push(`Barcode exceeds ${FIELD_LIMITS.BARCODE_MAX} characters`);
  } else if (!FIELD_LIMITS.BARCODE_REGEX.test(trimmedRaw) || !barcode || !isValidBarcode(barcode)) {
    reasons.push('Invalid barcode characters (use letters, numbers, -, _)');
  }

  if (!name.trim()) {
    reasons.push('Missing product name');
  }

  if (!Number.isFinite(mrp) || mrp <= 0) {
    reasons.push('MRP must be greater than 0');
  }

  return reasons;
}

export function recomputeDuplicateFlags(rows: GlobalExcelReviewRow[]): {
  rows: GlobalExcelReviewRow[];
  duplicateBarcodes: string[];
} {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.barcode) {
      counts.set(row.barcode, (counts.get(row.barcode) ?? 0) + 1);
    }
  }

  const duplicateSet = new Set<string>();
  const updatedRows = rows.map((row) => {
    const count = row.barcode ? (counts.get(row.barcode) ?? 0) : 0;
    const isDup = count > 1;
    if (isDup) duplicateSet.add(row.barcode);
    if (row.isDuplicateInFile === isDup && row.duplicateCountInFile === count) {
      return row;
    }
    return {
      ...row,
      isDuplicateInFile: isDup,
      duplicateCountInFile: count,
    };
  });

  return {
    rows: updatedRows,
    duplicateBarcodes: Array.from(duplicateSet),
  };
}

/**
 * Re-validates a review row after an inline admin edit so status & selection stay accurate.
 */
export function revalidateReviewRow(
  row: GlobalExcelReviewRow,
  existingCatalog: Map<string, GlobalProduct>,
): GlobalExcelReviewRow {
  const cleanName = clampText(row.name, FIELD_LIMITS.NAME_MAX);
  const cleanMrp = Number.isFinite(row.mrp) ? round2(row.mrp) : 0;
  const invalidReasons = validateRowFields(row.rawBarcode, row.barcode, cleanName, cleanMrp);
  const existing = row.barcode ? existingCatalog.get(row.barcode) : undefined;

  if (invalidReasons.length > 0) {
    return {
      ...row,
      mrp: cleanMrp,
      rowStatus: 'invalid',
      invalidReasons,
      selected: false,
      existingName: existing?.name,
      existingMrp: existing?.mrp,
      existingCompanyName: existing?.companyName,
      existingUnit: existing?.unit,
    };
  }

  const nextStatus: ExcelReviewRowStatus = existing ? 'update' : 'new';
  const wasInvalid = row.rowStatus === 'invalid';

  return {
    ...row,
    mrp: cleanMrp,
    rowStatus: nextStatus,
    invalidReasons: [],
    selected: wasInvalid ? true : row.selected,
    existingName: existing?.name,
    existingMrp: existing?.mrp,
    existingCompanyName: existing?.companyName,
    existingUnit: existing?.unit,
  };
}

/**
 * Parses an Excel (.xlsx/.xls) or CSV ArrayBuffer into a local staging review list
 * without performing any database writes.
 */
export function parseGlobalExcelForReview(
  fileBuffer: ArrayBuffer,
  existingCatalog: Map<string, GlobalProduct>,
  options?: { sheetName?: string },
): GlobalExcelReviewParseResult {
  const workbook = XLSX.read(fileBuffer, { type: 'array', raw: true });
  const sheetNames = workbook.SheetNames ?? [];
  if (sheetNames.length === 0) {
    return {
      sheetNames: [],
      activeSheetName: '',
      headers: [],
      detectedColumns: [],
      missingRequiredColumns: ['barcode', 'name', 'mrp'],
      rows: [],
      duplicateBarcodes: [],
    };
  }

  const activeSheetName =
    options?.sheetName && sheetNames.includes(options.sheetName)
      ? options.sheetName
      : sheetNames[0];

  const sheet = workbook.Sheets[activeSheetName];
  if (!sheet) {
    return {
      sheetNames,
      activeSheetName,
      headers: [],
      detectedColumns: [],
      missingRequiredColumns: ['barcode', 'name', 'mrp'],
      rows: [],
      duplicateBarcodes: [],
    };
  }

  // Read header row explicitly so empty columns still appear in header mapping
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true });
  const rawHeaderRow = Array.isArray(aoa[0]) ? aoa[0] : [];
  const headers = rawHeaderRow
    .map((h) => String(h ?? '').trim())
    .filter((h) => h.length > 0);

  const rawRecords = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: true,
  });

  // Fallback header discovery if sheet_to_json keys differ due to trailing spaces
  const effectiveHeaders =
    rawRecords.length > 0 ? Object.keys(rawRecords[0]) : headers;

  const { headerByField, detectedColumns } = detectHeaderMapping(effectiveHeaders);
  const missingRequiredColumns: ('barcode' | 'name' | 'mrp')[] = [];
  if (!headerByField.barcode) missingRequiredColumns.push('barcode');
  if (!headerByField.name) missingRequiredColumns.push('name');
  if (!headerByField.mrp) missingRequiredColumns.push('mrp');

  const parsedRows: GlobalExcelReviewRow[] = [];

  for (let i = 0; i < rawRecords.length; i++) {
    const rec = rawRecords[i];
    // Skip completely empty trailing rows
    const hasAnyValue = Object.values(rec).some((val) => String(val ?? '').trim() !== '');
    if (!hasAnyValue) continue;

    const rawBarcodeCell = headerByField.barcode ? rec[headerByField.barcode] : '';
    const rawBarcode = normalizeRawExcelBarcodeCell(rawBarcodeCell);
    const barcode = sanitizeBarcode(rawBarcode);

    const rawName = headerByField.name ? String(rec[headerByField.name] ?? '') : '';
    const name = clampText(rawName, FIELD_LIMITS.NAME_MAX);

    const mrpParsed = headerByField.mrp ? parseExcelPriceCell(rec[headerByField.mrp]) : Number.NaN;
    const mrp = Number.isFinite(mrpParsed) ? mrpParsed : 0;

    const rawCompany = headerByField.companyName ? String(rec[headerByField.companyName] ?? '') : '';
    const companyName = clampText(rawCompany, FIELD_LIMITS.COMPANY_MAX);

    const rawBrand = headerByField.brand ? String(rec[headerByField.brand] ?? '') : '';
    const brand = clampText(rawBrand || companyName, FIELD_LIMITS.BRAND_MAX);

    const existing =
      barcode && FIELD_LIMITS.BARCODE_REGEX.test(rawBarcode.trim())
        ? existingCatalog.get(barcode)
        : undefined;

    const rawCategory = headerByField.category ? String(rec[headerByField.category] ?? '') : '';
    const category = clampText(rawCategory || existing?.category || '', FIELD_LIMITS.CATEGORY_MAX);

    const rawSubCategory = headerByField.subCategory
      ? String(rec[headerByField.subCategory] ?? '')
      : '';
    const subCategory = clampText(
      rawSubCategory || existing?.subCategory || '',
      FIELD_LIMITS.SUBCATEGORY_MAX,
    );

    const rawUnit = headerByField.unit ? String(rec[headerByField.unit] ?? '').trim() : '';
    const extractedUnit = rawUnit ? '' : extractUnitFromProductName(name);
    const unit =
      clampText(rawUnit || extractedUnit || existing?.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs';

    let basePrice: number | null = null;
    if (headerByField.basePrice) {
      const bp = parseExcelPriceCell(rec[headerByField.basePrice]);
      if (Number.isFinite(bp) && bp >= 0) {
        basePrice = bp;
      }
    }

    const rawShelfLife = headerByField.shelfLife ? String(rec[headerByField.shelfLife] ?? '') : '';
    const shelfLife = clampText(
      rawShelfLife || existing?.shelfLife || '',
      FIELD_LIMITS.SHELF_LIFE_MAX,
    );

    const invalidReasons = validateRowFields(rawBarcode, barcode, name, mrpParsed);
    const rowStatus: ExcelReviewRowStatus =
      invalidReasons.length > 0 ? 'invalid' : existing ? 'update' : 'new';

    const excelRowNumber = i + 2;
    parsedRows.push({
      rowId: `excel-row-${excelRowNumber}-${i}`,
      excelRowNumber,
      barcode,
      rawBarcode,
      name,
      companyName,
      brand,
      category,
      subCategory,
      unit,
      mrp,
      basePrice,
      shelfLife,
      rowStatus,
      invalidReasons,
      selected: rowStatus !== 'invalid',
      isDuplicateInFile: false,
      duplicateCountInFile: 1,
      existingName: existing?.name,
      existingMrp: existing?.mrp,
      existingCompanyName: existing?.companyName,
      existingUnit: existing?.unit,
    });
  }

  const { rows, duplicateBarcodes } = recomputeDuplicateFlags(parsedRows);

  return {
    sheetNames,
    activeSheetName,
    headers: effectiveHeaders,
    detectedColumns,
    missingRequiredColumns,
    rows,
    duplicateBarcodes,
  };
}

/**
 * Builds the Firestore payload for a reviewed row.
 * - For `new` rows: defaults `basePrice = mrp`, `source = 'excel'`,
 *   and `barcodeStatus = 'verified_ean'` (if 8–14 digits) else `'manual'`.
 * - For `update` rows: preserves existing `mfgDate`, `expiryDate`, `category`,
 *   `basePrice` (when Excel had none), and omits rich fields (`images`, `description`,
 *   `highlights`, `attributes`, `inlineVariants`) so `{ merge: true }` keeps them intact.
 */
export function buildGlobalPushPayload(
  row: GlobalExcelReviewRow,
  existingCatalog: Map<string, GlobalProduct>,
): GlobalProductInput {
  const existing = existingCatalog.get(row.barcode);
  const mrp = round2(Math.max(0, parseSafeNumber(row.mrp, 0)));
  const isEanLengthDigits = /^\d{8,14}$/.test(row.barcode);
  const defaultBarcodeStatus: BarcodeStatus = isEanLengthDigits ? 'verified_ean' : 'manual';

  if (existing) {
    const basePrice =
      row.basePrice !== null && Number.isFinite(row.basePrice) && row.basePrice >= 0
        ? round2(row.basePrice)
        : existing.basePrice > 0
          ? existing.basePrice
          : mrp;

    const companyName = clampText(row.companyName || existing.companyName, FIELD_LIMITS.COMPANY_MAX);
    const brand = clampText(row.brand || existing.brand || companyName, FIELD_LIMITS.BRAND_MAX);
    const category = clampText(row.category || existing.category, FIELD_LIMITS.CATEGORY_MAX);
    const subCategory = clampText(row.subCategory || existing.subCategory, FIELD_LIMITS.SUBCATEGORY_MAX);
    const shelfLife = clampText(row.shelfLife || existing.shelfLife, FIELD_LIMITS.SHELF_LIFE_MAX);
    const unit = clampText(row.unit || existing.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs';

    return {
      barcode: row.barcode,
      name: clampText(row.name, FIELD_LIMITS.NAME_MAX),
      brand,
      ...(companyName ? { companyName } : {}),
      category,
      ...(subCategory ? { subCategory } : {}),
      mrp,
      basePrice,
      mfgDate: existing.mfgDate || '',
      expiryDate: existing.expiryDate || '',
      unit,
      ...(shelfLife ? { shelfLife } : {}),
      source: existing.source ?? 'excel',
      barcodeStatus: existing.barcodeStatus ?? defaultBarcodeStatus,
    };
  }

  const companyName = clampText(row.companyName, FIELD_LIMITS.COMPANY_MAX);
  const brand = clampText(row.brand || companyName, FIELD_LIMITS.BRAND_MAX);
  const basePrice =
    row.basePrice !== null && Number.isFinite(row.basePrice) && row.basePrice >= 0
      ? round2(row.basePrice)
      : mrp;

  return {
    barcode: row.barcode,
    name: clampText(row.name, FIELD_LIMITS.NAME_MAX),
    brand,
    ...(companyName ? { companyName } : {}),
    category: clampText(row.category, FIELD_LIMITS.CATEGORY_MAX),
    ...(row.subCategory ? { subCategory: clampText(row.subCategory, FIELD_LIMITS.SUBCATEGORY_MAX) } : {}),
    mrp,
    basePrice,
    mfgDate: '',
    expiryDate: '',
    unit: clampText(row.unit || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs',
    ...(row.shelfLife ? { shelfLife: clampText(row.shelfLife, FIELD_LIMITS.SHELF_LIFE_MAX) } : {}),
    source: 'excel',
    barcodeStatus: defaultBarcodeStatus,
  };
}
