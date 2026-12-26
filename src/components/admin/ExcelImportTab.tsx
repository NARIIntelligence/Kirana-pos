import React, { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { parseReadableFirestoreError } from '../../lib/firestoreErrors';
import { batchUpsertGlobalProducts } from '../../lib/firestoreOps';
import {
  downloadEmptyCatalogTemplate,
  parseCatalogWorkbookFile,
  ParsedExcelResult,
  TEMPLATE_HEADERS,
} from '../../utils/excel';
import { formatINR } from '../../utils/format';

interface ExcelImportTabProps {
  onNotify: (kind: 'success' | 'error', text: string) => void;
}

export function ExcelImportTab({ onNotify }: ExcelImportTabProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [parsed, setParsed] = useState<ParsedExcelResult | null>(null);
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFileName(file.name);
    setParsing(true);
    setProgress(null);
    try {
      const result = await parseCatalogWorkbookFile(file);
      setParsed(result);
      if (result.rows.length === 0) {
        onNotify('error', 'No valid product rows found in the uploaded file.');
      }
    } catch (err) {
      setParsed(null);
      onNotify('error', err instanceof Error ? err.message : 'Unable to parse spreadsheet.');
    } finally {
      setParsing(false);
    }
  };

  const handleCommitImport = async () => {
    if (!parsed || parsed.rows.length === 0) return;
    setImporting(true);
    setProgress({ done: 0, total: parsed.rows.length });
    try {
      const count = await batchUpsertGlobalProducts(parsed.rows, (done, total) => {
        setProgress({ done, total });
      });
      onNotify('success', `Imported ${count} products into the global catalog.`);
      setParsed(null);
      setSelectedFileName('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      onNotify('error', parseReadableFirestoreError(err));
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Excel / CSV bulk import</h2>
            <p className="mt-1 text-sm text-slate-500">
              Upload manufacturer price lists to batch-upsert items into the live global catalog
              using <span className="font-mono text-xs text-slate-700">barcode</span> as the
              document ID.
            </p>
          </div>
          <button
            type="button"
            onClick={downloadEmptyCatalogTemplate}
            className="inline-flex items-center gap-2 h-10 px-4 text-sm font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            Download empty template (.xlsx)
          </button>
        </div>

        <div className="border-t border-slate-100 pt-4">
          <p className="text-xs text-slate-500 mb-3">
            Expected column headers:{' '}
            <span className="font-mono text-slate-700">{TEMPLATE_HEADERS.join(', ')}</span>
          </p>

          <label className="flex flex-col items-center justify-center border border-dashed border-slate-300 hover:border-emerald-700 rounded-xl p-8 bg-slate-50/70 hover:bg-emerald-50/30 transition-colors cursor-pointer">
            <FileSpreadsheet className="w-7 h-7 text-slate-400" />
            <span className="mt-2.5 text-sm font-medium text-slate-900">
              {selectedFileName || 'Choose .xlsx or .csv file'}
            </span>
            <span className="mt-1 text-xs text-slate-500">
              Parsed entirely in your browser before uploading to Firestore
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileChange}
              className="sr-only"
            />
          </label>
        </div>

        {parsing && (
          <p className="text-sm text-slate-600">Reading spreadsheet rows...</p>
        )}

        {parsed && (
          <div className="border-t border-slate-100 pt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                <span className="font-semibold text-slate-900">
                  {parsed.rows.length} ready to upsert
                </span>
                <span aria-hidden="true">·</span>
                <span>{parsed.skippedCount} skipped</span>
                {parsed.duplicateOverwrites > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{parsed.duplicateOverwrites} duplicate barcodes merged</span>
                  </>
                )}
              </div>

              <button
                type="button"
                disabled={importing || parsed.rows.length === 0}
                onClick={handleCommitImport}
                className="inline-flex items-center gap-2 h-10 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-lg transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                {importing && progress
                  ? `Uploading ${progress.done}/${progress.total}...`
                  : `Import ${parsed.rows.length} products`}
              </button>
            </div>

            {parsed.errors.length > 0 && (
              <div className="p-3.5 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg space-y-1">
                {parsed.errors.map((err, idx) => (
                  <div key={idx}>{err}</div>
                ))}
              </div>
            )}

            {parsed.rows.length > 0 && (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="overflow-x-auto max-h-80">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                      <tr>
                        <th className="py-2 px-3">Barcode</th>
                        <th className="py-2 px-3">Name</th>
                        <th className="py-2 px-3">Brand / Company</th>
                        <th className="py-2 px-3">Category</th>
                        <th className="py-2 px-3 text-right">MRP</th>
                        <th className="py-2 px-3 text-right">Base price</th>
                        <th className="py-2 px-3">Mfg / Expiry</th>
                        <th className="py-2 px-3">Unit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsed.rows.slice(0, 50).map((row) => (
                        <tr key={row.barcode}>
                          <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                            {row.barcode}
                          </td>
                          <td className="py-2 px-3 font-medium text-slate-900">{row.name}</td>
                          <td className="py-2 px-3 text-slate-600">
                            <div>{row.brand || '—'}</div>
                            {row.companyName && (
                              <div className="text-[11px] text-slate-500">{row.companyName}</div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-slate-600">{row.category || '—'}</td>
                          <td className="py-2 px-3 text-right tabular-nums text-slate-900">
                            {formatINR(row.mrp)}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums text-slate-600">
                            {formatINR(row.basePrice)}
                          </td>
                          <td className="py-2 px-3 tabular-nums text-slate-600 whitespace-nowrap">
                            {row.mfgDate || '—'} / {row.expiryDate || '—'}
                          </td>
                          <td className="py-2 px-3 text-slate-600">{row.unit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {parsed.rows.length > 50 && (
                  <div className="px-3 py-2 text-xs text-slate-500 bg-slate-50 border-t border-slate-200">
                    Showing first 50 of {parsed.rows.length} rows ready to import.
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
