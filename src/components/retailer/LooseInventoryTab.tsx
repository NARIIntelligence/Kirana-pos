import React, { useMemo, useState } from 'react';
import { Check, Minus, PackageOpen, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import { deleteCustomProduct, upsertCustomProduct } from '../../lib/firestoreOps';
import { CustomProduct, FIELD_LIMITS, MergedProduct } from '../../types/models';
import { buildLooseBarcode, findExistingLooseProduct, isLooseProduct, roundQty } from '../../utils/billing';
import { clampText, formatINR, parseSafeNumber, round2 } from '../../utils/format';
import { useLanguage } from '../../i18n/LanguageContext';

interface LooseInventoryTabProps {
  uid: string;
  mergedMap: Map<string, MergedProduct>;
  loading: boolean;
  onOptimisticCustomProduct?: (product: CustomProduct) => void;
  onOptimisticRemoveCustom?: (barcode: string) => void;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const LOOSE_UNITS = ['kg', 'g', 'ltr', 'ml', 'pcs'] as const;
type LooseUnit = (typeof LOOSE_UNITS)[number];

interface LooseFormState {
  barcode: string;
  name: string;
  sellingPrice: string;
  unit: LooseUnit;
  stockQty: string;
  wholesaleCost: string;
  mrp: string;
}

const EMPTY_LOOSE_FORM: LooseFormState = {
  barcode: '',
  name: '',
  sellingPrice: '',
  unit: 'kg',
  stockQty: '0',
  wholesaleCost: '',
  mrp: '',
};

function normalizeLooseUnit(raw?: string): LooseUnit {
  const lower = String(raw ?? '').trim().toLowerCase();
  if (lower === 'g' || lower === 'gm' || lower === 'gms') return 'g';
  if (lower === 'ml' || lower === 'mls') return 'ml';
  if (lower === 'ltr' || lower === 'l' || lower === 'ltrs') return 'ltr';
  if (lower === 'pcs' || lower === 'pc' || lower === 'pack') return 'pcs';
  return 'kg';
}

export function LooseInventoryTab({
  uid,
  mergedMap,
  loading,
  onOptimisticCustomProduct,
  onOptimisticRemoveCustom,
  onNotify,
}: LooseInventoryTabProps) {
  const { t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [editingBarcode, setEditingBarcode] = useState<string | null>(null);
  const [draftPrice, setDraftPrice] = useState('');
  const [draftStock, setDraftStock] = useState('');
  const [draftCost, setDraftCost] = useState('');
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [confirmDeleteBarcode, setConfirmDeleteBarcode] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [isEditModal, setIsEditModal] = useState(false);
  const [form, setForm] = useState<LooseFormState>(EMPTY_LOOSE_FORM);

  const looseItems = useMemo(() => {
    const list: MergedProduct[] = [];
    for (const product of mergedMap.values()) {
      if (product.source === 'custom' && isLooseProduct(product)) {
        list.push(product);
      }
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [mergedMap]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return looseItems;
    return looseItems.filter((item) => {
      const hay = `${item.name} ${item.barcode} ${item.unit} ${item.category}`.toLowerCase();
      return hay.includes(q);
    });
  }, [looseItems, searchQuery]);

  const summary = useMemo(() => {
    let inStockCount = 0;
    let totalValue = 0;
    for (const item of looseItems) {
      if (item.stockQty > 0) {
        inStockCount++;
        totalValue += item.stockQty * item.sellingPrice;
      }
    }
    return {
      totalItems: looseItems.length,
      inStockCount,
      totalValue: round2(totalValue),
    };
  }, [looseItems]);

  const openAddModal = () => {
    setIsEditModal(false);
    setForm(EMPTY_LOOSE_FORM);
    setModalOpen(true);
  };

  const openEditModal = (item: MergedProduct) => {
    setIsEditModal(true);
    setForm({
      barcode: item.barcode,
      name: item.name,
      sellingPrice: String(item.sellingPrice),
      unit: normalizeLooseUnit(item.unit),
      stockQty: String(item.stockQty),
      wholesaleCost: item.wholesaleCost > 0 ? String(item.wholesaleCost) : '',
      mrp: item.mrp > 0 ? String(item.mrp) : String(item.sellingPrice),
    });
    setModalOpen(true);
  };

  const beginInlineEdit = (item: MergedProduct) => {
    setConfirmDeleteBarcode(null);
    setEditingBarcode(item.barcode);
    setDraftPrice(String(item.sellingPrice));
    setDraftStock(String(item.stockQty));
    setDraftCost(String(item.wholesaleCost));
  };

  const commitInlineEdit = async (item: MergedProduct) => {
    const sellingPrice = round2(parseSafeNumber(draftPrice, -1));
    if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) {
      onNotify('error', t('loose.toastPriceError'));
      return;
    }
    const stockQty = roundQty(Math.max(0, parseSafeNumber(draftStock, item.stockQty)));
    const wholesaleCost = round2(Math.max(0, parseSafeNumber(draftCost, item.wholesaleCost)));
    const nextMrp = item.mrp > 0 ? Math.max(item.mrp, sellingPrice) : sellingPrice;

    const payload: Omit<CustomProduct, 'updatedAtMs'> = {
      barcode: item.barcode,
      name: item.name,
      brand: item.brand || 'Loose',
      category: item.category || 'Loose',
      mrp: nextMrp,
      sellingPrice,
      wholesaleCost,
      mfgDate: item.mfgDate || '',
      expiryDate: item.expiryDate || '',
      stockQty,
      unit: item.unit || 'kg',
      itemKind: 'loose',
    };

    setSavingKey(item.barcode);
    try {
      await upsertCustomProduct(uid, payload);
      onOptimisticCustomProduct?.({
        ...payload,
        updatedAtMs: Date.now(),
      });
      setEditingBarcode(null);
      onNotify(
        'success',
        t('loose.toastUpdated', {
          name: item.name,
          price: formatINR(sellingPrice),
          unit: payload.unit,
        }),
      );
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingKey(null);
    }
  };

  const handleQuickStockStep = async (item: MergedProduct, delta: number) => {
    if (savingKey === item.barcode) return;
    const nextStock = roundQty(Math.max(0, item.stockQty + delta));
    if (nextStock === item.stockQty) return;

    const payload: Omit<CustomProduct, 'updatedAtMs'> = {
      barcode: item.barcode,
      name: item.name,
      brand: item.brand || 'Loose',
      category: item.category || 'Loose',
      mrp: item.mrp > 0 ? item.mrp : item.sellingPrice,
      sellingPrice: item.sellingPrice,
      wholesaleCost: item.wholesaleCost,
      mfgDate: item.mfgDate || '',
      expiryDate: item.expiryDate || '',
      stockQty: nextStock,
      unit: item.unit || 'kg',
      itemKind: 'loose',
    };

    setSavingKey(item.barcode);
    onOptimisticCustomProduct?.({
      ...payload,
      updatedAtMs: Date.now(),
    });
    try {
      await upsertCustomProduct(uid, payload);
    } catch (err) {
      // Revert optimistic stock change on failure
      onOptimisticCustomProduct?.({
        ...payload,
        stockQty: item.stockQty,
        updatedAtMs: Date.now(),
      });
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = clampText(form.name, FIELD_LIMITS.NAME_MAX);
    const sellingPrice = round2(parseSafeNumber(form.sellingPrice, -1));
    const stockQty = roundQty(Math.max(0, parseSafeNumber(form.stockQty || '0', 0)));
    const wholesaleCost = round2(
      Math.max(0, form.wholesaleCost.trim() ? parseSafeNumber(form.wholesaleCost, 0) : 0),
    );
    const mrpRaw = form.mrp.trim() ? parseSafeNumber(form.mrp, sellingPrice) : sellingPrice;
    const mrp = round2(Math.max(0, Number.isFinite(mrpRaw) && mrpRaw > 0 ? mrpRaw : sellingPrice));

    if (!cleanName) {
      onNotify('error', t('loose.toastNameError'));
      return;
    }
    if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) {
      onNotify('error', t('loose.toastPriceError'));
      return;
    }

    let barcode = form.barcode;
    let existingMatch: MergedProduct | undefined;
    if (!isEditModal) {
      existingMatch = findExistingLooseProduct(mergedMap, cleanName);
      barcode = existingMatch ? existingMatch.barcode : buildLooseBarcode(cleanName, mergedMap);
    }

    const payload: Omit<CustomProduct, 'updatedAtMs'> = {
      barcode,
      name: cleanName,
      brand: 'Loose',
      category: 'Loose',
      mrp,
      sellingPrice,
      wholesaleCost,
      mfgDate: '',
      expiryDate: '',
      stockQty,
      unit: form.unit || 'kg',
      itemKind: 'loose',
    };

    setSavingKey('__modal__');
    try {
      await upsertCustomProduct(uid, payload);
      onOptimisticCustomProduct?.({
        ...payload,
        updatedAtMs: Date.now(),
      });
      setModalOpen(false);
      setForm(EMPTY_LOOSE_FORM);
      onNotify(
        'success',
        isEditModal || existingMatch
          ? t('loose.toastUpdatedItem', { name: cleanName })
          : t('loose.toastAdded', { name: cleanName }),
      );
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingKey(null);
    }
  };

  const handleConfirmDelete = async (item: MergedProduct) => {
    setSavingKey(item.barcode);
    try {
      await deleteCustomProduct(uid, item.barcode);
      onOptimisticRemoveCustom?.(item.barcode);
      setConfirmDeleteBarcode(null);
      if (editingBarcode === item.barcode) setEditingBarcode(null);
      onNotify('success', t('loose.toastDeleted', { name: item.name }));
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Summary + Search + Add Button */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-semibold text-slate-900">{t('loose.title')}</h1>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {t('loose.summary', {
                count: summary.totalItems,
                itemLabel: summary.totalItems === 1 ? t('common.item') : t('common.items'),
                inStock: summary.inStockCount,
                value: formatINR(summary.totalValue),
              })}
            </p>
          </div>
          <button
            type="button"
            onClick={openAddModal}
            className="min-h-[44px] sm:h-10 px-4 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {t('loose.addBtn')}
          </button>
        </div>

        <div className="relative sm:max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label="Search loose inventory"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('loose.searchPlaceholder')}
            className="w-full h-11 sm:h-10 pl-9 pr-3 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
          />
        </div>
      </div>

      {/* Empty / Loading State */}
      {loading && looseItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl py-12 px-4 text-center text-sm text-slate-500">
          {t('loose.syncing')}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl py-12 px-4 text-center space-y-2">
          <PackageOpen className="w-8 h-8 text-amber-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-900">
            {looseItems.length === 0 ? t('loose.emptyTitle') : t('loose.emptyNoMatchTitle')}
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {looseItems.length === 0 ? t('loose.emptyHint') : t('loose.emptyNoMatchHint')}
          </p>
          {looseItems.length === 0 && (
            <div className="pt-2">
              <button
                type="button"
                onClick={openAddModal}
                className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                {t('loose.addFirstBtn')}
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Cards (< md) */}
          <div className="md:hidden space-y-2.5">
            {filteredItems.map((item) => {
              const isEditing = editingBarcode === item.barcode;
              const isSaving = savingKey === item.barcode;
              const isConfirmingDelete = confirmDeleteBarcode === item.barcode;

              return (
                <div
                  key={item.barcode}
                  className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                        {item.name}
                      </h2>
                      <div className="mt-0.5 text-[11px] text-slate-500 flex flex-wrap items-center gap-x-1.5">
                        <span className="font-medium text-amber-800">{t('common.loose')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t('common.unit')}: {item.unit || 'kg'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{item.barcode}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 -mr-1 -mt-1">
                      <button
                        type="button"
                        aria-label={`Edit details for ${item.name}`}
                        onClick={() => openEditModal(item)}
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${item.name}`}
                        onClick={() =>
                          setConfirmDeleteBarcode((cur) => (cur === item.barcode ? null : item.barcode))
                        }
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {isConfirmingDelete && (
                    <div className="bg-red-50 border border-red-200 rounded-lg p-2.5 flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-red-900">
                        {t('loose.deleteConfirm', { name: item.name })}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void handleConfirmDelete(item)}
                          className="min-h-[36px] px-3 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md"
                        >
                          {isSaving ? t('common.deleting') : t('common.delete')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBarcode(null)}
                          className="min-h-[36px] px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    </div>
                  )}

                  {isEditing ? (
                    <div className="space-y-2.5 pt-2 border-t border-slate-100">
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label
                            htmlFor={`loose-m-price-${item.barcode}`}
                            className="block text-[11px] font-medium text-slate-600 mb-1"
                          >
                            {t('loose.priceRs')}
                          </label>
                          <input
                            id={`loose-m-price-${item.barcode}`}
                            type="number"
                            min="0.01"
                            step="0.01"
                            inputMode="decimal"
                            value={draftPrice}
                            onChange={(e) => setDraftPrice(e.target.value)}
                            className="w-full h-11 px-2 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`loose-m-stock-${item.barcode}`}
                            className="block text-[11px] font-medium text-slate-600 mb-1"
                          >
                            {t('common.stock')} ({item.unit || 'kg'})
                          </label>
                          <input
                            id={`loose-m-stock-${item.barcode}`}
                            type="number"
                            min="0"
                            step="any"
                            inputMode="decimal"
                            value={draftStock}
                            onChange={(e) => setDraftStock(e.target.value)}
                            className="w-full h-11 px-2 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor={`loose-m-cost-${item.barcode}`}
                            className="block text-[11px] font-medium text-slate-600 mb-1"
                          >
                            {t('inv.costRs')}
                          </label>
                          <input
                            id={`loose-m-cost-${item.barcode}`}
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            value={draftCost}
                            onChange={(e) => setDraftCost(e.target.value)}
                            className="w-full h-11 px-2 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void commitInlineEdit(item)}
                          className="min-h-[44px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                        >
                          <Check className="w-4 h-4" />
                          {isSaving ? t('common.saving') : t('loose.saveChanges')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingBarcode(null)}
                          className="min-h-[44px] inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                        >
                          <X className="w-4 h-4" />
                          {t('common.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs tabular-nums">
                        <div>
                          <div className="text-[11px] text-slate-500">{t('loose.sellingPrice')}</div>
                          <div className="text-sm font-bold text-slate-900 mt-0.5">
                            {formatINR(item.sellingPrice)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500">{t('loose.stockQty')}</div>
                          <div
                            className={`text-sm font-semibold mt-0.5 ${
                              item.stockQty <= 0 ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {item.stockQty} {item.unit || 'kg'}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-slate-500">{t('loose.costMrp')}</div>
                          <div className="text-xs font-medium text-slate-700 mt-0.5">
                            {item.wholesaleCost > 0 ? formatINR(item.wholesaleCost, true) : '—'}
                            {' / '}
                            {formatINR(item.mrp > 0 ? item.mrp : item.sellingPrice, true)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <div className="inline-flex items-center border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                          <button
                            type="button"
                            disabled={isSaving || item.stockQty <= 0}
                            aria-label={`Decrease stock for ${item.name} by 1`}
                            onClick={() => void handleQuickStockStep(item, -1)}
                            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-700 hover:bg-slate-200/70 disabled:opacity-40"
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="px-3 text-xs font-semibold text-slate-700 tabular-nums">
                            {t('loose.stockStep')}
                          </span>
                          <button
                            type="button"
                            disabled={isSaving}
                            aria-label={`Increase stock for ${item.name} by 1`}
                            onClick={() => void handleQuickStockStep(item, 1)}
                            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-700 hover:bg-slate-200/70 disabled:opacity-40"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => beginInlineEdit(item)}
                          className="min-h-[44px] px-3.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors whitespace-nowrap"
                        >
                          {t('loose.quickEdit')}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop High-Density Table (md+) */}
          <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-2.5 px-4">{t('loose.colItem')}</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">{t('common.unit')}</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">{t('common.mrp')}</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">{t('inv.costRs')}</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">{t('loose.sellingPriceRs')}</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">{t('loose.stockQty')}</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredItems.map((item) => {
                    const isEditing = editingBarcode === item.barcode;
                    const isSaving = savingKey === item.barcode;
                    const isConfirmingDelete = confirmDeleteBarcode === item.barcode;

                    return (
                      <tr key={item.barcode} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">{item.name}</div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            <span className="font-medium text-amber-800">{t('common.loose')}</span>
                            {' · '}
                            <span className="font-mono">{item.barcode}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                          {item.unit || 'kg'}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-xs text-slate-500 whitespace-nowrap">
                          {formatINR(item.mrp > 0 ? item.mrp : item.sellingPrice)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              aria-label={`Cost price for ${item.name}`}
                              value={draftCost}
                              onChange={(e) => setDraftCost(e.target.value)}
                              className="w-24 h-8 px-2 text-right text-sm tabular-nums bg-white border border-slate-300 rounded-md outline-none focus:border-emerald-700"
                            />
                          ) : (
                            <span className="text-slate-600">
                              {item.wholesaleCost > 0 ? formatINR(item.wholesaleCost) : '—'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              aria-label={`Selling price for ${item.name}`}
                              value={draftPrice}
                              onChange={(e) => setDraftPrice(e.target.value)}
                              className="w-24 h-8 px-2 text-right text-sm font-semibold tabular-nums bg-white border border-slate-300 rounded-md outline-none focus:border-emerald-700"
                            />
                          ) : (
                            <span className="font-semibold text-slate-900">
                              {formatINR(item.sellingPrice)}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center tabular-nums whitespace-nowrap">
                          {isEditing ? (
                            <input
                              type="number"
                              min="0"
                              step="any"
                              aria-label={`Stock quantity for ${item.name}`}
                              value={draftStock}
                              onChange={(e) => setDraftStock(e.target.value)}
                              className="w-20 h-8 px-2 text-center text-sm font-medium tabular-nums bg-white border border-slate-300 rounded-md outline-none focus:border-emerald-700"
                            />
                          ) : (
                            <div className="inline-flex items-center border border-slate-200 rounded-lg overflow-hidden bg-white">
                              <button
                                type="button"
                                disabled={isSaving || item.stockQty <= 0}
                                aria-label={`Decrease stock for ${item.name}`}
                                onClick={() => void handleQuickStockStep(item, -1)}
                                className="w-7 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span
                                className={`min-w-[3.25rem] px-2 text-xs font-semibold tabular-nums ${
                                  item.stockQty <= 0 ? 'text-amber-700' : 'text-slate-900'
                                }`}
                              >
                                {item.stockQty}
                              </span>
                              <button
                                type="button"
                                disabled={isSaving}
                                aria-label={`Increase stock for ${item.name}`}
                                onClick={() => void handleQuickStockStep(item, 1)}
                                className="w-7 h-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => void commitInlineEdit(item)}
                                className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md"
                              >
                                <Check className="w-3.5 h-3.5" />
                                {t('common.save')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingBarcode(null)}
                                className="h-8 px-2 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md"
                              >
                                {t('common.cancel')}
                              </button>
                            </div>
                          ) : isConfirmingDelete ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => void handleConfirmDelete(item)}
                                className="h-8 px-2.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md"
                              >
                                {t('loose.confirmDelete')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteBarcode(null)}
                                className="h-8 px-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md"
                              >
                                {t('common.cancel')}
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => beginInlineEdit(item)}
                                className="h-8 px-2.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors"
                              >
                                {t('loose.quickEdit')}
                              </button>
                              <button
                                type="button"
                                aria-label={`Edit details for ${item.name}`}
                                onClick={() => openEditModal(item)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete ${item.name}`}
                                onClick={() => setConfirmDeleteBarcode(item.barcode)}
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Create / Edit Loose Item Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="loose-item-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div>
                <h2 id="loose-item-modal-title" className="text-base font-semibold text-slate-900">
                  {isEditModal ? t('loose.modalEditTitle') : t('loose.modalAddTitle')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t('loose.modalSubtitle')}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setModalOpen(false)}
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveModal} className="p-5 space-y-4 overflow-y-auto">
              <div>
                <label
                  htmlFor="loose-form-name"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  {t('loose.labelName')} <span className="text-rose-600">*</span>
                </label>
                <input
                  id="loose-form-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder={t('loose.placeholderName')}
                  className="w-full h-11 px-3 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-emerald-700 outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="loose-form-price"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    {t('loose.sellingPriceRs')} <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="loose-form-price"
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    required
                    value={form.sellingPrice}
                    onChange={(e) => setForm((f) => ({ ...f, sellingPrice: e.target.value }))}
                    placeholder="50"
                    className="w-full h-11 px-3 text-sm tabular-nums bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="loose-form-unit"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    {t('common.unit')}
                  </label>
                  <select
                    id="loose-form-unit"
                    value={form.unit}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, unit: normalizeLooseUnit(e.target.value) }))
                    }
                    className="w-full h-11 px-3 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-emerald-700 outline-none"
                  >
                    {LOOSE_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="loose-form-stock"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    {t('loose.stockQty')}
                  </label>
                  <input
                    id="loose-form-stock"
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={form.stockQty}
                    onChange={(e) => setForm((f) => ({ ...f, stockQty: e.target.value }))}
                    placeholder="0"
                    className="w-full h-11 px-3 text-sm tabular-nums bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="loose-form-cost"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    {t('loose.costOpt')}
                  </label>
                  <input
                    id="loose-form-cost"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={form.wholesaleCost}
                    onChange={(e) => setForm((f) => ({ ...f, wholesaleCost: e.target.value }))}
                    placeholder="0"
                    className="w-full h-11 px-3 text-sm tabular-nums bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-emerald-700 outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="loose-form-mrp"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    {t('loose.mrpOpt')}
                  </label>
                  <input
                    id="loose-form-mrp"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={form.mrp}
                    onChange={(e) => setForm((f) => ({ ...f, mrp: e.target.value }))}
                    placeholder={form.sellingPrice || t('loose.same')}
                    className="w-full h-11 px-3 text-sm tabular-nums bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-emerald-700 outline-none"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[44px] px-4 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingKey === '__modal__'}
                  className="min-h-[44px] px-5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {savingKey === '__modal__'
                    ? t('common.saving')
                    : isEditModal
                      ? t('loose.saveBtn')
                      : t('loose.addBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
