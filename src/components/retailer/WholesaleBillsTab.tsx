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
      onNotify('error', 'Enter distributor / supplier name.');
      return;
    }
    const validItems = items.filter((item) => item.qty > 0);
    if (validItems.length === 0) {
      onNotify('error', 'Add at least one item with quantity greater than 0.');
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
        editingBill
          ? 'Wholesale bill updated and stock adjusted.'
          : 'Wholesale bill saved. Stock & unit costs updated.',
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
      onNotify('success', 'Wholesale bill deleted and stock reversed.');
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Saving or updating a purchase bill automatically adjusts stock and latest wholesale cost.
        </p>
        <button
          type="button"
          onClick={openNewForm}
          className="inline-flex items-center gap-1.5 h-10 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add wholesale bill
        </button>
      </div>

      {formOpen && (
        <form
          onSubmit={handleSave}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              {editingBill ? 'Edit wholesale bill' : 'New wholesale purchase bill'}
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
                Supplier / distributor *
              </label>
              <input
                id="wb-supplier"
                type="text"
                required
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="Distributor name"
                className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="wb-invoice" className="block text-xs font-medium text-slate-700 mb-1">
                Invoice no.
              </label>
              <input
                id="wb-invoice"
                type="text"
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
                placeholder="Optional invoice number"
                className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="wb-date" className="block text-xs font-medium text-slate-700 mb-1">
                Purchase date *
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
              Scan barcode or pick item from Global / Custom inventory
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
                  placeholder="Scan barcode or search product name, then press Enter..."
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
                <span className="hidden sm:inline">Scan</span>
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
                      Cost {formatINR(p.wholesaleCost)} · Stock {p.stockQty}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Line Items */}
          {items.length > 0 && (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                      <th className="py-2 px-3">Item</th>
                      <th className="py-2 px-3 text-right">Purchased qty</th>
                      <th className="py-2 px-3 text-right">Unit cost (₹)</th>
                      <th className="py-2 px-3 text-right">Line total</th>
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
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div className="text-sm text-slate-700">
              Invoice total:{' '}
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
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-9 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg"
              >
                {saving ? 'Saving...' : editingBill ? 'Update bill' : 'Save wholesale bill'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Bills List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4 whitespace-nowrap">Date</th>
                <th className="py-2.5 px-4">Supplier</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Invoice no.</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Items</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Total amount</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Actions</th>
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
                    <p className="text-sm font-medium text-slate-900">No wholesale bills recorded</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Record a distributor invoice above to stock up items and track purchase costs.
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
        title="Wholesale Bill Scanner"
        subtitle="Scan items continuously to add to this purchase bill"
        onScan={handleCameraScan}
        onClose={() => setCameraOpen(false)}
      />
    </div>
  );
}
