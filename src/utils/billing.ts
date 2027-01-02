import {
  DateRangePreset,
  FIELD_LIMITS,
  MergedProduct,
  SalesBill,
  SalesBillItem,
  UserProfile,
  WholesaleBill,
  WholesaleBillItem,
} from '../types/models';
import {
  formatDateTime,
  isDateKeyInRange,
  round2,
  startOfMonthISO,
  toDateKey,
  todayISO,
} from './format';
import { type AppLanguage, translate } from '../i18n/translations';

export function roundQty(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1000) / 1000;
}

export function addOrIncrementCartItem(
  items: SalesBillItem[],
  product: MergedProduct,
  qtyToAdd = 1,
): SalesBillItem[] {
  const safeAdd = roundQty(Math.max(0.001, Number.isFinite(qtyToAdd) ? qtyToAdd : 1));
  const existingIdx = items.findIndex((item) => item.barcode === product.barcode);
  if (existingIdx >= 0) {
    return items.map((item, idx) => {
      if (idx !== existingIdx) return item;
      const nextQty = roundQty(item.qty + safeAdd);
      return {
        ...item,
        qty: nextQty,
        lineTotal: round2(nextQty * item.sellingPrice),
        ...(item.unit || product.unit ? { unit: item.unit || product.unit } : {}),
      };
    });
  }

  const sellingPrice = round2(product.sellingPrice > 0 ? product.sellingPrice : product.mrp);
  const nextQty = safeAdd;
  const loose = isLooseProduct(product);
  const cleanUnit = (product.unit || '').trim();
  return [
    {
      barcode: product.barcode,
      name: product.name,
      qty: nextQty,
      mrp: round2(product.mrp),
      sellingPrice,
      costPrice: round2(product.wholesaleCost > 0 ? product.wholesaleCost : product.basePrice),
      lineTotal: round2(nextQty * sellingPrice),
      ...(cleanUnit ? { unit: cleanUnit } : {}),
      ...(loose ? { itemKind: 'loose' as const } : {}),
    },
    ...items,
  ];
}

export function updateCartItemQty(
  items: SalesBillItem[],
  barcode: string,
  qty: number,
): SalesBillItem[] {
  const safeQty = roundQty(qty);
  if (!Number.isFinite(safeQty) || safeQty <= 0) {
    return items.filter((item) => item.barcode !== barcode);
  }
  return items.map((item) =>
    item.barcode === barcode
      ? { ...item, qty: safeQty, lineTotal: round2(safeQty * item.sellingPrice) }
      : item,
  );
}

export function updateCartItemPrice(
  items: SalesBillItem[],
  barcode: string,
  sellingPrice: number,
): SalesBillItem[] {
  const safePrice = round2(Math.max(0, Number.isFinite(sellingPrice) ? sellingPrice : 0));
  return items.map((item) =>
    item.barcode === barcode
      ? { ...item, sellingPrice: safePrice, lineTotal: round2(item.qty * safePrice) }
      : item,
  );
}

export function computeSalesTotals(items: SalesBillItem[]): {
  grandTotal: number;
  totalCost: number;
  profit: number;
  totalQty: number;
  mrpSavings: number;
} {
  let grandTotal = 0;
  let totalCost = 0;
  let totalQty = 0;
  let mrpTotal = 0;

  for (const item of items) {
    grandTotal += item.qty * item.sellingPrice;
    totalCost += item.qty * item.costPrice;
    totalQty += item.qty;
    mrpTotal += item.qty * Math.max(item.mrp, item.sellingPrice);
  }

  const roundedGrand = round2(grandTotal);
  const roundedCost = round2(totalCost);
  return {
    grandTotal: roundedGrand,
    totalCost: roundedCost,
    profit: round2(roundedGrand - roundedCost),
    totalQty: roundQty(totalQty),
    mrpSavings: round2(Math.max(0, mrpTotal - roundedGrand)),
  };
}

export function computeWholesaleTotal(items: WholesaleBillItem[]): number {
  return round2(items.reduce((sum, item) => sum + item.qty * item.unitCost, 0));
}

export interface WholesaleStockDelta {
  barcode: string;
  qtyDelta: number;
  latestUnitCost?: number;
}

/**
 * Computes net stock quantity deltas and latest wholesaleCost when creating,
 * updating, or deleting a wholesale purchase bill.
 */
export function computeWholesaleStockDeltas(
  previousItems: WholesaleBillItem[],
  nextItems: WholesaleBillItem[],
): WholesaleStockDelta[] {
  const map = new Map<string, WholesaleStockDelta>();

  for (const prev of previousItems) {
    const existing = map.get(prev.barcode) ?? { barcode: prev.barcode, qtyDelta: 0 };
    existing.qtyDelta = round2(existing.qtyDelta - prev.qty);
    map.set(prev.barcode, existing);
  }

  for (const next of nextItems) {
    const existing = map.get(next.barcode) ?? { barcode: next.barcode, qtyDelta: 0 };
    existing.qtyDelta = round2(existing.qtyDelta + next.qty);
    existing.latestUnitCost = round2(Math.max(0, next.unitCost));
    map.set(next.barcode, existing);
  }

  return Array.from(map.values()).filter(
    (entry) => entry.qtyDelta !== 0 || entry.latestUnitCost !== undefined,
  );
}

export function getPresetDateBounds(
  preset: DateRangePreset,
  customStart: string,
  customEnd: string,
  now = new Date(),
): { startISO: string; endISO: string } {
  const today = todayISO(now);
  if (preset === 'today') return { startISO: today, endISO: today };
  if (preset === 'month') return { startISO: startOfMonthISO(now), endISO: today };
  return {
    startISO: customStart || '',
    endISO: customEnd || '',
  };
}

export interface ProfitLossSummary {
  totalSales: number;
  totalWholesale: number;
  totalCOGS: number;
  netProfit: number;
  marginPercent: number;
  filteredSalesBills: SalesBill[];
  filteredWholesaleBills: WholesaleBill[];
}

export function computeProfitAndLoss(
  salesBills: SalesBill[],
  wholesaleBills: WholesaleBill[],
  startISO: string,
  endISO: string,
): ProfitLossSummary {
  const filteredSalesBills = salesBills.filter((bill) =>
    isDateKeyInRange(toDateKey(bill.createdAtMs), startISO, endISO),
  );
  const filteredWholesaleBills = wholesaleBills.filter((bill) =>
    isDateKeyInRange(bill.date, startISO, endISO),
  );

  const totalSales = round2(filteredSalesBills.reduce((sum, b) => sum + b.grandTotal, 0));
  const totalCOGS = round2(filteredSalesBills.reduce((sum, b) => sum + b.totalCost, 0));
  const totalWholesale = round2(filteredWholesaleBills.reduce((sum, b) => sum + b.totalAmount, 0));
  const netProfit = round2(totalSales - totalCOGS);
  const marginPercent = totalSales > 0 ? round2((netProfit / totalSales) * 100) : 0;

  return {
    totalSales,
    totalWholesale,
    totalCOGS,
    netProfit,
    marginPercent,
    filteredSalesBills,
    filteredWholesaleBills,
  };
}

export function generateBillNo(existingCount: number, now = new Date()): string {
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const seq = String(existingCount + 1).padStart(4, '0');
  const rand = String(Math.floor(10 + Math.random() * 90));
  return `INV-${y}${m}${d}-${seq}${rand}`;
}

// ---------------------------------------------------------------------------
// POS Quick Loose / Additional Items & Loose Inventory Helpers
// ---------------------------------------------------------------------------

export function isLooseProduct(item: {
  barcode?: string;
  itemKind?: string;
  category?: string;
}): boolean {
  if (!item) return false;
  if (item.itemKind === 'loose') return true;
  if (typeof item.barcode === 'string' && item.barcode.trim().toUpperCase().startsWith('LOOSE_')) {
    return true;
  }
  if (typeof item.category === 'string' && item.category.trim().toLowerCase() === 'loose') {
    return true;
  }
  return false;
}

/**
 * Generates a clean deterministic barcode `LOOSE_<SLUG>` (max FIELD_LIMITS.BARCODE_MAX chars)
 * so the same loose item ("Maida", "Rava") maps consistently across POS billing and Loose Inventory.
 * When `existingBarcodes` is passed and the base barcode is already taken, appends `_2`, `_3`, etc.
 */
export function buildLooseBarcode(
  name: string,
  existingBarcodes?: Set<string> | Map<string, unknown>,
): string {
  const maxLen = FIELD_LIMITS.BARCODE_MAX;
  const slug =
    String(name ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, maxLen - 6) || 'ITEM';

  const base = `LOOSE_${slug}`.slice(0, maxLen);
  if (!existingBarcodes) return base;

  const hasCode = (code: string): boolean => existingBarcodes.has(code);
  if (!hasCode(base)) return base;

  for (let i = 2; i < 1000; i++) {
    const suffix = `_${i}`;
    const candidate = `${base.slice(0, maxLen - suffix.length)}${suffix}`;
    if (!hasCode(candidate)) return candidate;
  }

  const fallbackSuffix = `_${Date.now().toString(36).toUpperCase()}`;
  return `${base.slice(0, maxLen - fallbackSuffix.length)}${fallbackSuffix}`;
}

/**
 * Finds an existing loose item in `mergedMap` by deterministic barcode (`LOOSE_<SLUG>`)
 * or normalized case-insensitive name so POS billing reuses the same Loose Inventory entry.
 */
export function findExistingLooseProduct(
  mergedMap: Map<string, MergedProduct>,
  name: string,
): MergedProduct | undefined {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return undefined;

  const deterministicBarcode = buildLooseBarcode(trimmed);
  const direct = mergedMap.get(deterministicBarcode);
  if (direct && direct.source === 'custom' && isLooseProduct(direct)) {
    return direct;
  }

  const targetLower = trimmed.toLowerCase().replace(/\s+/g, ' ');
  for (const product of mergedMap.values()) {
    if (product.source !== 'custom' || !isLooseProduct(product)) continue;
    if (product.name.trim().toLowerCase().replace(/\s+/g, ' ') === targetLower) {
      return product;
    }
  }
  return undefined;
}

/**
 * Adds a loose item to the active POS cart, incrementing quantity cleanly if the same
 * deterministic `LOOSE_*` barcode is already in the cart (preventing duplicate row keys).
 */
export function addOrIncrementLooseCartItem(
  items: SalesBillItem[],
  nextItem: SalesBillItem,
): SalesBillItem[] {
  const existingIdx = items.findIndex((item) => item.barcode === nextItem.barcode);
  if (existingIdx >= 0) {
    return items.map((item, idx) => {
      if (idx !== existingIdx) return item;
      const nextQty = roundQty(item.qty + nextItem.qty);
      const nextPrice = nextItem.sellingPrice > 0 ? nextItem.sellingPrice : item.sellingPrice;
      const nextCost = nextItem.costPrice > 0 ? nextItem.costPrice : item.costPrice;
      const resolvedUnit = nextItem.unit || item.unit;
      // Preserve non-ad-hoc flag if either entry is linked to saved inventory so stock deducts cleanly
      const resolvedAdHoc = item.isAdHoc === false || nextItem.isAdHoc === false
        ? undefined
        : item.isAdHoc && nextItem.isAdHoc
          ? true
          : item.isAdHoc === undefined || nextItem.isAdHoc === undefined
            ? undefined
            : true;
      return {
        ...item,
        qty: nextQty,
        sellingPrice: nextPrice,
        mrp: Math.max(item.mrp, nextPrice),
        costPrice: nextCost,
        lineTotal: round2(nextQty * nextPrice),
        ...(resolvedUnit ? { unit: resolvedUnit } : {}),
        ...(resolvedAdHoc ? { isAdHoc: true } : { isAdHoc: undefined }),
        itemKind: 'loose',
      };
    });
  }
  return [nextItem, ...items];
}

// ---------------------------------------------------------------------------
// Weight & Volume Unit Conversion (kg <-> g, ltr <-> ml)
// ---------------------------------------------------------------------------

export type MeasureUnit = 'kg' | 'g' | 'ltr' | 'ml' | 'pcs';
export type BaseMeasureUnit = 'kg' | 'ltr';
export type SubMeasureUnit = 'g' | 'ml';

export function normalizeMeasureUnit(raw?: string): MeasureUnit {
  const lower = String(raw ?? '').trim().toLowerCase();
  if (lower === 'kg' || lower === 'kgs' || lower === 'kilogram' || lower === 'kilograms') return 'kg';
  if (lower === 'g' || lower === 'gm' || lower === 'gms' || lower === 'gram' || lower === 'grams') {
    return 'g';
  }
  if (
    lower === 'ltr' ||
    lower === 'ltrs' ||
    lower === 'l' ||
    lower === 'litre' ||
    lower === 'litres' ||
    lower === 'liter' ||
    lower === 'liters'
  ) {
    return 'ltr';
  }
  if (
    lower === 'ml' ||
    lower === 'mls' ||
    lower === 'millilitre' ||
    lower === 'millilitres' ||
    lower === 'milliliter' ||
    lower === 'milliliters'
  ) {
    return 'ml';
  }
  return 'pcs';
}

export function getWeightUnitPair(
  baseUnit?: string,
): { base: BaseMeasureUnit; sub: SubMeasureUnit } | null {
  const norm = normalizeMeasureUnit(baseUnit);
  if (norm === 'kg') return { base: 'kg', sub: 'g' };
  if (norm === 'ltr') return { base: 'ltr', sub: 'ml' };
  return null;
}

/**
 * Converts a user-entered weight or volume quantity into the product's base unit.
 * Example: 250 g -> 0.25 kg; 500 ml -> 0.5 ltr; 1.5 kg -> 1.5 kg.
 */
export function convertToBaseQty(
  amount: number,
  enteredUnit: string,
  baseUnit: string,
): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const entered = normalizeMeasureUnit(enteredUnit);
  const base = normalizeMeasureUnit(baseUnit);

  if (base === 'kg') {
    if (entered === 'g') return roundQty(amount / 1000);
    if (entered === 'kg') return roundQty(amount);
    return null;
  }
  if (base === 'ltr') {
    if (entered === 'ml') return roundQty(amount / 1000);
    if (entered === 'ltr') return roundQty(amount);
    return null;
  }
  if (base === 'g') {
    if (entered === 'g') return roundQty(amount);
    if (entered === 'kg') return roundQty(amount * 1000);
    return null;
  }
  if (base === 'ml') {
    if (entered === 'ml') return roundQty(amount);
    if (entered === 'ltr') return roundQty(amount * 1000);
    return null;
  }
  if (entered === base) return roundQty(amount);
  return null;
}

export function calculateWeightPrice(
  baseRate: number,
  amount: number,
  enteredUnit: string,
  baseUnit: string,
): { qty: number; sellingPrice: number; lineTotal: number } | null {
  if (!Number.isFinite(baseRate) || baseRate <= 0) return null;
  const qty = convertToBaseQty(amount, enteredUnit, baseUnit);
  if (qty === null || qty <= 0) return null;
  const sellingPrice = round2(baseRate);
  return {
    qty,
    sellingPrice,
    lineTotal: round2(qty * sellingPrice),
  };
}

/**
 * Formats a weight/volume quantity cleanly for POS badges and 80mm thermal receipts.
 * Example: (0.25, 'kg') -> '0.25 kg (250 g)', (0.5, 'ltr') -> '0.5 ltr (500 ml)', (1.5, 'kg') -> '1.5 kg'.
 */
export function formatReceiptQty(qty: number, unit?: string): string {
  const safeQty = roundQty(qty);
  const pair = getWeightUnitPair(unit);
  if (pair) {
    if (safeQty > 0 && safeQty < 1) {
      const subVal = Math.round(safeQty * 1000);
      return `${safeQty} ${pair.base} (${subVal} ${pair.sub})`;
    }
    return `${safeQty} ${pair.base}`;
  }
  return String(safeQty);
}

/**
 * Returns a detailed receipt calculation string for weight/volume items:
 * e.g. "0.25 kg (250 g) × ₹50.00 = ₹12.50"
 */
export function formatReceiptWeightCalculation(
  item: Pick<SalesBillItem, 'qty' | 'sellingPrice' | 'lineTotal' | 'unit'>,
): string | null {
  const pair = getWeightUnitPair(item.unit);
  if (!pair) return null;
  const qtyText = formatReceiptQty(item.qty, pair.base);
  return `${qtyText} × ₹${round2(item.sellingPrice).toFixed(2)} = ₹${round2(item.lineTotal).toFixed(2)}`;
}

/**
 * Looks up a catalog product by case-insensitive name (prioritizing saved loose items).
 */
export function findCatalogProductByName(
  catalog: Map<string, MergedProduct>,
  name: string,
): MergedProduct | undefined {
  const looseMatch = findExistingLooseProduct(catalog, name);
  if (looseMatch) return looseMatch;

  const targetLower = String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!targetLower) return undefined;

  for (const product of catalog.values()) {
    if (product.name.trim().toLowerCase().replace(/\s+/g, ' ') === targetLower) {
      return product;
    }
  }
  return undefined;
}

export interface ParsedQuickAdditionalItem {
  name: string;
  qty: number;
  sellingPrice: number;
  lineTotal: number;
  unit?: string;
  matchedBarcode?: string;
  fromCatalogWeight?: boolean;
}

const CURRENCY_PREFIX_PATTERN = '(?:(?:₹|rs\\.?|inr|rupees?)\\s*)?';
const CURRENCY_SUFFIX_PATTERN = '(?:\\s*(?:\\/-|₹|rs\\.?|inr|rupees?))*';
const UNIT_WORD_PATTERN = '(?:kgs?|kilograms?|gms?|grams?|g|ml|ltrs?|litres?|liters?|l|pcs?|packs?)';
const WEIGHT_VOLUME_UNIT_PATTERN = '(?:kgs?|kilograms?|gms?|grams?|g|ml|ltrs?|litres?|liters?|l)';

function toTitleCaseName(raw: string): string {
  const clean = raw
    .replace(/\b(?:rs\.?|inr|rupees?)\s*$/i, '')
    .replace(/[₹/-]+$/g, '')
    .replace(/[-–—:@]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  // Preserve already mixed-case / uppercase strings; title-case pure lowercase inputs
  if (clean === clean.toLowerCase()) {
    return clean.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
  }
  return clean;
}

const QTY_PRICE_REGEX = new RegExp(
  `^(.+?)\\s*[-–—:@]?\\s*(\\d+(?:\\.\\d+)?)\\s*(?:${UNIT_WORD_PATTERN}\\b\\s*)?(?:[xX×*]|@)\\s*${CURRENCY_PREFIX_PATTERN}(\\d+(?:\\.\\d+)?)${CURRENCY_SUFFIX_PATTERN}(?:\\s*\\/?\\s*${UNIT_WORD_PATTERN})?\\s*$`,
  'i',
);

const WEIGHT_ONLY_REGEX = new RegExp(
  `^(.+?)(?:\\s*[-–—:@]\\s*|\\s+)(\\d+(?:\\.\\d+)?)\\s*(${WEIGHT_VOLUME_UNIT_PATTERN})\\s*$`,
  'i',
);

const SINGLE_PRICE_REGEX = new RegExp(
  `^(.+?)(?:\\s*[-–—:@]\\s*|\\s+)${CURRENCY_PREFIX_PATTERN}(\\d+(?:\\.\\d+)?)${CURRENCY_SUFFIX_PATTERN}(?:\\s*\\/?\\s*${UNIT_WORD_PATTERN})?\\s*$`,
  'i',
);

/**
 * Identifies weight/volume chunks (e.g., "Maida 250 g") whose product is not yet
 * priced in the catalog so the UI can guide the retailer clearly.
 */
export function detectUnmatchedWeightShorthand(
  raw: string,
  catalog?: Map<string, MergedProduct>,
): string[] {
  const chunks = String(raw ?? '')
    .split(/[,\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const missing: string[] = [];
  for (const chunk of chunks) {
    if (QTY_PRICE_REGEX.test(chunk)) continue;
    const weightMatch = chunk.match(WEIGHT_ONLY_REGEX);
    if (!weightMatch) continue;
    const name = toTitleCaseName(weightMatch[1]);
    if (!name) continue;
    const product = catalog ? findCatalogProductByName(catalog, name) : undefined;
    const rate = product ? (product.sellingPrice > 0 ? product.sellingPrice : product.mrp) : 0;
    const converted =
      product && rate > 0
        ? convertToBaseQty(Number(weightMatch[2]), weightMatch[3], product.unit || 'kg')
        : null;
    if (!product || rate <= 0 || converted === null) {
      missing.push(name);
    }
  }
  return missing;
}

/**
 * Parses comma- or newline-separated quick loose-item entries such as:
 *   "Maida 50 rs, Rava 50 rs" -> Maida ₹50, Rava ₹50
 *   "Atta 100, Maida 50"
 *   "Maida ₹50, Rava 50/-"
 *   "Sugar 2x45" -> { name: "Sugar", qty: 2, sellingPrice: 45, lineTotal: 90 }
 *   "Loose Atta 2 kg @ 60" -> { name: "Loose Atta", qty: 2, sellingPrice: 60, lineTotal: 120 }
 *   "Sugar 2kg 90" -> { name: "Sugar 2kg", qty: 1, sellingPrice: 90, lineTotal: 90 }
 *   With catalog:
 *   "Maida 250 g" (Maida @ ₹50/kg) -> { name: "Maida", qty: 0.25, sellingPrice: 50, lineTotal: 12.5 }
 *   "Oil 250 ml" (Oil @ ₹80/ltr) -> { name: "Oil", qty: 0.25, sellingPrice: 80, lineTotal: 20 }
 */
export function parseQuickAdditionalItems(
  raw: string,
  catalog?: Map<string, MergedProduct>,
): ParsedQuickAdditionalItem[] {
  const chunks = String(raw ?? '')
    .split(/[,\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const results: ParsedQuickAdditionalItem[] = [];

  for (const chunk of chunks) {
    // Pattern 1: "<name> <qty> [unit] (x|×|*|@) [₹|rs] <price> [rs|/-|₹] [/unit]"
    const qtyPriceMatch = chunk.match(QTY_PRICE_REGEX);
    if (qtyPriceMatch) {
      const name = toTitleCaseName(qtyPriceMatch[1]).slice(0, 160);
      const qty = roundQty(Number(qtyPriceMatch[2]));
      const sellingPrice = round2(Number(qtyPriceMatch[3]));
      if (name && Number.isFinite(qty) && qty > 0 && Number.isFinite(sellingPrice) && sellingPrice > 0) {
        results.push({
          name,
          qty,
          sellingPrice,
          lineTotal: round2(qty * sellingPrice),
        });
      }
      continue;
    }

    // Pattern 2: "<name> <amount> <g|gm|kg|ml|ltr>" (catalog rate lookup + unit conversion)
    const weightOnlyMatch = chunk.match(WEIGHT_ONLY_REGEX);
    if (weightOnlyMatch) {
      const name = toTitleCaseName(weightOnlyMatch[1]).slice(0, 160);
      const amount = Number(weightOnlyMatch[2]);
      const enteredUnit = weightOnlyMatch[3];
      if (name && Number.isFinite(amount) && amount > 0 && catalog) {
        const product = findCatalogProductByName(catalog, name);
        if (product) {
          const baseRate = round2(product.sellingPrice > 0 ? product.sellingPrice : product.mrp);
          const baseUnit = normalizeMeasureUnit(product.unit || 'kg');
          const calc = calculateWeightPrice(baseRate, amount, enteredUnit, baseUnit);
          if (calc) {
            results.push({
              name: product.name,
              qty: calc.qty,
              sellingPrice: calc.sellingPrice,
              lineTotal: calc.lineTotal,
              unit: baseUnit,
              matchedBarcode: product.barcode,
              fromCatalogWeight: true,
            });
          }
        }
      }
      continue;
    }

    // Pattern 3: "<name> [separator] [₹|rs] <price> [rs|/-|₹] [/unit]"
    const singlePriceMatch = chunk.match(SINGLE_PRICE_REGEX);
    if (singlePriceMatch) {
      const name = toTitleCaseName(singlePriceMatch[1]).slice(0, 160);
      const sellingPrice = round2(Number(singlePriceMatch[2]));
      if (name && Number.isFinite(sellingPrice) && sellingPrice > 0) {
        results.push({
          name,
          qty: 1,
          sellingPrice,
          lineTotal: sellingPrice,
        });
      }
    }
  }

  return results;
}

/**
 * Builds a SalesBillItem for an ad-hoc / loose POS item whose barcode strictly
 * satisfies `FIELD_LIMITS.BARCODE_REGEX` (`^[a-zA-Z0-9_-]+$`, <= 64 chars)
 * and carries `itemKind: 'loose'` so manufacturer telemetry and global consensus
 * pipelines skip it safely. Pass `isAdHoc: false` when the item is linked to a
 * saved `custom_products` entry so checkout deducts private stock accurately.
 */
export function buildAdHocCartItem(
  input: {
    name: string;
    sellingPrice: number;
    qty?: number;
    costPrice?: number;
    barcode?: string;
    mrp?: number;
    unit?: string;
    isAdHoc?: boolean;
  },
  seq?: number,
): SalesBillItem {
  const cleanName = String(input.name ?? '').trim().slice(0, 160) || 'Loose Item';
  const qty = roundQty(Math.max(0.001, Number(input.qty ?? 1) || 1));
  const sellingPrice = round2(Math.max(0, Number(input.sellingPrice) || 0));
  const mrp = round2(Math.max(0, Number(input.mrp ?? sellingPrice) || sellingPrice));
  const costPrice = round2(Math.max(0, Number(input.costPrice ?? 0) || 0));
  const cleanUnit = String(input.unit ?? '').trim().slice(0, FIELD_LIMITS.UNIT_MAX);
  const isAdHoc = input.isAdHoc !== false;

  let barcode: string;
  if (input.barcode && FIELD_LIMITS.BARCODE_REGEX.test(input.barcode.trim())) {
    barcode = input.barcode.trim().slice(0, FIELD_LIMITS.BARCODE_MAX);
  } else if (seq !== undefined) {
    const slug =
      cleanName
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 28) || 'ITEM';
    barcode = `LOOSE_${slug}_${String(seq)}`.slice(0, FIELD_LIMITS.BARCODE_MAX);
  } else {
    barcode = buildLooseBarcode(cleanName);
  }

  return {
    barcode,
    name: cleanName,
    qty,
    mrp,
    sellingPrice,
    costPrice,
    lineTotal: round2(qty * sellingPrice),
    ...(cleanUnit ? { unit: cleanUnit } : {}),
    ...(isAdHoc ? { isAdHoc: true } : {}),
    itemKind: 'loose',
  };
}

// ---------------------------------------------------------------------------
// Optional Customer Mobile Number & WhatsApp Bill Share
// ---------------------------------------------------------------------------

/**
 * Strips spaces, dashes, brackets, and leading +91 / 91 / 0 prefixes from an Indian mobile input.
 */
export function normalizeIndianMobile(raw: string): string {
  const digits = String(raw ?? '').replace(/\D+/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits.slice(0, 10);
}

/**
 * Validates an optional 10-digit Indian mobile number (starting with 6-9).
 * Blank input is ALWAYS valid (`normalized: ''`).
 */
export function validateOptionalIndianMobile(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { valid: true, normalized: '' };
  }
  const normalized = normalizeIndianMobile(trimmed);
  if (/^[6-9]\d{9}$/.test(normalized)) {
    return { valid: true, normalized };
  }
  return {
    valid: false,
    normalized,
    error: 'Enter a valid 10-digit Indian mobile number (starts with 6–9), or leave blank.',
  };
}

export type WhatsAppBillProfile = Partial<
  Pick<UserProfile, 'shopName' | 'address' | 'city' | 'pincode' | 'phone' | 'gstin'>
>;

/**
 * Formats a clean, itemized WhatsApp bill text with *bold* store header,
 * optional address/city/pincode/GSTIN/phone, bill metadata, optional customer phone,
 * itemized lines (with weight/volume conversions), and *Grand Total*.
 */
export function formatWhatsAppBillText(
  bill: Pick<
    SalesBill,
    'billNo' | 'items' | 'grandTotal' | 'paymentMode' | 'createdAtMs' | 'customerPhone'
  >,
  profile?: WhatsAppBillProfile,
  lang: AppLanguage = 'en',
): string {
  const storeName = String(profile?.shopName ?? '').trim() || 'Our Store';
  const addressLine = [profile?.address, profile?.city, profile?.pincode]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(', ');
  const gstin = String(profile?.gstin ?? '').trim();
  const storePhone = String(profile?.phone ?? '').trim();

  const paymentLabel =
    bill.paymentMode === 'Cash'
      ? translate(lang, 'common.cash')
      : bill.paymentMode === 'UPI'
        ? translate(lang, 'common.upi')
        : bill.paymentMode === 'Card'
          ? translate(lang, 'common.card')
          : bill.paymentMode;

  const headerLines: string[] = [`*${storeName}*`];
  if (addressLine) headerLines.push(addressLine);
  if (gstin) headerLines.push(`${translate(lang, 'receipt.gstin')}: ${gstin}`);
  if (storePhone) headerLines.push(`${translate(lang, 'receipt.phone')}: ${storePhone}`);

  const metaLines: string[] = [
    `${translate(lang, 'receipt.billNo')}: ${bill.billNo}`,
    `${translate(lang, 'receipt.date')}: ${formatDateTime(bill.createdAtMs)}`,
    `${translate(lang, 'receipt.payment')}: ${paymentLabel}`,
  ];

  const customerCheck = validateOptionalIndianMobile(bill.customerPhone || '');
  if (customerCheck.valid && customerCheck.normalized) {
    metaLines.push(`${translate(lang, 'receipt.customer')}: +91 ${customerCheck.normalized}`);
  }

  const itemLines: string[] = [];
  for (const item of bill.items) {
    const pair = getWeightUnitPair(item.unit);
    const qtyDisplay = pair ? formatReceiptQty(item.qty, pair.base) : String(roundQty(item.qty));
    itemLines.push(item.name);
    itemLines.push(
      `  ${qtyDisplay} × ₹${round2(item.sellingPrice).toFixed(2)} = ₹${round2(item.lineTotal).toFixed(2)}`,
    );
  }

  const lines = [
    ...headerLines,
    '',
    ...metaLines,
    '--------------------',
    ...itemLines,
    '--------------------',
    `*${translate(lang, 'receipt.waGrandTotal')}: ₹${round2(bill.grandTotal).toFixed(2)}*`,
    translate(lang, 'receipt.thankYou'),
  ];

  return lines.join('\n');
}

export function buildWhatsAppShareUrl(phone10: string, messageText: string): string {
  const cleanPhone = normalizeIndianMobile(phone10);
  return `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(messageText)}`;
}

export interface SalesBillsSummary {
  totalSales: number;
  billCount: number;
  avgBillValue: number;
}

export function computeSalesBillsSummary(bills: SalesBill[]): SalesBillsSummary {
  const billCount = bills.length;
  const totalSales = round2(bills.reduce((sum, bill) => sum + bill.grandTotal, 0));
  const avgBillValue = billCount > 0 ? round2(totalSales / billCount) : 0;
  return { totalSales, billCount, avgBillValue };
}

export function buildWhatsAppBillUrl(
  phone10: string,
  shopName: string,
  bill: Pick<SalesBill, 'billNo' | 'items' | 'grandTotal' | 'paymentMode'>,
): string {
  const cleanPhone = normalizeIndianMobile(phone10);
  const store = (shopName || 'Our Store').trim();
  const lines = [
    `*${store}*`,
    `Bill No: ${bill.billNo} (${bill.paymentMode})`,
    '--------------------',
    ...bill.items.map((item) => {
      const pair = getWeightUnitPair(item.unit);
      if (pair) {
        const qtyStr = formatReceiptQty(item.qty, pair.base);
        return `${item.name} (${qtyStr} x Rs.${round2(item.sellingPrice).toFixed(2)}) = Rs.${round2(item.lineTotal).toFixed(2)}`;
      }
      return `${item.name} x ${item.qty} = Rs.${round2(item.lineTotal).toFixed(2)}`;
    }),
    '--------------------',
    `*Grand Total: Rs.${round2(bill.grandTotal).toFixed(2)}*`,
    'Thank you for shopping with us!',
  ];
  return `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(lines.join('\n'))}`;
}
