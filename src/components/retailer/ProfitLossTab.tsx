import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, MessageCircle, Phone, Printer, RefreshCw, Search } from 'lucide-react';
import { fetchDailyPnlRange, fetchSalesBillsInRange } from '../../lib/firestoreOps';
import { DailyPnlDoc, DateRangePreset, SalesBill, WholesaleBill } from '../../types/models';
import {
  buildWhatsAppBillUrl,
  computeProfitAndLoss,
  getPresetDateBounds,
} from '../../utils/billing';
import {
  formatDateTime,
  formatINR,
  isDateKeyInRange,
  round2,
  startOfMonthISO,
  todayISO,
} from '../../utils/format';
import { telemetryFlushQueue } from '../../utils/telemetryFlushQueue';

interface ProfitLossTabProps {
  uid: string;
  shopName?: string;
  salesBills: SalesBill[]; // Today's live bills from scoped onSnapshot
  wholesaleBills: WholesaleBill[];
  loading: boolean;
  onReprint: (bill: SalesBill) => void;
}

export function ProfitLossTab({
  uid,
  shopName,
  salesBills,
  wholesaleBills,
  loading,
  onReprint,
}: ProfitLossTabProps) {
  const [preset, setPreset] = useState<DateRangePreset>('today');
  const [customStart, setCustomStart] = useState(startOfMonthISO());
  const [customEnd, setCustomEnd] = useState(todayISO());
  const [billSearch, setBillSearch] = useState('');

  // Cached compact daily_pnl rollups per date range (<= 30 reads/month)
  const [pnlCache, setPnlCache] = useState<Record<string, DailyPnlDoc[]>>({});
  const [loadingPnl, setLoadingPnl] = useState(false);

  // On-demand raw sales_bills history per date range (only loaded when user clicks to view)
  const [billsCache, setBillsCache] = useState<Record<string, SalesBill[]>>({});
  const [loadingBills, setLoadingBills] = useState(false);
  const [billsError, setBillsError] = useState('');

  // Re-render when queued daily_pnl deltas update locally
  const [queueVersion, setQueueVersion] = useState(0);
  useEffect(() => {
    return telemetryFlushQueue.subscribe(uid, () => setQueueVersion((v) => v + 1));
  }, [uid]);

  const bounds = useMemo(
    () => getPresetDateBounds(preset, customStart, customEnd),
    [preset, customStart, customEnd],
  );
  const rangeKey = `${bounds.startISO}|${bounds.endISO}`;
  const isTodayPreset = preset === 'today';

  // Fetch compact daily_pnl rollups automatically for This Month / Custom Range (cached per range)
  useEffect(() => {
    if (isTodayPreset || !uid || !bounds.startISO || !bounds.endISO) return;
    if (pnlCache[rangeKey] !== undefined) return;

    let cancelled = false;
    setLoadingPnl(true);
    void fetchDailyPnlRange(uid, bounds.startISO, bounds.endISO)
      .then((docs) => {
        if (cancelled) return;
        setPnlCache((prev) => ({ ...prev, [rangeKey]: docs }));
      })
      .catch(() => {
        if (cancelled) return;
        setPnlCache((prev) => ({ ...prev, [rangeKey]: [] }));
      })
      .finally(() => {
        if (!cancelled) setLoadingPnl(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isTodayPreset, uid, bounds.startISO, bounds.endISO, rangeKey, pnlCache]);

  const loadRangeSalesBills = useCallback(
    async (force = false) => {
      if (isTodayPreset || !uid || !bounds.startISO || !bounds.endISO) return;
      if (!force && billsCache[rangeKey] !== undefined) return;
      setLoadingBills(true);
      setBillsError('');
      try {
        const fetched = await fetchSalesBillsInRange(uid, bounds.startISO, bounds.endISO);
        setBillsCache((prev) => ({ ...prev, [rangeKey]: fetched }));
      } catch (err) {
        setBillsError(err instanceof Error ? err.message : 'Unable to load sales bill history.');
      } finally {
        setLoadingBills(false);
      }
    },
    [isTodayPreset, uid, bounds.startISO, bounds.endISO, rangeKey, billsCache],
  );

  // Today preset uses live today salesBills directly; Month/Custom uses compact daily_pnl + un-flushed local deltas
  const todaySummary = useMemo(
    () => computeProfitAndLoss(salesBills, wholesaleBills, bounds.startISO, bounds.endISO),
    [salesBills, wholesaleBills, bounds.startISO, bounds.endISO],
  );

  const rangeRollupSummary = useMemo(() => {
    const docs = pnlCache[rangeKey] ?? [];
    let totalSales = 0;
    let totalCOGS = 0;
    let totalWholesaleFromRollups = 0;
    let totalBillCount = 0;

    for (const d of docs) {
      totalSales += d.salesRevenue;
      totalCOGS += d.salesCost;
      totalWholesaleFromRollups += d.wholesaleTotal;
      totalBillCount += d.billCount;
    }

    // Blend any un-flushed local POS sales deltas in this date range for instant accuracy
    void queueVersion;
    const pendingPnl = telemetryFlushQueue.getState(uid).pendingDailyPnl;
    for (const delta of Object.values(pendingPnl)) {
      if (isDateKeyInRange(delta.dateKey, bounds.startISO, bounds.endISO)) {
        totalSales += delta.salesRevenueDelta;
        totalCOGS += delta.salesCostDelta;
        totalBillCount += delta.billCountDelta;
      }
    }

    // Wholesale bills loaded lazily for last 60 days — prefer loaded invoice count & exact fallback
    const filteredWholesaleBills = wholesaleBills.filter((bill) =>
      isDateKeyInRange(bill.date, bounds.startISO, bounds.endISO),
    );
    const wholesaleFromBills = round2(
      filteredWholesaleBills.reduce((sum, b) => sum + b.totalAmount, 0),
    );
    const totalWholesale =
      totalWholesaleFromRollups > 0 ? round2(totalWholesaleFromRollups) : wholesaleFromBills;

    // If user loaded raw bills for a pre-migration historical range with no daily_pnl docs yet,
    // use the loaded raw bills so older history still displays accurate KPIs.
    const loadedRawBills = billsCache[rangeKey];
    if (loadedRawBills && loadedRawBills.length > 0 && totalBillCount === 0) {
      const fromRaw = computeProfitAndLoss(
        loadedRawBills,
        wholesaleBills,
        bounds.startISO,
        bounds.endISO,
      );
      return {
        totalSales: fromRaw.totalSales,
        totalWholesale: Math.max(totalWholesale, fromRaw.totalWholesale),
        totalCOGS: fromRaw.totalCOGS,
        netProfit: fromRaw.netProfit,
        marginPercent: fromRaw.marginPercent,
        salesBillCount: fromRaw.filteredSalesBills.length,
        wholesaleBillCount: fromRaw.filteredWholesaleBills.length,
      };
    }

    const roundedSales = round2(totalSales);
    const roundedCogs = round2(totalCOGS);
    const netProfit = round2(roundedSales - roundedCogs);
    const marginPercent = roundedSales > 0 ? round2((netProfit / roundedSales) * 100) : 0;

    return {
      totalSales: roundedSales,
      totalWholesale: round2(totalWholesale),
      totalCOGS: roundedCogs,
      netProfit,
      marginPercent,
      salesBillCount: totalBillCount,
      wholesaleBillCount: filteredWholesaleBills.length,
    };
  }, [pnlCache, rangeKey, queueVersion, uid, bounds.startISO, bounds.endISO, wholesaleBills, billsCache]);

  const activeKpis = isTodayPreset
    ? {
        totalSales: todaySummary.totalSales,
        totalWholesale: todaySummary.totalWholesale,
        totalCOGS: todaySummary.totalCOGS,
        netProfit: todaySummary.netProfit,
        marginPercent: todaySummary.marginPercent,
        salesBillCount: todaySummary.filteredSalesBills.length,
        wholesaleBillCount: todaySummary.filteredWholesaleBills.length,
      }
    : rangeRollupSummary;

  const displayedBills: SalesBill[] | null = isTodayPreset
    ? todaySummary.filteredSalesBills
    : (billsCache[rangeKey] ?? null);

  const filteredDisplayedBills: SalesBill[] | null = useMemo(() => {
    if (displayedBills === null) return null;
    const q = billSearch.trim().toLowerCase();
    if (!q) return displayedBills;
    return displayedBills.filter(
      (b) =>
        b.billNo.toLowerCase().includes(q) ||
        (b.customerPhone ? b.customerPhone.toLowerCase().includes(q) : false),
    );
  }, [displayedBills, billSearch]);

  const isLoss = activeKpis.netProfit < 0;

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
          <div className="flex flex-wrap items-center gap-2 text-xs">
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
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500">Total Sales</div>
          <div className="mt-1.5 sm:mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 truncate">
            {loadingPnl && !isTodayPreset ? '—' : formatINR(activeKpis.totalSales)}
          </div>
          <div className="mt-1 text-[11px] sm:text-xs text-slate-500 tabular-nums">
            {activeKpis.salesBillCount} bills
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500">
            Wholesale Purchases
          </div>
          <div className="mt-1.5 sm:mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 truncate">
            {loadingPnl && !isTodayPreset ? '—' : formatINR(activeKpis.totalWholesale)}
          </div>
          <div className="mt-1 text-[11px] sm:text-xs text-slate-500 tabular-nums">
            {activeKpis.wholesaleBillCount} invoices
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500">COGS</div>
          <div className="mt-1.5 sm:mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 truncate">
            {loadingPnl && !isTodayPreset ? '—' : formatINR(activeKpis.totalCOGS)}
          </div>
          <div className="mt-1 text-[11px] sm:text-xs text-slate-500">Cost of sold units</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500">
            Net {isLoss ? 'Loss' : 'Profit'}
          </div>
          <div
            className={`mt-1.5 sm:mt-2 text-lg sm:text-2xl font-bold font-mono tabular-nums truncate ${
              isLoss ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {loadingPnl && !isTodayPreset ? '—' : formatINR(activeKpis.netProfit)}
          </div>
          <div className="mt-1 text-[11px] sm:text-xs text-slate-600 tabular-nums">
            Margin {activeKpis.marginPercent.toFixed(2)}%
          </div>
        </div>
      </div>

      {/* Compact Sales Bills List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-3.5 sm:px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <h2 className="text-sm font-semibold text-slate-900">
            {isTodayPreset ? "Today's sales bills" : 'Sales bill receipts'}
          </h2>
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            {displayedBills !== null && (
              <div className="relative flex-1 sm:flex-initial sm:w-52 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={billSearch}
                  onChange={(e) => setBillSearch(e.target.value)}
                  placeholder="Search bill no. or mobile..."
                  aria-label="Search bills by bill number or customer mobile"
                  className="w-full h-9 sm:h-8 pl-8 pr-2.5 text-xs bg-slate-50 border border-slate-200 rounded-md outline-none focus:bg-white focus:border-emerald-700"
                />
              </div>
            )}
            {filteredDisplayedBills !== null && (
              <span className="text-xs text-slate-500 tabular-nums">
                {filteredDisplayedBills.length} in range
              </span>
            )}
            {!isTodayPreset && displayedBills !== null && (
              <button
                type="button"
                onClick={() => void loadRangeSalesBills(true)}
                disabled={loadingBills}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loadingBills ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
          </div>
        </div>

        {!isTodayPreset && filteredDisplayedBills === null ? (
          <div className="py-10 px-4 text-center">
            <p className="text-sm font-medium text-slate-900">
              KPI totals are loaded from compact daily summaries
            </p>
            <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
              Individual POS receipts for {bounds.startISO} to {bounds.endISO} are loaded on demand to keep your dashboard fast.
            </p>
            {billsError && (
              <p className="mt-2 text-xs text-red-700">{billsError}</p>
            )}
            <button
              type="button"
              onClick={() => void loadRangeSalesBills()}
              disabled={loadingBills}
              className="mt-4 inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors disabled:opacity-60"
            >
              {loadingBills ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Loading bills...
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  Load Bill History
                </>
              )}
            </button>
          </div>
        ) : (
          <>
            {/* Mobile Bill Cards (< md) */}
            <div className="md:hidden divide-y divide-slate-100">
              {(isTodayPreset ? loading : loadingBills) ? (
                Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="p-4 space-y-2">
                    <div className="h-4 bg-slate-100 rounded animate-pulse w-2/3" />
                    <div className="h-3 bg-slate-100 rounded animate-pulse w-1/2" />
                  </div>
                ))
              ) : (filteredDisplayedBills ?? []).length === 0 ? (
                <div className="py-12 px-4 text-center">
                  <p className="text-sm font-medium text-slate-900">
                    {billSearch.trim()
                      ? 'No bills matching that bill number or mobile'
                      : 'No sales bills in this date range'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Completed bills from POS Billing will appear here with per-bill profit and
                    reprint controls.
                  </p>
                </div>
              ) : (
                (filteredDisplayedBills ?? []).map((bill) => (
                  <div key={bill.id} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-slate-900">
                            {bill.billNo}
                          </span>
                          <span className="px-1.5 py-0.5 text-[10px] font-medium bg-slate-100 text-slate-700 rounded">
                            {bill.paymentMode}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                          {formatDateTime(bill.createdAtMs)} · {bill.items.length}{' '}
                          {bill.items.length === 1 ? 'item' : 'items'}
                        </div>
                        {bill.customerPhone && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                            <Phone className="w-2.5 h-2.5" />
                            +91 {bill.customerPhone}
                          </div>
                        )}
                      </div>

                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-sm font-bold font-mono text-slate-900">
                          {formatINR(bill.grandTotal)}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            bill.profit < 0 ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          Profit {formatINR(bill.profit)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {bill.customerPhone && (
                        <a
                          href={buildWhatsAppBillUrl(
                            bill.customerPhone,
                            shopName || 'QuickBill Store',
                            bill,
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Send bill ${bill.billNo} via WhatsApp`}
                          className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          WhatsApp
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onReprint(bill)}
                        aria-label={`Reprint bill ${bill.billNo}`}
                        className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Reprint
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Desktop Table (md+) */}
            <div className="hidden md:block overflow-x-auto">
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
                  {(isTodayPreset ? loading : loadingBills) ? (
                    Array.from({ length: 3 }).map((_, i) => (
                      <tr key={i}>
                        <td colSpan={7} className="py-3.5 px-4">
                          <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                        </td>
                      </tr>
                    ))
                  ) : (filteredDisplayedBills ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-14 px-4 text-center">
                        <p className="text-sm font-medium text-slate-900">
                          {billSearch.trim()
                            ? 'No bills matching that bill number or mobile'
                            : 'No sales bills in this date range'}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          Completed bills from POS Billing will appear here with per-bill profit and
                          reprint controls.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    (filteredDisplayedBills ?? []).map((bill) => (
                      <tr key={bill.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <div className="font-mono text-xs font-medium text-slate-900">
                            {bill.billNo}
                          </div>
                          {bill.customerPhone && (
                            <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.25">
                              <Phone className="w-2.5 h-2.5" />
                              +91 {bill.customerPhone}
                            </div>
                          )}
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
                          <div className="inline-flex items-center gap-1.5">
                            {bill.customerPhone && (
                              <a
                                href={buildWhatsAppBillUrl(
                                  bill.customerPhone,
                                  shopName || 'QuickBill Store',
                                  bill,
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Send bill ${bill.billNo} via WhatsApp`}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                WhatsApp
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => onReprint(bill)}
                              aria-label={`Reprint bill ${bill.billNo}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              Reprint
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
