import React, { useEffect, useState } from 'react';
import { Loader2, Package, ScanText, X } from 'lucide-react';
import { BarcodeStatus, InlineVariant } from '../types/models';
import { formatINR } from '../utils/format';
import { extractCompanyName } from '../utils/companyExtractor';
import { sanitizeProductAttributes } from '../utils/productSanitizer';
import {
  buildProxyImageUrl,
  containsThirdPartyMarketplaceUrl,
  scrubThirdPartyUrlsInText,
} from '../utils/manufacturerImageMask';

export interface ProductDetailViewData {
  barcode: string;
  name: string;
  brand: string;
  companyName?: string;
  category: string;
  subCategory?: string;
  unit: string;
  mrp: number;
  basePrice: number;
  sellingPrice?: number;
  mfgDate?: string;
  expiryDate?: string;
  shelfLife?: string;
  imageUrl?: string;
  images?: string[];
  description?: string;
  highlights?: string[];
  attributes?: Record<string, string>;
  barcodeStatus?: BarcodeStatus;
  variantGroupId?: string;
  variantLabel?: string;
  inlineVariants?: InlineVariant[];
}

export function ProductThumb({
  src,
  alt,
  sizeClass = 'w-9 h-9',
}: {
  src?: string;
  alt: string;
  sizeClass?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`${sizeClass} rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0 text-slate-400`}
        aria-hidden="true"
      >
        <Package className="w-4 h-4" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${sizeClass} rounded-lg border border-slate-200 bg-white object-contain p-0.5 shrink-0`}
    />
  );
}

interface ProductDetailsModalProps {
  product: ProductDetailViewData | null;
  relatedProducts?: ProductDetailViewData[];
  onSelectProduct?: (product: ProductDetailViewData) => void;
  onRunOcrOnPhoto?: (imageUrl: string) => Promise<void> | void;
  ocrBusyUrl?: string | null;
  maskThirdPartyUrls?: boolean;
  onClose: () => void;
}

export function ProductDetailsModal({
  product,
  relatedProducts,
  onSelectProduct,
  onRunOcrOnPhoto,
  ocrBusyUrl = null,
  maskThirdPartyUrls = false,
  onClose,
}: ProductDetailsModalProps) {
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const [activeInlineIdx, setActiveInlineIdx] = useState<number | null>(null);

  useEffect(() => {
    setActiveImageIdx(0);
    setFailedUrls({});
    setActiveInlineIdx(null);
  }, [product?.barcode, product?.name]);

  useEffect(() => {
    if (!product) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [product, onClose]);

  if (!product) return null;

  const selectedInline =
    activeInlineIdx !== null && product.inlineVariants
      ? product.inlineVariants[activeInlineIdx] ?? null
      : null;

  const displayMrp = selectedInline ? selectedInline.mrp : product.mrp;
  const displayBasePrice = selectedInline ? selectedInline.basePrice : product.basePrice;
  const displayUnit = selectedInline?.unit || product.unit;

  const gallery: string[] = [];
  if (selectedInline?.imageUrl) {
    gallery.push(selectedInline.imageUrl);
  }
  if (Array.isArray(product.images)) {
    for (const img of product.images) {
      if (img && !gallery.includes(img)) gallery.push(img);
    }
  }
  if (product.imageUrl && !gallery.includes(product.imageUrl)) {
    gallery.unshift(product.imageUrl);
  }

  const safeGallery = maskThirdPartyUrls
    ? gallery.map((img, idx) =>
        img.startsWith('/api/media/product-image/') || img.startsWith('data:image/')
          ? img
          : buildProxyImageUrl(product.barcode, idx),
      )
    : gallery;

  const activeImage = safeGallery[activeImageIdx] || safeGallery[0] || '';
  const hasActiveImage = Boolean(activeImage && !failedUrls[activeImage]);

  // Always strip seller, return policy, disclaimer, and third-party marketplace keys on render
  const rawSanitizedAttrs = sanitizeProductAttributes(product.attributes);
  const sanitizedAttrs = maskThirdPartyUrls
    ? Object.fromEntries(
        Object.entries(rawSanitizedAttrs).filter(
          ([k, v]) => !containsThirdPartyMarketplaceUrl(k) && !containsThirdPartyMarketplaceUrl(v),
        ),
      )
    : rawSanitizedAttrs;
  const attrEntries = Object.entries(sanitizedAttrs);
  const displayCompany = product.companyName || extractCompanyName(sanitizedAttrs);
  const displayHighlights = maskThirdPartyUrls && product.highlights
    ? product.highlights.map((h) => scrubThirdPartyUrlsInText(h)).filter(Boolean)
    : product.highlights;
  const displayDescription = maskThirdPartyUrls && product.description
    ? scrubThirdPartyUrlsInText(product.description)
    : product.description;

  const groupedSiblings =
    relatedProducts && relatedProducts.length > 1 ? relatedProducts : [];
  const inlineVariants =
    Array.isArray(product.inlineVariants) && product.inlineVariants.length > 0
      ? product.inlineVariants
      : [];
  const showVariationsStrip = groupedSiblings.length > 1 || inlineVariants.length > 0;

  const barcodeStatusLabel =
    product.barcodeStatus === 'verified_ean'
      ? 'Verified EAN/UPC'
      : product.barcodeStatus === 'manual'
        ? 'Manual barcode'
        : product.barcodeStatus === 'missing'
          ? 'Pending barcode'
          : 'Catalog SKU';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="product-details-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-xl shadow-xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200">
          <div className="min-w-0">
            <h2
              id="product-details-modal-title"
              className="text-base font-semibold text-slate-900 truncate"
            >
              {product.name}
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              {product.brand || 'Unbranded'}
              {product.category ? ` · ${product.category}` : ''}
              {product.subCategory ? ` / ${product.subCategory}` : ''}
              {displayUnit ? ` · ${displayUnit}` : ''}
            </p>
            {displayCompany && (
              <p className="mt-0.5 text-[11px] text-slate-500">
                Company: {displayCompany}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product details"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-6">
          {/* Available Pack Sizes / Variations selector strip */}
          {showVariationsStrip && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Available Pack Sizes / Variations
              </div>
              <div className="flex flex-wrap gap-2">
                {groupedSiblings.length > 1 ? (
                  groupedSiblings.map((sib) => {
                    const isActive = sib.barcode === product.barcode;
                    const label = sib.variantLabel || sib.unit || sib.barcode;
                    return (
                      <button
                        key={sib.barcode}
                        type="button"
                        onClick={() => onSelectProduct?.(sib)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors tabular-nums ${
                          isActive
                            ? 'border-emerald-700 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-700'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50'
                        }`}
                      >
                        {label} · {formatINR(sib.mrp)}
                      </button>
                    );
                  })
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveInlineIdx(null);
                        setActiveImageIdx(0);
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors tabular-nums ${
                        activeInlineIdx === null
                          ? 'border-emerald-700 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-700'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50'
                      }`}
                    >
                      {product.variantLabel || product.unit || 'Primary'} · {formatINR(product.mrp)}
                    </button>
                    {inlineVariants.map((iv, idx) => (
                      <button
                        key={`${iv.label}-${idx}`}
                        type="button"
                        onClick={() => {
                          setActiveInlineIdx(idx);
                          setActiveImageIdx(0);
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors tabular-nums ${
                          activeInlineIdx === idx
                            ? 'border-emerald-700 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-700'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-50'
                        }`}
                      >
                        {iv.label} · {formatINR(iv.mrp)}
                      </button>
                    ))}
                  </>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
            {/* Image Gallery */}
            <div className="md:col-span-5 space-y-2.5">
              <div className="aspect-square w-full bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-center overflow-hidden p-3">
                {hasActiveImage ? (
                  <img
                    src={activeImage}
                    alt={product.name}
                    onError={() =>
                      setFailedUrls((prev) => ({ ...prev, [activeImage]: true }))
                    }
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-2 text-slate-400">
                    <Package className="w-10 h-10" />
                    <span className="text-xs">No product image</span>
                  </div>
                )}
              </div>

              {onRunOcrOnPhoto && hasActiveImage && (
                <button
                  type="button"
                  disabled={ocrBusyUrl !== null}
                  onClick={() => onRunOcrOnPhoto(activeImage)}
                  className="w-full h-8 inline-flex items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-xs font-medium text-blue-800 disabled:opacity-50"
                >
                  {ocrBusyUrl === activeImage ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ScanText className="w-3.5 h-3.5" />
                  )}
                  {ocrBusyUrl === activeImage ? 'Scanning digits…' : 'Run OCR on this photo'}
                </button>
              )}

              {safeGallery.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {safeGallery.map((img, idx) => (
                    <button
                      key={`${img}-${idx}`}
                      type="button"
                      onClick={() => setActiveImageIdx(idx)}
                      aria-label={`View photo ${idx + 1}`}
                      className={`w-12 h-12 rounded-lg border p-0.5 bg-white shrink-0 transition-colors ${
                        activeImageIdx === idx
                          ? 'border-emerald-700 ring-1 ring-emerald-700'
                          : 'border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      {failedUrls[img] ? (
                        <div className="w-full h-full flex items-center justify-center text-slate-300">
                          <Package className="w-4 h-4" />
                        </div>
                      ) : (
                        <img
                          src={img}
                          alt={`${product.name} ${idx + 1}`}
                          onError={() => setFailedUrls((prev) => ({ ...prev, [img]: true }))}
                          className="w-full h-full object-contain"
                        />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Key Facts */}
            <div className="md:col-span-7 space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm border border-slate-200 rounded-xl p-3.5 bg-slate-50/60">
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Barcode</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 break-all">
                    {product.barcode}
                  </div>
                  <div className="text-[11px] text-slate-500">{barcodeStatusLabel}</div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-500">MRP / Base</div>
                  <div className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                    {formatINR(displayMrp)}
                    <span className="text-xs font-normal text-slate-500">
                      {' '}
                      / {formatINR(displayBasePrice)}
                    </span>
                  </div>
                  {product.sellingPrice !== undefined && !selectedInline && (
                    <div className="text-[11px] text-emerald-800 tabular-nums font-medium">
                      Selling: {formatINR(product.sellingPrice)}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Shelf Life</div>
                  <div className="mt-0.5 text-xs font-medium text-slate-900">
                    {product.shelfLife || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-slate-500">Mfg / Expiry</div>
                  <div className="mt-0.5 text-xs font-medium text-slate-900 tabular-nums">
                    {product.mfgDate || '—'} / {product.expiryDate || '—'}
                  </div>
                </div>
              </div>

              {displayHighlights && displayHighlights.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-1.5">
                    Key Highlights
                  </h3>
                  <ul className="space-y-1 text-sm text-slate-700 list-disc pl-5">
                    {displayHighlights.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {displayDescription && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-1.5">
                    Description
                  </h3>
                  <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                    {displayDescription}
                  </p>
                </div>
              )}
            </div>
          </div>

          {attrEntries.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-2">
                Product Specifications &amp; Attributes
              </h3>
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse text-sm">
                  <tbody className="divide-y divide-slate-100">
                    {attrEntries.map(([key, value]) => (
                      <tr key={key} className="hover:bg-slate-50/60">
                        <th
                          scope="row"
                          className="py-2 px-3.5 w-1/3 text-xs font-medium text-slate-600 bg-slate-50/70 align-top"
                        >
                          {key}
                        </th>
                        <td className="py-2 px-3.5 text-xs text-slate-900 align-top break-words">
                          {value}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
