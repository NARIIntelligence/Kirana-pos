import { useMemo, useState } from 'react';
import { Printer } from 'lucide-react';
import { DateRangePreset, SalesBill, WholesaleBill } from '../../types/models';
import { computeProfitAndLoss, getPresetDateBounds } from '../../utils/billing';
import { formatDateTime, formatINR, startOfMonthISO, todayISO } from '../../utils/format';

interface ProfitLossTabProps {
  salesBills: SalesBill[];
  wholesaleBills: WholesaleBill[];
  loading: boolean;
  onReprint: (bill: SalesBill) => void;
}

export function ProfitLossTab({
  salesBills,
  wholesaleBills,
  loading,
  onReprint,
}: ProfitLossTabProps) {
  const [preset, setPreset] = useState<DateRangePreset>('today');
  const [customStart, setCustomStart] = useState(startOfMonthISO());
  const [customEnd, setCustomEnd] = useState(todayISO());

  const bounds = useMemo(
    () => getPresetDateBounds(preset, customStart, customEnd),
    [preset, customStart, customEnd],
  );

  const summary = useMemo(
    () => computeProfitAndLoss(salesBills, wholesaleBills, bounds.startISO, bounds.endISO),
    [salesBills, wholesaleBills, bounds.startISO, bounds.endISO],
  );

  const isLoss = summary.netProfit < 0;

  return (
    <div className="space-y-5">
      {/* Date Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Date range filter"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
        >
          {(
            [
              ['today', 'Today'],
              ['month', 'This Month'],
              ['custom', 'Custom Range'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={preset === value}
              onClick={() => setPreset(value)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                preset === value
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="pl-start" className="text-slate-500">
              From
            </label>
            <input
              id="pl-start"
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="h-9 px-2.5 bg-white border border-slate-300 rounded-lg tabular-nums outline-none focus:border-emerald-700"
            />
            <label htmlFor="pl-end" className="text-slate-500">
              To
            </label>
            <input
              id="pl-end"
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="h-9 px-2.5 bg-white border border-slate-300 rounded-lg tabular-nums outline-none focus:border-emerald-700"
            />
          </div>
        )}
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Sales</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatINR(summary.totalSales)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.filteredSalesBills.length} bills
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Wholesale Purchases</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatINR(summary.totalWholesale)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.filteredWholesaleBills.length} distributor invoices
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">COGS (Cost of Goods Sold)</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatINR(summary.totalCOGS)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Cost of sold units</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">
            Net {isLoss ? 'Loss' : 'Profit'}
          </div>
          <div
            className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
              isLoss ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {formatINR(summary.netProfit)}
          </div>
          <div className="mt-1 text-xs text-slate-600 tabular-nums">
            Margin {summary.marginPercent.toFixed(2)}%
          </div>
        </div>
      </div>

      {/* Compact Sales Bills List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Sales bills</h2>
          <span className="text-xs text-slate-500 tabular-nums">
            {summary.filteredSalesBills.length} in range
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4 whitespace-nowrap">Bill no.</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Date &amp; time</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Payment</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Items</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Total</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Profit</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                Array.from({ length: 3 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="py-3.5 px-4">
                      <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              ) : summary.filteredSalesBills.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-14 px-4 text-center">
                    <p className="text-sm font-medium text-slate-900">
                      No sales bills in this date range
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Completed bills from POS Billing will appear here with per-bill profit and
                      reprint controls.
                    </p>
                  </td>
                </tr>
              ) : (
                summary.filteredSalesBills.map((bill) => (
                  <tr key={bill.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                      {bill.billNo}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDateTime(bill.createdAtMs)}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {bill.paymentMode}
                    </td>
                    <td className="py-2.5 px-4 text-right tabular-nums text-slate-600 whitespace-nowrap">
                      {bill.items.length}
                    </td>
                    <td className="py-2.5 px-4 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {formatINR(bill.grandTotal)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-medium tabular-nums whitespace-nowrap ${
                        bill.profit < 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatINR(bill.profit)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onReprint(bill)}
                        aria-label={`Reprint bill ${bill.billNo}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Reprint
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
