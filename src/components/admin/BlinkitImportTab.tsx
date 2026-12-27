import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Layers,
  Loader2,
  RefreshCw,
  ScanText,
  Search,
  Square,
  UploadCloud,
} from 'lucide-react';
import { CameraBarcodeScanner } from '../CameraBarcodeScanner';
import {
  enrichBlinkitCatalog,
  extractBarcodeOcr,
  searchBlinkitCatalog,
} from '../../lib/blinkitApi';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import {
  batchQuickUpdateGlobalProducts,
  batchUpsertGlobalProducts,
  GlobalProductQuickPatch,
} from '../../lib/firestoreOps';
import {
  BarcodeExtractionMethod,
  BarcodeStatus,
  BlinkitEnrichedItem,
  BlinkitSearchRow,
  GlobalProduct,
  InlineVariant,
} from '../../types/models';
import { isRetailGtinBarcode } from '../../utils/barcodeValidator';
import { isSafeExternalHttpsUrl } from '../../utils/blinkitNormalizer';
import {
  buildCatalogLookupIndex,
  CatalogDiffResult,
  CatalogDiffStatus,
  diffGlobalProduct,
  findMatchingGlobalProduct,
} from '../../utils/catalogDiff';
import {
  extractCompanyName,
  matchesBrandFilterTerms,
  matchesCompanyName,
  normalizeCompanySearchTerms,
} from '../../utils/companyExtractor';
import { formatINR, parseSafeNumber, round2 } from '../../utils/format';
import { GlobalProductInput, isValidBarcode, sanitizeBarcode } from '../../utils/inventory';
import { sanitizeProductAttributes } from '../../utils/productSanitizer';
import {
  ProductDetailsModal,
  ProductDetailViewData,
  ProductThumb,
} from '../ProductDetailsModal';

type FetchMode = 'company' | 'brand' | 'item';
type DiffFilter = 'all' | CatalogDiffStatus;

interface BlinkitImportTabProps {
  globalProducts: GlobalProduct[];
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

interface ReviewDraftRow {
  rowKey: string;
  selected: boolean;
  product_id: string;
  variant_id: string;
  variantGroupId?: string;
  variantLabel: string;
  isVariation?: boolean;
  barcode: string;
  decodedBarcode: string | null;
  barcodeImageUrl: string | null;
  barcodeMethod: BarcodeExtractionMethod;
  ocrCandidates: string[];
  barcodeEdited: boolean;
  name: string;
  brand: string;
  companyName: string;
  category: string;
  subCategory: string;
  unit: string;
  mrp: string;
  basePrice: string;
  shelfLife: string;
  mfgDate: string;
  expiryDate: string;
  imageUrl: string;
  images: string[];
  highlights: string[];
  description: string;
  attributes: Record<string, string>;
  sourceUrl?: string;
  error?: string;
}

const MAX_LIMIT_PRESETS = [10, 25, 50, 100, 250, 500, 1000] as const;
const MAX_RESULTS_PER_API_CALL = 50;
const ENRICH_CONCURRENCY = 3;
const BULK_OCR_CONCURRENCY = 2;
const STEP1_TABLE_PAGE_SIZE = 50;
const AUTO_DISABLE_VARIATIONS_THRESHOLD = 20;

interface EnrichProgressState {
  done: number;
  total: number;
  currentName: string;
  variationsFound: number;
}

interface BulkOcrProgressState {
  done: number;
  total: number;
  found: number;
  currentName: string;
}

function clampFetchLimit(raw: number): number {
  if (!Number.isFinite(raw)) return 25;
  return Math.max(10, Math.min(1000, Math.round(raw)));
}

function getSearchRowKey(row: BlinkitSearchRow): string {
  if (row.product_id) {
    return row.variant_id ? `${row.product_id}:${row.variant_id}` : row.product_id;
  }
  return row.url || `${row.title}:${row.quantity}`;
}

export function BlinkitImportTab({ globalProducts, onNotify }: BlinkitImportTabProps) {
  // Fetch mode & inputs (zero hardcoded presets)
  const [fetchMode, setFetchMode] = useState<FetchMode>('company');
  const [companyModeInput, setCompanyModeInput] = useState('');
  const [brandModeInput, setBrandModeInput] = useState('');
  const [strictBrandMatch, setStrictBrandMatch] = useState(true);
  const [itemModeInput, setItemModeInput] = useState('');
  const [locationInput, setLocationInput] = useState('');
  const [maxItems, setMaxItems] = useState<number>(25);

  // Active Company Name target (set when fetched in Company Name mode)
  const [activeCompanyTarget, setActiveCompanyTarget] = useState('');
  const [showCompanyMatchesOnly, setShowCompanyMatchesOnly] = useState(false);

  // Search execution state
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchProgress, setSearchProgress] = useState<{
    label: string;
    fetched: number;
    target: number;
  } | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  // Step 1 results & UI filtering/pagination
  const [searchResults, setSearchResults] = useState<BlinkitSearchRow[]>([]);
  const [step1FilterText, setStep1FilterText] = useState('');
  const [step1DiffFilter, setStep1DiffFilter] = useState<DiffFilter>('all');
  const [step1Page, setStep1Page] = useState(1);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [includeVariations, setIncludeVariations] = useState(true);
  const [autoOcrDuringEnrich, setAutoOcrDuringEnrich] = useState(false);
  const [quickUpdating, setQuickUpdating] = useState(false);
  const [quickUpdateProgress, setQuickUpdateProgress] = useState<{ done: number; total: number } | null>(null);

  // Enrichment execution state
  const [enriching, setEnriching] = useState(false);
  const [enrichProgress, setEnrichProgress] = useState<EnrichProgressState | null>(null);
  const enrichAbortRef = useRef<AbortController | null>(null);
  const rowSeqRef = useRef(0);

  // Step 2 review & publish state
  const [reviewRows, setReviewRows] = useState<ReviewDraftRow[]>([]);
  const [step2DiffFilter, setStep2DiffFilter] = useState<DiffFilter>('all');
  const [allowTempBarcode, setAllowTempBarcode] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishProgress, setPublishProgress] = useState<{ done: number; total: number } | null>(null);

  // Bulk & per-row OCR + per-row retry state
  const [ocrBusyKey, setOcrBusyKey] = useState<string | null>(null);
  const [bulkOcrRunning, setBulkOcrRunning] = useState(false);
  const [bulkOcrProgress, setBulkOcrProgress] = useState<BulkOcrProgressState | null>(null);
  const bulkOcrAbortRef = useRef<AbortController | null>(null);
  const [retryingRowKey, setRetryingRowKey] = useState<string | null>(null);

  const [detailModalRowKey, setDetailModalRowKey] = useState<string | null>(null);
  const [barcodePreviewUrl, setBarcodePreviewUrl] = useState<string | null>(null);
  const [scanRowIdx, setScanRowIdx] = useState<number | null>(null);
  const barcodeInputRefs = useRef<Array<HTMLInputElement | null>>([]);

  // Fast live index against global_products
  const catalogIndex = useMemo(() => buildCatalogLookupIndex(globalProducts), [globalProducts]);

  // Step 1 live diff computation for every fetched search row
  const step1DiffMap = useMemo(() => {
    const map = new Map<string, CatalogDiffResult>();
    for (const row of searchResults) {
      const key = getSearchRowKey(row);
      const candidate = {
        sourceProductId: row.product_id || null,
        sourceVariantId: row.variant_id || null,
        name: row.title || row.name,
        brand: row.brand,
        subCategory: row.subCategory,
        unit: row.quantity,
        mrp: row.mrp > 0 ? row.mrp : row.price,
        basePrice: row.price > 0 ? row.price : row.mrp,
        imageUrl: row.imageUrl,
        isEnriched: false,
      };
      const existing = findMatchingGlobalProduct(catalogIndex, candidate);
      map.set(key, diffGlobalProduct(existing, candidate));
    }
    return map;
  }, [searchResults, catalogIndex]);

  const step1Counts = useMemo(() => {
    let changed = 0;
    let isNew = 0;
    let unchanged = 0;
    for (const row of searchResults) {
      const status = step1DiffMap.get(getSearchRowKey(row))?.status ?? 'new';
      if (status === 'changed') changed++;
      else if (status === 'unchanged') unchanged++;
      else isNew++;
    }
    return { all: searchResults.length, changed, new: isNew, unchanged };
  }, [searchResults, step1DiffMap]);

  const filteredStep1Rows = useMemo(() => {
    const q = step1FilterText.trim().toLowerCase();
    return searchResults.filter((row) => {
      const key = getSearchRowKey(row);
      const status = step1DiffMap.get(key)?.status ?? 'new';
      if (step1DiffFilter !== 'all' && status !== step1DiffFilter) return false;
      if (!q) return true;
      const hay = `${row.title} ${row.name} ${row.brand} ${row.quantity} ${row.product_id}`.toLowerCase();
      return hay.includes(q);
    });
  }, [searchResults, step1DiffMap, step1DiffFilter, step1FilterText]);

  const step1TotalPages = Math.max(1, Math.ceil(filteredStep1Rows.length / STEP1_TABLE_PAGE_SIZE));
  const clampedStep1Page = Math.min(step1Page, step1TotalPages);
  const pagedStep1Rows = useMemo(() => {
    const start = (clampedStep1Page - 1) * STEP1_TABLE_PAGE_SIZE;
    return filteredStep1Rows.slice(start, start + STEP1_TABLE_PAGE_SIZE);
  }, [filteredStep1Rows, clampedStep1Page]);

  // Eligible rows for "Quick Update Changed Only (N)" without calling /enrich
  const selectedQuickUpdatable = useMemo(() => {
    const out: Array<{ row: BlinkitSearchRow; diff: CatalogDiffResult }> = [];
    for (const row of searchResults) {
      const key = getSearchRowKey(row);
      if (!selectedKeys.has(key)) continue;
      const diff = step1DiffMap.get(key);
      if (diff && diff.status === 'changed' && diff.existingProduct?.barcode) {
        out.push({ row, diff });
      }
    }
    return out;
  }, [searchResults, selectedKeys, step1DiffMap]);

  const normalizedCompanyPreview = useMemo(
    () => (fetchMode === 'company' ? normalizeCompanySearchTerms(companyModeInput) : []),
    [fetchMode, companyModeInput],
  );

  // Build list of queries + optional strict brand filter terms for the active mode
  const buildFetchPlan = (): {
    displayLabel: string;
    queries: Array<{ term: string; isUrl: boolean }>;
    brandFilterTerms: string[];
    companyTarget: string;
  } | null => {
    if (fetchMode === 'company') {
      const rawTarget = companyModeInput.trim();
      const terms = normalizeCompanySearchTerms(rawTarget);
      if (terms.length === 0) {
        setSearchError('Enter a company name (e.g. Hindustan Unilever Limited, Marico Limited).');
        return null;
      }
      return {
        displayLabel: terms.length === 1 ? terms[0] : `${terms.length} companies`,
        queries: terms.map((term) => ({ term, isUrl: false })),
        // Keep Step 1 relaxed so consumer brands (e.g. Dove) under a parent company are fetched for Step 2 verification
        brandFilterTerms: [],
        companyTarget: rawTarget,
      };
    }

    if (fetchMode === 'brand') {
      const terms = Array.from(
        new Set(
          brandModeInput
            .split(/[\n,;]+/)
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      );
      if (terms.length === 0) {
        setSearchError('Enter a brand or keyword (e.g. Dove, Maggi, shampoo).');
        return null;
      }
      return {
        displayLabel: terms.length === 1 ? terms[0] : `${terms.length} brands / keywords`,
        queries: terms.map((term) => ({ term, isUrl: false })),
        brandFilterTerms: strictBrandMatch ? terms : [],
        companyTarget: '',
      };
    }

    const rawEntries = itemModeInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (rawEntries.length === 0) {
      setSearchError('Enter an item name or paste a listing URL.');
      return null;
    }
    return {
      displayLabel: rawEntries.length === 1 ? rawEntries[0] : `${rawEntries.length} items`,
      queries: rawEntries.map((term) => ({
        term,
        isUrl: term.startsWith('https://') && isSafeExternalHttpsUrl(term),
      })),
      brandFilterTerms: [],
      companyTarget: '',
    };
  };

  const applyDefaultSelectionForRows = (rows: BlinkitSearchRow[]) => {
    const autoSelected = new Set<string>();
    for (const row of rows) {
      const key = getSearchRowKey(row);
      const candidate = {
        sourceProductId: row.product_id || null,
        sourceVariantId: row.variant_id || null,
        name: row.title || row.name,
        brand: row.brand,
        subCategory: row.subCategory,
        unit: row.quantity,
        mrp: row.mrp > 0 ? row.mrp : row.price,
        basePrice: row.price > 0 ? row.price : row.mrp,
        imageUrl: row.imageUrl,
        isEnriched: false,
      };
      const existing = findMatchingGlobalProduct(catalogIndex, candidate);
      const diff = diffGlobalProduct(existing, candidate);
      if (diff.status === 'new' || diff.status === 'changed') {
        autoSelected.add(key);
      }
    }
    setSelectedKeys(autoSelected);
    if (autoSelected.size > AUTO_DISABLE_VARIATIONS_THRESHOLD) {
      setIncludeVariations(false);
    }
  };

  // Chunked page-by-page auto-pagination loop driven by client AbortController
  const handleStartFetch = async (e: React.FormEvent) => {
    e.preventDefault();
    const plan = buildFetchPlan();
    if (!plan) return;

    const targetLimit = clampFetchLimit(maxItems);
    setMaxItems(targetLimit);

    const controller = new AbortController();
    searchAbortRef.current = controller;

    setSearching(true);
    setSearchError('');
    setActiveCompanyTarget(plan.companyTarget);
    setShowCompanyMatchesOnly(Boolean(plan.companyTarget));
    setSearchResults([]);
    setSelectedKeys(new Set());
    setStep1DiffFilter('all');
    setStep1FilterText('');
    setStep1Page(1);
    setSearchProgress({ label: plan.displayLabel, fetched: 0, target: targetLimit });

    const collected: BlinkitSearchRow[] = [];
    const seenKeys = new Set<string>();
    const loc = locationInput.trim();
    let aborted = false;

    try {
      for (const qEntry of plan.queries) {
        if (controller.signal.aborted || collected.length >= targetLimit) break;

        let page = 1;
        while (!controller.signal.aborted && collected.length < targetLimit) {
          const remaining = targetLimit - collected.length;
          const perPage = Math.min(MAX_RESULTS_PER_API_CALL, Math.max(10, remaining));
          const progressLabel = qEntry.isUrl
            ? `${plan.displayLabel} (URL · Page ${page})`
            : `${plan.displayLabel} (${qEntry.term} · Page ${page})`;
          setSearchProgress({ label: progressLabel, fetched: collected.length, target: targetLimit });

          const response = await searchBlinkitCatalog(
            {
              query: qEntry.isUrl ? undefined : qEntry.term,
              start_url: qEntry.isUrl ? qEntry.term : undefined,
              location: loc || undefined,
              num_results: perPage,
              page,
              brandFilterTerms: plan.brandFilterTerms.length > 0 ? plan.brandFilterTerms : undefined,
            },
            controller.signal,
          );

          const filteredPageItems =
            plan.brandFilterTerms.length > 0
              ? response.items.filter((item) => matchesBrandFilterTerms(item, plan.brandFilterTerms))
              : response.items;

          let addedThisPage = 0;
          for (const item of filteredPageItems) {
            const key = getSearchRowKey(item);
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              collected.push(item);
              addedThisPage++;
              if (collected.length >= targetLimit) break;
            }
          }

          setSearchResults([...collected]);
          setSearchProgress({ label: progressLabel, fetched: collected.length, target: targetLimit });

          // Stop this query early if API reports no more pages, or no new unique items were found
          if (!response.has_more || addedThisPage === 0) {
            break;
          }
          page++;
        }
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        aborted = true;
      } else {
        const msg = err instanceof Error ? err.message : 'Catalog fetch failed.';
        setSearchError(msg);
        onNotify('error', msg);
      }
    } finally {
      searchAbortRef.current = null;
      setSearching(false);
      setSearchProgress(null);
      if (collected.length > 0) {
        applyDefaultSelectionForRows(collected);
        if (aborted) {
          onNotify('success', `Stopped early. Kept ${collected.length} fetched products in the table.`);
        } else {
          onNotify('success', `Fetched ${collected.length} unique products. Changed & New items auto-selected.`);
        }
      } else if (!aborted && !searchError) {
        setSearchError('No matching products found for your query and location.');
      }
    }
  };

  const handleStopFetch = () => {
    searchAbortRef.current?.abort();
  };

  // Step 1 selection helpers
  const selectByDiff = (mode: 'changed' | 'new' | 'new_changed' | 'all' | 'none') => {
    if (mode === 'none') {
      setSelectedKeys(new Set());
      return;
    }
    const next = new Set<string>();
    for (const row of searchResults) {
      const key = getSearchRowKey(row);
      const status = step1DiffMap.get(key)?.status ?? 'new';
      if (
        mode === 'all' ||
        (mode === 'changed' && status === 'changed') ||
        (mode === 'new' && status === 'new') ||
        (mode === 'new_changed' && (status === 'new' || status === 'changed'))
      ) {
        next.add(key);
      }
    }
    setSelectedKeys(next);
    if (next.size > AUTO_DISABLE_VARIATIONS_THRESHOLD) {
      setIncludeVariations(false);
    }
  };

  const toggleOneStep1 = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleCurrentPageStep1 = () => {
    const allPageSelected =
      pagedStep1Rows.length > 0 && pagedStep1Rows.every((r) => selectedKeys.has(getSearchRowKey(r)));
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const r of pagedStep1Rows) {
        const key = getSearchRowKey(r);
        if (allPageSelected) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  };

  // Quick update changed existing products directly from Step 1 without calling /enrich
  const handleQuickUpdateChanged = async () => {
    if (selectedQuickUpdatable.length === 0) return;
    const patches: GlobalProductQuickPatch[] = [];

    for (const { row, diff } of selectedQuickUpdatable) {
      const existing = diff.existingProduct;
      if (!existing?.barcode) continue;
      const changedFields = new Set(diff.changes.map((c) => c.field));
      const fields: GlobalProductQuickPatch['fields'] = {};

      if (changedFields.has('mrp')) {
        fields.mrp = round2(Math.max(0, row.mrp > 0 ? row.mrp : row.price));
      }
      if (changedFields.has('basePrice')) {
        fields.basePrice = round2(Math.max(0, row.price > 0 ? row.price : row.mrp));
      }
      if (changedFields.has('unit') && row.quantity) {
        fields.unit = row.quantity;
        if (existing.variantLabel) {
          fields.variantLabel = row.quantity;
        }
      }
      if (changedFields.has('name') && (row.title || row.name)) {
        fields.name = row.title || row.name;
      }
      if (changedFields.has('brand') && row.brand) {
        fields.brand = row.brand;
      }
      if (changedFields.has('subCategory') && row.subCategory) {
        fields.subCategory = row.subCategory;
      }
      if (changedFields.has('imageUrl') && row.imageUrl) {
        fields.imageUrl = row.imageUrl;
      }

      if (Object.keys(fields).length > 0) {
        patches.push({ barcode: existing.barcode, fields });
      }
    }

    if (patches.length === 0) return;

    setQuickUpdating(true);
    setQuickUpdateProgress({ done: 0, total: patches.length });
    try {
      const updated = await batchQuickUpdateGlobalProducts(patches, (done, total) => {
        setQuickUpdateProgress({ done, total });
      });
      onNotify(
        'success',
        `Quick updated ${updated} changed product${updated === 1 ? '' : 's'} live without using detail/OCR credits.`,
      );
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const { row } of selectedQuickUpdatable) {
          next.delete(getSearchRowKey(row));
        }
        return next;
      });
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setQuickUpdating(false);
      setQuickUpdateProgress(null);
    }
  };

  // Convert enriched item into Step 2 ReviewDraftRow
  const toReviewDraft = (item: BlinkitEnrichedItem, sourceUrl?: string): ReviewDraftRow => {
    const existingMatch = findMatchingGlobalProduct(catalogIndex, {
      barcode: item.decodedBarcode,
      sourceProductId: item.product_id,
      sourceVariantId: item.variant_id,
      name: item.title,
      brand: item.brand,
      unit: item.unit,
    });
    const initialBarcode = item.decodedBarcode || existingMatch?.barcode || '';
    const mrpVal = item.mrp > 0 ? item.mrp : item.price;
    const baseVal = item.price > 0 ? item.price : mrpVal;
    const method: BarcodeExtractionMethod =
      item.barcodeMethod ?? (item.decodedBarcode ? 'barcode_scan' : 'none');

    const cleanAttrs = sanitizeProductAttributes(item.attributes);
    const extractedCompany = item.companyName || extractCompanyName(cleanAttrs);
    const companyOk =
      !activeCompanyTarget || matchesCompanyName(activeCompanyTarget, extractedCompany, cleanAttrs);

    const candidate = {
      barcode: initialBarcode || null,
      sourceProductId: item.product_id || null,
      sourceVariantId: item.variant_id || null,
      name: item.title,
      brand: item.brand,
      companyName: extractedCompany || undefined,
      category: item.category,
      subCategory: item.sub_category,
      unit: item.unit,
      variantLabel: item.variantLabel || item.unit,
      mrp: round2(mrpVal),
      basePrice: round2(baseVal),
      shelfLife: item.shelfLife,
      imageUrl: item.images[0] || '',
      images: item.images,
      description: item.description,
      highlights: item.highlights,
      attributes: cleanAttrs,
      isEnriched: true,
    };
    const diff = diffGlobalProduct(existingMatch, candidate);
    const seq = ++rowSeqRef.current;

    return {
      rowKey: `${item.product_id || 'row'}-${item.variant_id || ''}-${seq}`,
      // Strict default: auto-check New & Changed ONLY (and matching company when in Company Name mode)
      selected: diff.status !== 'unchanged' && companyOk,
      product_id: item.product_id,
      variant_id: item.variant_id,
      variantGroupId: item.variantGroupId,
      variantLabel: item.variantLabel || item.unit || 'Standard',
      isVariation: item.isVariation,
      barcode: initialBarcode,
      decodedBarcode: item.decodedBarcode,
      barcodeImageUrl: item.barcodeImageUrl,
      barcodeMethod: method,
      ocrCandidates: Array.isArray(item.ocrCandidates) ? item.ocrCandidates : [],
      barcodeEdited: false,
      name: item.title || 'Untitled Product',
      brand: item.brand,
      companyName: extractedCompany,
      category: item.category,
      subCategory: item.sub_category,
      unit: item.unit || 'pcs',
      mrp: String(round2(mrpVal)),
      basePrice: String(round2(baseVal)),
      shelfLife: item.shelfLife,
      mfgDate: existingMatch?.mfgDate || '',
      expiryDate: existingMatch?.expiryDate || '',
      imageUrl: item.images[0] || '',
      images: item.images,
      highlights: item.highlights,
      description: item.description,
      attributes: cleanAttrs,
      sourceUrl,
      error: item.error,
    };
  };

  // Fallback row when a single item times out or errors so the rest of the queue completes cleanly
  const toErrorFallbackDraft = (row: BlinkitSearchRow, errorText: string): ReviewDraftRow => {
    const seq = ++rowSeqRef.current;
    const mrpVal = row.mrp > 0 ? row.mrp : row.price;
    const baseVal = row.price > 0 ? row.price : mrpVal;
    return {
      rowKey: `${row.product_id || 'err'}-${row.variant_id || ''}-${seq}`,
      selected: false,
      product_id: row.product_id,
      variant_id: row.variant_id,
      variantLabel: row.quantity || 'Standard',
      barcode: '',
      decodedBarcode: null,
      barcodeImageUrl: null,
      barcodeMethod: 'none',
      ocrCandidates: [],
      barcodeEdited: false,
      name: row.title || row.name || 'Untitled Product',
      brand: row.brand,
      companyName: '',
      category: '',
      subCategory: row.subCategory || '',
      unit: row.quantity || 'pcs',
      mrp: String(round2(mrpVal)),
      basePrice: String(round2(baseVal)),
      shelfLife: '',
      mfgDate: '',
      expiryDate: '',
      imageUrl: row.imageUrl || '',
      images: row.imageUrl ? [row.imageUrl] : [],
      highlights: [],
      description: '',
      attributes: {},
      sourceUrl: row.url || undefined,
      error: errorText,
    };
  };

  // Step 1 -> Step 2 streaming concurrent enrichment (pool of 3, 1 item per request)
  const handleEnrichSelected = async () => {
    const selectedRows = searchResults.filter((r) => selectedKeys.has(getSearchRowKey(r)));
    if (selectedRows.length === 0) {
      onNotify('error', 'Select at least one product to fetch details and barcodes.');
      return;
    }

    const controller = new AbortController();
    enrichAbortRef.current = controller;

    // Reset Step 2 cleanly so rows stream in immediately item-by-item
    setReviewRows([]);
    setStep2DiffFilter('all');
    setEnriching(true);
    setEnrichProgress({
      done: 0,
      total: selectedRows.length,
      currentName: selectedRows[0]?.title || '',
      variationsFound: 0,
    });

    const loc = locationInput.trim();
    const seenProductIds = new Set<string>();
    const appendedKeys = new Set<string>();
    let nextIndex = 0;
    let doneCount = 0;
    let variationsFound = 0;
    let totalDrafts = 0;
    let scannedCount = 0;
    let ocrCount = 0;
    let failedCount = 0;
    let skippedDupes = 0;
    let aborted = false;

    const appendDrafts = (drafts: ReviewDraftRow[]) => {
      const unique: ReviewDraftRow[] = [];
      for (const d of drafts) {
        const dedupeKey = d.product_id
          ? `${d.product_id}:${d.variant_id || ''}`
          : d.rowKey;
        if (appendedKeys.has(dedupeKey)) continue;
        appendedKeys.add(dedupeKey);
        unique.push(d);
      }
      if (unique.length === 0) return;

      totalDrafts += unique.length;
      for (const d of unique) {
        if (d.product_id) seenProductIds.add(d.product_id);
        if (d.isVariation) variationsFound++;
        if (d.barcodeMethod === 'barcode_scan' && d.decodedBarcode) scannedCount++;
        if (d.barcodeMethod === 'ocr_digits' && d.decodedBarcode) ocrCount++;
        if (d.error) failedCount++;
      }

      setReviewRows((prev) => [...prev, ...unique]);
    };

    const runWorker = async () => {
      while (!controller.signal.aborted) {
        const idx = nextIndex++;
        if (idx >= selectedRows.length) break;

        const row = selectedRows[idx];
        const displayName = row.title || row.name || row.product_id || 'item';

        // Skip immediately if already discovered as a sibling variation of an earlier item
        if (row.product_id && seenProductIds.has(row.product_id)) {
          skippedDupes++;
          doneCount++;
          setEnrichProgress({
            done: doneCount,
            total: selectedRows.length,
            currentName: `Skipped sibling: ${displayName}`,
            variationsFound,
          });
          continue;
        }

        setEnrichProgress({
          done: doneCount,
          total: selectedRows.length,
          currentName: displayName,
          variationsFound,
        });

        try {
          const res = await enrichBlinkitCatalog(
            {
              items: [
                {
                  product_id: row.product_id || undefined,
                  url: row.url || undefined,
                },
              ],
              decodeBarcode: true,
              barcodeMode: autoOcrDuringEnrich ? 'auto' : 'fast',
              includeVariations,
              skipProductIds: Array.from(seenProductIds),
              location: loc || undefined,
            },
            controller.signal,
          );

          if (res.skippedProductIds && res.skippedProductIds.length > 0) {
            for (const sid of res.skippedProductIds) seenProductIds.add(sid);
          }

          if (res.items.length > 0) {
            const drafts = res.items.map((item) =>
              toReviewDraft(item, item.product_id === row.product_id ? row.url || undefined : undefined),
            );
            appendDrafts(drafts);
          } else if (row.product_id && seenProductIds.has(row.product_id)) {
            skippedDupes++;
          } else {
            appendDrafts([toErrorFallbackDraft(row, 'Detail timeout — retry')]);
          }
        } catch (err) {
          if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
            aborted = true;
            break;
          }
          const rawMsg = err instanceof Error ? err.message : '';
          const errLabel = /timeout|abort|504|502|503/i.test(rawMsg)
            ? 'Detail timeout — retry'
            : rawMsg || 'Detail timeout — retry';
          appendDrafts([toErrorFallbackDraft(row, errLabel)]);
        }

        doneCount++;
        setEnrichProgress({
          done: doneCount,
          total: selectedRows.length,
          currentName: displayName,
          variationsFound,
        });
      }
    };

    const workerCount = Math.min(ENRICH_CONCURRENCY, selectedRows.length);
    try {
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    } finally {
      enrichAbortRef.current = null;
      setEnriching(false);
      setEnrichProgress(null);

      if (totalDrafts > 0) {
        const parts = [`${totalDrafts} items (${scannedCount} scanned`];
        if (ocrCount > 0) parts.push(`${ocrCount} OCR`);
        if (variationsFound > 0) parts.push(`+${variationsFound} variations`);
        if (skippedDupes > 0) parts.push(`${skippedDupes} duplicate siblings skipped`);
        if (failedCount > 0) parts.push(`${failedCount} need retry`);
        onNotify(
          'success',
          `${aborted ? 'Stopped early. Kept ' : 'Enriched '}${parts.join(', ')}).`,
        );
      } else if (!aborted) {
        onNotify('error', 'No product details could be enriched.');
      }
    }
  };

  const handleStopEnrich = () => {
    enrichAbortRef.current?.abort();
  };

  const retrySingleEnrichRow = async (rowKey: string) => {
    const target = reviewRows.find((r) => r.rowKey === rowKey);
    if (!target) return;
    if (!target.product_id && !target.sourceUrl) {
      onNotify('error', `Missing product ID or URL to retry ${target.name}.`);
      return;
    }

    setRetryingRowKey(rowKey);
    try {
      const res = await enrichBlinkitCatalog({
        items: [
          {
            product_id: target.product_id || undefined,
            url: target.sourceUrl || undefined,
          },
        ],
        decodeBarcode: true,
        barcodeMode: autoOcrDuringEnrich ? 'auto' : 'fast',
        includeVariations: false,
        location: locationInput.trim() || undefined,
      });

      const first = res.items[0];
      if (!first) {
        onNotify('error', `Retry returned no details for ${target.name}.`);
        return;
      }

      const refreshed = toReviewDraft(first, target.sourceUrl);
      setReviewRows((prev) =>
        prev.map((r) => (r.rowKey === rowKey ? { ...refreshed, rowKey: r.rowKey } : r)),
      );
      if (first.error) {
        onNotify('error', `${target.name}: ${first.error}`);
      } else {
        onNotify(
          'success',
          `Retried ${first.title}${first.decodedBarcode ? ` · Barcode ${first.decodedBarcode}` : ''}.`,
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setRetryingRowKey(null);
    }
  };

  const runOcrForReviewRow = async (rowKey: string, singleImageUrl?: string) => {
    const row = reviewRows.find((r) => r.rowKey === rowKey);
    if (!row) return;
    const urls = singleImageUrl ? [singleImageUrl] : row.images;
    if (!urls || urls.length === 0) {
      onNotify('error', `No product images available for ${row.name}.`);
      return;
    }

    const busyToken = singleImageUrl ? `${row.rowKey}:${singleImageUrl}` : row.rowKey;
    setOcrBusyKey(busyToken);
    try {
      const res = await extractBarcodeOcr(
        singleImageUrl ? { imageUrl: singleImageUrl } : { imageUrls: urls },
      );
      if (res.decodedBarcode) {
        setReviewRows((prev) =>
          prev.map((r) =>
            r.rowKey === rowKey
              ? {
                  ...r,
                  barcode: res.decodedBarcode!,
                  decodedBarcode: res.decodedBarcode,
                  barcodeImageUrl: res.barcodeImageUrl ?? r.barcodeImageUrl,
                  barcodeMethod: res.barcodeMethod,
                  ocrCandidates: res.ocrCandidates ?? [res.decodedBarcode!],
                  barcodeEdited: false,
                }
              : r,
          ),
        );
        onNotify(
          'success',
          res.barcodeMethod === 'barcode_scan'
            ? `Barcode scanned for ${row.name}: ${res.decodedBarcode}`
            : `OCR detected ${res.decodedBarcode} for ${row.name} — verify visually against the photo.`,
        );
      } else {
        onNotify('error', `No valid EAN/UPC barcode digits found in images for ${row.name}.`);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'OCR extraction failed.');
    } finally {
      setOcrBusyKey(null);
    }
  };

  const missingBarcodeOcrRows = useMemo(() => {
    return reviewRows.filter((row) => {
      if (!row.images || row.images.length === 0) return false;
      const clean = sanitizeBarcode(row.barcode);
      return !clean || !isValidBarcode(clean);
    });
  }, [reviewRows]);

  // Bulk OCR on all enriched rows missing a valid barcode (concurrency pool of 2, 1 item/request)
  const handleBulkOcrMissing = async () => {
    const queue = [...missingBarcodeOcrRows];
    if (queue.length === 0) return;

    const controller = new AbortController();
    bulkOcrAbortRef.current = controller;

    setBulkOcrRunning(true);
    setBulkOcrProgress({
      done: 0,
      total: queue.length,
      found: 0,
      currentName: queue[0]?.name || '',
    });

    let nextIndex = 0;
    let doneCount = 0;
    let foundCount = 0;
    let aborted = false;

    const runWorker = async () => {
      while (!controller.signal.aborted) {
        const idx = nextIndex++;
        if (idx >= queue.length) break;

        const target = queue[idx];
        setBulkOcrProgress({
          done: doneCount,
          total: queue.length,
          found: foundCount,
          currentName: target.name,
        });

        try {
          const res = await extractBarcodeOcr({ imageUrls: target.images }, controller.signal);
          if (res.decodedBarcode) {
            foundCount++;
            setReviewRows((prev) =>
              prev.map((r) =>
                r.rowKey === target.rowKey
                  ? {
                      ...r,
                      barcode: res.decodedBarcode!,
                      decodedBarcode: res.decodedBarcode,
                      barcodeImageUrl: res.barcodeImageUrl ?? r.barcodeImageUrl,
                      barcodeMethod: res.barcodeMethod,
                      ocrCandidates: res.ocrCandidates ?? [res.decodedBarcode!],
                      barcodeEdited: false,
                    }
                  : r,
              ),
            );
          }
        } catch (err) {
          if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
            aborted = true;
            break;
          }
        }

        doneCount++;
        setBulkOcrProgress({
          done: doneCount,
          total: queue.length,
          found: foundCount,
          currentName: target.name,
        });
      }
    };

    const workers = Math.min(BULK_OCR_CONCURRENCY, queue.length);
    try {
      await Promise.all(Array.from({ length: workers }, () => runWorker()));
    } finally {
      bulkOcrAbortRef.current = null;
      setBulkOcrRunning(false);
      setBulkOcrProgress(null);
      onNotify(
        'success',
        `${aborted ? 'OCR stopped early. ' : 'Bulk OCR finished: '}found ${foundCount} barcode${foundCount === 1 ? '' : 's'} out of ${doneCount} scanned item${doneCount === 1 ? '' : 's'}.`,
      );
    }
  };

  const handleStopBulkOcr = () => {
    bulkOcrAbortRef.current?.abort();
  };

  const updateReviewField = (
    index: number,
    field: keyof ReviewDraftRow,
    value: string | boolean,
  ) => {
    setReviewRows((prev) =>
      prev.map((row, idx) =>
        idx === index
          ? {
              ...row,
              [field]: value,
              barcodeEdited: field === 'barcode' ? true : row.barcodeEdited,
            }
          : row,
      ),
    );
  };

  const focusNextMissingBarcode = (fromIndex: number) => {
    for (let i = fromIndex + 1; i < reviewRows.length; i++) {
      if (!sanitizeBarcode(reviewRows[i].barcode)) {
        barcodeInputRefs.current[i]?.focus();
        return;
      }
    }
    const nextInput = barcodeInputRefs.current[fromIndex + 1];
    if (nextInput) nextInput.focus();
  };

  const resolveRowBarcodeAndStatus = (
    row: ReviewDraftRow,
  ): { barcode: string; status: BarcodeStatus; isTemp: boolean } => {
    const clean = sanitizeBarcode(row.barcode);
    if (clean && isValidBarcode(clean)) {
      const matchesExtracted =
        Boolean(row.decodedBarcode && clean === row.decodedBarcode) ||
        row.ocrCandidates.includes(clean);
      const status: BarcodeStatus =
        matchesExtracted && row.barcodeMethod === 'barcode_scan' && isRetailGtinBarcode(clean)
          ? 'verified_ean'
          : 'manual';
      return { barcode: clean, status, isTemp: false };
    }
    if (allowTempBarcode) {
      const fallbackId = sanitizeBarcode(`BLK-${row.product_id || 'ITEM'}`);
      return { barcode: fallbackId, status: 'missing', isTemp: true };
    }
    return { barcode: '', status: 'missing', isTemp: false };
  };

  // Live Step 2 diff calculation (full enriched comparison)
  const step2DiffMap = useMemo(() => {
    const map = new Map<string, CatalogDiffResult>();
    for (const row of reviewRows) {
      const resolved = resolveRowBarcodeAndStatus(row);
      const candidate = {
        barcode: resolved.barcode || null,
        sourceProductId: row.product_id || null,
        sourceVariantId: row.variant_id || null,
        name: row.name,
        brand: row.brand,
        companyName: row.companyName.trim() || undefined,
        category: row.category,
        subCategory: row.subCategory,
        unit: row.unit,
        variantLabel: row.variantLabel,
        mrp: round2(Math.max(0, parseSafeNumber(row.mrp, 0))),
        basePrice: round2(Math.max(0, parseSafeNumber(row.basePrice, 0))),
        shelfLife: row.shelfLife,
        imageUrl: row.imageUrl || row.images[0] || '',
        images: row.images,
        description: row.description,
        highlights: row.highlights,
        attributes: sanitizeProductAttributes(row.attributes),
        isEnriched: true,
      };
      const existing = findMatchingGlobalProduct(catalogIndex, candidate);
      map.set(row.rowKey, diffGlobalProduct(existing, candidate));
    }
    return map;
  }, [reviewRows, catalogIndex, allowTempBarcode]);

  const companyMatchMap = useMemo(() => {
    const map = new Map<string, boolean>();
    if (!activeCompanyTarget) return map;
    for (const row of reviewRows) {
      map.set(
        row.rowKey,
        matchesCompanyName(activeCompanyTarget, row.companyName, row.attributes),
      );
    }
    return map;
  }, [reviewRows, activeCompanyTarget]);

  const companyMatchCounts = useMemo(() => {
    if (!activeCompanyTarget) return { matched: reviewRows.length, other: 0 };
    let matched = 0;
    let other = 0;
    for (const row of reviewRows) {
      if (companyMatchMap.get(row.rowKey)) matched++;
      else other++;
    }
    return { matched, other };
  }, [reviewRows, activeCompanyTarget, companyMatchMap]);

  const reviewSummary = useMemo(() => {
    let totalNew = 0;
    let totalChanged = 0;
    let totalUnchanged = 0;
    let scannedCount = 0;
    let ocrCount = 0;
    let missingCount = 0;
    let selectedNewDocs = 0;
    let selectedChangedDocs = 0;
    let skippedUnchanged = 0;
    const barcodeStatusMap = new Map<string, CatalogDiffStatus>();
    const barcodeOccurrences = new Map<string, number>();

    for (const row of reviewRows) {
      const diffStatus = step2DiffMap.get(row.rowKey)?.status ?? 'new';
      if (diffStatus === 'new') totalNew++;
      else if (diffStatus === 'changed') totalChanged++;
      else totalUnchanged++;

      const excludedByCompanyFilter =
        Boolean(activeCompanyTarget) &&
        showCompanyMatchesOnly &&
        companyMatchMap.get(row.rowKey) !== true;

      if (!row.selected || excludedByCompanyFilter) {
        if (diffStatus === 'unchanged') skippedUnchanged++;
        continue;
      }

      if (diffStatus === 'unchanged') {
        skippedUnchanged++;
        continue;
      }

      const resolved = resolveRowBarcodeAndStatus(row);
      const matchesDecoded = Boolean(row.decodedBarcode && resolved.barcode === row.decodedBarcode);

      if (matchesDecoded && row.barcodeMethod === 'barcode_scan') {
        scannedCount++;
      } else if (
        row.barcodeMethod === 'ocr_digits' &&
        (matchesDecoded || row.ocrCandidates.includes(resolved.barcode))
      ) {
        ocrCount++;
      } else if (!resolved.barcode) {
        missingCount++;
      }

      if (resolved.barcode && row.name.trim()) {
        barcodeOccurrences.set(
          resolved.barcode,
          (barcodeOccurrences.get(resolved.barcode) ?? 0) + 1,
        );
        if (!barcodeStatusMap.has(resolved.barcode)) {
          barcodeStatusMap.set(resolved.barcode, diffStatus);
        } else if (diffStatus === 'changed') {
          barcodeStatusMap.set(resolved.barcode, 'changed');
        }
      }
    }

    for (const status of barcodeStatusMap.values()) {
      if (status === 'new') selectedNewDocs++;
      else if (status === 'changed') selectedChangedDocs++;
    }

    const collidingBarcodes = new Set<string>();
    for (const [code, count] of barcodeOccurrences.entries()) {
      if (count > 1) collidingBarcodes.add(code);
    }

    return {
      total: reviewRows.length,
      totalNew,
      totalChanged,
      totalUnchanged,
      scannedCount,
      ocrCount,
      missingCount,
      selectedNewDocs,
      selectedChangedDocs,
      readyDocs: selectedNewDocs + selectedChangedDocs,
      skippedUnchanged,
      collidingBarcodes,
    };
  }, [reviewRows, step2DiffMap, allowTempBarcode, activeCompanyTarget, showCompanyMatchesOnly, companyMatchMap]);

  const visibleReviewEntries = useMemo(() => {
    return reviewRows
      .map((row, idx) => ({ row, idx, diff: step2DiffMap.get(row.rowKey)! }))
      .filter(({ row, diff }) => {
        if (step2DiffFilter !== 'all' && diff?.status !== step2DiffFilter) return false;
        if (activeCompanyTarget && showCompanyMatchesOnly && companyMatchMap.get(row.rowKey) !== true) {
          return false;
        }
        return true;
      });
  }, [reviewRows, step2DiffMap, step2DiffFilter, activeCompanyTarget, showCompanyMatchesOnly, companyMatchMap]);

  const reviewGroupCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of reviewRows) {
      if (!row.variantGroupId) continue;
      map.set(row.variantGroupId, (map.get(row.variantGroupId) ?? 0) + 1);
    }
    return map;
  }, [reviewRows]);

  const selectReviewByDiff = (mode: 'new_changed' | 'changed' | 'new' | 'all' | 'none') => {
    setReviewRows((prev) =>
      prev.map((row) => {
        if (mode === 'none') return { ...row, selected: false };
        const companyOk =
          !activeCompanyTarget || !showCompanyMatchesOnly || companyMatchMap.get(row.rowKey) === true;
        if (mode === 'all') return { ...row, selected: companyOk };
        const status = step2DiffMap.get(row.rowKey)?.status ?? 'new';
        return {
          ...row,
          selected:
            companyOk &&
            ((mode === 'new_changed' && (status === 'new' || status === 'changed')) ||
              (mode === 'changed' && status === 'changed') ||
              (mode === 'new' && status === 'new')),
        };
      }),
    );
  };

  // Strict Update-Only-Changed Publish Rule (chunked max 400 writes per batch)
  const handlePublishNewAndChanged = async () => {
    const byBarcode = new Map<string, { payload: GlobalProductInput; status: CatalogDiffStatus }>();
    let unchangedSkipped = 0;

    for (const row of reviewRows) {
      const diff = step2DiffMap.get(row.rowKey);
      const diffStatus = diff?.status ?? 'new';
      const excludedByCompanyFilter =
        Boolean(activeCompanyTarget) &&
        showCompanyMatchesOnly &&
        companyMatchMap.get(row.rowKey) !== true;

      if (diffStatus === 'unchanged' || !row.selected || excludedByCompanyFilter) {
        if (diffStatus === 'unchanged') unchangedSkipped++;
        continue;
      }

      const resolved = resolveRowBarcodeAndStatus(row);
      if (!resolved.barcode || !row.name.trim()) continue;

      const mrpNum = round2(Math.max(0, parseSafeNumber(row.mrp, 0)));
      const baseNum = round2(Math.max(0, parseSafeNumber(row.basePrice, mrpNum)));
      const cleanAttrs = sanitizeProductAttributes(row.attributes);
      const finalCompany = row.companyName.trim() || extractCompanyName(cleanAttrs) || undefined;

      const existingEntry = byBarcode.get(resolved.barcode);
      if (!existingEntry) {
        byBarcode.set(resolved.barcode, {
          status: diffStatus,
          payload: {
            barcode: resolved.barcode,
            name: row.name.trim(),
            brand: row.brand.trim(),
            companyName: finalCompany,
            category: row.category.trim(),
            subCategory: row.subCategory.trim() || undefined,
            mrp: mrpNum,
            basePrice: baseNum,
            mfgDate: row.mfgDate.trim(),
            expiryDate: row.expiryDate.trim(),
            unit: row.unit.trim() || 'pcs',
            imageUrl: row.imageUrl || row.images[0] || undefined,
            images: row.images.length > 0 ? row.images : undefined,
            description: row.description || undefined,
            highlights: row.highlights.length > 0 ? row.highlights : undefined,
            attributes: Object.keys(cleanAttrs).length > 0 ? cleanAttrs : undefined,
            shelfLife: row.shelfLife.trim() || undefined,
            source: 'blinkit_datablue',
            sourceProductId: row.product_id || undefined,
            sourceVariantId: row.variant_id || undefined,
            barcodeStatus: resolved.status,
            variantGroupId: row.variantGroupId,
            variantLabel: row.variantLabel || row.unit.trim() || undefined,
          },
        });
      } else {
        // Same-barcode collision: preserve secondary pack size inside inlineVariants
        const label = (row.variantLabel || row.unit || 'Variant').trim();
        const existingInline: InlineVariant[] = existingEntry.payload.inlineVariants
          ? [...existingEntry.payload.inlineVariants]
          : [];
        if (!existingInline.some((iv) => iv.label.toLowerCase() === label.toLowerCase())) {
          existingInline.push({
            label,
            mrp: mrpNum,
            basePrice: baseNum,
            unit: row.unit.trim() || undefined,
            imageUrl: row.imageUrl || row.images[0] || undefined,
          });
          existingEntry.payload.inlineVariants = existingInline;
        }
        if (diffStatus === 'changed') existingEntry.status = 'changed';
      }
    }

    const entries = Array.from(byBarcode.values());
    if (entries.length === 0) {
      onNotify(
        'error',
        'No New or Changed items ready to publish. Verify barcodes or enable temporary BLK codes.',
      );
      return;
    }

    const newAddedCount = entries.filter((e) => e.status === 'new').length;
    const changedUpdatedCount = entries.filter((e) => e.status === 'changed').length;

    setPublishing(true);
    setPublishProgress({ done: 0, total: entries.length });
    try {
      await batchUpsertGlobalProducts(
        entries.map((e) => e.payload),
        (done, total) => setPublishProgress({ done, total }),
      );
      onNotify(
        'success',
        `Published: ${newAddedCount} new added, ${changedUpdatedCount} changed updated, ${unchangedSkipped} unchanged skipped.`,
      );
      setReviewRows([]);
      setSelectedKeys(new Set());
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setPublishing(false);
      setPublishProgress(null);
    }
  };

  const toModalData = (row: ReviewDraftRow): ProductDetailViewData => {
    const resolved = resolveRowBarcodeAndStatus(row);
    return {
      barcode: resolved.barcode || `PID-${row.product_id || 'ITEM'}`,
      name: row.name,
      brand: row.brand,
      companyName: row.companyName || extractCompanyName(row.attributes) || undefined,
      category: row.category,
      subCategory: row.subCategory,
      unit: row.unit,
      mrp: round2(Math.max(0, parseSafeNumber(row.mrp, 0))),
      basePrice: round2(Math.max(0, parseSafeNumber(row.basePrice, 0))),
      mfgDate: row.mfgDate,
      expiryDate: row.expiryDate,
      shelfLife: row.shelfLife,
      imageUrl: row.imageUrl,
      images: row.images,
      description: row.description,
      highlights: row.highlights,
      attributes: sanitizeProductAttributes(row.attributes),
      barcodeStatus: resolved.status,
      variantGroupId: row.variantGroupId,
      variantLabel: row.variantLabel,
    };
  };

  const activeModalIndex = useMemo(
    () => (detailModalRowKey ? reviewRows.findIndex((r) => r.rowKey === detailModalRowKey) : -1),
    [detailModalRowKey, reviewRows],
  );
  const activeModalRow = activeModalIndex >= 0 ? reviewRows[activeModalIndex] : null;
  const activeModalData = activeModalRow ? toModalData(activeModalRow) : null;
  const activeModalRelated = useMemo(() => {
    if (!activeModalRow?.variantGroupId) return undefined;
    const siblings = reviewRows.filter((r) => r.variantGroupId === activeModalRow.variantGroupId);
    return siblings.length > 1 ? siblings.map(toModalData) : undefined;
  }, [activeModalRow, reviewRows]);

  const activeModalOcrBusyUrl =
    activeModalRow && ocrBusyKey?.startsWith(`${activeModalRow.rowKey}:`)
      ? ocrBusyKey.slice(activeModalRow.rowKey.length + 1)
      : null;

  const progressPct = searchProgress
    ? Math.min(100, Math.round((searchProgress.fetched / Math.max(1, searchProgress.target)) * 100))
    : 0;

  return (
    <div className="space-y-6 pt-1 sm:pt-0 scroll-mt-28 lg:scroll-mt-20">
      {/* Step 1: Multi-Mode Search + 10–1,000 Fetch Limit */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Step 1 · Fetch Catalog (Company Name, Brand / Keyword, or Item / URL)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Smart re-fetch detects exact price, weight, name, and detail changes automatically so only changed SKUs are updated.
            </p>
          </div>

          {/* 3-Mode Selector */}
          <div
            role="tablist"
            aria-label="Catalog fetch mode"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start max-w-full overflow-x-auto"
          >
            {(
              [
                ['company', 'Company Name'],
                ['brand', 'Brand / Keyword'],
                ['item', 'Item / URL'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={fetchMode === mode}
                onClick={() => {
                  setFetchMode(mode);
                  setSearchError('');
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  fetchMode === mode
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleStartFetch} className="space-y-4">
          {/* Mode A: Company Name */}
          {fetchMode === 'company' && (
            <div className="space-y-1.5">
              <label htmlFor="company-mode-input" className="block text-xs font-medium text-slate-700">
                Company Name (comma-separated for multiple)
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="company-mode-input"
                  type="text"
                  value={companyModeInput}
                  onChange={(e) => setCompanyModeInput(e.target.value)}
                  placeholder="Enter company name (e.g. Hindustan Unilever Limited, Marico Limited)"
                  className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
                />
              </div>
              {normalizedCompanyPreview.length > 0 && (
                <p className="text-[11px] text-slate-500">
                  Searching catalog with: {normalizedCompanyPreview.join(', ')} · Step 2 will verify Manufacturer / Marketed By attributes against your company entry.
                </p>
              )}
            </div>
          )}

          {/* Mode B: Brand / Keyword */}
          {fetchMode === 'brand' && (
            <div className="space-y-2">
              <label htmlFor="brand-mode-input" className="block text-xs font-medium text-slate-700">
                Brand or Keyword (comma-separated for multiple)
              </label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="brand-mode-input"
                    type="text"
                    value={brandModeInput}
                    onChange={(e) => setBrandModeInput(e.target.value)}
                    placeholder="Enter brand or keyword (e.g. Dove, Maggi, shampoo)"
                    className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={strictBrandMatch}
                    onChange={(e) => setStrictBrandMatch(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                  />
                  <span>Strict Brand Match</span>
                </label>
              </div>
            </div>
          )}

          {/* Mode C: Item / URL */}
          {fetchMode === 'item' && (
            <div className="space-y-1.5">
              <label htmlFor="item-mode-input" className="block text-xs font-medium text-slate-700">
                Item Name or Listing URL (comma-separated for multiple)
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="item-mode-input"
                  type="text"
                  value={itemModeInput}
                  onChange={(e) => setItemModeInput(e.target.value)}
                  placeholder="Enter item name or paste listing URL"
                  className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15 outline-none"
                />
              </div>
            </div>
          )}

          {/* Location + Max Items Control (10 to 1,000) + Action */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
            <div className="lg:col-span-3">
              <label htmlFor="blinkit-location" className="block text-xs font-medium text-slate-700 mb-1">
                City, pincode, or location key
              </label>
              <input
                id="blinkit-location"
                type="text"
                value={locationInput}
                onChange={(e) => setLocationInput(e.target.value)}
                placeholder="e.g. Jhansi, 284001, blr_koramangala"
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
              />
            </div>

            <div className="lg:col-span-6 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="max-items-input" className="text-xs font-medium text-slate-700">
                  Max Items to Fetch (10–1,000)
                </label>
                <div className="flex flex-wrap gap-1">
                  {MAX_LIMIT_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setMaxItems(preset)}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border tabular-nums ${
                        maxItems === preset
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <input
                  id="max-items-input"
                  type="number"
                  min={10}
                  max={1000}
                  step={1}
                  value={maxItems}
                  onChange={(e) => setMaxItems(Number(e.target.value))}
                  onBlur={() => setMaxItems((v) => clampFetchLimit(v))}
                  className="w-28 h-10 px-3 text-sm font-semibold tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 focus:border-emerald-700 outline-none"
                />
                {maxItems >= 250 && (
                  <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-tight">
                    Large fetches ({maxItems} items) paginate at up to 50/call and consume proportionally more DataBlue search credits.
                  </span>
                )}
              </div>
            </div>

            <div className="lg:col-span-3 flex items-center gap-2">
              {searching ? (
                <button
                  type="button"
                  onClick={handleStopFetch}
                  className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop &amp; Keep Fetched
                </button>
              ) : (
                <button
                  type="submit"
                  className="w-full h-10 px-4 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Search className="w-4 h-4" />
                  Fetch Catalog
                </button>
              )}
            </div>
          </div>
        </form>

        {/* Live Pagination Progress Bar */}
        {searching && searchProgress && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 space-y-2">
            <div className="flex items-center justify-between gap-3 text-xs font-medium text-emerald-900">
              <span className="inline-flex items-center gap-2 truncate">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                Fetching {searchProgress.label} — {searchProgress.fetched} / {searchProgress.target} items fetched
              </span>
              <span className="tabular-nums shrink-0">{progressPct}%</span>
            </div>
            <div className="w-full h-2 bg-emerald-200/70 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-700 transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {searchError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{searchError}</span>
          </div>
        )}
      </section>

      {/* Step 1 Results: ALL Fetched Products with Live Diff Badges & Smart Re-Fetch Actions */}
      {searchResults.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-3">
            {/* Diff Summary & Filter Tabs */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Filter fetched products by catalog diff status"
                className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start"
              >
                {(
                  [
                    ['all', `All (${step1Counts.all})`],
                    ['changed', `Changed (${step1Counts.changed})`],
                    ['new', `New (${step1Counts.new})`],
                    ['unchanged', `Unchanged (${step1Counts.unchanged})`],
                  ] as const
                ).map(([statusKey, label]) => (
                  <button
                    key={statusKey}
                    type="button"
                    role="tab"
                    aria-selected={step1DiffFilter === statusKey}
                    onClick={() => {
                      setStep1DiffFilter(statusKey);
                      setStep1Page(1);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors tabular-nums whitespace-nowrap ${
                      step1DiffFilter === statusKey
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="relative w-full lg:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="Filter fetched table"
                  value={step1FilterText}
                  onChange={(e) => {
                    setStep1FilterText(e.target.value);
                    setStep1Page(1);
                  }}
                  placeholder="Search inside fetched list…"
                  className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                />
              </div>
            </div>

            {/* 1-Click Smart Selection Controls + Variation Option + Dual Actions */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => selectByDiff('changed')}
                  className="h-7 px-2.5 text-[11px] font-medium bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100 rounded-md whitespace-nowrap"
                >
                  Select Changed Only
                </button>
                <button
                  type="button"
                  onClick={() => selectByDiff('new')}
                  className="h-7 px-2.5 text-[11px] font-medium bg-blue-50 text-blue-900 border border-blue-200 hover:bg-blue-100 rounded-md whitespace-nowrap"
                >
                  Select New Only
                </button>
                <button
                  type="button"
                  onClick={() => selectByDiff('new_changed')}
                  className="h-7 px-2.5 text-[11px] font-medium bg-emerald-50 text-emerald-900 border border-emerald-200 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                >
                  Select New + Changed
                </button>
                <button
                  type="button"
                  onClick={() => selectByDiff('all')}
                  className="h-7 px-2.5 text-[11px] font-medium bg-white text-slate-700 border border-slate-300 hover:bg-slate-100 rounded-md whitespace-nowrap"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => selectByDiff('none')}
                  className="h-7 px-2.5 text-[11px] font-medium bg-white text-slate-600 border border-slate-300 hover:bg-slate-100 rounded-md whitespace-nowrap"
                >
                  Clear
                </button>
                <span className="ml-1 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                  {selectedKeys.size} selected
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-start gap-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeVariations}
                      onChange={(e) => setIncludeVariations(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                    />
                    <span className="leading-tight">
                      <span className="block font-medium whitespace-nowrap">
                        Fetch all pack variations
                      </span>
                      <span className="block text-[10px] text-slate-500 whitespace-nowrap">
                        Adds extra detail calls per pack size
                      </span>
                    </span>
                  </label>

                  <label className="inline-flex items-start gap-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoOcrDuringEnrich}
                      onChange={(e) => setAutoOcrDuringEnrich(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                    />
                    <span className="leading-tight">
                      <span className="block font-medium whitespace-nowrap">
                        Auto-OCR fallback during enrich (slower)
                      </span>
                      <span className="block text-[10px] text-slate-500 whitespace-nowrap">
                        Off = fast barcode scan only; run OCR in Step 2
                      </span>
                    </span>
                  </label>
                </div>

                {selectedQuickUpdatable.length > 0 && (
                  <button
                    type="button"
                    disabled={quickUpdating || enriching}
                    onClick={() => void handleQuickUpdateChanged()}
                    className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-300 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {quickUpdating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {quickUpdating && quickUpdateProgress
                      ? `Updating ${quickUpdateProgress.done}/${quickUpdateProgress.total}…`
                      : `Quick Update Changed Only (${selectedQuickUpdatable.length})`}
                  </button>
                )}

                {enriching ? (
                  <button
                    type="button"
                    onClick={handleStopEnrich}
                    className="h-9 px-4 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Stop ({enrichProgress?.done ?? 0}/{enrichProgress?.total ?? 0})
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={selectedKeys.size === 0 || quickUpdating}
                    onClick={() => void handleEnrichSelected()}
                    className="h-9 px-4 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Barcode className="w-4 h-4" />
                    Fetch Full Details &amp; Barcodes ({selectedKeys.size} Selected)
                  </button>
                )}
              </div>
            </div>

            {enriching && enrichProgress && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 p-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-emerald-900">
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span className="truncate">
                      Enriching {enrichProgress.done} / {enrichProgress.total} items
                      {enrichProgress.currentName ? ` · ${enrichProgress.currentName}` : ''}
                      {enrichProgress.variationsFound > 0
                        ? ` · +${enrichProgress.variationsFound} variation${enrichProgress.variationsFound === 1 ? '' : 's'} found`
                        : ''}
                    </span>
                  </span>
                  <span className="tabular-nums shrink-0">
                    {Math.round((enrichProgress.done / Math.max(1, enrichProgress.total)) * 100)}%
                  </span>
                </div>
                <div className="w-full h-1.5 bg-emerald-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-700 transition-all duration-200"
                    style={{
                      width: `${Math.round((enrichProgress.done / Math.max(1, enrichProgress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4 w-10">
                    <input
                      type="checkbox"
                      aria-label="Toggle current page items"
                      checked={
                        pagedStep1Rows.length > 0 &&
                        pagedStep1Rows.every((r) => selectedKeys.has(getSearchRowKey(r)))
                      }
                      onChange={toggleCurrentPageStep1}
                      className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                    />
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                  <th className="py-2.5 px-3">Product &amp; Detected Changes</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Brand</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Pack / Unit</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">MRP</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Offer Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {pagedStep1Rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                      No fetched items match the current tab or search filter.
                    </td>
                  </tr>
                ) : (
                  pagedStep1Rows.map((row) => {
                    const rowKey = getSearchRowKey(row);
                    const checked = selectedKeys.has(rowKey);
                    const diff = step1DiffMap.get(rowKey);
                    const status = diff?.status ?? 'new';

                    return (
                      <tr
                        key={rowKey}
                        className={
                          checked
                            ? status === 'changed'
                              ? 'bg-amber-50/35'
                              : 'bg-emerald-50/30'
                            : status === 'unchanged'
                              ? 'opacity-70 hover:opacity-100 hover:bg-slate-50/70'
                              : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="py-2.5 px-4">
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.title}`}
                            checked={checked}
                            onChange={() => toggleOneStep1(rowKey)}
                            className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                          />
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {status === 'new' && (
                            <span className="inline-flex px-2 py-0.5 text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 rounded-md">
                              New
                            </span>
                          )}
                          {status === 'changed' && (
                            <span className="inline-flex px-2 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-300 rounded-md">
                              Changed
                            </span>
                          )}
                          {status === 'unchanged' && (
                            <span className="inline-flex px-2 py-0.5 text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200 rounded-md">
                              Unchanged
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-start gap-3 min-w-[240px]">
                            <ProductThumb src={row.imageUrl} alt={row.title} />
                            <div className="min-w-0 space-y-1">
                              <div className="font-medium text-slate-900 line-clamp-2">
                                {row.title}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                                {row.product_id && <span className="font-mono">PID {row.product_id}</span>}
                                {diff?.existingProduct?.barcode && (
                                  <span className="font-mono text-slate-600">
                                    · Barcode {diff.existingProduct.barcode}
                                  </span>
                                )}
                              </div>
                              {status === 'changed' && diff && diff.changes.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {diff.changes.map((ch) => (
                                    <span
                                      key={ch.field}
                                      className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-950 border border-amber-300 rounded tabular-nums"
                                    >
                                      {ch.label} {ch.oldValue} → {ch.newValue}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-700 whitespace-nowrap">
                          {row.brand || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-700 whitespace-nowrap">
                          {row.quantity || 'pcs'}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-600 whitespace-nowrap">
                          {formatINR(row.mrp)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-medium text-slate-900 whitespace-nowrap">
                          {formatINR(row.price)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Client-side pagination bar (50 rows per page) */}
          {step1TotalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3 text-xs text-slate-600">
              <span className="tabular-nums">
                Showing {(clampedStep1Page - 1) * STEP1_TABLE_PAGE_SIZE + 1}–
                {Math.min(clampedStep1Page * STEP1_TABLE_PAGE_SIZE, filteredStep1Rows.length)} of{' '}
                {filteredStep1Rows.length}
              </span>
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={clampedStep1Page <= 1}
                  onClick={() => setStep1Page((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 h-8 px-2.5 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <span className="px-2 tabular-nums font-medium text-slate-800">
                  {clampedStep1Page} / {step1TotalPages}
                </span>
                <button
                  type="button"
                  disabled={clampedStep1Page >= step1TotalPages}
                  onClick={() => setStep1Page((p) => Math.min(step1TotalPages, p + 1))}
                  className="inline-flex items-center gap-1 h-8 px-2.5 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Step 2: Review Variations, Diff Status, Barcode/OCR Verification & Diff-Only Publish */}
      {reviewRows.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Step 2 · Review Enriched Details &amp; Publish New / Changed Only
                </h2>
                <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                  {reviewSummary.totalNew} new · {reviewSummary.totalChanged} changed ·{' '}
                  {reviewSummary.totalUnchanged} unchanged (auto-skipped) ·{' '}
                  {reviewSummary.scannedCount} scanned · {reviewSummary.ocrCount} OCR detected ·{' '}
                  {reviewSummary.missingCount} awaiting barcode
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {bulkOcrRunning && bulkOcrProgress ? (
                  <button
                    type="button"
                    onClick={handleStopBulkOcr}
                    className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg whitespace-nowrap"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Stop OCR ({bulkOcrProgress.done}/{bulkOcrProgress.total})
                  </button>
                ) : (
                  missingBarcodeOcrRows.length > 0 && (
                    <button
                      type="button"
                      disabled={ocrBusyKey !== null || publishing}
                      onClick={() => void handleBulkOcrMissing()}
                      className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <ScanText className="w-3.5 h-3.5" />
                      Run OCR on Missing Barcodes ({missingBarcodeOcrRows.length} items)
                    </button>
                  )
                )}

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={allowTempBarcode}
                    onChange={(e) => setAllowTempBarcode(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                  />
                  <span>Allow temp code BLK-&#123;product_id&#125;</span>
                </label>

                <button
                  type="button"
                  disabled={publishing || reviewSummary.readyDocs === 0}
                  onClick={() => void handlePublishNewAndChanged()}
                  className="h-9 px-4 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {publishing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <UploadCloud className="w-4 h-4" />
                  )}
                  {publishing && publishProgress
                    ? `Publishing ${publishProgress.done}/${publishProgress.total}...`
                    : `Publish New & Changed Only (${reviewSummary.selectedNewDocs} New · ${reviewSummary.selectedChangedDocs} Updated)`}
                </button>
              </div>
            </div>

            {bulkOcrRunning && bulkOcrProgress && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/80 p-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-blue-900">
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span className="truncate">
                      OCR {bulkOcrProgress.done} / {bulkOcrProgress.total} items
                      {bulkOcrProgress.currentName ? ` · ${bulkOcrProgress.currentName}` : ''}
                      {bulkOcrProgress.found > 0
                        ? ` · ${bulkOcrProgress.found} found`
                        : ''}
                    </span>
                  </span>
                  <span className="tabular-nums shrink-0">
                    {Math.round((bulkOcrProgress.done / Math.max(1, bulkOcrProgress.total)) * 100)}%
                  </span>
                </div>
                <div className="w-full h-1.5 bg-blue-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-700 transition-all duration-200"
                    style={{
                      width: `${Math.round((bulkOcrProgress.done / Math.max(1, bulkOcrProgress.total)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Step 2 Filter Tabs, Company Match Toggle & Quick Selection */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                  {(
                    [
                      ['all', `All (${reviewSummary.total})`],
                      ['changed', `Changed (${reviewSummary.totalChanged})`],
                      ['new', `New (${reviewSummary.totalNew})`],
                      ['unchanged', `Unchanged (${reviewSummary.totalUnchanged})`],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setStep2DiffFilter(k)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md tabular-nums ${
                        step2DiffFilter === k
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {activeCompanyTarget && (
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCompanyMatchesOnly}
                      onChange={(e) => setShowCompanyMatchesOnly(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                    />
                    <span>Show Company Matches Only</span>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      ({companyMatchCounts.matched}/{reviewRows.length})
                    </span>
                  </label>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => selectReviewByDiff('new_changed')}
                  className="h-7 px-2.5 text-[11px] font-medium bg-emerald-50 text-emerald-900 border border-emerald-200 rounded-md hover:bg-emerald-100"
                >
                  Select New + Changed
                </button>
                <button
                  type="button"
                  onClick={() => selectReviewByDiff('none')}
                  className="h-7 px-2.5 text-[11px] font-medium bg-white text-slate-600 border border-slate-300 rounded-md hover:bg-slate-100"
                >
                  Clear
                </button>
              </div>
            </div>

            {reviewSummary.collidingBarcodes.size > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                <span>
                  Same barcode detected across multiple selected variations (
                  <span className="font-mono font-semibold">
                    {Array.from(reviewSummary.collidingBarcodes).join(', ')}
                  </span>
                  ). Secondary pack sizes will be saved safely inside{' '}
                  <span className="font-mono">inlineVariants</span> instead of overwriting.
                </span>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-3 w-10">
                    <span className="sr-only">Include</span>
                  </th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Diff Status</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Barcode (Scan / OCR)</th>
                  <th className="py-2.5 px-3">Product, Brand &amp; Variation</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Category / Sub-Category</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Unit &amp; Shelf Life</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">MRP / Base (₹)</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Mfg / Expiry</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {visibleReviewEntries.map(({ row, idx, diff }, visIdx) => {
                  const resolved = resolveRowBarcodeAndStatus(row);
                  const matchesDecoded = Boolean(
                    row.decodedBarcode && resolved.barcode === row.decodedBarcode,
                  );
                  const isBarcodeScanned = matchesDecoded && row.barcodeMethod === 'barcode_scan';
                  const isOcrDetected =
                    row.barcodeMethod === 'ocr_digits' &&
                    (matchesDecoded || row.ocrCandidates.includes(resolved.barcode));
                  const isCollision = Boolean(
                    row.selected &&
                      diff.status !== 'unchanged' &&
                      resolved.barcode &&
                      reviewSummary.collidingBarcodes.has(resolved.barcode),
                  );

                  const groupCount = row.variantGroupId
                    ? (reviewGroupCounts.get(row.variantGroupId) ?? 1)
                    : 1;
                  const isGrouped = Boolean(row.variantGroupId && groupCount > 1);
                  const prevRow = visIdx > 0 ? visibleReviewEntries[visIdx - 1].row : null;
                  const isGroupStart =
                    isGrouped && (!prevRow || prevRow.variantGroupId !== row.variantGroupId);

                  return (
                    <React.Fragment key={row.rowKey}>
                      {isGroupStart && (
                        <tr className="bg-slate-100/80 border-t border-slate-200">
                          <td colSpan={9} className="py-1.5 px-3 text-[11px] font-semibold text-slate-700">
                            <span className="inline-flex items-center gap-1.5">
                              <Layers className="w-3.5 h-3.5 text-emerald-700" />
                              Grouped pack variations ({groupCount} sizes) · Distinct barcodes save as separate scannable items
                            </span>
                          </td>
                        </tr>
                      )}
                      <tr
                        className={`align-top transition-colors ${
                          diff.status === 'unchanged'
                            ? 'opacity-55 bg-slate-50/50'
                            : !row.selected
                              ? 'opacity-65 bg-slate-50/40'
                              : diff.status === 'changed'
                                ? 'bg-amber-50/25 hover:bg-amber-50/45'
                                : isGrouped
                                  ? 'bg-emerald-50/15 hover:bg-emerald-50/35'
                                  : 'hover:bg-slate-50/50'
                        }`}
                      >
                        <td className="py-2.5 px-3">
                          <input
                            type="checkbox"
                            disabled={diff.status === 'unchanged'}
                            aria-label={`Include ${row.name}`}
                            checked={row.selected && diff.status !== 'unchanged'}
                            onChange={(e) => updateReviewField(idx, 'selected', e.target.checked)}
                            className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700 mt-1.5 disabled:opacity-40"
                          />
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {diff.status === 'new' && (
                            <span className="inline-flex px-2 py-0.5 text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200 rounded-md">
                              New
                            </span>
                          )}
                          {diff.status === 'changed' && (
                            <div className="space-y-1 max-w-[175px]">
                              <span className="inline-flex px-2 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-900 border border-amber-300 rounded-md">
                                Changed
                              </span>
                              <div className="flex flex-col gap-0.5">
                                {diff.changes.map((ch) => (
                                  <span
                                    key={ch.field}
                                    className="px-1.5 py-0.5 text-[10px] font-medium bg-amber-100 text-amber-950 border border-amber-200 rounded whitespace-normal leading-tight"
                                  >
                                    {ch.label}: {ch.oldValue} → {ch.newValue}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                          {diff.status === 'unchanged' && (
                            <span className="inline-flex px-2 py-0.5 text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200 rounded-md">
                              Unchanged (skipped)
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-3 min-w-[235px]">
                          <div className="flex items-center gap-1.5">
                            <input
                              ref={(el) => {
                                barcodeInputRefs.current[idx] = el;
                              }}
                              type="text"
                              aria-label={`Barcode for ${row.name}`}
                              value={row.barcode}
                              onChange={(e) => updateReviewField(idx, 'barcode', e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  focusNextMissingBarcode(idx);
                                }
                              }}
                              placeholder="Scan or enter EAN/UPC"
                              className={`w-full h-8 px-2 text-xs font-mono bg-white border rounded outline-none ${
                                isBarcodeScanned
                                  ? 'border-emerald-600 focus:ring-1 focus:ring-emerald-600'
                                  : isOcrDetected
                                    ? 'border-blue-500 focus:ring-1 focus:ring-blue-500'
                                    : isCollision
                                      ? 'border-amber-500 focus:border-amber-600'
                                      : resolved.barcode
                                        ? 'border-slate-300 focus:border-emerald-700'
                                        : 'border-amber-500 focus:border-emerald-700'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => setScanRowIdx(idx)}
                              aria-label={`Scan barcode with camera for ${row.name}`}
                              title="Scan barcode with camera"
                              className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 transition-colors"
                            >
                              <Camera className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                            {isBarcodeScanned ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-medium">
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                Barcode Scanned
                              </span>
                            ) : isOcrDetected ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 font-medium">
                                <ScanText className="w-3 h-3 shrink-0" />
                                OCR Detected
                              </span>
                            ) : resolved.isTemp ? (
                              <span className="text-slate-600 font-mono">
                                Temp: {resolved.barcode}
                              </span>
                            ) : resolved.barcode ? (
                              <span className="text-slate-600">Manual barcode</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                                Enter / Scan Barcode
                              </span>
                            )}

                            {row.barcodeImageUrl && (
                              <button
                                type="button"
                                onClick={() => setBarcodePreviewUrl(row.barcodeImageUrl)}
                                className="text-emerald-700 underline hover:text-emerald-900"
                              >
                                Back photo
                              </button>
                            )}
                          </div>

                          {isOcrDetected && (
                            <div className="mt-0.5 text-[10px] text-blue-700">
                              Verify digits visually against the pack photo.
                            </div>
                          )}

                          {row.ocrCandidates.length > 1 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {row.ocrCandidates.map((cand) => (
                                <button
                                  key={cand}
                                  type="button"
                                  onClick={() => updateReviewField(idx, 'barcode', cand)}
                                  className={`px-1.5 py-0.5 font-mono text-[10px] rounded border ${
                                    row.barcode === cand
                                      ? 'bg-blue-700 text-white border-blue-700'
                                      : 'bg-white text-slate-700 border-slate-300 hover:border-blue-400'
                                  }`}
                                >
                                  {cand}
                                </button>
                              ))}
                            </div>
                          )}

                          {row.images.length > 0 && (
                            <button
                              type="button"
                              disabled={ocrBusyKey !== null || bulkOcrRunning}
                              onClick={() => void runOcrForReviewRow(row.rowKey)}
                              className="mt-1.5 inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded disabled:opacity-50"
                            >
                              {ocrBusyKey === row.rowKey ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <ScanText className="w-3 h-3" />
                              )}
                              {ocrBusyKey === row.rowKey
                                ? 'Scanning…'
                                : 'OCR Barcode from Images'}
                            </button>
                          )}

                          {isCollision && (
                            <div className="mt-0.5 text-[10px] text-amber-800 font-medium">
                              Collides — merges into inlineVariants
                            </div>
                          )}
                          {row.error && (
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium bg-red-50 text-red-700 border border-red-200 rounded">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                {row.error}
                              </span>
                              <button
                                type="button"
                                disabled={retryingRowKey !== null || enriching}
                                onClick={() => void retrySingleEnrichRow(row.rowKey)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded disabled:opacity-50"
                              >
                                {retryingRowKey === row.rowKey ? (
                                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-2.5 h-2.5" />
                                )}
                                Retry
                              </button>
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-3 min-w-[240px]">
                          <div className="flex items-start gap-2.5">
                            <ProductThumb src={row.imageUrl} alt={row.name} />
                            <div className="space-y-1.5 flex-1">
                              <input
                                type="text"
                                aria-label="Product name"
                                value={row.name}
                                onChange={(e) => updateReviewField(idx, 'name', e.target.value)}
                                className="w-full h-8 px-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded outline-none focus:border-emerald-700"
                              />
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  aria-label="Brand"
                                  placeholder="Brand"
                                  value={row.brand}
                                  onChange={(e) => updateReviewField(idx, 'brand', e.target.value)}
                                  className="flex-1 min-w-0 h-7 px-2 text-xs text-slate-700 bg-white border border-slate-200 rounded outline-none focus:border-emerald-700"
                                />
                                {isGrouped && (
                                  <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded whitespace-nowrap shrink-0">
                                    Variant: {row.variantLabel || row.unit}
                                  </span>
                                )}
                              </div>
                              <input
                                type="text"
                                aria-label="Company name"
                                placeholder="Company name"
                                value={row.companyName}
                                onChange={(e) => updateReviewField(idx, 'companyName', e.target.value)}
                                className="w-full h-7 px-2 text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded outline-none focus:border-emerald-700"
                              />
                              {activeCompanyTarget && (
                                <div>
                                  {companyMatchMap.get(row.rowKey) ? (
                                    <span className="inline-flex px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                                      Company Match ✓
                                    </span>
                                  ) : (
                                    <span className="inline-flex px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-900 border border-amber-200 rounded">
                                      Other Company{row.companyName ? `: ${row.companyName}` : ''}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-2.5 px-3 min-w-[145px] space-y-1.5">
                          <input
                            type="text"
                            aria-label="Category"
                            placeholder="Category"
                            value={row.category}
                            onChange={(e) => updateReviewField(idx, 'category', e.target.value)}
                            className="w-full h-8 px-2 text-xs bg-white border border-slate-300 rounded outline-none focus:border-emerald-700"
                          />
                          <input
                            type="text"
                            aria-label="Sub-category"
                            placeholder="Sub-category"
                            value={row.subCategory}
                            onChange={(e) => updateReviewField(idx, 'subCategory', e.target.value)}
                            className="w-full h-7 px-2 text-xs bg-white border border-slate-200 rounded outline-none focus:border-emerald-700"
                          />
                        </td>

                        <td className="py-2.5 px-3 min-w-[120px] space-y-1.5">
                          <input
                            type="text"
                            aria-label="Unit"
                            placeholder="Unit"
                            value={row.unit}
                            onChange={(e) => updateReviewField(idx, 'unit', e.target.value)}
                            className="w-full h-8 px-2 text-xs bg-white border border-slate-300 rounded outline-none focus:border-emerald-700"
                          />
                          <input
                            type="text"
                            aria-label="Shelf life"
                            placeholder="Shelf life"
                            value={row.shelfLife}
                            onChange={(e) => updateReviewField(idx, 'shelfLife', e.target.value)}
                            className="w-full h-7 px-2 text-xs bg-white border border-slate-200 rounded outline-none focus:border-emerald-700"
                          />
                        </td>

                        <td className="py-2.5 px-3 min-w-[100px] space-y-1.5">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            aria-label="MRP"
                            value={row.mrp}
                            onChange={(e) => updateReviewField(idx, 'mrp', e.target.value)}
                            className="w-24 h-8 px-2 text-xs text-right tabular-nums bg-white border border-slate-300 rounded outline-none focus:border-emerald-700"
                          />
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            aria-label="Base price"
                            value={row.basePrice}
                            onChange={(e) => updateReviewField(idx, 'basePrice', e.target.value)}
                            className="w-24 h-7 px-2 text-xs text-right tabular-nums bg-white border border-slate-200 rounded outline-none focus:border-emerald-700"
                          />
                        </td>

                        <td className="py-2.5 px-3 min-w-[110px] space-y-1.5">
                          <input
                            type="text"
                            aria-label="Mfg date"
                            placeholder="Mfg"
                            value={row.mfgDate}
                            onChange={(e) => updateReviewField(idx, 'mfgDate', e.target.value)}
                            className="w-full h-8 px-2 text-xs bg-white border border-slate-300 rounded outline-none focus:border-emerald-700"
                          />
                          <input
                            type="text"
                            aria-label="Expiry date"
                            placeholder="Expiry"
                            value={row.expiryDate}
                            onChange={(e) => updateReviewField(idx, 'expiryDate', e.target.value)}
                            className="w-full h-7 px-2 text-xs bg-white border border-slate-200 rounded outline-none focus:border-emerald-700"
                          />
                        </td>

                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDetailModalRowKey(row.rowKey)}
                            className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Details
                          </button>
                        </td>
                      </tr>
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Product Details Modal */}
      <ProductDetailsModal
        product={activeModalData}
        relatedProducts={activeModalRelated}
        onSelectProduct={(selected) => {
          const match = reviewRows.find((r) => {
            const resolved = resolveRowBarcodeAndStatus(r);
            return (
              r.variantGroupId === activeModalRow?.variantGroupId &&
              (resolved.barcode === selected.barcode ||
                `PID-${r.product_id || 'ITEM'}` === selected.barcode)
            );
          });
          if (match) setDetailModalRowKey(match.rowKey);
        }}
        onRunOcrOnPhoto={
          activeModalRow
            ? (url) => runOcrForReviewRow(activeModalRow.rowKey, url)
            : undefined
        }
        ocrBusyUrl={activeModalOcrBusyUrl}
        onClose={() => setDetailModalRowKey(null)}
      />

      {/* Back-of-Pack Barcode Photo Preview Modal */}
      {barcodePreviewUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Decoded barcode image preview"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBarcodePreviewUrl(null);
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
        >
          <div className="max-w-lg w-full bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900">
                Back-of-Pack Image Used for Barcode Decode
              </span>
              <button
                type="button"
                onClick={() => setBarcodePreviewUrl(null)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 px-2 py-1 rounded bg-slate-100"
              >
                Close
              </button>
            </div>
            <img
              src={barcodePreviewUrl}
              alt="Back of pack barcode photo"
              className="w-full max-h-[65vh] object-contain rounded-lg border border-slate-200 bg-slate-50"
            />
          </div>
        </div>
      )}

      <CameraBarcodeScanner
        open={scanRowIdx !== null}
        mode="single"
        title="Scan Row Barcode"
        subtitle={
          scanRowIdx !== null && reviewRows[scanRowIdx]
            ? reviewRows[scanRowIdx].name
            : 'Align barcode inside the frame'
        }
        onScan={(code) => {
          if (scanRowIdx !== null) {
            updateReviewField(scanRowIdx, 'barcode', code);
            const nextIdx = scanRowIdx;
            window.setTimeout(() => focusNextMissingBarcode(nextIdx), 180);
          }
          return {
            status: 'ok',
            title: `Scanned: ${code}`,
            barcode: code,
          };
        }}
        onClose={() => setScanRowIdx(null)}
      />
    </div>
  );
}
