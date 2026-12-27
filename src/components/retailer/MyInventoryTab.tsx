import React, { useMemo, useState } from 'react';
import { Camera, Check, Eye, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { CameraBarcodeScanner } from '../CameraBarcodeScanner';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import {
  deleteCustomProduct,
  saveRetailerOverride,
  upsertCustomProduct,
} from '../../lib/firestoreOps';
import { CustomProduct, MergedProduct, RetailerOverride, UserProfile } from '../../types/models';
import { extractCompanyName } from '../../utils/companyExtractor';
import { formatINR, parseSafeNumber, round2 } from '../../utils/format';
import { normalizeCustomProduct, searchMergedProducts } from '../../utils/inventory';
import {
  ProductDetailsModal,
  ProductDetailViewData,
  ProductThumb,
} from '../ProductDetailsModal';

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

const EMPTY_CUSTOM = {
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
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'global' | 'custom'>('all');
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
    for (const p of mergedMap.values()) {
      if (p.source === 'global') global++;
      else custom++;
    }
    return { all: mergedMap.size, global, custom };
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
    const stockQty = round2(parseSafeNumber(draftStock, product.stockQty));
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
        const customPayload = {
          barcode: product.barcode,
          name: product.name,
          brand: product.brand,
          category: product.category,
          mrp: product.mrp,
          sellingPrice,
          wholesaleCost,
          mfgDate: product.mfgDate,
          expiryDate: product.expiryDate,
          stockQty,
          unit: product.unit || 'pcs',
        };
        await upsertCustomProduct(uid, customPayload);
        onOptimisticCustomProduct?.({
          ...customPayload,
          updatedAtMs: Date.now(),
        });
      }
      setEditingBarcode(null);
      onNotify('success', `Updated pricing & stock for ${product.name}.`);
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
      unit: product.unit || 'pcs',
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
      onNotify('success', `Saved custom product ${parsed.data.name}.`);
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
      onNotify('success', `Deleted ${product.name}.`);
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
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              aria-label="Search inventory"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search barcode, name, brand, company..."
              className="w-full h-10 pl-9 pr-10 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
            />
            <button
              type="button"
              onClick={() => setCameraTarget('search')}
              aria-label="Scan barcode to search inventory"
              title="Scan barcode with camera"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-md transition-colors"
            >
              <Camera className="w-4 h-4" />
            </button>
          </div>

          {availableCompanies.length > 0 && (
            <select
              aria-label="Filter inventory by company"
              value={effectiveCompanyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
              className="h-10 px-3 text-sm bg-white border border-slate-200 rounded-lg text-slate-700 focus:border-emerald-700 outline-none max-w-xs"
            >
              <option value="all">All Companies ({availableCompanies.length})</option>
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
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
          >
            {(
              [
                ['all', `All (${counts.all})`],
                ['global', `Global (${counts.global})`],
                ['custom', `Custom (${counts.custom})`],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={sourceFilter === value}
                onClick={() => setSourceFilter(value)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap tabular-nums ${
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
          className="inline-flex items-center gap-1.5 h-10 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start md:self-auto"
        >
          <Plus className="w-4 h-4" />
          Add Custom Product
        </button>
      </div>

      {/* Unified Inventory Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4 whitespace-nowrap">Barcode</th>
                <th className="py-2.5 px-4">Product</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Source</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">MRP</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Cost (₹)</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">My selling price</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Stock</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Actions</th>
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
                      {mergedMap.size === 0 ? 'No inventory items yet' : 'No matching items'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {mergedMap.size === 0
                        ? 'Global products will appear here live once added by Super Admin, or add your own custom products.'
                        : 'Try clearing your search or switching the source filter.'}
                    </p>
                  </td>
                </tr>
              ) : (
                rows.map((product) => {
                  const isEditing = editingBarcode === product.barcode;
                  const isBusy = savingKey === product.barcode;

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
                              {product.shelfLife ? ` · ${product.shelfLife}` : ''}
                              {product.expiryDate ? ` · Exp ${product.expiryDate}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                        <span
                          className={
                            product.source === 'global'
                              ? 'text-slate-600 font-medium'
                              : 'text-emerald-800 font-medium'
                          }
                        >
                          {product.source === 'global' ? 'Global' : 'Custom'}
                        </span>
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
                              Price / Stock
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
                {editingCustom ? 'Edit Custom Product' : 'Add Custom Product'}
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
                  Barcode *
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
                  Product name *
                </label>
                <input
                  id="cp-name"
                  type="text"
                  required
                  value={customForm.name}
                  onChange={(e) => setCustomForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Product name"
                  className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="cp-brand" className="block text-xs font-medium text-slate-700 mb-1">
                  Brand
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
                  Category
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
                  MRP (₹) *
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
                  Selling price (₹) *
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
                  Wholesale cost (₹)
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
                  Opening stock qty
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
                  Mfg date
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
                  Expiry date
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
                  Unit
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
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingKey === '__custom__'}
                className="h-9 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg"
              >
                {savingKey === '__custom__' ? 'Saving...' : 'Save custom product'}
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
        title={cameraTarget === 'search' ? 'Scan to Search Inventory' : 'Scan Product Barcode'}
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
