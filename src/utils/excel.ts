import * as XLSX from 'xlsx';
import { ExcelCatalogRow, FIELD_LIMITS } from '../types/models';
import { clampText, parseSafeNumber, round2 } from './format';
import { sanitizeBarcode } from './inventory';

export const TEMPLATE_HEADERS = [
  'barcode',
  'name',
  'brand',
  'companyName',
  'category',
  'mrp',
  'price',
  'mfgDate',
  'expiryDate',
  'unit',
] as const;

export interface ParsedExcelResult {
  rows: ExcelCatalogRow[];
  skippedCount: number;
  duplicateOverwrites: number;
  errors: string[];
}

function normalizeHeader(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function readCell(record: Map<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    if (record.has(alias)) return record.get(alias);
  }
  return '';
}

function formatExcelDate(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      const y = String(parsed.y);
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  return String(value).trim();
}

export function parseCatalogRows(rawRows: Record<string, unknown>[]): ParsedExcelResult {
  const byBarcode = new Map<string, ExcelCatalogRow>();
  let skippedCount = 0;
  let duplicateOverwrites = 0;
  const errors: string[] = [];

  for (let i = 0; i < rawRows.length; i++) {
    const source = rawRows[i];
    const normalized = new Map<string, unknown>();
    for (const [k, v] of Object.entries(source)) {
      normalized.set(normalizeHeader(k), v);
    }

    const rawBarcode = String(readCell(normalized, ['barcode', 'ean', 'upc', 'sku', 'code']) ?? '');
    const barcode = sanitizeBarcode(rawBarcode);
    const name = clampText(
      String(readCell(normalized, ['name', 'productname', 'itemname', 'title']) ?? ''),
      FIELD_LIMITS.NAME_MAX,
    );

    if (!barcode || !name) {
      skippedCount++;
      if (errors.length < 10) {
        errors.push(`Row ${i + 2}: skipped (missing valid barcode or name).`);
      }
      continue;
    }

    const mrp = round2(Math.max(0, parseSafeNumber(readCell(normalized, ['mrp', 'maxretailprice']), 0)));
    const basePrice = round2(
      Math.max(0, parseSafeNumber(readCell(normalized, ['price', 'baseprice', 'cost', 'rate', 'wholesaleprice']), 0)),
    );
    const brand = clampText(String(readCell(normalized, ['brand']) ?? ''), FIELD_LIMITS.BRAND_MAX);
    const companyName = clampText(
      String(
        readCell(normalized, [
          'companyname',
          'company',
          'manufacturer',
          'manufacturedby',
          'marketedby',
        ]) ?? '',
      ),
      FIELD_LIMITS.COMPANY_MAX,
    );
    const category = clampText(String(readCell(normalized, ['category', 'cat', 'group']) ?? ''), FIELD_LIMITS.CATEGORY_MAX);
    const mfgDate = clampText(formatExcelDate(readCell(normalized, ['mfgdate', 'mfg', 'manufacturingdate'])), FIELD_LIMITS.DATE_MAX);
    const expiryDate = clampText(formatExcelDate(readCell(normalized, ['expirydate', 'expdate', 'exp', 'expiry'])), FIELD_LIMITS.DATE_MAX);
    const unit = clampText(String(readCell(normalized, ['unit', 'uom', 'packsize']) ?? '') || 'pcs', FIELD_LIMITS.UNIT_MAX) || 'pcs';

    if (byBarcode.has(barcode)) {
      duplicateOverwrites++;
    }

    byBarcode.set(barcode, {
      barcode,
      name,
      brand,
      ...(companyName ? { companyName } : {}),
      category,
      mrp,
      basePrice,
      mfgDate,
      expiryDate,
      unit,
    });
  }

  return {
    rows: Array.from(byBarcode.values()),
    skippedCount,
    duplicateOverwrites,
    errors,
  };
}

export async function parseCatalogWorkbookFile(file: File): Promise<ParsedExcelResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return { rows: [], skippedCount: 0, duplicateOverwrites: 0, errors: ['Workbook has no sheets.'] };
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  return parseCatalogRows(rawRows);
}

/**
 * Generates and downloads an empty Excel template containing headers only (zero sample rows).
 */
export function downloadEmptyCatalogTemplate(): void {
  const worksheet = XLSX.utils.aoa_to_sheet([Array.from(TEMPLATE_HEADERS)]);
  worksheet['!cols'] = TEMPLATE_HEADERS.map((h) => ({ wch: Math.max(14, h.length + 4) }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'global_products');
  XLSX.writeFile(workbook, 'quickbill_global_template.xlsx');
}
