import {
  DateRangePreset,
  MergedProduct,
  SalesBill,
  SalesBillItem,
  WholesaleBill,
  WholesaleBillItem,
} from '../types/models';
import { isDateKeyInRange, round2, startOfMonthISO, toDateKey, todayISO } from './format';

export function addOrIncrementCartItem(
  items: SalesBillItem[],
  product: MergedProduct,
  qtyToAdd = 1,
): SalesBillItem[] {
  const existingIdx = items.findIndex((item) => item.barcode === product.barcode);
  if (existingIdx >= 0) {
    return items.map((item, idx) => {
      if (idx !== existingIdx) return item;
      const nextQty = round2(item.qty + qtyToAdd);
      return {
        ...item,
        qty: nextQty,
        lineTotal: round2(nextQty * item.sellingPrice),
      };
    });
  }

  const sellingPrice = round2(product.sellingPrice > 0 ? product.sellingPrice : product.mrp);
  const nextQty = round2(Math.max(1, qtyToAdd));
  return [
    {
      barcode: product.barcode,
      name: product.name,
      qty: nextQty,
      mrp: round2(product.mrp),
      sellingPrice,
      costPrice: round2(product.wholesaleCost > 0 ? product.wholesaleCost : product.basePrice),
      lineTotal: round2(nextQty * sellingPrice),
    },
    ...items,
  ];
}

export function updateCartItemQty(
  items: SalesBillItem[],
  barcode: string,
  qty: number,
): SalesBillItem[] {
  const safeQty = round2(qty);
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
    totalQty: round2(totalQty),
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
