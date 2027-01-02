import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  Copy,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  Printer,
  ScanLine,
  Trash2,
  X,
} from 'lucide-react';
import { CameraBarcodeScanner, ScanFeedback } from '../CameraBarcodeScanner';
import { useLanguage } from '../../i18n/LanguageContext';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import { saveSalesBillWithStockDeduction, upsertCustomProduct } from '../../lib/firestoreOps';
import {
  CustomProduct,
  MergedProduct,
  PaymentMode,
  SalesBill,
  SalesBillItem,
  UserProfile,
} from '../../types/models';
import {
  addOrIncrementCartItem,
  addOrIncrementLooseCartItem,
  buildAdHocCartItem,
  buildLooseBarcode,
  buildWhatsAppShareUrl,
  calculateWeightPrice,
  computeSalesTotals,
  detectUnmatchedWeightShorthand,
  findExistingLooseProduct,
  formatReceiptQty,
  formatReceiptWeightCalculation,
  formatWhatsAppBillText,
  generateBillNo,
  getWeightUnitPair,
  isLooseProduct,
  normalizeIndianMobile,
  parseQuickAdditionalItems,
  roundQty,
  updateCartItemPrice,
  updateCartItemQty,
  validateOptionalIndianMobile,
} from '../../utils/billing';
import { formatINR, round2 } from '../../utils/format';
import { sanitizeBarcode, searchMergedProducts } from '../../utils/inventory';
import {
  markCameraPermissionGranted,
  markCameraSetupPrompted,
  queryCameraPermissionState,
  shouldShowOneTimeCameraSetupBanner,
} from '../../utils/cameraPermission';

interface PosBillingTabProps {
  uid: string;
  retailerMeta?: Pick<UserProfile, 'shopName' | 'shopCategory' | 'state' | 'city' | 'pincode'> &
    Partial<Pick<UserProfile, 'address' | 'phone' | 'gstin'>>;
  mergedMap: Map<string, MergedProduct>;
  existingBillsCount: number;
  loadingCatalog: boolean;
  onOptimisticPosSale?: (items: SalesBillItem[]) => void;
  onOptimisticCustomProduct?: (product: CustomProduct) => void;
  onExplicitPrintBill: (bill: SalesBill) => void;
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
  onOptimisticCustomProduct,
  onExplicitPrintBill,
  onNotify,
}: PosBillingTabProps) {
  const { lang, t } = useLanguage();
  const paymentLabel = useCallback(
    (mode: PaymentMode) =>
      mode === 'Cash'
        ? t('common.cash')
        : mode === 'UPI'
          ? t('common.upi')
          : mode === 'Card'
            ? t('common.card')
            : mode,
    [t],
  );
  const scannerRef = useRef<HTMLInputElement>(null);
  const customerMobileRef = useRef<HTMLInputElement>(null);
  const [scanInput, setScanInput] = useState('');
  const [cart, setCart] = useState<SalesBillItem[]>([]);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('Cash');
  const [customerPhoneInput, setCustomerPhoneInput] = useState('');
  const [lastSavedBill, setLastSavedBill] = useState<SalesBill | null>(null);
  const [copiedWhatsApp, setCopiedWhatsApp] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [showCameraSetupBanner, setShowCameraSetupBanner] = useState(() => {
    const isMobile = typeof window !== 'undefined' ? window.innerWidth < 768 : false;
    return shouldShowOneTimeCameraSetupBanner({ isMobileViewport: isMobile });
  });

  // Quick Loose / Additional Item state
  const [looseMode, setLooseMode] = useState<'quick' | 'weight' | 'structured'>('quick');
  const [saveLooseToInventory, setSaveLooseToInventory] = useState(true);
  const [quickLooseInput, setQuickLooseInput] = useState('');
  const [looseName, setLooseName] = useState('');
  const [loosePrice, setLoosePrice] = useState('');
  const [looseQty, setLooseQty] = useState('1');
  const [looseCost, setLooseCost] = useState('');

  // By Weight (g / kg / ml / ltr) quick helper state & per-cart-row unit display mode
  const [weightItemBarcode, setWeightItemBarcode] = useState('');
  const [weightAmountInput, setWeightAmountInput] = useState('');
  const [weightUnitMode, setWeightUnitMode] = useState<'sub' | 'base'>('sub');
  const [cartWeightMode, setCartWeightMode] = useState<Record<string, 'base' | 'sub'>>({});

  const cartRef = useRef<SalesBillItem[]>([]);

  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  // Weight/volume eligible products (kg / ltr) sorted with loose items first
  const weightProducts = useMemo(() => {
    const list: MergedProduct[] = [];
    for (const product of mergedMap.values()) {
      if (getWeightUnitPair(product.unit) && (product.sellingPrice > 0 || product.mrp > 0)) {
        list.push(product);
      }
    }
    return list.sort((a, b) => {
      const aLoose = isLooseProduct(a) ? 0 : 1;
      const bLoose = isLooseProduct(b) ? 0 : 1;
      if (aLoose !== bLoose) return aLoose - bLoose;
      return a.name.localeCompare(b.name);
    });
  }, [mergedMap]);

  const activeWeightProduct = useMemo(() => {
    if (weightProducts.length === 0) return null;
    if (weightItemBarcode) {
      const found = weightProducts.find((p) => p.barcode === weightItemBarcode);
      if (found) return found;
    }
    return weightProducts[0];
  }, [weightItemBarcode, weightProducts]);

  const activeWeightPair = useMemo(
    () => (activeWeightProduct ? getWeightUnitPair(activeWeightProduct.unit) : null),
    [activeWeightProduct],
  );

  const weightPreview = useMemo(() => {
    if (!activeWeightProduct || !activeWeightPair) return null;
    const rawAmount = Number(weightAmountInput);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) return null;
    const rate =
      activeWeightProduct.sellingPrice > 0
        ? activeWeightProduct.sellingPrice
        : activeWeightProduct.mrp;
    const enteredUnit = weightUnitMode === 'sub' ? activeWeightPair.sub : activeWeightPair.base;
    return calculateWeightPrice(rate, rawAmount, enteredUnit, activeWeightPair.base);
  }, [activeWeightPair, activeWeightProduct, weightAmountInput, weightUnitMode]);

  const quickWeightPreview = useMemo(() => {
    const trimmed = quickLooseInput.trim();
    if (!trimmed) return [];
    return parseQuickAdditionalItems(trimmed, mergedMap).filter((item) => item.fromCatalogWeight);
  }, [mergedMap, quickLooseInput]);

  const totals = useMemo(() => computeSalesTotals(cart), [cart]);
  const mobileValidation = useMemo(
    () => validateOptionalIndianMobile(customerPhoneInput),
    [customerPhoneInput],
  );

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

  // Only auto-focus scanner input on desktop/hardware-scanner viewports so phones don't pop the virtual keyboard on load
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      focusScanner();
    }
  }, [focusScanner]);

  // Silently hide one-time mobile camera setup banner if camera permission is already granted
  useEffect(() => {
    if (!showCameraSetupBanner) return;
    let active = true;
    void queryCameraPermissionState().then((state) => {
      if (!active) return;
      if (state === 'granted') {
        markCameraPermissionGranted();
        setShowCameraSetupBanner(false);
      }
    });
    return () => {
      active = false;
    };
  }, [showCameraSetupBanner]);

  const handleDismissCameraSetup = () => {
    markCameraSetupPrompted();
    setShowCameraSetupBanner(false);
  };

  const handleEnableCameraFromSetup = () => {
    markCameraSetupPrompted();
    setShowCameraSetupBanner(false);
    setCameraOpen(true);
  };

  const scrollToCustomerMobile = () => {
    const el = customerMobileRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => el.focus(), 220);
  };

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

    onNotify('error', t('pos.toastNotFound', { query: raw }));
    scannerRef.current?.select();
  };

  const addLooseEntriesToBillAndInventory = useCallback(
    (
      entries: Array<{
        name: string;
        sellingPrice: number;
        qty: number;
        costPrice?: number;
      }>,
    ) => {
      const workingMap = new Map<string, MergedProduct>(mergedMap);
      const productsToPersist: Omit<CustomProduct, 'updatedAtMs'>[] = [];
      let nextCart = cartRef.current;
      let syncedCount = 0;

      for (const entry of entries) {
        const cleanName = entry.name.trim();
        const sellingPrice = round2(Math.max(0, entry.sellingPrice));
        const qty = round2(Math.max(0.01, entry.qty));
        if (!cleanName || sellingPrice <= 0) continue;

        const existing = findExistingLooseProduct(workingMap, cleanName);
        const barcode = existing
          ? existing.barcode
          : buildLooseBarcode(cleanName, workingMap);
        const resolvedCost =
          entry.costPrice !== undefined && Number.isFinite(entry.costPrice) && entry.costPrice > 0
            ? round2(entry.costPrice)
            : round2(existing?.wholesaleCost ?? 0);
        const resolvedMrp =
          existing && existing.mrp > 0
            ? round2(Math.max(existing.mrp, sellingPrice))
            : sellingPrice;

        const resolvedUnit = existing?.unit || 'kg';
        const linkedToInventory = Boolean(existing || saveLooseToInventory);

        const line = buildAdHocCartItem({
          barcode,
          name: existing?.name || cleanName,
          sellingPrice,
          qty,
          costPrice: resolvedCost,
          mrp: resolvedMrp,
          unit: resolvedUnit,
          isAdHoc: !linkedToInventory,
        });
        nextCart = addOrIncrementLooseCartItem(nextCart, line);

        if (saveLooseToInventory) {
          const priceChanged = existing ? round2(existing.sellingPrice) !== sellingPrice : true;
          const costChanged =
            existing &&
            entry.costPrice !== undefined &&
            entry.costPrice > 0 &&
            round2(existing.wholesaleCost) !== resolvedCost;

          if (!existing || priceChanged || costChanged) {
            const payload: Omit<CustomProduct, 'updatedAtMs'> = {
              barcode,
              name: existing?.name || cleanName,
              brand: existing?.brand || 'Loose',
              category: existing?.category || 'Loose',
              mrp: resolvedMrp,
              sellingPrice,
              wholesaleCost: resolvedCost,
              mfgDate: existing?.mfgDate || '',
              expiryDate: existing?.expiryDate || '',
              stockQty: existing ? round2(existing.stockQty) : 0,
              unit: existing?.unit || 'kg',
              itemKind: 'loose',
            };
            const nowMs = Date.now();
            productsToPersist.push(payload);
            syncedCount++;
            onOptimisticCustomProduct?.({
              ...payload,
              updatedAtMs: nowMs,
            });
            workingMap.set(barcode, {
              barcode,
              source: 'custom',
              itemKind: 'loose',
              name: payload.name,
              brand: payload.brand,
              category: payload.category,
              mrp: payload.mrp,
              basePrice: payload.wholesaleCost,
              sellingPrice: payload.sellingPrice,
              wholesaleCost: payload.wholesaleCost,
              stockQty: payload.stockQty,
              mfgDate: payload.mfgDate,
              expiryDate: payload.expiryDate,
              unit: payload.unit,
              hasOverride: false,
              updatedAtMs: nowMs,
            });
          }
        }
      }

      cartRef.current = nextCart;
      setCart(nextCart);

      if (productsToPersist.length > 0) {
        void Promise.allSettled(
          productsToPersist.map((payload) => upsertCustomProduct(uid, payload)),
        ).then((results) => {
          const failed = results.find((r) => r.status === 'rejected');
          if (failed && failed.status === 'rejected') {
            onNotify(
              'error',
              `Item billed, but Loose Inventory sync failed: ${parseReadableFirestoreError(failed.reason)}`,
            );
          }
        });
      }

      return { addedCount: entries.length, syncedCount };
    },
    [mergedMap, onNotify, onOptimisticCustomProduct, saveLooseToInventory, uid],
  );

  const handleQuickLooseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseQuickAdditionalItems(quickLooseInput, mergedMap);
    if (parsed.length === 0) {
      const missingWeight = detectUnmatchedWeightShorthand(quickLooseInput, mergedMap);
      if (missingWeight.length > 0) {
        onNotify(
          'error',
          `Set a per-kg / per-ltr rate for "${missingWeight[0]}" in Loose Inventory first, or enter e.g. "${missingWeight[0]} 50 rs".`,
        );
        return;
      }
      onNotify(
        'error',
        'Try formats like "Maida 250 g", "Maida 50 rs, Rava 50 rs", or "Sugar 1.5 kg".',
      );
      return;
    }

    const weightEntries = parsed.filter((entry) => entry.fromCatalogWeight && entry.matchedBarcode);
    const manualEntries = parsed.filter((entry) => !(entry.fromCatalogWeight && entry.matchedBarcode));

    let nextCart = cartRef.current;
    const modeUpdates: Record<string, 'base' | 'sub'> = {};

    for (const entry of weightEntries) {
      const matched = entry.matchedBarcode ? mergedMap.get(entry.matchedBarcode) : undefined;
      if (!matched) continue;
      nextCart = addOrIncrementCartItem(nextCart, matched, entry.qty);
      if (entry.qty < 1 && getWeightUnitPair(matched.unit)) {
        modeUpdates[matched.barcode] = 'sub';
      }
    }

    if (weightEntries.length > 0) {
      cartRef.current = nextCart;
      setCart(nextCart);
      if (Object.keys(modeUpdates).length > 0) {
        setCartWeightMode((prev) => ({ ...prev, ...modeUpdates }));
      }
    }

    let syncedCount = 0;
    if (manualEntries.length > 0) {
      const res = addLooseEntriesToBillAndInventory(
        manualEntries.map((entry) => ({
          name: entry.name,
          sellingPrice: entry.sellingPrice,
          qty: entry.qty,
        })),
      );
      syncedCount = res.syncedCount;
    }

    setQuickLooseInput('');
    if (weightEntries.length === 1 && manualEntries.length === 0) {
      const single = weightEntries[0];
      const qtyLabel = formatReceiptQty(single.qty, single.unit);
      onNotify(
        'success',
        `Added ${single.name}: ${qtyLabel} × ${formatINR(single.sellingPrice)}/${single.unit || 'kg'} = ${formatINR(single.lineTotal)}.`,
      );
      return;
    }
    const totalAdded = weightEntries.length + manualEntries.length;
    onNotify(
      'success',
      syncedCount > 0
        ? `Added ${totalAdded} loose item${totalAdded === 1 ? '' : 's'} & synced to Loose Inventory.`
        : `Added ${totalAdded} item${totalAdded === 1 ? '' : 's'} to bill.`,
    );
  };

  const handleWeightHelperSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWeightProduct || !activeWeightPair) {
      onNotify('error', 'Add a per-kg or per-ltr item in Loose Inventory first.');
      return;
    }
    if (!weightPreview) {
      onNotify(
        'error',
        `Enter a valid weight/volume in ${weightUnitMode === 'sub' ? activeWeightPair.sub : activeWeightPair.base}.`,
      );
      return;
    }
    const nextCart = addOrIncrementCartItem(cartRef.current, activeWeightProduct, weightPreview.qty);
    cartRef.current = nextCart;
    setCart(nextCart);
    setCartWeightMode((prev) => ({
      ...prev,
      [activeWeightProduct.barcode]: weightUnitMode,
    }));
    setWeightAmountInput('');
    onNotify(
      'success',
      `Added ${activeWeightProduct.name}: ${formatReceiptQty(weightPreview.qty, activeWeightPair.base)} × ${formatINR(weightPreview.sellingPrice)}/${activeWeightPair.base} = ${formatINR(weightPreview.lineTotal)}.`,
    );
  };

  const handleStructuredLooseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const name = looseName.trim();
    const price = Number(loosePrice);
    const qty = Number(looseQty || 1);
    const cost = looseCost.trim() ? Number(looseCost) : undefined;

    if (!name) {
      onNotify('error', 'Enter a loose item name (e.g., Maida or Loose Atta).');
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      onNotify('error', 'Enter a valid selling price greater than 0.');
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      onNotify('error', 'Enter a valid quantity greater than 0.');
      return;
    }

    const { syncedCount } = addLooseEntriesToBillAndInventory([
      {
        name,
        sellingPrice: price,
        qty,
        costPrice: cost !== undefined && Number.isFinite(cost) && cost >= 0 ? cost : undefined,
      },
    ]);
    setLooseName('');
    setLoosePrice('');
    setLooseQty('1');
    setLooseCost('');
    onNotify(
      'success',
      syncedCount > 0
        ? `Added "${name}" & synced to Loose Inventory.`
        : `Added "${name}" to bill.`,
    );
  };

  const handleCameraScan = useCallback(
    (code: string): ScanFeedback => {
      const exact = mergedMap.get(code) || mergedMap.get(sanitizeBarcode(code));
      if (!exact) {
        onNotify('error', t('pos.toastNotFound', { query: code }));
        return {
          status: 'not_found',
          title: t('pos.toastNotFoundBarcode', { code }),
          subtitle: t('pos.toastAddToInventory'),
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
        title: t('pos.toastAdded', { name: exact.name }),
        subtitle: `${t('pos.tableQty')} ${nextQty} · ${formatINR(exact.sellingPrice)}`,
        barcode: exact.barcode,
      };
    },
    [mergedMap, onNotify, t],
  );

  const lastSavedWhatsApp = useMemo(() => {
    if (!lastSavedBill) return null;
    const phoneCheck = validateOptionalIndianMobile(lastSavedBill.customerPhone || '');
    const normalizedPhone = phoneCheck.valid ? phoneCheck.normalized : '';
    const messageText = formatWhatsAppBillText(lastSavedBill, retailerMeta, lang);
    const shareUrl = normalizedPhone ? buildWhatsAppShareUrl(normalizedPhone, messageText) : '';
    return { normalizedPhone, messageText, shareUrl };
  }, [lastSavedBill, retailerMeta, lang]);

  const handleCopyWhatsAppText = useCallback(async () => {
    if (!lastSavedWhatsApp?.messageText) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(lastSavedWhatsApp.messageText);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = lastSavedWhatsApp.messageText;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedWhatsApp(true);
      onNotify('success', t('pos.toastCopied'));
      window.setTimeout(() => setCopiedWhatsApp(false), 2000);
    } catch {
      onNotify('error', t('pos.toastCopyError'));
    }
  }, [lastSavedWhatsApp, onNotify, t]);

  const handleSaveBill = useCallback(async () => {
    if (cart.length === 0 || saving) return;

    const phoneCheck = validateOptionalIndianMobile(customerPhoneInput);
    if (!phoneCheck.valid) {
      onNotify('error', t('pos.toastInvalidMobile'));
      return;
    }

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
        phoneCheck.normalized || undefined,
      );
      onOptimisticPosSale?.(saved.items);
      setCart([]);
      setPaymentMode('Cash');
      setCustomerPhoneInput('');
      setCopiedWhatsApp(false);
      setLastSavedBill(saved);
      onNotify(
        'success',
        t('pos.toastBillSaved', { billNo: saved.billNo, total: formatINR(saved.grandTotal) }),
      );
      if (typeof window !== 'undefined' && window.innerWidth >= 768) {
        window.requestAnimationFrame(() => scannerRef.current?.focus());
      }
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSaving(false);
    }
  }, [
    cart,
    customerPhoneInput,
    existingBillsCount,
    mergedMap,
    onNotify,
    onOptimisticPosSale,
    paymentMode,
    retailerMeta,
    saving,
    t,
    uid,
  ]);

  // Keyboard shortcuts: F2 to focus scanner, Ctrl+S / Cmd+S to Save Bill
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        focusScanner();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (cart.length > 0) {
          e.preventDefault();
          void handleSaveBill();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cart.length, focusScanner, handleSaveBill]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start pb-28 md:pb-0">
      {/* Left: One-Time Mobile Camera Setup + Barcode Scanner + Quick Loose Items + Active Bill */}
      <div className="lg:col-span-8 space-y-3.5 sm:space-y-4">
        {/* One-Time First-Open Mobile Camera Setup Banner (never auto-opens camera) */}
        {showCameraSetupBanner && (
          <div className="md:hidden bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Camera className="w-4 h-4 text-emerald-700 shrink-0" />
              <p className="text-xs font-medium text-emerald-950 leading-snug">
                {t('pos.cameraSetupBanner')}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleEnableCameraFromSetup}
                className="min-h-[36px] px-2.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap transition-colors"
              >
                {t('pos.enableCamera')}
              </button>
              <button
                type="button"
                onClick={handleDismissCameraSetup}
                className="min-h-[36px] px-2 text-xs font-medium text-emerald-800 hover:bg-emerald-100 rounded-lg whitespace-nowrap transition-colors"
              >
                {t('pos.later')}
              </button>
            </div>
          </div>
        )}

        <div className="relative bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3">
          <form onSubmit={handleScanSubmit} className="flex flex-col sm:flex-row gap-2 sm:gap-2.5">
            <div className="relative flex-1">
              <ScanLine className="w-4 h-4 text-emerald-700 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="pos-scanner" className="sr-only">
                {t('pos.scanPlaceholder')}
              </label>
              <input
                ref={scannerRef}
                id="pos-scanner"
                type="text"
                autoComplete="off"
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                placeholder={t('pos.scanPlaceholder')}
                className="w-full h-11 sm:h-12 pl-10 pr-4 text-sm font-medium bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
              />
            </div>
            <div className="grid grid-cols-2 sm:flex gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (showCameraSetupBanner) {
                    markCameraSetupPrompted();
                    setShowCameraSetupBanner(false);
                  }
                  setCameraOpen(true);
                }}
                aria-label={t('pos.cameraScan')}
                className="h-11 sm:h-12 px-3 sm:px-4 text-sm font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Camera className="w-4 h-4" />
                {t('pos.cameraScan')}
              </button>
              <button
                type="submit"
                className="h-11 sm:h-12 px-4 sm:px-5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
              >
                {t('pos.addItem')}
              </button>
            </div>
          </form>

          {suggestions.length > 0 && (
            <div
              role="listbox"
              aria-label="Matching products"
              className="border border-slate-200 rounded-lg divide-y divide-slate-100 bg-white overflow-hidden"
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
                      <span>
                        {product.source === 'global'
                          ? t('common.global')
                          : isLooseProduct(product)
                            ? t('common.loose')
                            : t('common.custom')}
                      </span>
                      {' · '}
                      <span className="tabular-nums">
                        {t('common.stock')} {product.stockQty} {product.unit}
                      </span>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="text-sm font-semibold text-slate-900">
                      {formatINR(product.sellingPrice)}
                      {getWeightUnitPair(product.unit) && (
                        <span className="text-[11px] font-normal text-slate-500">
                          /{getWeightUnitPair(product.unit)!.base}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {t('common.mrp')} {formatINR(product.mrp, true)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Fast "+ Loose / Extra Item" Strip */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-amber-900 inline-flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-amber-700" />
                {t('pos.looseHeading')}
              </span>
              <div
                role="tablist"
                aria-label="Loose item entry mode"
                className="inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg"
              >
                {(
                  [
                    ['quick', t('pos.looseModeQuick')],
                    ['weight', t('pos.looseModeWeight')],
                    ['structured', t('pos.looseModeForm')],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={looseMode === mode}
                    onClick={() => setLooseMode(mode)}
                    className={`min-h-[30px] px-2.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                      looseMode === mode
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {looseMode === 'quick' ? (
              <div className="space-y-1.5">
                <form onSubmit={handleQuickLooseSubmit} className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={quickLooseInput}
                    onChange={(e) => setQuickLooseInput(e.target.value)}
                    placeholder={t('pos.quickLoosePlaceholder')}
                    aria-label="Quick loose items shorthand"
                    className="flex-1 h-11 sm:h-10 px-3 text-sm sm:text-xs bg-amber-50/40 border border-amber-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-amber-500 outline-none"
                  />
                  <button
                    type="submit"
                    className="min-h-[44px] sm:h-10 px-4 text-sm sm:text-xs font-semibold text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {t('pos.addShort')}
                  </button>
                </form>
                <p className="text-[11px] text-slate-500">{t('pos.weightHint')}</p>
                {quickWeightPreview.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 tabular-nums">
                    {quickWeightPreview.map((item, idx) => (
                      <span key={`${item.matchedBarcode ?? item.name}-${idx}`} className="font-medium">
                        {item.name}: {formatReceiptQty(item.qty, item.unit)} × {formatINR(item.sellingPrice)}/
                        {item.unit || 'kg'} = <strong>{formatINR(item.lineTotal)}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : looseMode === 'weight' ? (
              weightProducts.length === 0 ? (
                <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
                  {t('pos.noWeightProducts')}
                </div>
              ) : (
                <div className="space-y-2">
                  <form
                    onSubmit={handleWeightHelperSubmit}
                    className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center"
                  >
                    <select
                      aria-label="Select weight or volume item"
                      value={activeWeightProduct?.barcode ?? ''}
                      onChange={(e) => setWeightItemBarcode(e.target.value)}
                      className="col-span-2 sm:col-span-5 h-11 sm:h-10 px-2.5 text-sm sm:text-xs font-medium bg-amber-50/40 border border-amber-200 rounded-lg text-slate-900 focus:bg-white focus:border-amber-500 outline-none"
                    >
                      {weightProducts.map((p) => {
                        const pair = getWeightUnitPair(p.unit)!;
                        const rate = p.sellingPrice > 0 ? p.sellingPrice : p.mrp;
                        return (
                          <option key={p.barcode} value={p.barcode}>
                            {p.name} ({formatINR(rate, true)}/{pair.base})
                          </option>
                        );
                      })}
                    </select>
                    <input
                      type="number"
                      min="0.001"
                      step="any"
                      inputMode="decimal"
                      value={weightAmountInput}
                      onChange={(e) => setWeightAmountInput(e.target.value)}
                      placeholder={weightUnitMode === 'sub' ? 'e.g. 250' : 'e.g. 1.5'}
                      aria-label={`Enter weight in ${weightUnitMode === 'sub' ? activeWeightPair?.sub : activeWeightPair?.base}`}
                      className="sm:col-span-3 h-11 sm:h-10 px-2.5 text-sm sm:text-xs font-semibold tabular-nums bg-amber-50/40 border border-amber-200 rounded-lg focus:bg-white focus:border-amber-500 outline-none"
                    />
                    <div
                      role="group"
                      aria-label="Weight unit toggle"
                      className="sm:col-span-2 inline-flex h-11 sm:h-10 border border-amber-200 rounded-lg overflow-hidden bg-white"
                    >
                      <button
                        type="button"
                        onClick={() => setWeightUnitMode('sub')}
                        className={`flex-1 text-xs font-semibold transition-colors ${
                          weightUnitMode === 'sub'
                            ? 'bg-emerald-700 text-white'
                            : 'text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {activeWeightPair?.sub ?? 'g'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setWeightUnitMode('base')}
                        className={`flex-1 text-xs font-semibold transition-colors border-l border-amber-200 ${
                          weightUnitMode === 'base'
                            ? 'bg-emerald-700 text-white'
                            : 'text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {activeWeightPair?.base ?? 'kg'}
                      </button>
                    </div>
                    <button
                      type="submit"
                      className="col-span-2 sm:col-span-2 min-h-[44px] sm:h-10 px-3 text-sm sm:text-xs font-semibold text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-200 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {t('pos.addShort')}
                    </button>
                  </form>
                  {weightPreview && activeWeightProduct && activeWeightPair && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 tabular-nums">
                      <span className="font-medium">
                        {formatReceiptQty(weightPreview.qty, activeWeightPair.base)} ×{' '}
                        {formatINR(weightPreview.sellingPrice)}/{activeWeightPair.base}
                      </span>
                      <span className="font-bold font-mono text-emerald-800">
                        = {formatINR(weightPreview.lineTotal)}
                      </span>
                    </div>
                  )}
                </div>
              )
            ) : (
              <form
                onSubmit={handleStructuredLooseSubmit}
                className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center"
              >
                <input
                  type="text"
                  value={looseName}
                  onChange={(e) => setLooseName(e.target.value)}
                  placeholder={t('pos.looseNamePlaceholder')}
                  aria-label="Loose item name"
                  className="col-span-2 sm:col-span-4 h-11 sm:h-10 px-3 text-sm sm:text-xs bg-amber-50/40 border border-amber-200 rounded-lg focus:bg-white focus:border-amber-500 outline-none"
                />
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={loosePrice}
                  onChange={(e) => setLoosePrice(e.target.value)}
                  placeholder={t('pos.loosePricePlaceholder')}
                  aria-label="Loose item selling price"
                  className="sm:col-span-2 h-11 sm:h-10 px-2.5 text-sm sm:text-xs tabular-nums bg-amber-50/40 border border-amber-200 rounded-lg focus:bg-white focus:border-amber-500 outline-none"
                />
                <input
                  type="number"
                  min="0.001"
                  step="any"
                  inputMode="decimal"
                  value={looseQty}
                  onChange={(e) => setLooseQty(e.target.value)}
                  placeholder={t('pos.looseQtyPlaceholder')}
                  aria-label="Loose item quantity"
                  className="sm:col-span-2 h-11 sm:h-10 px-2.5 text-sm sm:text-xs tabular-nums bg-amber-50/40 border border-amber-200 rounded-lg focus:bg-white focus:border-amber-500 outline-none"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={looseCost}
                  onChange={(e) => setLooseCost(e.target.value)}
                  placeholder={t('pos.looseCostPlaceholder')}
                  aria-label="Loose item optional cost"
                  className="sm:col-span-2 h-11 sm:h-10 px-2.5 text-sm sm:text-xs tabular-nums bg-amber-50/40 border border-amber-200 rounded-lg focus:bg-white focus:border-amber-500 outline-none"
                />
                <button
                  type="submit"
                  className="col-span-2 sm:col-span-2 min-h-[44px] sm:h-10 px-3 text-sm sm:text-xs font-semibold text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  {t('pos.addShort')}
                </button>
              </form>
            )}

            {looseMode !== 'weight' && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={saveLooseToInventory}
                  onChange={(e) => setSaveLooseToInventory(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                />
                <span className="font-medium text-slate-800">{t('pos.saveToLooseInventory')}</span>
                <span className="hidden sm:inline text-[11px] text-slate-500">
                  {t('pos.saveToLooseHint')}
                </span>
              </label>
            )}
          </div>
        </div>

        {/* Post-Save Action Bar (WhatsApp Share, Copy Text, and Explicit Print) */}
        {lastSavedBill && lastSavedWhatsApp && (
          <div
            role="status"
            aria-label="Last saved bill actions"
            className="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 sm:px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-emerald-950 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="font-semibold">
                {t('pos.billSaved', { billNo: lastSavedBill.billNo })}
              </span>
              <span className="text-emerald-700/70">·</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatINR(lastSavedBill.grandTotal)}
              </span>
              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-medium">
                {paymentLabel(lastSavedBill.paymentMode)}
              </span>
              {lastSavedWhatsApp.normalizedPhone && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-emerald-900 font-mono text-[11px]">
                  <Phone className="w-3 h-3" />
                  +91 {lastSavedWhatsApp.normalizedPhone}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {lastSavedWhatsApp.shareUrl && (
                <>
                  <a
                    href={lastSavedWhatsApp.shareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    {t('pos.whatsappBill')}
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyWhatsAppText()}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 text-xs font-semibold text-emerald-900 bg-white hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {copiedWhatsApp ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        {t('common.copied')}
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        {t('pos.copyWhatsAppText')}
                      </>
                    )}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => onExplicitPrintBill(lastSavedBill)}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                {t('common.print')}
              </button>
              <button
                type="button"
                aria-label="Dismiss saved bill banner"
                onClick={() => {
                  setLastSavedBill(null);
                  setCopiedWhatsApp(false);
                }}
                className="p-1.5 text-emerald-700 hover:text-emerald-950 rounded-md hover:bg-emerald-100/70 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Active Bill — Mobile Cart Cards (< md) */}
        <div className="md:hidden space-y-2.5">
          {cart.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl py-12 px-4 text-center">
              <p className="text-sm font-medium text-slate-900">
                {loadingCatalog
                  ? t('pos.syncingCatalog')
                  : mergedMap.size === 0
                    ? t('pos.catalogEmpty')
                    : t('pos.readyToScan')}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {mergedMap.size === 0
                  ? t('pos.catalogEmptyHint')
                  : t('pos.readyToScanMobileHint')}
              </p>
            </div>
          ) : (
            cart.map((item) => {
              const live = item.isAdHoc ? undefined : mergedMap.get(item.barcode);
              const lowAfterSale = live ? live.stockQty - item.qty < 0 : false;
              const isLooseItem =
                Boolean(item.isAdHoc) || item.itemKind === 'loose' || isLooseProduct(item);
              const resolvedUnit = item.unit || live?.unit;
              const weightPair = getWeightUnitPair(resolvedUnit);
              const rowUnitMode: 'base' | 'sub' = weightPair
                ? (cartWeightMode[item.barcode] ?? (item.qty > 0 && item.qty < 1 ? 'sub' : 'base'))
                : 'base';
              const displayQtyVal =
                weightPair && rowUnitMode === 'sub' ? Math.round(item.qty * 1000) : item.qty;
              const stepDelta = weightPair && rowUnitMode === 'sub' ? 0.05 : 1;
              const weightCalcLabel = weightPair
                ? formatReceiptWeightCalculation({
                    qty: item.qty,
                    sellingPrice: item.sellingPrice,
                    lineTotal: item.lineTotal,
                    unit: weightPair.base,
                  })
                : null;

              return (
                <div
                  key={item.barcode}
                  className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5"
                >
                  {/* Top Row: Product Name + Loose Badge + MRP + Delete */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-1.5 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                          {item.name}
                        </span>
                        {isLooseItem && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-200 rounded shrink-0">
                            {item.isAdHoc
                              ? t('pos.looseExtraBadge')
                              : `${t('common.loose')}${resolvedUnit ? ` · ${resolvedUnit}` : ''}`}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 tabular-nums">
                        <span>
                          {t('common.mrp')} {formatINR(item.mrp, true)}
                        </span>
                        {!item.isAdHoc && live && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className={lowAfterSale ? 'text-amber-700 font-medium' : ''}>
                              {t('common.stock')} {live.stockQty} {live.unit}
                            </span>
                          </>
                        )}
                        {item.isAdHoc && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{t('pos.noStockDeduction')}</span>
                          </>
                        )}
                      </div>
                      {weightCalcLabel && (
                        <div className="mt-1 text-[11px] font-medium text-emerald-800 tabular-nums">
                          {weightCalcLabel}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${item.name}`}
                      onClick={() =>
                        setCart((prev) => prev.filter((row) => row.barcode !== item.barcode))
                      }
                      className="min-w-[36px] min-h-[36px] -mr-1 -mt-1 inline-flex items-center justify-center text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Bottom Row: Stepper (+ kg/g toggle) + Editable Price + Bold Line Total */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                    <div className="inline-flex items-center gap-1.5 shrink-0">
                      <div className="inline-flex items-center border border-slate-200 rounded-lg overflow-hidden bg-slate-50 min-h-[40px]">
                        <button
                          type="button"
                          aria-label={`Decrease quantity for ${item.name}`}
                          onClick={() =>
                            setCart((prev) =>
                              updateCartItemQty(prev, item.barcode, roundQty(item.qty - stepDelta)),
                            )
                          }
                          className="w-8 h-10 flex items-center justify-center text-slate-700 hover:bg-slate-200/70 active:bg-slate-200"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min="0.001"
                          step="any"
                          inputMode="decimal"
                          aria-label={`Quantity for ${item.name}${weightPair ? ` in ${rowUnitMode === 'sub' ? weightPair.sub : weightPair.base}` : ''}`}
                          value={displayQtyVal}
                          onChange={(e) => {
                            const entered = Number(e.target.value);
                            const nextBaseQty =
                              weightPair && rowUnitMode === 'sub' ? entered / 1000 : entered;
                            setCart((prev) => updateCartItemQty(prev, item.barcode, nextBaseQty));
                          }}
                          className="w-14 h-10 text-center text-sm font-semibold tabular-nums bg-white border-x border-slate-200 outline-none focus:bg-emerald-50"
                        />
                        <button
                          type="button"
                          aria-label={`Increase quantity for ${item.name}`}
                          onClick={() =>
                            setCart((prev) =>
                              updateCartItemQty(prev, item.barcode, roundQty(item.qty + stepDelta)),
                            )
                          }
                          className="w-8 h-10 flex items-center justify-center text-slate-700 hover:bg-slate-200/70 active:bg-slate-200"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {weightPair && (
                        <div
                          role="group"
                          aria-label={`Unit for ${item.name}`}
                          className="inline-flex h-10 border border-slate-200 rounded-lg overflow-hidden bg-white"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setCartWeightMode((prev) => ({ ...prev, [item.barcode]: 'base' }))
                            }
                            className={`px-2 text-[11px] font-semibold transition-colors ${
                              rowUnitMode === 'base'
                                ? 'bg-emerald-700 text-white'
                                : 'text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {weightPair.base}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setCartWeightMode((prev) => ({ ...prev, [item.barcode]: 'sub' }))
                            }
                            className={`px-2 text-[11px] font-semibold border-l border-slate-200 transition-colors ${
                              rowUnitMode === 'sub'
                                ? 'bg-emerald-700 text-white'
                                : 'text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {weightPair.sub}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 min-w-0">
                      <span className="text-xs text-slate-500 font-medium">₹</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        aria-label={`Selling price for ${item.name}`}
                        value={item.sellingPrice}
                        onChange={(e) =>
                          setCart((prev) =>
                            updateCartItemPrice(prev, item.barcode, Number(e.target.value)),
                          )
                        }
                        className="w-20 h-10 px-2 text-right text-sm font-medium tabular-nums bg-white border border-slate-200 rounded-lg outline-none focus:border-emerald-700"
                      />
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-[10px] text-slate-400 leading-none">{t('common.total')}</div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {formatINR(item.lineTotal)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Active Bill Table (md+ Desktop) */}
        <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4">{t('pos.tableItem')}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">{t('common.mrp')}</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">{t('pos.tableQty')}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">{t('pos.tablePrice')}</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">{t('pos.tableLineTotal')}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">
                    <span className="sr-only">{t('common.delete')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {cart.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-16 px-4 text-center">
                      <p className="text-sm font-medium text-slate-900">
                        {loadingCatalog
                          ? t('pos.syncingCatalog')
                          : mergedMap.size === 0
                            ? t('pos.catalogEmpty')
                            : t('pos.readyToScan')}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {mergedMap.size === 0
                          ? t('pos.catalogEmptyHint')
                          : t('pos.readyToScanDesktopHint')}
                      </p>
                    </td>
                  </tr>
                ) : (
                  cart.map((item) => {
                    const live = item.isAdHoc ? undefined : mergedMap.get(item.barcode);
                    const lowAfterSale = live ? live.stockQty - item.qty < 0 : false;
                    const isLooseItem =
                      Boolean(item.isAdHoc) || item.itemKind === 'loose' || isLooseProduct(item);
                    const resolvedUnit = item.unit || live?.unit;
                    const weightPair = getWeightUnitPair(resolvedUnit);
                    const rowUnitMode: 'base' | 'sub' = weightPair
                      ? (cartWeightMode[item.barcode] ??
                        (item.qty > 0 && item.qty < 1 ? 'sub' : 'base'))
                      : 'base';
                    const displayQtyVal =
                      weightPair && rowUnitMode === 'sub' ? Math.round(item.qty * 1000) : item.qty;
                    const stepDelta = weightPair && rowUnitMode === 'sub' ? 0.05 : 1;
                    const weightCalcLabel = weightPair
                      ? formatReceiptWeightCalculation({
                          qty: item.qty,
                          sellingPrice: item.sellingPrice,
                          lineTotal: item.lineTotal,
                          unit: weightPair.base,
                        })
                      : null;

                    return (
                      <tr key={item.barcode} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-medium text-slate-900 leading-snug">
                              {item.name}
                            </span>
                            {isLooseItem && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-200 rounded">
                                {item.isAdHoc
                                  ? t('pos.looseExtraBadge')
                                  : `${t('common.loose')}${resolvedUnit ? ` · ${resolvedUnit}` : ''}`}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                            {item.isAdHoc ? (
                              <span>{t('pos.adHocHint')}</span>
                            ) : (
                              <>
                                <span className="font-mono">{item.barcode}</span>
                                {live && (
                                  <>
                                    {' · '}
                                    <span
                                      className={lowAfterSale ? 'text-amber-700 font-medium' : ''}
                                    >
                                      {t('common.stock')} {live.stockQty} {live.unit}
                                    </span>
                                  </>
                                )}
                              </>
                            )}
                          </div>
                          {weightCalcLabel && (
                            <div className="text-[11px] font-medium text-emerald-800 mt-0.5 tabular-nums">
                              {weightCalcLabel}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-xs text-slate-500 whitespace-nowrap">
                          {formatINR(item.mrp)}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center justify-center gap-1.5">
                            <div className="inline-flex items-center border border-slate-200 rounded-lg overflow-hidden bg-white">
                              <button
                                type="button"
                                aria-label={`Decrease quantity for ${item.name}`}
                                onClick={() =>
                                  setCart((prev) =>
                                    updateCartItemQty(
                                      prev,
                                      item.barcode,
                                      roundQty(item.qty - stepDelta),
                                    ),
                                  )
                                }
                                className="w-7 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <input
                                type="number"
                                min="0.001"
                                step="any"
                                aria-label={`Quantity for ${item.name}${weightPair ? ` in ${rowUnitMode === 'sub' ? weightPair.sub : weightPair.base}` : ''}`}
                                value={displayQtyVal}
                                onChange={(e) => {
                                  const entered = Number(e.target.value);
                                  const nextBaseQty =
                                    weightPair && rowUnitMode === 'sub' ? entered / 1000 : entered;
                                  setCart((prev) =>
                                    updateCartItemQty(prev, item.barcode, nextBaseQty),
                                  );
                                }}
                                className="w-14 h-8 text-center text-sm font-medium tabular-nums border-x border-slate-200 outline-none focus:bg-emerald-50"
                              />
                              <button
                                type="button"
                                aria-label={`Increase quantity for ${item.name}`}
                                onClick={() =>
                                  setCart((prev) =>
                                    updateCartItemQty(
                                      prev,
                                      item.barcode,
                                      roundQty(item.qty + stepDelta),
                                    ),
                                  )
                                }
                                className="w-7 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            {weightPair && (
                              <div
                                role="group"
                                aria-label={`Unit for ${item.name}`}
                                className="inline-flex h-8 border border-slate-200 rounded-md overflow-hidden bg-white"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCartWeightMode((prev) => ({
                                      ...prev,
                                      [item.barcode]: 'base',
                                    }))
                                  }
                                  className={`px-2 text-[11px] font-semibold transition-colors ${
                                    rowUnitMode === 'base'
                                      ? 'bg-emerald-700 text-white'
                                      : 'text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {weightPair.base}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCartWeightMode((prev) => ({
                                      ...prev,
                                      [item.barcode]: 'sub',
                                    }))
                                  }
                                  className={`px-2 text-[11px] font-semibold border-l border-slate-200 transition-colors ${
                                    rowUnitMode === 'sub'
                                      ? 'bg-emerald-700 text-white'
                                      : 'text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {weightPair.sub}
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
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
                            {weightPair && (
                              <span className="text-[11px] text-slate-400">/{weightPair.base}</span>
                            )}
                          </div>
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
          <h2 className="text-sm font-semibold text-slate-900">{t('pos.billSummary')}</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {t('pos.billSummaryCount', {
              items: cart.length,
              itemLabel: cart.length === 1 ? t('common.item') : t('common.items'),
              qty: totals.totalQty,
            })}
          </p>
        </div>

        <div className="space-y-2.5 border-y border-slate-100 py-4 text-sm">
          <div className="flex items-center justify-between text-slate-600">
            <span>{t('pos.subtotal')}</span>
            <span className="tabular-nums font-medium text-slate-900">
              {formatINR(totals.grandTotal)}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <span>{t('pos.mrpSavings')}</span>
            <span className="tabular-nums text-emerald-700 font-medium">
              {formatINR(totals.mrpSavings)}
            </span>
          </div>
          <div className="flex items-baseline justify-between pt-2 border-t border-slate-100">
            <span className="text-sm font-semibold text-slate-900">{t('pos.grandTotal')}</span>
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
              {formatINR(totals.grandTotal)}
            </span>
          </div>
        </div>

        {/* Optional Customer Mobile Number */}
        <div>
          <label
            htmlFor="pos-customer-mobile"
            className="block text-xs font-medium text-slate-700 mb-1.5"
          >
            {t('pos.customerMobileLabel')}
          </label>
          <div className="relative">
            <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={customerMobileRef}
              id="pos-customer-mobile"
              type="tel"
              inputMode="numeric"
              autoComplete="off"
              value={customerPhoneInput}
              onChange={(e) => setCustomerPhoneInput(e.target.value)}
              onBlur={() => {
                if (customerPhoneInput.trim()) {
                  setCustomerPhoneInput(normalizeIndianMobile(customerPhoneInput));
                }
              }}
              placeholder={t('pos.customerMobilePlaceholder')}
              className={`w-full h-10 sm:h-9 pl-8 pr-3 text-xs font-mono tabular-nums bg-slate-50 border rounded-lg outline-none focus:bg-white ${
                customerPhoneInput.trim() && !mobileValidation.valid
                  ? 'border-rose-400 focus:border-rose-600'
                  : 'border-slate-300 focus:border-emerald-700'
              }`}
            />
          </div>
          {customerPhoneInput.trim() && !mobileValidation.valid ? (
            <p className="mt-1 text-[11px] text-rose-700">{t('pos.toastInvalidMobile')}</p>
          ) : (
            <p className="mt-1 text-[11px] text-slate-500">{t('pos.customerMobileHint')}</p>
          )}
        </div>

        <div>
          <div className="text-xs font-medium text-slate-700 mb-2">{t('pos.paymentMode')}</div>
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
                {paymentLabel(mode)}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={
              cart.length === 0 ||
              saving ||
              (Boolean(customerPhoneInput.trim()) && !mobileValidation.valid)
            }
            onClick={handleSaveBill}
            className="w-full h-12 px-4 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 rounded-lg transition-colors whitespace-nowrap"
          >
            <CheckCircle2 className="w-4 h-4" />
            {saving ? t('pos.savingBill') : t('pos.saveBill')}
          </button>

          {cart.length > 0 && (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setCart([]);
                setCustomerPhoneInput('');
                if (typeof window !== 'undefined' && window.innerWidth >= 768) {
                  focusScanner();
                }
              }}
              className="w-full h-9 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
            >
              {t('pos.clearBill')}
            </button>
          )}
        </div>

        {/* Desktop-only keyboard shortcuts */}
        <div className="hidden md:flex pt-2 border-t border-slate-100 text-[11px] text-slate-500 items-center justify-between gap-2">
          <span>{t('pos.shortcutF2')}</span>
          <span>{t('pos.shortcutEnter')}</span>
          <span>{t('pos.shortcutSave')}</span>
        </div>
      </aside>

      {/* Thumb-Friendly Sticky Bottom Checkout Bar on Mobile (< md) */}
      <div
        aria-label="Mobile quick checkout bar"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-sm border-t border-slate-200 shadow-[0_-4px_16px_rgba(15,23,42,0.08)] px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[11px] font-medium text-slate-500">{t('common.total')}</span>
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900 truncate">
                {formatINR(totals.grandTotal)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-md">
                {(['Cash', 'UPI'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPaymentMode(mode)}
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded transition-colors ${
                      paymentMode === mode
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    {paymentLabel(mode)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={scrollToCustomerMobile}
                aria-label={t('pos.customerMobileLabel')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border transition-colors ${
                  customerPhoneInput.trim() && mobileValidation.valid
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                <Phone className="w-3 h-3" />
                {customerPhoneInput.trim() && mobileValidation.valid
                  ? t('pos.mobileValid')
                  : t('pos.mobile')}
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={
              cart.length === 0 ||
              saving ||
              (Boolean(customerPhoneInput.trim()) && !mobileValidation.valid)
            }
            onClick={handleSaveBill}
            className="h-12 px-4 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 disabled:bg-slate-200 disabled:text-slate-400 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <CheckCircle2 className="w-4 h-4" />
            {saving ? t('common.saving') : t('pos.saveBill')}
          </button>
        </div>
      </div>

      <CameraBarcodeScanner
        open={cameraOpen}
        mode="continuous"
        title={t('pos.scannerTitle')}
        subtitle={t('pos.scannerSubtitle')}
        onPermissionGranted={() => setShowCameraSetupBanner(false)}
        onScan={handleCameraScan}
        onClose={() => {
          setCameraOpen(false);
          if (typeof window !== 'undefined' && window.innerWidth >= 768) {
            window.requestAnimationFrame(() => scannerRef.current?.focus());
          }
        }}
      />
    </div>
  );
}
