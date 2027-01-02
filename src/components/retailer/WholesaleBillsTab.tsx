import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Camera, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { CameraBarcodeScanner, ScanFeedback } from '../CameraBarcodeScanner';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import {
  deleteWholesaleBillWithStockSync,
  saveWholesaleBillWithStockSync,
} from '../../lib/firestoreOps';
import { MergedProduct, UserProfile, WholesaleBill, WholesaleBillItem } from '../../types/models';
import { computeWholesaleTotal } from '../../utils/billing';
import { formatINR, round2, todayISO } from '../../utils/format';
import { sanitizeBarcode, searchMergedProducts } from '../../utils/inventory';
import { useLanguage } from '../../i18n/LanguageContext';

interface WholesaleBillsTabProps {
  uid: string;
  retailerMeta?: Pick<UserProfile, 'shopName' | 'shopCategory' | 'state' | 'city' | 'pincode'>;
  wholesaleBills: WholesaleBill[];
  mergedMap: Map<string, MergedProduct>;
  loading: boolean;
  onOptimisticWholesaleSave?: (savedBill: WholesaleBill, previousBill: WholesaleBill | null) => void;
  onOptimisticWholesaleDelete?: (bill: WholesaleBill) => void;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function WholesaleBillsTab({
  uid,
  retailerMeta,
  wholesaleBills,
  mergedMap,
  loading,
  onOptimisticWholesaleSave,
  onOptimisticWholesaleDelete,
  onNotify,
}: WholesaleBillsTabProps) {
  const { t } = useLanguage();
  const [formOpen, setFormOpen] = useState(false);
  const [editingBill, setEditingBill] = useState<WholesaleBill | null>(null);
  const [supplierName, setSupplierName] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [date, setDate] = useState(todayISO());
  const [items, setItems] = useState<WholesaleBillItem[]>([]);
  const [pickerQuery, setPickerQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const itemsRef = useRef<WholesaleBillItem[]>([]);
  itemsRef.current = items;

  const totalAmount = useMemo(() => computeWholesaleTotal(items), [items]);

  const pickerResults = useMemo(() => {
    const q = pickerQuery.trim();
    if (!q) return [];
    return searchMergedProducts(mergedMap, q, 'all', 8);
  }, [mergedMap, pickerQuery]);

  const openNewForm = () => {
    setEditingBill(null);
    setSupplierName('');
    setInvoiceNo('');
    setDate(todayISO());
    setItems([]);
    setPickerQuery('');
    setFormOpen(true);
  };

  const openEditForm = (bill: WholesaleBill) => {
    setEditingBill(bill);
    setSupplierName(bill.supplierName);
    setInvoiceNo(bill.invoiceNo);
    setDate(bill.date);
    setItems(bill.items.map((item) => ({ ...item })));
    setPickerQuery('');
    setFormOpen(true);
  };

  const addItem = (product: MergedProduct) => {
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.barcode === product.barcode);
      if (idx >= 0) {
        return prev.map((row, i) => {
          if (i !== idx) return row;
          const nextQty = round2(row.qty + 1);
          return { ...row, qty: nextQty, lineTotal: round2(nextQty * row.unitCost) };
        });
      }
      const unitCost = round2(product.wholesaleCost > 0 ? product.wholesaleCost : product.basePrice);
      return [
        ...prev,
        {
          barcode: product.barcode,
          name: product.name,
          qty: 1,
          unitCost,
          lineTotal: unitCost,
        },
      ];
    });
    setPickerQuery('');
  };

  const handlePickerEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const raw = pickerQuery.trim();
    if (!raw) return;
    const exact = mergedMap.get(raw) || mergedMap.get(sanitizeBarcode(raw));
    if (exact) {
      addItem(exact);
    } else if (pickerResults.length > 0) {
      addItem(pickerResults[0]);
    } else {
      onNotify('error', `Product "${raw}" not found in inventory.`);
    }
  };

  const handleCameraScan = useCallback(
    (code: string): ScanFeedback => {
      const exact = mergedMap.get(code) || mergedMap.get(sanitizeBarcode(code));
      if (!exact) {
        onNotify('error', `Barcode "${code}" not found in inventory.`);
        return {
          status: 'not_found',
          title: `Not found: ${code}`,
          subtitle: 'Add to inventory before purchasing',
          barcode: code,
        };
      }
      const existing = itemsRef.current.find((row) => row.barcode === exact.barcode);
      const nextQty = round2((existing?.qty ?? 0) + 1);
      addItem(exact);
      return {
        status: 'ok',
        title: `Added: ${exact.name}`,
        subtitle: `Purchase qty ${nextQty}`,
        barcode: exact.barcode,
      };
    },
    [mergedMap, onNotify],
  );

  const updateItemField = (barcode: string, field: 'qty' | 'unitCost', value: number) => {
    setItems((prev) =>
      prev.map((row) => {
        if (row.barcode !== barcode) return row;
        const safeVal = Number.isFinite(value) ? Math.max(0, value) : 0;
        const nextQty = field === 'qty' ? safeVal : row.qty;
        const nextCost = field === 'unitCost' ? safeVal : row.unitCost;
        return {
          ...row,
          qty: nextQty,
          unitCost: nextCost,
          lineTotal: round2(nextQty * nextCost),
        };
      }),
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierName.trim()) {
      onNotify('error', t('wholesale.errSupplier'));
      return;
    }
    const validItems = items.filter((item) => item.qty > 0);
    if (validItems.length === 0) {
      onNotify('error', t('wholesale.errItems'));
      return;
    }
    setSaving(true);
    try {
      const savedBill = await saveWholesaleBillWithStockSync(
        uid,
        {
          id: editingBill?.id,
          supplierName: supplierName.trim(),
          invoiceNo: invoiceNo.trim(),
          date: date || todayISO(),
          items: validItems,
        },
        editingBill,
        mergedMap,
        retailerMeta,
      );
      onOptimisticWholesaleSave?.(savedBill, editingBill);
      setFormOpen(false);
      setEditingBill(null);
      onNotify(
        'success',
        editingBill ? t('wholesale.toastUpdated') : t('wholesale.toastSaved'),
      );
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (bill: WholesaleBill) => {
    const confirmed = window.confirm(
      `Delete wholesale bill from "${bill.supplierName}" (${formatINR(bill.totalAmount)}) and reverse its stock additions?`,
    );
    if (!confirmed) return;
    setSaving(true);
    try {
      await deleteWholesaleBillWithStockSync(uid, bill, mergedMap, retailerMeta);
      onOptimisticWholesaleDelete?.(bill);
      onNotify('success', t('wholesale.toastDeleted'));
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          {t('wholesale.helper')}
        </p>
        <button
          type="button"
          onClick={openNewForm}
          className="inline-flex items-center justify-center gap-1.5 h-11 sm:h-10 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 w-full sm:w-auto"
        >
          <Plus className="w-4 h-4" />
          {t('wholesale.addBtn')}
        </button>
      </div>

      {formOpen && (
        <form
          onSubmit={handleSave}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              {editingBill ? t('wholesale.editTitle') : t('wholesale.newTitle')}
            </h2>
            <button
              type="button"
              aria-label="Close form"
              onClick={() => setFormOpen(false)}
              className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label htmlFor="wb-supplier" className="block text-xs font-medium text-slate-700 mb-1">
                {t('wholesale.labelSupplier')}
              </label>
              <input
                id="wb-supplier"
                type="text"
                required
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder={t('wholesale.placeholderSupplier')}
                className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="wb-invoice" className="block text-xs font-medium text-slate-700 mb-1">
                {t('wholesale.labelInvoice')}
              </label>
              <input
                id="wb-invoice"
                type="text"
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
                placeholder={t('wholesale.placeholderInvoice')}
                className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="wb-date" className="block text-xs font-medium text-slate-700 mb-1">
                {t('wholesale.labelDate')}
              </label>
              <input
                id="wb-date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full h-9 px-3 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
          </div>

          {/* Item Picker */}
          <div>
            <label htmlFor="wb-picker" className="block text-xs font-medium text-slate-700 mb-1">
              {t('wholesale.pickerLabel')}
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="wb-picker"
                  type="text"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  onKeyDown={handlePickerEnter}
                  placeholder={t('wholesale.pickerPlaceholder')}
                  className="w-full h-10 pl-9 pr-3 text-sm bg-slate-50 border border-slate-300 rounded-lg outline-none focus:bg-white focus:border-emerald-700"
                />
              </div>
              <button
                type="button"
                onClick={() => setCameraOpen(true)}
                aria-label="Scan barcode with camera"
                className="h-10 px-3 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Camera className="w-4 h-4" />
                <span className="hidden sm:inline">{t('wholesale.scanBtn')}</span>
              </button>
            </div>
            {pickerResults.length > 0 && (
              <div className="mt-2 border border-slate-200 rounded-lg divide-y divide-slate-100 bg-white overflow-hidden">
                {pickerResults.map((p) => (
                  <button
                    key={p.barcode}
                    type="button"
                    onClick={() => addItem(p)}
                    className="w-full px-3 py-2 text-left text-sm hover:bg-emerald-50/60 flex items-center justify-between gap-3"
                  >
                    <span className="truncate">
                      <span className="font-medium text-slate-900">{p.name}</span>
                      <span className="ml-2 font-mono text-xs text-slate-500">{p.barcode}</span>
                    </span>
                    <span className="text-xs text-slate-600 tabular-nums shrink-0">
                      {t('inv.cost')} {formatINR(p.wholesaleCost)} · {t('common.stock')} {p.stockQty}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Line Items */}
          {items.length > 0 && (
            <>
              {/* Mobile Line Item Cards (< md) */}
              <div className="md:hidden space-y-2.5">
                {items.map((row) => (
                  <div
                    key={row.barcode}
                    className="border border-slate-200 rounded-lg p-3 bg-slate-50/60 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 line-clamp-2">
                          {row.name}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{row.barcode}</div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${row.name}`}
                        onClick={() =>
                          setItems((prev) => prev.filter((item) => item.barcode !== row.barcode))
                        }
                        className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2 items-end">
                      <div>
                        <label className="block text-[10px] font-medium text-slate-600 mb-1">
                          {t('receipt.colQty')}
                        </label>
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          inputMode="decimal"
                          aria-label={`Quantity for ${row.name}`}
                          value={row.qty}
                          onChange={(e) =>
                            updateItemField(row.barcode, 'qty', Number(e.target.value))
                          }
                          className="w-full h-10 px-2 text-right text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-medium text-slate-600 mb-1">
                          {t('wholesale.colUnitCost')}
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          aria-label={`Unit cost for ${row.name}`}
                          value={row.unitCost}
                          onChange={(e) =>
                            updateItemField(row.barcode, 'unitCost', Number(e.target.value))
                          }
                          className="w-full h-10 px-2 text-right text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                        />
                      </div>
                      <div className="text-right pb-1.5">
                        <div className="text-[10px] text-slate-500">{t('common.total')}</div>
                        <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                          {formatINR(row.lineTotal)}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Line Items Table (md+) */}
              <div className="hidden md:block border border-slate-200 rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                        <th className="py-2 px-3">{t('receipt.colItem')}</th>
                        <th className="py-2 px-3 text-right">{t('wholesale.colPurchasedQty')}</th>
                        <th className="py-2 px-3 text-right">{t('wholesale.colUnitCost')}</th>
                        <th className="py-2 px-3 text-right">{t('wholesale.colLineTotal')}</th>
                        <th className="py-2 px-3 text-right">
                          <span className="sr-only">Remove</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {items.map((row) => (
                        <tr key={row.barcode}>
                          <td className="py-2 px-3">
                            <div className="font-medium text-slate-900">{row.name}</div>
                            <div className="font-mono text-xs text-slate-500">{row.barcode}</div>
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              aria-label={`Quantity for ${row.name}`}
                              value={row.qty}
                              onChange={(e) =>
                                updateItemField(row.barcode, 'qty', Number(e.target.value))
                              }
                              className="w-20 h-8 px-2 text-right tabular-nums border border-slate-300 rounded outline-none focus:border-emerald-700"
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              aria-label={`Unit cost for ${row.name}`}
                              value={row.unitCost}
                              onChange={(e) =>
                                updateItemField(row.barcode, 'unitCost', Number(e.target.value))
                              }
                              className="w-24 h-8 px-2 text-right tabular-nums border border-slate-300 rounded outline-none focus:border-emerald-700"
                            />
                          </td>
                          <td className="py-2 px-3 text-right font-medium tabular-nums text-slate-900 whitespace-nowrap">
                            {formatINR(row.lineTotal)}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button
                              type="button"
                              aria-label={`Remove ${row.name}`}
                              onClick={() =>
                                setItems((prev) => prev.filter((item) => item.barcode !== row.barcode))
                              }
                              className="p-1 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div className="text-sm text-slate-700">
              {t('wholesale.invoiceTotal')}{' '}
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {formatINR(totalAmount)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="h-9 px-4 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-9 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg"
              >
                {saving
                  ? t('common.saving')
                  : editingBill
                    ? t('wholesale.updateBtn')
                    : t('wholesale.saveBtn')}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Mobile Bills Cards (< md) */}
      <div className="md:hidden space-y-2.5">
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="h-4 bg-slate-100 rounded animate-pulse w-2/3" />
              <div className="h-3 bg-slate-100 rounded animate-pulse w-1/2" />
            </div>
          ))
        ) : wholesaleBills.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl py-12 px-4 text-center">
            <p className="text-sm font-medium text-slate-900">{t('wholesale.emptyTitle')}</p>
            <p className="mt-1 text-xs text-slate-500">
              {t('wholesale.emptyHint')}
            </p>
          </div>
        ) : (
          wholesaleBills.map((bill) => (
            <div
              key={bill.id}
              className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {bill.supplierName}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums">
                    <span>{bill.date}</span>
                    {bill.invoiceNo && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">Inv #{bill.invoiceNo}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>
                      {bill.items.length} {bill.items.length === 1 ? t('common.item') : t('common.items')}
                    </span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                    {formatINR(bill.totalAmount)}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => openEditForm(bill)}
                  aria-label={`Edit bill from ${bill.supplierName}`}
                  className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {t('common.edit')}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleDelete(bill)}
                  aria-label={`Delete bill from ${bill.supplierName}`}
                  className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {t('common.delete')}
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Desktop Bills List (md+) */}
      <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4 whitespace-nowrap">{t('common.date')}</th>
                <th className="py-2.5 px-4">{t('wholesale.colSupplier')}</th>
                <th className="py-2.5 px-4 whitespace-nowrap">{t('wholesale.labelInvoice')}</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">{t('sales.colItems')}</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">{t('wholesale.colTotalAmount')}</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                Array.from({ length: 3 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="py-3.5 px-4">
                      <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              ) : wholesaleBills.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-14 px-4 text-center">
                    <p className="text-sm font-medium text-slate-900">{t('wholesale.emptyTitle')}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {t('wholesale.emptyHint')}
                    </p>
                  </td>
                </tr>
              ) : (
                wholesaleBills.map((bill) => (
                  <tr key={bill.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {bill.date}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{bill.supplierName}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {bill.invoiceNo || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-slate-600 whitespace-nowrap">
                      {bill.items.length}
                    </td>
                    <td className="py-2.5 px-4 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {formatINR(bill.totalAmount)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => openEditForm(bill)}
                          aria-label={`Edit bill from ${bill.supplierName}`}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDelete(bill)}
                          aria-label={`Delete bill from ${bill.supplierName}`}
                          className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <CameraBarcodeScanner
        open={cameraOpen}
        mode="continuous"
        title={t('wholesale.scannerTitle')}
        subtitle={t('wholesale.scannerSubtitle')}
        onScan={handleCameraScan}
        onClose={() => setCameraOpen(false)}
      />
    </div>
  );
}
