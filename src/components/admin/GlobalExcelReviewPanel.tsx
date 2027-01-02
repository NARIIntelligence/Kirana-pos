import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Loader2,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import { batchUpsertGlobalProducts, bumpCatalogMeta } from '../../lib/firestoreOps';
import { GlobalProduct } from '../../types/models';
import { formatINR } from '../../utils/format';
import {
  buildGlobalPushPayload,
  DetectedColumnMapping,
  ExcelReviewRowStatus,
  GlobalExcelReviewRow,
  parseGlobalExcelForReview,
  recomputeDuplicateFlags,
  revalidateReviewRow,
} from '../../utils/globalExcelReview';

interface GlobalExcelReviewPanelProps {
  existingProducts: GlobalProduct[];
  onNotify: (kind: 'success' | 'error', text: string) => void;
  onClose: () => void;
}

type StatusFilter = 'all' | 'new' | 'update' | 'invalid' | 'duplicates';

const PAGE_SIZE = 100;

export function GlobalExcelReviewPanel({
  existingProducts,
  onNotify,
  onClose,
}: GlobalExcelReviewPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [fileName, setFileName] = useState('');
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [activeSheetName, setActiveSheetName] = useState('');
  const [detectedColumns, setDetectedColumns] = useState<DetectedColumnMapping[]>([]);
  const [missingRequired, setMissingRequired] = useState<('barcode' | 'name' | 'mrp')[]>([]);
  const [rows, setRows] = useState<GlobalExcelReviewRow[]>([]);
  const [duplicateBarcodes, setDuplicateBarcodes] = useState<string[]>([]);
  const [mrpDrafts, setMrpDrafts] = useState<Record<string, string>>({});

  const [isDragging, setIsDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState('');

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [includeUpdates, setIncludeUpdates] = useState(true);
  const [page, setPage] = useState(1);

  const [confirmingPush, setConfirmingPush] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pushProgress, setPushProgress] = useState<{ done: number; total: number } | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [pushErrorBanner, setPushErrorBanner] = useState<string | null>(null);

  const existingCatalog = useMemo(() => {
    const map = new Map<string, GlobalProduct>();
    for (const p of existingProducts) {
      map.set(p.barcode, p);
    }
    return map;
  }, [existingProducts]);

  const applyParsedWorkbook = (buffer: ArrayBuffer, sheetName?: string) => {
    const result = parseGlobalExcelForReview(buffer, existingCatalog, { sheetName });
    setSheetNames(result.sheetNames);
    setActiveSheetName(result.activeSheetName);
    setDetectedColumns(result.detectedColumns);
    setMissingRequired(result.missingRequiredColumns);
    setRows(result.rows);
    setDuplicateBarcodes(result.duplicateBarcodes);
    setMrpDrafts({});
    setStatusFilter('all');
    setSearchQuery('');
    setIncludeUpdates(true);
    setPage(1);
    setConfirmingPush(false);
    setSuccessBanner(null);
    setPushErrorBanner(null);

    if (result.sheetNames.length === 0) {
      setParseError('This workbook contains no readable sheets.');
    } else if (result.rows.length === 0) {
      setParseError('No data rows were found in the selected sheet.');
    } else {
      setParseError('');
    }
  };

  const handleFile = async (file: File) => {
    setParsing(true);
    setParseError('');
    setSuccessBanner(null);
    setPushErrorBanner(null);
    try {
      const buffer = await file.arrayBuffer();
      setFileName(file.name);
      setFileBuffer(buffer);
      applyParsedWorkbook(buffer);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse spreadsheet file.');
      setRows([]);
      setSheetNames([]);
      setActiveSheetName('');
      setDetectedColumns([]);
      setMissingRequired([]);
      setDuplicateBarcodes([]);
    } finally {
      setParsing(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFile(file);
    }
    // Reset input value so re-selecting the same filename triggers onChange
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleSheetChange = (nextSheet: string) => {
    if (!fileBuffer || nextSheet === activeSheetName) return;
    applyParsedWorkbook(fileBuffer, nextSheet);
  };

  const handleClearReview = () => {
    setFileName('');
    setFileBuffer(null);
    setSheetNames([]);
    setActiveSheetName('');
    setDetectedColumns([]);
    setMissingRequired([]);
    setRows([]);
    setDuplicateBarcodes([]);
    setMrpDrafts({});
    setParseError('');
    setSearchQuery('');
    setStatusFilter('all');
    setIncludeUpdates(true);
    setPage(1);
    setConfirmingPush(false);
    setPushProgress(null);
    setSuccessBanner(null);
    setPushErrorBanner(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const stats = useMemo(() => {
    let total = rows.length;
    let newCount = 0;
    let updateCount = 0;
    let invalidCount = 0;
    let selectedNew = 0;
    let selectedUpdates = 0;

    for (const r of rows) {
      if (r.rowStatus === 'new') {
        newCount++;
        if (r.selected) selectedNew++;
      } else if (r.rowStatus === 'update') {
        updateCount++;
        if (r.selected) selectedUpdates++;
      } else {
        invalidCount++;
      }
    }

    return {
      total,
      newCount,
      updateCount,
      invalidCount,
      selectedNew,
      selectedUpdates,
      selectedTotal: selectedNew + selectedUpdates,
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter === 'new' && row.rowStatus !== 'new') return false;
      if (statusFilter === 'update' && row.rowStatus !== 'update') return false;
      if (statusFilter === 'invalid' && row.rowStatus !== 'invalid') return false;
      if (statusFilter === 'duplicates' && !row.isDuplicateInFile) return false;
      if (!q) return true;
      const hay = `${row.barcode} ${row.rawBarcode} ${row.name} ${row.companyName} ${row.brand} ${row.category} ${row.unit}`.toLowerCase();
      return hay.includes(q);
    });
  }, [rows, statusFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [filteredRows, safePage]);

  const validVisibleRows = useMemo(
    () => filteredRows.filter((r) => r.rowStatus !== 'invalid'),
    [filteredRows],
  );

  const allVisibleSelected =
    validVisibleRows.length > 0 && validVisibleRows.every((r) => r.selected);

  const handleToggleAllVisible = (checked: boolean) => {
    const visibleIds = new Set(validVisibleRows.map((r) => r.rowId));
    setRows((prev) =>
      prev.map((row) => {
        if (!visibleIds.has(row.rowId) || row.rowStatus === 'invalid') return row;
        return { ...row, selected: checked };
      }),
    );
    setConfirmingPush(false);
  };

  const handleToggleIncludeUpdates = (checked: boolean) => {
    setIncludeUpdates(checked);
    setRows((prev) =>
      prev.map((row) => (row.rowStatus === 'update' ? { ...row, selected: checked } : row)),
    );
    setConfirmingPush(false);
  };

  const handleToggleRow = (rowId: string, checked: boolean) => {
    setRows((prev) =>
      prev.map((row) =>
        row.rowId === rowId && row.rowStatus !== 'invalid'
          ? { ...row, selected: checked }
          : row,
      ),
    );
    setConfirmingPush(false);
  };

  const handleEditRowField = (
    rowId: string,
    field: 'name' | 'companyName' | 'brand' | 'category' | 'unit' | 'mrp',
    value: string | number,
  ) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        const patched: GlobalExcelReviewRow = {
          ...row,
          [field]: value,
        };
        const validated = revalidateReviewRow(patched, existingCatalog);
        // Respect includeUpdates toggle if an invalid row just became an update
        if (validated.rowStatus === 'update' && !includeUpdates && row.rowStatus === 'invalid') {
          validated.selected = false;
        }
        return validated;
      }),
    );
    setConfirmingPush(false);
  };

  const handleRemoveRow = (rowId: string) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.rowId !== rowId);
      const { rows: flagged, duplicateBarcodes: dups } = recomputeDuplicateFlags(next);
      setDuplicateBarcodes(dups);
      return flagged;
    });
    setMrpDrafts((prev) => {
      if (!(rowId in prev)) return prev;
      const copy = { ...prev };
      delete copy[rowId];
      return copy;
    });
    setConfirmingPush(false);
  };

  const handleConfirmPush = async () => {
    const selectedValid = rows.filter((r) => r.selected && r.rowStatus !== 'invalid');
    if (selectedValid.length === 0) return;

    // Deduplicate by barcode (last selected row wins) so a Firestore batch never writes the same doc twice
    const uniqueByBarcode = new Map<string, GlobalExcelReviewRow>();
    for (const row of selectedValid) {
      uniqueByBarcode.set(row.barcode, row);
    }
    const dedupedRows = Array.from(uniqueByBarcode.values());
    const payloads = dedupedRows.map((row) => buildGlobalPushPayload(row, existingCatalog));

    setPushing(true);
    setConfirmingPush(false);
    setSuccessBanner(null);
    setPushErrorBanner(null);
    setPushProgress({ done: 0, total: payloads.length });

    const committedBarcodes = new Set<string>();

    try {
      const pushedCount = await batchUpsertGlobalProducts(
        payloads,
        (done, total) => setPushProgress({ done, total }),
        {
          skipCatalogMetaBump: true,
          onChunkCommitted: (barcodes) => {
            for (const code of barcodes) committedBarcodes.add(code);
          },
        },
      );

      if (pushedCount > 0) {
        await bumpCatalogMeta('excel_review_import', 'super_admin');
      }

      // Clear only the pushed rows; keep unselected/invalid rows visible
      setRows((prev) => {
        const remaining = prev.filter((r) => !committedBarcodes.has(r.barcode));
        const { rows: flagged, duplicateBarcodes: dups } = recomputeDuplicateFlags(remaining);
        setDuplicateBarcodes(dups);
        return flagged;
      });
      setMrpDrafts({});
      setPage(1);

      const bannerMsg = `Pushed ${pushedCount} ${pushedCount === 1 ? 'product' : 'products'} to Global Inventory`;
      setSuccessBanner(bannerMsg);
      onNotify('success', `${bannerMsg}. Retailers will receive the updated catalog bundle automatically.`);
    } catch (err) {
      const readable = parseReadableFirestoreError(err);
      if (committedBarcodes.size > 0) {
        // Still bump catalog meta for chunks that succeeded and remove only committed rows
        void bumpCatalogMeta('excel_review_import', 'super_admin');
        setRows((prev) => {
          const remaining = prev.filter((r) => !committedBarcodes.has(r.barcode));
          const { rows: flagged, duplicateBarcodes: dups } = recomputeDuplicateFlags(remaining);
          setDuplicateBarcodes(dups);
          return flagged;
        });
        setPushErrorBanner(
          `Pushed ${committedBarcodes.size} products before an error occurred: ${readable}. Unpushed rows remain below for retry.`,
        );
      } else {
        setPushErrorBanner(`Push failed: ${readable}. All rows remain in the review table for retry.`);
      }
      onNotify('error', readable);
    } finally {
      setPushing(false);
      setPushProgress(null);
    }
  };

  const renderStatusBadge = (row: GlobalExcelReviewRow) => {
    const styles: Record<ExcelReviewRowStatus, string> = {
      new: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      update: 'bg-amber-50 text-amber-800 border-amber-200',
      invalid: 'bg-red-50 text-red-700 border-red-200',
    };
    const labels: Record<ExcelReviewRowStatus, string> = {
      new: 'NEW',
      update: 'UPDATE',
      invalid: 'INVALID',
    };
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-1">
          <span
            title={row.invalidReasons.length > 0 ? row.invalidReasons.join(' · ') : undefined}
            className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold border rounded ${styles[row.rowStatus]}`}
          >
            {labels[row.rowStatus]}
          </span>
          {row.isDuplicateInFile && (
            <span
              title={`Barcode appears ${row.duplicateCountInFile} times in this uploaded sheet`}
              className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-semibold bg-orange-50 text-orange-800 border border-orange-200 rounded"
            >
              DUP ×{row.duplicateCountInFile}
            </span>
          )}
        </div>
        {row.invalidReasons.length > 0 && (
          <div className="text-[10px] leading-tight text-red-600 max-w-[140px]">
            {row.invalidReasons.join('; ')}
          </div>
        )}
      </div>
    );
  };

  const hasLoadedSheet = Boolean(fileName);

  return (
    <section
      aria-label="Import from Excel (Review and Push)"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs"
    >
      {/* Panel Header */}
      <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
            <FileSpreadsheet className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Import from Excel (Review &amp; Push)
            </h2>
            <p className="text-xs text-slate-500">
              Spreadsheet rows are staged locally for review and inline editing. Nothing writes to Firestore until you click Push.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {hasLoadedSheet && (
            <button
              type="button"
              disabled={pushing}
              onClick={handleClearReview}
              className="h-8 px-3 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors disabled:opacity-50"
            >
              Clear / Cancel Review
            </button>
          )}
          <button
            type="button"
            disabled={pushing}
            onClick={onClose}
            aria-label="Close Excel review panel"
            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 rounded-lg transition-colors disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Step 1: Upload Zone / Loaded Sheet Metadata */}
      <div className="p-5 space-y-4">
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={handleFileInputChange}
          aria-label="Upload Excel or CSV catalog file"
          className="sr-only"
        />

        {!hasLoadedSheet ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`border-2 border-dashed rounded-xl p-7 text-center transition-colors ${
              isDragging
                ? 'border-emerald-600 bg-emerald-50/50'
                : 'border-slate-300 bg-slate-50/60 hover:border-emerald-600/70'
            }`}
          >
            <FileSpreadsheet className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="mt-2.5 text-sm font-medium text-slate-900">
              Drag &amp; drop an Excel or CSV file here, or browse from your computer
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Auto-maps columns like{' '}
              <span className="font-mono text-slate-700">Barcode (Document ID)</span>,{' '}
              <span className="font-mono text-slate-700">Product name</span>,{' '}
              <span className="font-mono text-slate-700">MRP (₹)</span>, and{' '}
              <span className="font-mono text-slate-700">Company</span> (.xlsx, .xls, .csv)
            </p>
            <div className="mt-4">
              <button
                type="button"
                disabled={parsing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 h-9 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors disabled:opacity-60"
              >
                {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                {parsing ? 'Reading spreadsheet…' : 'Select Excel / CSV File'}
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-200 px-2.5 py-1.5 rounded-lg">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  {fileName}
                </span>

                {sheetNames.length > 0 && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                    <span className="font-medium">Sheet:</span>
                    <select
                      aria-label="Select worksheet"
                      value={activeSheetName}
                      disabled={pushing}
                      onChange={(e) => handleSheetChange(e.target.value)}
                      className="h-8 px-2.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-800 outline-none focus:border-emerald-700"
                    >
                      {sheetNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <button
                type="button"
                disabled={pushing}
                onClick={() => fileInputRef.current?.click()}
                className="h-8 px-3 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors disabled:opacity-50"
              >
                Choose Different File
              </button>
            </div>

            {/* Auto-Detected Column Mapping Chips */}
            {detectedColumns.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">
                  Auto-mapped columns:
                </span>
                {detectedColumns.map((col) => (
                  <span
                    key={col.field}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-white border border-slate-200 rounded text-slate-700"
                  >
                    <span className="font-semibold text-slate-900">{col.label}</span>
                    <span className="text-slate-400" aria-hidden="true">→</span>
                    <span className="font-mono text-emerald-800">{col.header}</span>
                  </span>
                ))}
              </div>
            )}

            {missingRequired.length > 0 && (
              <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Could not auto-detect required column(s):{' '}
                  <span className="font-semibold uppercase">{missingRequired.join(', ')}</span>.
                  Check that your sheet has headers like Barcode, Product name, and MRP.
                </span>
              </div>
            )}
          </div>
        )}

        {parseError && (
          <div className="flex items-start gap-2 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{parseError}</span>
          </div>
        )}

        {successBanner && (
          <div className="flex items-center justify-between gap-3 text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3">
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{successBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setSuccessBanner(null)}
              aria-label="Dismiss success banner"
              className="p-1 text-emerald-700 hover:bg-emerald-100 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {pushErrorBanner && (
          <div className="flex items-start justify-between gap-3 text-xs text-red-900 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{pushErrorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setPushErrorBanner(null)}
              aria-label="Dismiss error banner"
              className="p-1 text-red-700 hover:bg-red-100 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Step 2: Mandatory Review Staging Table */}
        {rows.length > 0 && (
          <div className="space-y-4">
            {/* Duplicate-barcode warning inside uploaded sheet */}
            {duplicateBarcodes.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-orange-900 bg-orange-50 border border-orange-200 rounded-lg px-3.5 py-2.5">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                  <span>
                    <span className="font-semibold">
                      {duplicateBarcodes.length}{' '}
                      {duplicateBarcodes.length === 1 ? 'duplicate barcode' : 'duplicate barcodes'}
                    </span>{' '}
                    found inside this uploaded sheet (
                    <span className="font-mono">
                      {duplicateBarcodes.slice(0, 4).join(', ')}
                      {duplicateBarcodes.length > 4 ? ` +${duplicateBarcodes.length - 4} more` : ''}
                    </span>
                    ). Remove unwanted duplicate rows before pushing, or the last selected row per barcode will be used.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter((prev) => (prev === 'duplicates' ? 'all' : 'duplicates'));
                    setPage(1);
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-white text-orange-800 border border-orange-300 rounded-md hover:bg-orange-100 whitespace-nowrap"
                >
                  {statusFilter === 'duplicates' ? 'Show All Rows' : 'Filter Duplicates'}
                </button>
              </div>
            )}

            {/* KPI Summary Badges */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <div className="text-[11px] text-slate-500">Total Rows</div>
                <div className="text-lg font-semibold text-slate-900 tabular-nums">
                  {stats.total}
                </div>
              </div>
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg px-3 py-2">
                <div className="text-[11px] text-emerald-700">New SKUs</div>
                <div className="text-lg font-semibold text-emerald-900 tabular-nums">
                  {stats.newCount}
                </div>
              </div>
              <div className="bg-amber-50/70 border border-amber-200 rounded-lg px-3 py-2">
                <div className="text-[11px] text-amber-800">Updates (Existing)</div>
                <div className="text-lg font-semibold text-amber-950 tabular-nums">
                  {stats.updateCount}
                </div>
              </div>
              <div className="bg-red-50/70 border border-red-200 rounded-lg px-3 py-2">
                <div className="text-[11px] text-red-700">Invalid / Skipped</div>
                <div className="text-lg font-semibold text-red-900 tabular-nums">
                  {stats.invalidCount}
                </div>
              </div>
              <div className="bg-slate-900 border border-slate-900 rounded-lg px-3 py-2 col-span-2 sm:col-span-1">
                <div className="text-[11px] text-slate-300">Selected to Push</div>
                <div className="text-lg font-semibold text-white tabular-nums">
                  {stats.selectedTotal}
                </div>
              </div>
            </div>

            {/* Filter Bar + Selection Toggles */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: 'all', label: `All (${stats.total})` },
                    { key: 'new', label: `New (${stats.newCount})` },
                    { key: 'update', label: `Updates (${stats.updateCount})` },
                    { key: 'invalid', label: `Invalid (${stats.invalidCount})` },
                  ] as { key: StatusFilter; label: string }[]
                ).map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => {
                      setStatusFilter(pill.key);
                      setPage(1);
                    }}
                    className={`h-8 px-3 text-xs font-medium rounded-lg border transition-colors ${
                      statusFilter === pill.key
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-[200px] flex-1 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Search staged Excel rows"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Filter barcode, name, company…"
                    className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 outline-none"
                  />
                </div>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 select-none cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    disabled={validVisibleRows.length === 0 || pushing}
                    onChange={(e) => handleToggleAllVisible(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                  />
                  <span>Select / Deselect All Visible</span>
                </label>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 select-none cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeUpdates}
                    disabled={stats.updateCount === 0 || pushing}
                    onChange={(e) => handleToggleIncludeUpdates(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                  />
                  <span>Include Updates to Existing SKUs</span>
                </label>
              </div>
            </div>

            {/* Inline-Editable Review Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto max-h-[460px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
                    <tr>
                      <th className="py-2 px-2.5 w-9 text-center">
                        <span className="sr-only">Select</span>
                      </th>
                      <th className="py-2 px-2.5 whitespace-nowrap">Status</th>
                      <th className="py-2 px-2.5 whitespace-nowrap">Barcode</th>
                      <th className="py-2 px-2.5 min-w-[200px]">Product Name</th>
                      <th className="py-2 px-2.5 min-w-[130px]">Company</th>
                      <th className="py-2 px-2.5 min-w-[120px]">Brand</th>
                      <th className="py-2 px-2.5 min-w-[115px]">Category</th>
                      <th className="py-2 px-2.5 w-24">Unit</th>
                      <th className="py-2 px-2.5 w-28 text-right whitespace-nowrap">MRP (₹)</th>
                      <th className="py-2 px-2.5 w-10 text-center">
                        <span className="sr-only">Remove</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedRows.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-10 px-4 text-center text-slate-500">
                          No rows match the current filter or search.
                        </td>
                      </tr>
                    ) : (
                      pagedRows.map((row) => {
                        const mrpInputValue =
                          row.rowId in mrpDrafts
                            ? mrpDrafts[row.rowId]
                            : row.mrp > 0
                              ? String(row.mrp)
                              : '';
                        const mrpChanged =
                          row.rowStatus === 'update' &&
                          row.existingMrp !== undefined &&
                          Math.abs(row.existingMrp - row.mrp) > 0.005;

                        return (
                          <tr
                            key={row.rowId}
                            className={
                              row.rowStatus === 'invalid'
                                ? 'bg-red-50/35'
                                : row.selected
                                  ? 'bg-white hover:bg-slate-50/80'
                                  : 'bg-slate-50/50 text-slate-500'
                            }
                          >
                            <td className="py-2 px-2.5 text-center align-top pt-3">
                              <input
                                type="checkbox"
                                aria-label={`Select row ${row.excelRowNumber} (${row.barcode || 'no barcode'})`}
                                checked={row.selected}
                                disabled={row.rowStatus === 'invalid' || pushing}
                                onChange={(e) => handleToggleRow(row.rowId, e.target.checked)}
                                className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700 disabled:opacity-40"
                              />
                            </td>

                            <td className="py-2 px-2.5 align-top pt-2.5 whitespace-nowrap">
                              {renderStatusBadge(row)}
                            </td>

                            <td className="py-2 px-2.5 align-top pt-2.5 whitespace-nowrap">
                              <div className="font-mono text-xs text-slate-800">
                                {row.barcode || row.rawBarcode || '—'}
                              </div>
                              <div className="text-[10px] text-slate-400">Row {row.excelRowNumber}</div>
                            </td>

                            <td className="py-2 px-2 align-top">
                              <input
                                type="text"
                                aria-label={`Product name for row ${row.excelRowNumber}`}
                                value={row.name}
                                disabled={pushing}
                                onChange={(e) =>
                                  handleEditRowField(row.rowId, 'name', e.target.value)
                                }
                                placeholder="Required product name"
                                className={`w-full h-8 px-2 text-xs bg-white border rounded-md outline-none focus:border-emerald-700 ${
                                  !row.name.trim() ? 'border-red-300' : 'border-slate-200'
                                }`}
                              />
                              {row.rowStatus === 'update' &&
                                row.existingName &&
                                row.existingName !== row.name && (
                                  <div className="mt-0.5 text-[10px] text-amber-700 truncate max-w-[240px]">
                                    Was: {row.existingName}
                                  </div>
                                )}
                            </td>

                            <td className="py-2 px-2 align-top">
                              <input
                                type="text"
                                aria-label={`Company for row ${row.excelRowNumber}`}
                                value={row.companyName}
                                disabled={pushing}
                                onChange={(e) =>
                                  handleEditRowField(row.rowId, 'companyName', e.target.value)
                                }
                                placeholder="Company"
                                className="w-full h-8 px-2 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-emerald-700"
                              />
                            </td>

                            <td className="py-2 px-2 align-top">
                              <input
                                type="text"
                                aria-label={`Brand for row ${row.excelRowNumber}`}
                                value={row.brand}
                                disabled={pushing}
                                onChange={(e) =>
                                  handleEditRowField(row.rowId, 'brand', e.target.value)
                                }
                                placeholder="Brand"
                                className="w-full h-8 px-2 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-emerald-700"
                              />
                            </td>

                            <td className="py-2 px-2 align-top">
                              <input
                                type="text"
                                aria-label={`Category for row ${row.excelRowNumber}`}
                                value={row.category}
                                disabled={pushing}
                                onChange={(e) =>
                                  handleEditRowField(row.rowId, 'category', e.target.value)
                                }
                                placeholder="Optional"
                                className="w-full h-8 px-2 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-emerald-700"
                              />
                            </td>

                            <td className="py-2 px-2 align-top">
                              <input
                                type="text"
                                aria-label={`Unit for row ${row.excelRowNumber}`}
                                value={row.unit}
                                disabled={pushing}
                                onChange={(e) =>
                                  handleEditRowField(row.rowId, 'unit', e.target.value)
                                }
                                placeholder="pcs"
                                className="w-20 h-8 px-2 text-xs bg-white border border-slate-200 rounded-md outline-none focus:border-emerald-700"
                              />
                            </td>

                            <td className="py-2 px-2 align-top text-right">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                aria-label={`MRP for row ${row.excelRowNumber}`}
                                value={mrpInputValue}
                                disabled={pushing}
                                onChange={(e) => {
                                  const rawVal = e.target.value;
                                  setMrpDrafts((prev) => ({ ...prev, [row.rowId]: rawVal }));
                                  const num = rawVal.trim() === '' ? 0 : Number(rawVal);
                                  handleEditRowField(
                                    row.rowId,
                                    'mrp',
                                    Number.isFinite(num) ? num : 0,
                                  );
                                }}
                                onBlur={() => {
                                  setMrpDrafts((prev) => {
                                    if (!(row.rowId in prev)) return prev;
                                    const next = { ...prev };
                                    delete next[row.rowId];
                                    return next;
                                  });
                                }}
                                placeholder="0.00"
                                className={`w-24 h-8 px-2 text-xs text-right tabular-nums bg-white border rounded-md outline-none focus:border-emerald-700 ${
                                  row.mrp <= 0 ? 'border-red-300' : 'border-slate-200'
                                }`}
                              />
                              {row.rowStatus === 'update' && row.existingMrp !== undefined && (
                                <div
                                  className={`mt-0.5 text-[10px] tabular-nums whitespace-nowrap ${
                                    mrpChanged
                                      ? 'font-semibold text-amber-700'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  Was: {formatINR(row.existingMrp, true)}
                                </div>
                              )}
                            </td>

                            <td className="py-2 px-2 align-top pt-2.5 text-center">
                              <button
                                type="button"
                                disabled={pushing}
                                onClick={() => handleRemoveRow(row.rowId)}
                                aria-label={`Remove row ${row.excelRowNumber}`}
                                title="Remove row from staging"
                                className="p-1 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded transition-colors disabled:opacity-40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                  <span className="tabular-nums">
                    Showing {(safePage - 1) * PAGE_SIZE + 1}–
                    {Math.min(safePage * PAGE_SIZE, filteredRows.length)} of {filteredRows.length}{' '}
                    matching rows
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 h-7 px-2 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Prev
                    </button>
                    <span className="px-2 tabular-nums">
                      Page {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex items-center gap-1 h-7 px-2 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Step 3: Sticky Bottom Action Bar */}
      {rows.length > 0 && (
        <div className="sticky bottom-0 z-10 px-5 py-3.5 bg-white/95 backdrop-blur-xs border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex-1 min-w-0">
            {pushing && pushProgress ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-700 tabular-nums">
                  <span>
                    Pushing {pushProgress.done} / {pushProgress.total} products to Global Inventory…
                  </span>
                  <span>
                    {Math.round((pushProgress.done / Math.max(1, pushProgress.total)) * 100)}%
                  </span>
                </div>
                <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 transition-all duration-200"
                    style={{
                      width: `${Math.min(100, Math.round((pushProgress.done / Math.max(1, pushProgress.total)) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs sm:text-sm text-slate-700 tabular-nums">
                Ready to push{' '}
                <span className="font-semibold text-slate-900">{stats.selectedTotal}</span>{' '}
                selected {stats.selectedTotal === 1 ? 'product' : 'products'} to Global Inventory (
                <span className="font-medium text-emerald-700">{stats.selectedNew} new</span>,{' '}
                <span className="font-medium text-amber-700">
                  {stats.selectedUpdates} {stats.selectedUpdates === 1 ? 'update' : 'updates'}
                </span>
                )
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {confirmingPush ? (
              <>
                <span className="text-xs font-medium text-slate-700 mr-1">
                  Confirm live push?
                </span>
                <button
                  type="button"
                  disabled={pushing}
                  onClick={() => setConfirmingPush(false)}
                  className="h-9 px-3.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={pushing || stats.selectedTotal === 0}
                  onClick={() => void handleConfirmPush()}
                  className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Confirm Push ({stats.selectedTotal})
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={pushing || stats.selectedTotal === 0}
                onClick={() => setConfirmingPush(true)}
                className="inline-flex items-center gap-2 h-10 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg transition-colors whitespace-nowrap"
              >
                {pushing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                {pushing ? 'Pushing…' : 'Push Selected to Global Inventory'}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
