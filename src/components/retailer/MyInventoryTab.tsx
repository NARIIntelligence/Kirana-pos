import React, { useMemo, useState } from 'react';
import { Camera, Check, Eye, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { CameraBarcodeScanner } from '../CameraBarcodeScanner';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import {
  deleteCustomProduct,
  saveRetailerOverride,
  upsertCustomProduct,
} from '../../lib/firestoreOps';
import { CustomProduct, MergedProduct, ProductItemKind, RetailerOverride, UserProfile } from '../../types/models';
import { isLooseProduct, roundQty } from '../../utils/billing';
import { extractCompanyName } from '../../utils/companyExtractor';
import { formatINR, parseSafeNumber, round2 } from '../../utils/format';
import { normalizeCustomProduct, searchMergedProducts } from '../../utils/inventory';
import {
  ProductDetailsModal,
  ProductDetailViewData,
  ProductThumb,
} from '../ProductDetailsModal';
import { useLanguage } from '../../i18n/LanguageContext';

function resolveMergedCompany(product: MergedProduct): string {
  return product.companyName || extractCompanyName(product.attributes);
}

function toDetailViewData(product: MergedProduct): ProductDetailViewData {
  return {
    barcode: product.barcode,
    name: product.name,
    brand: product.brand,
    companyName: resolveMergedCompany(product) || undefined,
    category: product.category,
    subCategory: product.subCategory,
    unit: product.unit || 'pcs',
    mrp: product.mrp,
    basePrice: product.basePrice,
    sellingPrice: product.sellingPrice,
    mfgDate: product.mfgDate,
    expiryDate: product.expiryDate,
    shelfLife: product.shelfLife,
    imageUrl: product.imageUrl,
    images: product.images,
    description: product.description,
    highlights: product.highlights,
    attributes: product.attributes,
    barcodeStatus: product.barcodeStatus,
    variantGroupId: product.variantGroupId,
    variantLabel: product.variantLabel,
    inlineVariants: product.inlineVariants,
  };
}

interface MyInventoryTabProps {
  uid: string;
  retailerMeta?: Pick<UserProfile, 'shopName' | 'shopCategory' | 'state' | 'city' | 'pincode'>;
  mergedMap: Map<string, MergedProduct>;
  loading: boolean;
  onOptimisticOverride?: (override: RetailerOverride) => void;
  onOptimisticCustomProduct?: (product: CustomProduct) => void;
  onOptimisticRemoveCustom?: (barcode: string) => void;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const EMPTY_CUSTOM: {
  barcode: string;
  name: string;
  brand: string;
  category: string;
  mrp: string;
  sellingPrice: string;
  wholesaleCost: string;
  mfgDate: string;
  expiryDate: string;
  stockQty: string;
  unit: string;
  itemKind?: ProductItemKind;
} = {
  barcode: '',
  name: '',
  brand: '',
  category: '',
  mrp: '',
  sellingPrice: '',
  wholesaleCost: '',
  mfgDate: '',
  expiryDate: '',
  stockQty: '',
  unit: 'pcs',
  itemKind: undefined,
};

export function MyInventoryTab({
  uid,
  retailerMeta,
  mergedMap,
  loading,
  onOptimisticOverride,
  onOptimisticCustomProduct,
  onOptimisticRemoveCustom,
  onNotify,
}: MyInventoryTabProps) {
  const { t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'global' | 'custom' | 'loose'>('all');
  const [companyFilter, setCompanyFilter] = useState('all');
  const [editingBarcode, setEditingBarcode] = useState<string | null>(null);
  const [draftPrice, setDraftPrice] = useState('');
  const [draftStock, setDraftStock] = useState('');
  const [draftCost, setDraftCost] = useState('');
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [cameraTarget, setCameraTarget] = useState<'search' | 'barcode' | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustom, setEditingCustom] = useState(false);
  const [customForm, setCustomForm] = useState(EMPTY_CUSTOM);
  const [detailProduct, setDetailProduct] = useState<ProductDetailViewData | null>(null);

  const availableCompanies = useMemo(() => {
    const set = new Set<string>();
    for (const p of mergedMap.values()) {
      const comp = resolveMergedCompany(p);
      if (comp) set.add(comp);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [mergedMap]);

  const effectiveCompanyFilter =
    companyFilter === 'all' || availableCompanies.includes(companyFilter) ? companyFilter : 'all';

  const rows = useMemo(() => {
    const searched = searchMergedProducts(
      mergedMap,
      searchQuery,
      sourceFilter,
      effectiveCompanyFilter === 'all' ? 500 : Math.max(500, mergedMap.size),
    );
    if (effectiveCompanyFilter === 'all') return searched;
    return searched.filter((p) => resolveMergedCompany(p) === effectiveCompanyFilter).slice(0, 500);
  }, [mergedMap, searchQuery, sourceFilter, effectiveCompanyFilter]);

  const counts = useMemo(() => {
    let global = 0;
    let custom = 0;
    let loose = 0;
    for (const p of mergedMap.values()) {
      if (p.source === 'global') global++;
      else if (isLooseProduct(p)) loose++;
      else custom++;
    }
    return { all: mergedMap.size, global, custom, loose };
  }, [mergedMap]);

  const variantGroups = useMemo(() => {
    const map = new Map<string, MergedProduct[]>();
    for (const p of mergedMap.values()) {
      if (!p.variantGroupId) continue;
      const list = map.get(p.variantGroupId) ?? [];
      list.push(p);
      map.set(p.variantGroupId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.mrp - b.mrp || (a.variantLabel || a.unit).localeCompare(b.variantLabel || b.unit));
    }
    return map;
  }, [mergedMap]);

  const relatedForDetail = useMemo(() => {
    if (!detailProduct?.variantGroupId) return undefined;
    const list = variantGroups.get(detailProduct.variantGroupId);
    if (!list || list.length < 2) return undefined;
    return list.map(toDetailViewData);
  }, [detailProduct, variantGroups]);

  const beginInlineEdit = (product: MergedProduct) => {
    setEditingBarcode(product.barcode);
    setDraftPrice(String(product.sellingPrice));
    setDraftStock(String(product.stockQty));
    setDraftCost(String(product.wholesaleCost));
  };

  const commitInlineEdit = async (product: MergedProduct) => {
    const sellingPrice = round2(Math.max(0, parseSafeNumber(draftPrice, product.sellingPrice)));
    const stockQty = roundQty(parseSafeNumber(draftStock, product.stockQty));
    const wholesaleCost = round2(Math.max(0, parseSafeNumber(draftCost, product.wholesaleCost)));

    setSavingKey(product.barcode);
    try {
      if (product.source === 'global') {
        await saveRetailerOverride(
          uid,
          {
            barcode: product.barcode,
            sellingPrice,
            wholesaleCost,
            stockQty,
          },
          product,
          retailerMeta,
        );
        onOptimisticOverride?.({
          barcode: product.barcode,
          sellingPrice,
          wholesaleCost,
          stockQty,
          updatedAtMs: Date.now(),
        });
      } else {
        const loose = isLooseProduct(product);
        const resolvedItemKind: ProductItemKind | undefined = loose
          ? 'loose'
          : product.itemKind;
        const customPayload: Omit<CustomProduct, 'updatedAtMs'> = {
          barcode: product.barcode,
          name: product.name,
          brand: product.brand || (loose ? 'Loose' : ''),
          category: product.category || (loose ? 'Loose' : ''),
          mrp: product.mrp > 0 ? Math.max(product.mrp, sellingPrice) : sellingPrice,
          sellingPrice,
          wholesaleCost,
          mfgDate: product.mfgDate,
          expiryDate: product.expiryDate,
          stockQty,
          unit: product.unit || (loose ? 'kg' : 'pcs'),
          ...(resolvedItemKind ? { itemKind: resolvedItemKind } : {}),
        };
        await upsertCustomProduct(uid, customPayload);
        onOptimisticCustomProduct?.({
          ...customPayload,
          updatedAtMs: Date.now(),
        });
      }
      setEditingBarcode(null);
      onNotify('success', t('inv.toastUpdated', { name: product.name }));
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingKey(null);
    }
  };

  const openAddCustom = () => {
    setEditingCustom(false);
    setCustomForm(EMPTY_CUSTOM);
    setModalOpen(true);
  };

  const openEditCustom = (product: MergedProduct) => {
    const loose = isLooseProduct(product);
    setEditingCustom(true);
    setCustomForm({
      barcode: product.barcode,
      name: product.name,
      brand: product.brand,
      category: product.category,
      mrp: String(product.mrp),
      sellingPrice: String(product.sellingPrice),
      wholesaleCost: String(product.wholesaleCost),
      mfgDate: product.mfgDate,
      expiryDate: product.expiryDate,
      stockQty: String(product.stockQty),
      unit: product.unit || (loose ? 'kg' : 'pcs'),
      itemKind: loose ? 'loose' : product.itemKind,
    });
    setModalOpen(true);
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = normalizeCustomProduct(customForm);
    if (!parsed.ok) {
      onNotify('error', parsed.error);
      return;
    }
    setSavingKey('__custom__');
    try {
      await upsertCustomProduct(uid, parsed.data);
      onOptimisticCustomProduct?.({
        ...parsed.data,
        updatedAtMs: Date.now(),
      });
      setModalOpen(false);
      setCustomForm(EMPTY_CUSTOM);
      onNotify('success', t('inv.toastSavedCustom', { name: parsed.data.name }));
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingKey(null);
    }
  };

  const handleDeleteCustom = async (product: MergedProduct) => {
    const confirmed = window.confirm(
      `Delete custom product "${product.name}" (${product.barcode})?`,
    );
    if (!confirmed) return;
    setSavingKey(product.barcode);
    try {
      await deleteCustomProduct(uid, product.barcode);
      onOptimisticRemoveCustom?.(product.barcode);
      onNotify('success', t('inv.toastDeleted', { name: product.name }));
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
          <div className="relative flex-1 sm:max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              aria-label="Search inventory"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('inv.searchPlaceholder')}
              className="w-full h-11 sm:h-10 pl-9 pr-10 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
            />
            <button
              type="button"
              onClick={() => setCameraTarget('search')}
              aria-label="Scan barcode to search inventory"
              title="Scan barcode with camera"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 sm:p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-md transition-colors"
            >
              <Camera className="w-4 h-4" />
            </button>
          </div>

          {availableCompanies.length > 0 && (
            <select
              aria-label="Filter inventory by company"
              value={effectiveCompanyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              className="w-full sm:w-auto h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-emerald-700 outline-none sm:max-w-xs"
            >
              <option value="all">{t('inv.allCompanies', { count: availableCompanies.length })}</option>
              {availableCompanies.map((comp) => (
                <option key={comp} value={comp}>
                  {comp}
                </option>
              ))}
            </select>
          )}

          <div
            role="tablist"
            aria-label="Filter inventory source"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start max-w-full overflow-x-auto"
          >
            {(
              [
                ['all', `${t('common.all')} (${counts.all})`],
                ['global', `${t('common.global')} (${counts.global})`],
                ['custom', `${t('common.custom')} (${counts.custom})`],
                ['loose', `${t('common.loose')} (${counts.loose})`],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={sourceFilter === value}
                onClick={() => setSourceFilter(value)}
                className={`min-h-[34px] px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
                  sourceFilter === value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={openAddCustom}
          className="inline-flex items-center justify-center gap-1.5 h-11 sm:h-10 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 w-full sm:w-auto"
        >
          <Plus className="w-4 h-4" />
          {t('inv.addCustom')}
        </button>
      </div>

      {/* Mobile Inventory Cards (< md) */}
      <div className="md:hidden space-y-2.5">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5"
            >
              <div className="h-4 bg-slate-100 rounded animate-pulse w-3/4" />
              <div className="h-3 bg-slate-100 rounded animate-pulse w-1/2" />
              <div className="h-10 bg-slate-100 rounded animate-pulse w-full" />
            </div>
          ))
        ) : rows.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl py-12 px-4 text-center">
            <p className="text-sm font-medium text-slate-900">
              {mergedMap.size === 0 ? t('inv.emptyTitle') : t('inv.emptyNoMatchTitle')}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {mergedMap.size === 0 ? t('inv.emptyHint') : t('inv.emptyNoMatchHint')}
            </p>
          </div>
        ) : (
          rows.map((product) => {
            const isEditing = editingBarcode === product.barcode;
            const isBusy = savingKey === product.barcode;
            const loose = isLooseProduct(product);
            const siblingCount = product.variantGroupId
              ? Math.max(0, (variantGroups.get(product.variantGroupId)?.length ?? 1) - 1)
              : 0;
            const extra = siblingCount + (product.inlineVariants?.length ?? 0);

            return (
              <div
                key={product.barcode}
                className={`bg-white border rounded-xl p-3.5 space-y-3 ${
                  isEditing ? 'border-emerald-400 bg-emerald-50/25' : 'border-slate-200'
                }`}
              >
                {/* Top: Thumb + Title + Source + Barcode */}
                <div className="flex items-start gap-2.5">
                  <ProductThumb src={product.imageUrl} alt={product.name} sizeClass="w-10 h-10" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-semibold text-sm text-slate-900 leading-snug line-clamp-2">
                        {product.name}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {loose ? (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded border bg-amber-50 text-amber-900 border-amber-200">
                            {t('common.loose')} · {product.unit || 'kg'}
                          </span>
                        ) : (
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                              product.source === 'global'
                                ? 'bg-slate-50 text-slate-600 border-slate-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {product.source === 'global' ? t('common.global') : t('common.custom')}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500">
                      <span className="font-mono">{product.barcode}</span>
                      {product.brand && <span>· {product.brand}</span>}
                      {resolveMergedCompany(product) && (
                        <span className="truncate max-w-[160px]">
                          ({resolveMergedCompany(product)})
                        </span>
                      )}
                      {extra > 0 && (
                        <button
                          type="button"
                          onClick={() => setDetailProduct(toDetailViewData(product))}
                          className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded"
                        >
                          +{extra} {extra === 1 ? 'size' : 'sizes'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Middle: Price & Stock View or Inline Edit Inputs */}
                {isEditing ? (
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <div>
                      <label className="block text-[10px] font-medium text-slate-600 mb-1">
                        {t('inv.costRs')}
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        aria-label={`Wholesale cost for ${product.name}`}
                        value={draftCost}
                        onChange={(e) => setDraftCost(e.target.value)}
                        className="w-full h-10 px-2 text-right text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-emerald-800 mb-1">
                        {t('inv.sellingRs')}
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        aria-label={`My selling price for ${product.name}`}
                        value={draftPrice}
                        onChange={(e) => setDraftPrice(e.target.value)}
                        className="w-full h-10 px-2 text-right text-sm font-semibold tabular-nums bg-white border border-emerald-700 rounded-lg outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-emerald-800 mb-1">
                        {t('common.stock')} ({product.unit || 'pcs'})
                      </label>
                      <input
                        type="number"
                        step="any"
                        inputMode="decimal"
                        aria-label={`Stock quantity for ${product.name}`}
                        value={draftStock}
                        onChange={(e) => setDraftStock(e.target.value)}
                        className="w-full h-10 px-2 text-right text-sm font-semibold tabular-nums bg-white border border-emerald-700 rounded-lg outline-none"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-4 gap-1.5 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2 text-xs tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-400">{t('common.mrp')}</div>
                      <div className="font-medium text-slate-700">{formatINR(product.mrp, true)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">{t('inv.cost')}</div>
                      <div className="font-medium text-slate-700">
                        {formatINR(product.wholesaleCost, true)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">
                        {loose
                          ? t('inv.ratePer', { unit: product.unit || 'kg' })
                          : t('inv.selling')}
                      </div>
                      <div className="font-semibold text-slate-900">
                        {formatINR(product.sellingPrice, true)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-slate-400">{t('common.stock')}</div>
                      <div
                        className={`font-semibold ${
                          product.stockQty <= 0 ? 'text-red-700' : 'text-slate-900'
                        }`}
                      >
                        {product.stockQty} {product.unit}
                      </div>
                    </div>
                  </div>
                )}

                {/* Bottom Actions */}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  {isEditing ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditingBarcode(null)}
                        className="flex-1 min-h-[40px] px-3 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                      >
                        {t('common.cancel')}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void commitInlineEdit(product)}
                        className="flex-1 min-h-[40px] px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors"
                      >
                        <Check className="w-4 h-4" />
                        {t('common.save')}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => beginInlineEdit(product)}
                        aria-label={`Edit price and stock for ${product.name}`}
                        className="flex-1 min-h-[38px] px-3 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors"
                      >
                        {t('inv.updatePriceStock')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDetailProduct(toDetailViewData(product))}
                        aria-label={`View details for ${product.name}`}
                        className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center text-slate-600 hover:text-emerald-700 bg-slate-100 hover:bg-emerald-50 rounded-lg transition-colors"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {product.source === 'custom' && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditCustom(product)}
                            aria-label={`Edit custom product ${product.name}`}
                            className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center text-slate-600 hover:text-slate-900 bg-slate-100 rounded-lg transition-colors"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteCustom(product)}
                            aria-label={`Delete custom product ${product.name}`}
                            className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center text-slate-600 hover:text-red-700 bg-slate-100 hover:bg-red-50 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Unified Inventory Table (md+ Desktop) */}
      <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4 whitespace-nowrap">{t('inv.colBarcode')}</th>
                <th className="py-2.5 px-4">{t('inv.colProduct')}</th>
                <th className="py-2.5 px-3 whitespace-nowrap">{t('inv.colSource')}</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">{t('common.mrp')}</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">{t('inv.costRs')}</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">{t('inv.mySellingPrice')}</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">{t('common.stock')}</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={8} className="py-3.5 px-4">
                      <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-14 px-4 text-center">
                    <p className="text-sm font-medium text-slate-900">
                      {mergedMap.size === 0 ? t('inv.emptyTitle') : t('inv.emptyNoMatchTitle')}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {mergedMap.size === 0 ? t('inv.emptyHint') : t('inv.emptyNoMatchHint')}
                    </p>
                  </td>
                </tr>
              ) : (
                rows.map((product) => {
                  const isEditing = editingBarcode === product.barcode;
                  const isBusy = savingKey === product.barcode;
                  const loose = isLooseProduct(product);

                  return (
                    <tr
                      key={product.barcode}
                      className={isEditing ? 'bg-emerald-50/40' : 'hover:bg-slate-50/70'}
                    >
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {product.barcode}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <ProductThumb src={product.imageUrl} alt={product.name} sizeClass="w-8 h-8" />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-900">
                              <span>{product.name}</span>
                              {loose && (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-900 border border-amber-200 rounded whitespace-nowrap">
                                  {t('common.loose')} · {product.unit || 'kg'}
                                </span>
                              )}
                              {(() => {
                                const siblingCount = product.variantGroupId
                                  ? Math.max(0, (variantGroups.get(product.variantGroupId)?.length ?? 1) - 1)
                                  : 0;
                                const extra = siblingCount + (product.inlineVariants?.length ?? 0);
                                if (extra <= 0) return null;
                                return (
                                  <button
                                    type="button"
                                    onClick={() => setDetailProduct(toDetailViewData(product))}
                                    className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded hover:bg-emerald-100 whitespace-nowrap"
                                  >
                                    +{extra} {extra === 1 ? 'size' : 'sizes'}
                                  </button>
                                );
                              })()}
                            </div>
                            <div className="text-xs text-slate-500">
                              {product.brand || '—'}
                              {resolveMergedCompany(product) ? ` (${resolveMergedCompany(product)})` : ''}
                              {product.category ? ` · ${product.category}` : ''}
                              {product.unit ? ` · ${t('common.unit')} ${product.unit}` : ''}
                              {product.shelfLife ? ` · ${product.shelfLife}` : ''}
                              {product.expiryDate ? ` · Exp ${product.expiryDate}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                        {loose ? (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded border bg-amber-50 text-amber-900 border-amber-200 font-semibold">
                            {t('common.loose')}
                          </span>
                        ) : (
                          <span
                            className={
                              product.source === 'global'
                                ? 'text-slate-600 font-medium'
                                : 'text-emerald-800 font-medium'
                            }
                          >
                            {product.source === 'global' ? t('common.global') : t('common.custom')}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-slate-600 whitespace-nowrap">
                        {formatINR(product.mrp)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-slate-600 whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            aria-label={`Wholesale cost for ${product.name}`}
                            value={draftCost}
                            onChange={(e) => setDraftCost(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitInlineEdit(product);
                              if (e.key === 'Escape') setEditingBarcode(null);
                            }}
                            className="w-20 h-8 px-2 text-right text-sm tabular-nums bg-white border border-slate-300 rounded outline-none focus:border-emerald-700"
                          />
                        ) : (
                          formatINR(product.wholesaleCost)
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            aria-label={`My selling price for ${product.name}`}
                            value={draftPrice}
                            onChange={(e) => setDraftPrice(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitInlineEdit(product);
                              if (e.key === 'Escape') setEditingBarcode(null);
                            }}
                            className="w-24 h-8 px-2 text-right text-sm font-semibold tabular-nums bg-white border border-emerald-700 rounded outline-none"
                          />
                        ) : (
                          <span className="font-semibold text-slate-900">
                            {formatINR(product.sellingPrice)}
                            {loose && (
                              <span className="text-[11px] font-normal text-slate-500">
                                /{product.unit || 'kg'}
                              </span>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                        {isEditing ? (
                          <input
                            type="number"
                            step="any"
                            aria-label={`Stock quantity for ${product.name}`}
                            value={draftStock}
                            onChange={(e) => setDraftStock(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitInlineEdit(product);
                              if (e.key === 'Escape') setEditingBarcode(null);
                            }}
                            className="w-20 h-8 px-2 text-right text-sm font-semibold tabular-nums bg-white border border-emerald-700 rounded outline-none"
                          />
                        ) : (
                          <span
                            className={
                              product.stockQty <= 0
                                ? 'text-red-700 font-medium'
                                : 'text-slate-900 font-medium'
                            }
                          >
                            {product.stockQty} {product.unit}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void commitInlineEdit(product)}
                              aria-label={`Save ${product.name}`}
                              className="p-1.5 text-emerald-700 hover:bg-emerald-100 rounded transition-colors"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingBarcode(null)}
                              aria-label="Cancel edit"
                              className="p-1.5 text-slate-500 hover:bg-slate-200 rounded transition-colors"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setDetailProduct(toDetailViewData(product))}
                              aria-label={`View details for ${product.name}`}
                              className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded transition-colors"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => beginInlineEdit(product)}
                              aria-label={`Edit price and stock for ${product.name}`}
                              className="px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded transition-colors"
                            >
                              {t('inv.priceStockShort')}
                            </button>
                            {product.source === 'custom' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => openEditCustom(product)}
                                  aria-label={`Edit custom product ${product.name}`}
                                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteCustom(product)}
                                  aria-label={`Delete custom product ${product.name}`}
                                  className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Custom Product Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="custom-product-title"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveCustom}
            className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 id="custom-product-title" className="text-base font-semibold text-slate-900">
                {editingCustom ? t('inv.modalEditTitle') : t('inv.modalAddTitle')}
              </h2>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="cp-barcode" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('inv.labelBarcode')}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="cp-barcode"
                    type="text"
                    required
                    disabled={editingCustom}
                    value={customForm.barcode}
                    onChange={(e) => setCustomForm((f) => ({ ...f, barcode: e.target.value }))}
                    placeholder="e.g. STORE-001"
                    className="w-full h-9 px-3 text-sm font-mono bg-white disabled:bg-slate-100 border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                  />
                  {!editingCustom && (
                    <button
                      type="button"
                      onClick={() => setCameraTarget('barcode')}
                      aria-label="Scan barcode for custom product"
                      title="Scan barcode with camera"
                      className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition-colors"
                    >
                      <Camera className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
              <div>
                <label htmlFor="cp-name" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('inv.labelProductName')}
                </label>
                <input
                  id="cp-name"
                  type="text"
                  required
                  value={customForm.name}
                  onChange={(e) => setCustomForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder={t('inv.colProduct')}
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="cp-brand" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('inv.labelBrand')}
                </label>
                <input
                  id="cp-brand"
                  type="text"
                  value={customForm.brand}
                  onChange={(e) => setCustomForm((f) => ({ ...f, brand: e.target.value }))}
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="cp-category" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('inv.labelCategory')}
                </label>
                <input
                  id="cp-category"
                  type="text"
                  value={customForm.category}
                  onChange={(e) => setCustomForm((f) => ({ ...f, category: e.target.value }))}
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="cp-mrp" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('inv.labelMrp')}
                </label>
                <input
                  id="cp-mrp"
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={customForm.mrp}
                  onChange={(e) => setCustomForm((f) => ({ ...f, mrp: e.target.value }))}
                  className="w-full h-9 px-3 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="cp-selling" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('inv.labelSellingPrice')}
                </label>
                <input
                  id="cp-selling"
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={customForm.sellingPrice}
                  onChange={(e) => setCustomForm((f) => ({ ...f, sellingPrice: e.target.value }))}
                  className="w-full h-9 px-3 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="cp-cost" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('inv.labelWholesaleCost')}
                </label>
                <input
                  id="cp-cost"
                  type="number"
                  step="0.01"
                  min="0"
                  value={customForm.wholesaleCost}
                  onChange={(e) => setCustomForm((f) => ({ ...f, wholesaleCost: e.target.value }))}
                  className="w-full h-9 px-3 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="cp-stock" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('inv.labelOpeningStock')}
                </label>
                <input
                  id="cp-stock"
                  type="number"
                  step="any"
                  value={customForm.stockQty}
                  onChange={(e) => setCustomForm((f) => ({ ...f, stockQty: e.target.value }))}
                  className="w-full h-9 px-3 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="cp-mfg" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('inv.labelMfgDate')}
                </label>
                <input
                  id="cp-mfg"
                  type="text"
                  placeholder="YYYY-MM"
                  value={customForm.mfgDate}
                  onChange={(e) => setCustomForm((f) => ({ ...f, mfgDate: e.target.value }))}
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="cp-exp" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('inv.labelExpiryDate')}
                </label>
                <input
                  id="cp-exp"
                  type="text"
                  placeholder="YYYY-MM"
                  value={customForm.expiryDate}
                  onChange={(e) => setCustomForm((f) => ({ ...f, expiryDate: e.target.value }))}
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="cp-unit" className="block text-xs font-medium text-slate-700 mb-1">
                  {t('common.unit')}
                </label>
                <input
                  id="cp-unit"
                  type="text"
                  placeholder="pcs"
                  value={customForm.unit}
                  onChange={(e) => setCustomForm((f) => ({ ...f, unit: e.target.value }))}
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-9 px-4 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={savingKey === '__custom__'}
                className="h-9 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg"
              >
                {savingKey === '__custom__' ? t('common.saving') : t('inv.saveCustomBtn')}
              </button>
            </div>
          </form>
        </div>
      )}

      <ProductDetailsModal
        product={detailProduct}
        relatedProducts={relatedForDetail}
        onSelectProduct={(p) => setDetailProduct(p)}
        onClose={() => setDetailProduct(null)}
      />

      <CameraBarcodeScanner
        open={cameraTarget !== null}
        mode="single"
        title={cameraTarget === 'search' ? t('inv.scanSearchTitle') : t('inv.scanBarcodeTitle')}
        onScan={(code) => {
          if (cameraTarget === 'search') {
            setSearchQuery(code);
          } else if (cameraTarget === 'barcode') {
            setCustomForm((f) => ({ ...f, barcode: code }));
          }
          return {
            status: 'ok',
            title: `Scanned: ${code}`,
            barcode: code,
          };
        }}
        onClose={() => setCameraTarget(null)}
      />
    </div>
  );
}
