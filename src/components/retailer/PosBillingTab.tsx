import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Minus, Plus, Printer, ScanLine, Trash2 } from 'lucide-react';
import { CameraBarcodeScanner, ScanFeedback } from '../CameraBarcodeScanner';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import { saveSalesBillWithStockDeduction } from '../../lib/firestoreOps';
import { MergedProduct, PaymentMode, SalesBill, SalesBillItem, UserProfile } from '../../types/models';
import {
  addOrIncrementCartItem,
  computeSalesTotals,
  generateBillNo,
  updateCartItemPrice,
  updateCartItemQty,
} from '../../utils/billing';
import { formatINR } from '../../utils/format';
import { sanitizeBarcode, searchMergedProducts } from '../../utils/inventory';

interface PosBillingTabProps {
  uid: string;
  retailerMeta?: Pick<UserProfile, 'shopName' | 'shopCategory' | 'state' | 'city' | 'pincode'>;
  mergedMap: Map<string, MergedProduct>;
  existingBillsCount: number;
  loadingCatalog: boolean;
  onOptimisticPosSale?: (items: SalesBillItem[]) => void;
  onPrintBill: (bill: SalesBill) => void;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const PAYMENT_MODES: PaymentMode[] = ['Cash', 'UPI', 'Card'];

export function PosBillingTab({
  uid,
  retailerMeta,
  mergedMap,
  existingBillsCount,
  loadingCatalog,
  onOptimisticPosSale,
  onPrintBill,
  onNotify,
}: PosBillingTabProps) {
  const scannerRef = useRef<HTMLInputElement>(null);
  const [scanInput, setScanInput] = useState('');
  const [cart, setCart] = useState<SalesBillItem[]>([]);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('Cash');
  const [saving, setSaving] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const cartRef = useRef<SalesBillItem[]>([]);

  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  const totals = useMemo(() => computeSalesTotals(cart), [cart]);

  const suggestions = useMemo(() => {
    const q = scanInput.trim();
    if (!q) return [];
    // If exact barcode match exists, still allow dropdown if user is typing manually
    return searchMergedProducts(mergedMap, q, 'all', 8);
  }, [mergedMap, scanInput]);

  const focusScanner = useCallback(() => {
    scannerRef.current?.focus();
    scannerRef.current?.select();
  }, []);

  useEffect(() => {
    focusScanner();
  }, [focusScanner]);

  const addProductToCart = useCallback(
    (product: MergedProduct) => {
      setCart((prev) => addOrIncrementCartItem(prev, product, 1));
      setScanInput('');
      window.requestAnimationFrame(() => scannerRef.current?.focus());
    },
    [],
  );

  const handleScanSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = scanInput.trim();
    if (!raw) return;

    // 1. O(1) exact barcode lookup (hardware scanner path)
    const exact = mergedMap.get(raw) || mergedMap.get(sanitizeBarcode(raw));
    if (exact) {
      addProductToCart(exact);
      return;
    }

    // 2. Fallback to first matching name/brand/barcode search result
    if (suggestions.length > 0) {
      addProductToCart(suggestions[0]);
      return;
    }

    onNotify('error', `Barcode "${raw}" not found in Global or Custom inventory.`);
    scannerRef.current?.select();
  };

  const handleCameraScan = useCallback(
    (code: string): ScanFeedback => {
      const exact = mergedMap.get(code) || mergedMap.get(sanitizeBarcode(code));
      if (!exact) {
        onNotify('error', `Barcode "${code}" not found in Global or Custom inventory.`);
        return {
          status: 'not_found',
          title: `Not found: ${code}`,
          subtitle: 'Not in Global or Custom inventory',
          barcode: code,
        };
      }
      const nextCart = addOrIncrementCartItem(cartRef.current, exact, 1);
      cartRef.current = nextCart;
      setCart(nextCart);
      const updatedLine = nextCart.find((item) => item.barcode === exact.barcode);
      const nextQty = updatedLine?.qty ?? 1;
      return {
        status: 'ok',
        title: `Added: ${exact.name}`,
        subtitle: `Qty ${nextQty} · ${formatINR(exact.sellingPrice)}`,
        barcode: exact.barcode,
      };
    },
    [mergedMap, onNotify],
  );

  const handleSaveAndPrint = useCallback(async () => {
    if (cart.length === 0 || saving) return;
    setSaving(true);
    try {
      const billNo = generateBillNo(existingBillsCount);
      const saved = await saveSalesBillWithStockDeduction(
        uid,
        billNo,
        cart,
        paymentMode,
        mergedMap,
        retailerMeta,
      );
      onOptimisticPosSale?.(saved.items);
      setCart([]);
      setPaymentMode('Cash');
      onNotify('success', `Bill ${saved.billNo} saved (${formatINR(saved.grandTotal)}).`);
      onPrintBill(saved);
      window.requestAnimationFrame(() => scannerRef.current?.focus());
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSaving(false);
    }
  }, [cart, existingBillsCount, mergedMap, onNotify, onOptimisticPosSale, onPrintBill, paymentMode, retailerMeta, saving, uid]);

  // Keyboard shortcuts: F2 to focus scanner, Ctrl+P / Cmd+P to Save & Print
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        focusScanner();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        if (cart.length > 0) {
          e.preventDefault();
          void handleSaveAndPrint();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cart.length, focusScanner, handleSaveAndPrint]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Barcode Scanner + Active Bill Table */}
      <div className="lg:col-span-8 space-y-4">
        <div className="relative bg-white border border-slate-200 rounded-xl p-4">
          <form onSubmit={handleScanSubmit} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <ScanLine className="w-4 h-4 text-emerald-700 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="pos-scanner" className="sr-only">
                Scan barcode or search product
              </label>
              <input
                ref={scannerRef}
                id="pos-scanner"
                type="text"
                autoComplete="off"
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                placeholder="Scan barcode or type product name... (F2 to focus, Enter to add)"
                className="w-full h-12 pl-10 pr-4 text-sm font-medium bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setCameraOpen(true)}
              aria-label="Open camera barcode scanner"
              className="h-12 px-4 text-sm font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Camera className="w-4 h-4" />
              Camera Scan
            </button>
            <button
              type="submit"
              className="h-12 px-5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Add item
            </button>
          </form>

          {suggestions.length > 0 && (
            <div
              role="listbox"
              aria-label="Matching products"
              className="mt-2 border border-slate-200 rounded-lg divide-y divide-slate-100 bg-white overflow-hidden"
            >
              {suggestions.map((product) => (
                <button
                  key={product.barcode}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => addProductToCart(product)}
                  className="w-full px-3.5 py-2.5 text-left hover:bg-emerald-50/60 flex items-center justify-between gap-4 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">
                      {product.name}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      <span className="font-mono">{product.barcode}</span>
                      {' · '}
                      <span>{product.source === 'global' ? 'Global' : 'Custom'}</span>
                      {' · '}
                      <span className="tabular-nums">Stock {product.stockQty}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="text-sm font-semibold text-slate-900">
                      {formatINR(product.sellingPrice)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      MRP {formatINR(product.mrp, true)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Active Bill Table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4">Item</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">MRP</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">Qty</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Price (₹)</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">Line total</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {cart.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-16 px-4 text-center">
                      <p className="text-sm font-medium text-slate-900">
                        {loadingCatalog
                          ? 'Syncing catalog...'
                          : mergedMap.size === 0
                            ? 'Your catalog is currently empty'
                            : 'Ready to scan'}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {mergedMap.size === 0
                          ? 'Add custom products in My Inventory or ask your Super Admin to populate Global Inventory.'
                          : 'Scan a barcode or search by name above to add items to this bill.'}
                      </p>
                    </td>
                  </tr>
                ) : (
                  cart.map((item) => {
                    const live = mergedMap.get(item.barcode);
                    const lowAfterSale = live ? live.stockQty - item.qty < 0 : false;
                    return (
                      <tr key={item.barcode} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900 leading-snug">{item.name}</div>
                          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                            <span className="font-mono">{item.barcode}</span>
                            {live && (
                              <>
                                {' · '}
                                <span className={lowAfterSale ? 'text-amber-700 font-medium' : ''}>
                                  Stock {live.stockQty}
                                </span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-xs text-slate-500 whitespace-nowrap">
                          {formatINR(item.mrp)}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="inline-flex items-center border border-slate-200 rounded-lg overflow-hidden bg-white mx-auto">
                            <button
                              type="button"
                              aria-label={`Decrease quantity for ${item.name}`}
                              onClick={() =>
                                setCart((prev) =>
                                  updateCartItemQty(prev, item.barcode, item.qty - 1),
                                )
                              }
                              className="w-7 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              aria-label={`Quantity for ${item.name}`}
                              value={item.qty}
                              onChange={(e) =>
                                setCart((prev) =>
                                  updateCartItemQty(prev, item.barcode, Number(e.target.value)),
                                )
                              }
                              className="w-12 h-8 text-center text-sm font-medium tabular-nums border-x border-slate-200 outline-none focus:bg-emerald-50"
                            />
                            <button
                              type="button"
                              aria-label={`Increase quantity for ${item.name}`}
                              onClick={() =>
                                setCart((prev) =>
                                  updateCartItemQty(prev, item.barcode, item.qty + 1),
                                )
                              }
                              className="w-7 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            aria-label={`Selling price for ${item.name}`}
                            value={item.sellingPrice}
                            onChange={(e) =>
                              setCart((prev) =>
                                updateCartItemPrice(prev, item.barcode, Number(e.target.value)),
                              )
                            }
                            className="w-24 h-8 px-2 text-right text-sm font-medium tabular-nums bg-white border border-slate-200 rounded-lg outline-none focus:border-emerald-700"
                          />
                        </td>
                        <td className="py-2.5 px-4 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {formatINR(item.lineTotal)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            aria-label={`Remove ${item.name}`}
                            onClick={() =>
                              setCart((prev) => prev.filter((row) => row.barcode !== item.barcode))
                            }
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Right: Summary & Save/Print Panel */}
      <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-5 lg:sticky lg:top-20">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Bill summary</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {cart.length} {cart.length === 1 ? 'item' : 'items'} · {totals.totalQty} total qty
          </p>
        </div>

        <div className="space-y-2.5 border-y border-slate-100 py-4 text-sm">
          <div className="flex items-center justify-between text-slate-600">
            <span>Subtotal</span>
            <span className="tabular-nums font-medium text-slate-900">
              {formatINR(totals.grandTotal)}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <span>Customer MRP savings</span>
            <span className="tabular-nums text-emerald-700 font-medium">
              {formatINR(totals.mrpSavings)}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <span>Est. bill profit</span>
            <span
              className={`tabular-nums font-medium ${
                totals.profit < 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {formatINR(totals.profit)}
            </span>
          </div>
          <div className="flex items-baseline justify-between pt-2 border-t border-slate-100">
            <span className="text-sm font-semibold text-slate-900">Grand total</span>
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
              {formatINR(totals.grandTotal)}
            </span>
          </div>
        </div>

        <div>
          <div className="text-xs font-medium text-slate-700 mb-2">Payment mode</div>
          <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-lg">
            {PAYMENT_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setPaymentMode(mode)}
                className={`py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  paymentMode === mode
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={cart.length === 0 || saving}
            onClick={handleSaveAndPrint}
            className="w-full h-12 px-4 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 rounded-lg transition-colors whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            {saving ? 'Saving bill...' : 'Save & Print'}
          </button>

          {cart.length > 0 && (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setCart([]);
                focusScanner();
              }}
              className="w-full h-9 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
            >
              Clear current bill
            </button>
          )}
        </div>

        <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between gap-2">
          <span>F2 Focus scanner</span>
          <span>Enter Add item</span>
          <span>Ctrl+P Save &amp; Print</span>
        </div>
      </aside>

      <CameraBarcodeScanner
        open={cameraOpen}
        mode="continuous"
        title="POS Camera Scanner"
        subtitle="Scan items continuously to add to the current bill"
        onScan={handleCameraScan}
        onClose={() => {
          setCameraOpen(false);
          window.requestAnimationFrame(() => scannerRef.current?.focus());
        }}
      />
    </div>
  );
}
