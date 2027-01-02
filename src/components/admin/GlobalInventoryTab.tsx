import React, { useMemo, useState } from 'react';
import {
  Camera,
  Eye,
  FileSpreadsheet,
  Loader2,
  Package,
  Pencil,
  Plus,
  ScanText,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { CameraBarcodeScanner } from '../CameraBarcodeScanner';
import { GlobalExcelReviewPanel } from './GlobalExcelReviewPanel';
import { extractBarcodeOcr } from '../../lib/blinkitApi';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import { deleteGlobalProduct, upsertGlobalProduct } from '../../lib/firestoreOps';
import { BarcodeStatus, GlobalProduct } from '../../types/models';
import { isRetailGtinBarcode } from '../../utils/barcodeValidator';
import {
  extractCompanyName,
  getManufacturerAttributeSearchText,
} from '../../utils/companyExtractor';
import { formatINR } from '../../utils/format';
import { normalizeGlobalProduct, sanitizeBarcode } from '../../utils/inventory';
import {
  ProductDetailsModal,
  ProductDetailViewData,
  ProductThumb,
} from '../ProductDetailsModal';

interface GlobalInventoryTabProps {
  products: GlobalProduct[];
  loading: boolean;
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

const EMPTY_FORM = {
  barcode: '',
  name: '',
  brand: '',
  companyName: '',
  category: '',
  mrp: '',
  basePrice: '',
  mfgDate: '',
  expiryDate: '',
  unit: 'pcs',
  variantGroupId: '',
  variantLabel: '',
};

function resolveDisplayCompany(product: GlobalProduct): string {
  return product.companyName || extractCompanyName(product.attributes);
}

function toDetailViewData(product: GlobalProduct): ProductDetailViewData {
  return {
    barcode: product.barcode,
    name: product.name,
    brand: product.brand,
    companyName: resolveDisplayCompany(product) || undefined,
    category: product.category,
    subCategory: product.subCategory,
    unit: product.unit || 'pcs',
    mrp: product.mrp,
    basePrice: product.basePrice,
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

export function GlobalInventoryTab({ products, loading, onNotify }: GlobalInventoryTabProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [companyFilter, setCompanyFilter] = useState('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [showExcelReview, setShowExcelReview] = useState(false);
  const [addForm, setAddForm] = useState(EMPTY_FORM);
  const [editingProduct, setEditingProduct] = useState<GlobalProduct | null>(null);
  const [editDraft, setEditDraft] = useState(EMPTY_FORM);
  const [editOcrBusy, setEditOcrBusy] = useState<string | null>(null);
  const [editOcrCandidates, setEditOcrCandidates] = useState<string[]>([]);
  const [editOcrMessage, setEditOcrMessage] = useState('');
  const [cameraTarget, setCameraTarget] = useState<'search' | 'add' | 'edit' | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [detailProduct, setDetailProduct] = useState<ProductDetailViewData | null>(null);

  const availableCompanies = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      const comp = resolveDisplayCompany(p);
      if (comp) set.add(comp);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const effectiveCompanyFilter =
    companyFilter === 'all' || availableCompanies.includes(companyFilter) ? companyFilter : 'all';

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      const resolvedCompany = resolveDisplayCompany(p);
      if (effectiveCompanyFilter !== 'all' && resolvedCompany !== effectiveCompanyFilter) {
        return false;
      }
      if (!q) return true;
      const attrCompanyText = getManufacturerAttributeSearchText(p.attributes);
      const hay = `${p.barcode} ${p.name} ${p.brand} ${resolvedCompany} ${attrCompanyText} ${p.category} ${p.subCategory ?? ''} ${p.variantLabel ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [products, searchQuery, effectiveCompanyFilter]);

  const variantGroups = useMemo(() => {
    const map = new Map<string, GlobalProduct[]>();
    for (const p of products) {
      if (!p.variantGroupId) continue;
      const list = map.get(p.variantGroupId) ?? [];
      list.push(p);
      map.set(p.variantGroupId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.mrp - b.mrp || (a.variantLabel || a.unit).localeCompare(b.variantLabel || b.unit));
    }
    return map;
  }, [products]);

  const relatedForDetail = useMemo(() => {
    if (!detailProduct?.variantGroupId) return undefined;
    const list = variantGroups.get(detailProduct.variantGroupId);
    if (!list || list.length < 2) return undefined;
    return list.map(toDetailViewData);
  }, [detailProduct, variantGroups]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = normalizeGlobalProduct(addForm);
    if (!parsed.ok) {
      onNotify('error', parsed.error);
      return;
    }
    setSavingKey('__add__');
    try {
      await upsertGlobalProduct(parsed.data);
      setAddForm(EMPTY_FORM);
      setShowAddForm(false);
      onNotify('success', `Saved ${parsed.data.name} to the global catalog.`);
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingKey(null);
    }
  };

  const openEditModal = (product: GlobalProduct) => {
    setEditingProduct(product);
    setEditDraft({
      barcode: product.barcode,
      name: product.name,
      brand: product.brand,
      companyName: resolveDisplayCompany(product),
      category: product.category,
      mrp: String(product.mrp),
      basePrice: String(product.basePrice),
      mfgDate: product.mfgDate,
      expiryDate: product.expiryDate,
      unit: product.unit || 'pcs',
      variantGroupId: product.variantGroupId || '',
      variantLabel: product.variantLabel || '',
    });
    setEditOcrCandidates([]);
    setEditOcrMessage('');
    setEditOcrBusy(null);
  };

  const editGallery = useMemo(() => {
    if (!editingProduct) return [];
    const urls: string[] = [];
    if (Array.isArray(editingProduct.images)) {
      for (const u of editingProduct.images) {
        if (u && !urls.includes(u)) urls.push(u);
      }
    }
    if (editingProduct.imageUrl && !urls.includes(editingProduct.imageUrl)) {
      urls.unshift(editingProduct.imageUrl);
    }
    return urls;
  }, [editingProduct]);

  const runEditOcr = async (singleUrl?: string) => {
    if (!editingProduct) return;
    const urls = singleUrl ? [singleUrl] : editGallery;
    if (urls.length === 0) {
      setEditOcrMessage('No product images available to scan.');
      return;
    }
    setEditOcrBusy(singleUrl ?? '__all__');
    setEditOcrMessage('');
    setEditOcrCandidates([]);
    try {
      const result = await extractBarcodeOcr(singleUrl ? { imageUrl: singleUrl } : { imageUrls: urls });
      if (result.decodedBarcode) {
        setEditDraft((d) => ({ ...d, barcode: result.decodedBarcode! }));
        setEditOcrCandidates(result.ocrCandidates ?? [result.decodedBarcode]);
        setEditOcrMessage(
          result.barcodeMethod === 'barcode_scan'
            ? `Barcode scanned: ${result.decodedBarcode}`
            : `OCR detected ${result.decodedBarcode} — verify visually against the product photo before saving.`,
        );
      } else {
        setEditOcrMessage('No valid EAN/UPC barcode or digits detected in the selected photo(s).');
      }
    } catch (err) {
      setEditOcrMessage(err instanceof Error ? err.message : 'OCR scan failed.');
    } finally {
      setEditOcrBusy(null);
    }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;

    const nextBarcode = sanitizeBarcode(editDraft.barcode);
    const barcodeChanged = nextBarcode !== editingProduct.barcode;
    const barcodeStatus: BarcodeStatus | undefined =
      barcodeChanged
        ? isRetailGtinBarcode(nextBarcode)
          ? 'verified_ean'
          : 'manual'
        : editingProduct.barcodeStatus;

    const parsed = normalizeGlobalProduct({
      ...editingProduct,
      ...editDraft,
      barcode: nextBarcode,
      barcodeStatus,
    });
    if (!parsed.ok) {
      onNotify('error', parsed.error);
      return;
    }

    setSavingKey(editingProduct.barcode);
    try {
      await upsertGlobalProduct(parsed.data);
      if (barcodeChanged) {
        await deleteGlobalProduct(editingProduct.barcode);
      }
      setEditingProduct(null);
      onNotify(
        'success',
        barcodeChanged
          ? `Updated ${parsed.data.name} and moved barcode to ${parsed.data.barcode}.`
          : `Updated ${parsed.data.name} live for all retailers.`,
      );
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingKey(null);
    }
  };

  const handleDelete = async (product: GlobalProduct) => {
    const confirmed = window.confirm(
      `Delete "${product.name}" (${product.barcode}) from the global catalog for all retailers?`,
    );
    if (!confirmed) return;
    setSavingKey(product.barcode);
    try {
      await deleteGlobalProduct(product.barcode);
      onNotify('success', `Deleted ${product.name} from global catalog.`);
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              aria-label="Search global products"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search barcode, name, brand, company, category..."
              className="w-full h-10 pl-9 pr-10 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
            />
            <button
              type="button"
              onClick={() => setCameraTarget('search')}
              aria-label="Scan barcode to search global catalog"
              title="Scan barcode with camera"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-md transition-colors"
            >
              <Camera className="w-4 h-4" />
            </button>
          </div>

          {availableCompanies.length > 0 && (
            <select
              aria-label="Filter by company"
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
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap mr-1">
            {filtered.length} of {products.length} items
          </span>
          <button
            type="button"
            onClick={() => {
              setShowExcelReview((prev) => {
                const next = !prev;
                if (next) setShowAddForm(false);
                return next;
              });
            }}
            aria-expanded={showExcelReview}
            className={`inline-flex items-center gap-1.5 h-10 px-3.5 text-sm font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showExcelReview
                ? 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                : 'bg-white text-emerald-800 border-emerald-300 hover:bg-emerald-50'
            }`}
          >
            {showExcelReview ? <X className="w-4 h-4" /> : <FileSpreadsheet className="w-4 h-4" />}
            {showExcelReview ? 'Close Excel Review' : 'Import Excel (Review)'}
          </button>
          <button
            type="button"
            onClick={() => {
              setShowAddForm((prev) => {
                const next = !prev;
                if (next) setShowExcelReview(false);
                return next;
              });
            }}
            className="inline-flex items-center gap-1.5 h-10 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {showAddForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            {showAddForm ? 'Close form' : 'Add global product'}
          </button>
        </div>
      </div>

      {/* Collapsible Import from Excel (Review & Push) Section */}
      {showExcelReview && (
        <GlobalExcelReviewPanel
          existingProducts={products}
          onNotify={onNotify}
          onClose={() => setShowExcelReview(false)}
        />
      )}

      {/* Add Form */}
      {showAddForm && (
        <form
          onSubmit={handleAdd}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">New master catalog item</h2>
            <span className="text-xs text-slate-500">Syncs live to all retailers</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label htmlFor="gp-barcode" className="block text-xs font-medium text-slate-700 mb-1">
                Barcode *
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="gp-barcode"
                  type="text"
                  required
                  value={addForm.barcode}
                  onChange={(e) => setAddForm((f) => ({ ...f, barcode: e.target.value }))}
                  placeholder="8901234567890"
                  className="w-full h-9 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                />
                <button
                  type="button"
                  onClick={() => setCameraTarget('add')}
                  aria-label="Scan barcode for new global product"
                  title="Scan barcode with camera"
                  className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition-colors"
                >
                  <Camera className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="lg:col-span-2">
              <label htmlFor="gp-name" className="block text-xs font-medium text-slate-700 mb-1">
                Product name *
              </label>
              <input
                id="gp-name"
                type="text"
                required
                value={addForm.name}
                onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Product title"
                className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="gp-brand" className="block text-xs font-medium text-slate-700 mb-1">
                Brand
              </label>
              <input
                id="gp-brand"
                type="text"
                value={addForm.brand}
                onChange={(e) => setAddForm((f) => ({ ...f, brand: e.target.value }))}
                placeholder="Brand"
                className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="gp-company" className="block text-xs font-medium text-slate-700 mb-1">
                Company
              </label>
              <input
                id="gp-company"
                type="text"
                value={addForm.companyName}
                onChange={(e) => setAddForm((f) => ({ ...f, companyName: e.target.value }))}
                placeholder="Parent / manufacturer company"
                className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="gp-category" className="block text-xs font-medium text-slate-700 mb-1">
                Category
              </label>
              <input
                id="gp-category"
                type="text"
                value={addForm.category}
                onChange={(e) => setAddForm((f) => ({ ...f, category: e.target.value }))}
                placeholder="FMCG / Cosmetics"
                className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="gp-mrp" className="block text-xs font-medium text-slate-700 mb-1">
                MRP (₹) *
              </label>
              <input
                id="gp-mrp"
                type="number"
                step="0.01"
                min="0"
                required
                value={addForm.mrp}
                onChange={(e) => setAddForm((f) => ({ ...f, mrp: e.target.value }))}
                placeholder="0.00"
                className="w-full h-9 px-2.5 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="gp-base" className="block text-xs font-medium text-slate-700 mb-1">
                Base price (₹)
              </label>
              <input
                id="gp-base"
                type="number"
                step="0.01"
                min="0"
                value={addForm.basePrice}
                onChange={(e) => setAddForm((f) => ({ ...f, basePrice: e.target.value }))}
                placeholder="0.00"
                className="w-full h-9 px-2.5 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="gp-mfg" className="block text-xs font-medium text-slate-700 mb-1">
                Mfg date
              </label>
              <input
                id="gp-mfg"
                type="text"
                value={addForm.mfgDate}
                onChange={(e) => setAddForm((f) => ({ ...f, mfgDate: e.target.value }))}
                placeholder="YYYY-MM"
                className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="gp-exp" className="block text-xs font-medium text-slate-700 mb-1">
                Expiry date
              </label>
              <input
                id="gp-exp"
                type="text"
                value={addForm.expiryDate}
                onChange={(e) => setAddForm((f) => ({ ...f, expiryDate: e.target.value }))}
                placeholder="YYYY-MM"
                className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
            <div>
              <label htmlFor="gp-unit" className="block text-xs font-medium text-slate-700 mb-1">
                Unit
              </label>
              <input
                id="gp-unit"
                type="text"
                value={addForm.unit}
                onChange={(e) => setAddForm((f) => ({ ...f, unit: e.target.value }))}
                placeholder="pcs"
                className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setAddForm(EMPTY_FORM);
                setShowAddForm(false);
              }}
              className="h-9 px-4 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingKey === '__add__'}
              className="h-9 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg transition-colors"
            >
              {savingKey === '__add__' ? 'Saving...' : 'Save product'}
            </button>
          </div>
        </form>
      )}

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4 whitespace-nowrap">Barcode</th>
                <th className="py-2.5 px-4">Product</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Brand / Category</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">MRP</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Base price</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Mfg / Expiry</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Unit</th>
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
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-14 px-4 text-center">
                    <p className="text-sm font-medium text-slate-900">
                      {products.length === 0
                        ? 'No global products yet'
                        : 'No matching products found'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {products.length === 0
                        ? 'Add a product manually above or upload a spreadsheet in Excel Bulk Import.'
                        : 'Try searching by a different barcode, brand, or product name.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filtered.map((product) => {
                  const isBusy = savingKey === product.barcode;
                  const siblingCount = product.variantGroupId
                    ? Math.max(0, (variantGroups.get(product.variantGroupId)?.length ?? 1) - 1)
                    : 0;
                  const extraSizesCount = siblingCount + (product.inlineVariants?.length ?? 0);

                  return (
                    <tr key={product.barcode} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {product.barcode}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">
                        <div className="flex items-center gap-2.5">
                          <ProductThumb src={product.imageUrl} alt={product.name} sizeClass="w-8 h-8" />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{product.name}</span>
                              {extraSizesCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setDetailProduct(toDetailViewData(product))}
                                  className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded hover:bg-emerald-100 whitespace-nowrap"
                                >
                                  +{extraSizesCount} {extraSizesCount === 1 ? 'size' : 'sizes'}
                                </button>
                              )}
                            </div>
                            {product.shelfLife && (
                              <div className="text-[11px] font-normal text-slate-500">
                                Shelf life: {product.shelfLife}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600">
                        <div className="whitespace-nowrap">
                          {product.brand || '—'}
                          {product.category ? ` · ${product.category}` : ''}
                        </div>
                        {resolveDisplayCompany(product) && (
                          <div className="text-[11px] text-slate-400 truncate max-w-[200px]">
                            {resolveDisplayCompany(product)}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {formatINR(product.mrp)}
                      </td>
                      <td className="py-2.5 px-4 text-right tabular-nums text-slate-600 whitespace-nowrap">
                        {formatINR(product.basePrice)}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {product.mfgDate || '—'} / {product.expiryDate || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {product.unit || 'pcs'}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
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
                            onClick={() => openEditModal(product)}
                            aria-label={`Edit ${product.name}`}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDelete(product)}
                            aria-label={`Delete ${product.name}`}
                            className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Global Product Modal (includes OCR Barcode from Images) */}
      {editingProduct && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-global-product-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingProduct(null);
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={saveEdit}
            className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-xl max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div>
                <h2 id="edit-global-product-title" className="text-base font-semibold text-slate-900">
                  Edit Global Product
                </h2>
                <p className="text-xs text-slate-500">
                  Updates propagate live to all connected retailers.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close edit modal"
                onClick={() => setEditingProduct(null)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              {/* Barcode + OCR Action */}
              <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/60 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                  <div className="flex-1">
                    <label
                      htmlFor="edit-gp-barcode"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Barcode (Document ID) *
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="edit-gp-barcode"
                        type="text"
                        required
                        value={editDraft.barcode}
                        onChange={(e) => setEditDraft((d) => ({ ...d, barcode: e.target.value }))}
                        className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                      />
                      <button
                        type="button"
                        onClick={() => setCameraTarget('edit')}
                        aria-label="Scan barcode to update product"
                        title="Scan barcode with camera"
                        className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition-colors"
                      >
                        <Camera className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  {editGallery.length > 0 && (
                    <button
                      type="button"
                      disabled={editOcrBusy !== null}
                      onClick={() => void runEditOcr()}
                      className="inline-flex items-center justify-center gap-1.5 h-9 px-3 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {editOcrBusy === '__all__' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ScanText className="w-3.5 h-3.5" />
                      )}
                      {editOcrBusy === '__all__' ? 'Scanning…' : 'OCR Barcode from Images'}
                    </button>
                  )}
                </div>

                {editOcrMessage && (
                  <p className="text-xs text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2">
                    {editOcrMessage}
                  </p>
                )}

                {editOcrCandidates.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-500">Valid candidates:</span>
                    {editOcrCandidates.map((cand) => (
                      <button
                        key={cand}
                        type="button"
                        onClick={() => setEditDraft((d) => ({ ...d, barcode: cand }))}
                        className={`px-2 py-0.5 font-mono text-[11px] rounded border ${
                          editDraft.barcode === cand
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {cand}
                      </button>
                    ))}
                  </div>
                )}

                {editGallery.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-slate-500">
                      Product photos (click OCR on any photo to scan digits)
                    </div>
                    <div className="flex items-start gap-2.5 overflow-x-auto pb-1">
                      {editGallery.map((img, idx) => (
                        <div key={img} className="flex flex-col items-center gap-1 shrink-0">
                          <div className="w-16 h-16 rounded-lg border border-slate-200 bg-white p-0.5 flex items-center justify-center overflow-hidden">
                            <img
                              src={img}
                              alt={`${editingProduct.name} photo ${idx + 1}`}
                              className="w-full h-full object-contain"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={editOcrBusy !== null}
                            onClick={() => void runEditOcr(img)}
                            className="px-1.5 py-0.5 text-[10px] font-medium text-blue-700 bg-white border border-blue-200 rounded hover:bg-blue-50 disabled:opacity-50"
                          >
                            {editOcrBusy === img ? '…' : 'OCR'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {editGallery.length === 0 && (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Package className="w-4 h-4 text-slate-400" />
                    No saved product photos on this SKU.
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label htmlFor="edit-gp-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Product name *
                  </label>
                  <input
                    id="edit-gp-name"
                    type="text"
                    required
                    value={editDraft.name}
                    onChange={(e) => setEditDraft((d) => ({ ...d, name: e.target.value }))}
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label htmlFor="edit-gp-brand" className="block text-xs font-medium text-slate-700 mb-1">
                    Brand
                  </label>
                  <input
                    id="edit-gp-brand"
                    type="text"
                    value={editDraft.brand}
                    onChange={(e) => setEditDraft((d) => ({ ...d, brand: e.target.value }))}
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label htmlFor="edit-gp-company" className="block text-xs font-medium text-slate-700 mb-1">
                    Company
                  </label>
                  <input
                    id="edit-gp-company"
                    type="text"
                    value={editDraft.companyName}
                    onChange={(e) => setEditDraft((d) => ({ ...d, companyName: e.target.value }))}
                    placeholder="e.g. Hindustan Unilever Limited"
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="edit-gp-category" className="block text-xs font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <input
                    id="edit-gp-category"
                    type="text"
                    value={editDraft.category}
                    onChange={(e) => setEditDraft((d) => ({ ...d, category: e.target.value }))}
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label htmlFor="edit-gp-mrp" className="block text-xs font-medium text-slate-700 mb-1">
                    MRP (₹) *
                  </label>
                  <input
                    id="edit-gp-mrp"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={editDraft.mrp}
                    onChange={(e) => setEditDraft((d) => ({ ...d, mrp: e.target.value }))}
                    className="w-full h-9 px-3 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label htmlFor="edit-gp-base" className="block text-xs font-medium text-slate-700 mb-1">
                    Base price (₹)
                  </label>
                  <input
                    id="edit-gp-base"
                    type="number"
                    step="0.01"
                    min="0"
                    value={editDraft.basePrice}
                    onChange={(e) => setEditDraft((d) => ({ ...d, basePrice: e.target.value }))}
                    className="w-full h-9 px-3 text-sm tabular-nums bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label htmlFor="edit-gp-unit" className="block text-xs font-medium text-slate-700 mb-1">
                    Unit
                  </label>
                  <input
                    id="edit-gp-unit"
                    type="text"
                    value={editDraft.unit}
                    onChange={(e) => setEditDraft((d) => ({ ...d, unit: e.target.value }))}
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="edit-gp-mfg" className="block text-xs font-medium text-slate-700 mb-1">
                      Mfg date
                    </label>
                    <input
                      id="edit-gp-mfg"
                      type="text"
                      placeholder="YYYY-MM"
                      value={editDraft.mfgDate}
                      onChange={(e) => setEditDraft((d) => ({ ...d, mfgDate: e.target.value }))}
                      className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-gp-exp" className="block text-xs font-medium text-slate-700 mb-1">
                      Expiry date
                    </label>
                    <input
                      id="edit-gp-exp"
                      type="text"
                      placeholder="YYYY-MM"
                      value={editDraft.expiryDate}
                      onChange={(e) => setEditDraft((d) => ({ ...d, expiryDate: e.target.value }))}
                      className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                    />
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="edit-gp-vlabel"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Variation label (e.g. 500 ml)
                  </label>
                  <input
                    id="edit-gp-vlabel"
                    type="text"
                    value={editDraft.variantLabel}
                    onChange={(e) => setEditDraft((d) => ({ ...d, variantLabel: e.target.value }))}
                    placeholder="500 ml"
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-gp-vgroup"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Variation group ID
                  </label>
                  <input
                    id="edit-gp-vgroup"
                    type="text"
                    value={editDraft.variantGroupId}
                    onChange={(e) => setEditDraft((d) => ({ ...d, variantGroupId: e.target.value }))}
                    placeholder="amul-taaza-milk"
                    className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg outline-none focus:border-emerald-700"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="h-9 px-4 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingKey === editingProduct.barcode}
                className="h-9 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg"
              >
                {savingKey === editingProduct.barcode ? 'Saving…' : 'Save changes'}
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
        title={
          cameraTarget === 'search'
            ? 'Scan to Search Global Catalog'
            : 'Scan Product Barcode'
        }
        onScan={(code) => {
          if (cameraTarget === 'search') {
            setSearchQuery(code);
          } else if (cameraTarget === 'add') {
            setAddForm((f) => ({ ...f, barcode: code }));
          } else if (cameraTarget === 'edit') {
            setEditDraft((d) => ({ ...d, barcode: code }));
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
