import { useCallback, useEffect, useMemo, useState } from 'react';
import { MessageCircle, Phone, Printer, Receipt, RefreshCw, Search } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import type { TranslationKey } from '../../i18n/translations';
import { fetchSalesBillsInRange } from '../../lib/firestoreOps';
import { DateRangePreset, PaymentMode, SalesBill, UserProfile } from '../../types/models';
import {
  buildWhatsAppShareUrl,
  computeSalesBillsSummary,
  formatWhatsAppBillText,
  getPresetDateBounds,
  validateOptionalIndianMobile,
} from '../../utils/billing';
import {
  formatDateTime,
  formatINR,
  isDateKeyInRange,
  startOfMonthISO,
  toDateKey,
  todayISO,
} from '../../utils/format';

interface SalesBillsTabProps {
  uid: string;
  profile: UserProfile;
  salesBills: SalesBill[]; // Today's live bills from scoped onSnapshot
  loading: boolean;
  onExplicitPrintBill: (bill: SalesBill) => void;
}

const PRESET_OPTIONS: { id: DateRangePreset; labelKey: TranslationKey }[] = [
  { id: 'today', labelKey: 'sales.today' },
  { id: 'month', labelKey: 'sales.thisMonth' },
  { id: 'custom', labelKey: 'sales.customRange' },
];

function paymentBadgeClass(mode: PaymentMode): string {
  if (mode === 'UPI') return 'bg-indigo-50 text-indigo-700 border-indigo-200';
  if (mode === 'Card') return 'bg-sky-50 text-sky-700 border-sky-200';
  return 'bg-emerald-50 text-emerald-700 border-emerald-200';
}

export function SalesBillsTab({
  uid,
  profile,
  salesBills,
  loading,
  onExplicitPrintBill,
}: SalesBillsTabProps) {
  const { lang, t } = useLanguage();
  const [preset, setPreset] = useState<DateRangePreset>('today');
  const [customStart, setCustomStart] = useState(startOfMonthISO());
  const [customEnd, setCustomEnd] = useState(todayISO());
  const [searchQuery, setSearchQuery] = useState('');

  // Cached one-shot range fetches for This Month / Custom Range (zero new onSnapshot listeners)
  const [billsCache, setBillsCache] = useState<Record<string, SalesBill[]>>({});
  const [loadingRange, setLoadingRange] = useState(false);
  const [rangeError, setRangeError] = useState('');

  const paymentLabel = useCallback(
    (mode: PaymentMode) =>
      mode === 'Cash'
        ? t('common.cash')
        : mode === 'UPI'
          ? t('common.upi')
          : mode === 'Card'
            ? t('common.card')
            : mode,
    [t],
  );

  const bounds = useMemo(
    () => getPresetDateBounds(preset, customStart, customEnd),
    [preset, customStart, customEnd],
  );
  const rangeKey = `${bounds.startISO}|${bounds.endISO}`;
  const isTodayPreset = preset === 'today';

  const loadRangeBills = useCallback(
    async (force = false) => {
      if (isTodayPreset || !uid || !bounds.startISO || !bounds.endISO) return;
      if (!force && billsCache[rangeKey] !== undefined) return;
      setLoadingRange(true);
      setRangeError('');
      try {
        const fetched = await fetchSalesBillsInRange(uid, bounds.startISO, bounds.endISO);
        setBillsCache((prev) => ({ ...prev, [rangeKey]: fetched }));
      } catch (err) {
        setRangeError(err instanceof Error ? err.message : t('sales.loadError'));
      } finally {
        setLoadingRange(false);
      }
    },
    [isTodayPreset, uid, bounds.startISO, bounds.endISO, rangeKey, billsCache, t],
  );

  // Automatically load range bills on one-shot read when user switches to This Month / Custom Range
  useEffect(() => {
    if (isTodayPreset || !uid || !bounds.startISO || !bounds.endISO) return;
    if (billsCache[rangeKey] !== undefined) return;

    let cancelled = false;
    setLoadingRange(true);
    setRangeError('');
    void fetchSalesBillsInRange(uid, bounds.startISO, bounds.endISO)
      .then((fetched) => {
        if (cancelled) return;
        setBillsCache((prev) => ({ ...prev, [rangeKey]: fetched }));
      })
      .catch((err) => {
        if (cancelled) return;
        setRangeError(err instanceof Error ? err.message : t('sales.loadError'));
      })
      .finally(() => {
        if (!cancelled) setLoadingRange(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isTodayPreset, uid, bounds.startISO, bounds.endISO, rangeKey, billsCache]);

  // Merge today's live salesBills into month/custom ranges when today falls within the range
  const rangeBills = useMemo(() => {
    if (isTodayPreset) {
      return salesBills
        .filter((bill) => isDateKeyInRange(toDateKey(bill.createdAtMs), bounds.startISO, bounds.endISO))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
    }

    const fetched = billsCache[rangeKey] ?? [];
    const byId = new Map<string, SalesBill>();
    for (const bill of fetched) {
      byId.set(bill.id || bill.billNo, bill);
    }
    // Keep today's freshly saved bills immediately visible if today is inside the selected range
    for (const bill of salesBills) {
      if (isDateKeyInRange(toDateKey(bill.createdAtMs), bounds.startISO, bounds.endISO)) {
        byId.set(bill.id || bill.billNo, bill);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [isTodayPreset, salesBills, billsCache, rangeKey, bounds.startISO, bounds.endISO]);

  const filteredBills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rangeBills;
    const digitsOnly = q.replace(/\D+/g, '');
    return rangeBills.filter((bill) => {
      if (bill.billNo.toLowerCase().includes(q)) return true;
      if (bill.paymentMode.toLowerCase().includes(q)) return true;
      const phone = (bill.customerPhone || '').toLowerCase();
      if (phone && (phone.includes(q) || (digitsOnly && phone.includes(digitsOnly)))) return true;
      return false;
    });
  }, [rangeBills, searchQuery]);

  const summary = useMemo(() => computeSalesBillsSummary(filteredBills), [filteredBills]);

  const getWhatsAppInfo = useCallback(
    (bill: SalesBill) => {
      const check = validateOptionalIndianMobile(bill.customerPhone || '');
      if (!check.valid || !check.normalized) return null;
      const text = formatWhatsAppBillText(bill, profile, lang);
      return {
        phone: check.normalized,
        url: buildWhatsAppShareUrl(check.normalized, text),
      };
    },
    [profile, lang],
  );

  const isLoadingList = isTodayPreset ? loading : loadingRange && billsCache[rangeKey] === undefined;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header + Date Filter Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
              {t('sales.title')}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">{t('sales.subtitle')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Date range filter"
              className="inline-flex items-center bg-slate-100 p-1 rounded-lg gap-1"
            >
              {PRESET_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={preset === opt.id}
                  onClick={() => setPreset(opt.id)}
                  className={`min-h-[34px] px-3 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    preset === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t(opt.labelKey)}
                </button>
              ))}
            </div>

            {!isTodayPreset && (
              <button
                type="button"
                disabled={loadingRange}
                onClick={() => void loadRangeBills(true)}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingRange ? 'animate-spin' : ''}`} />
                {t('common.refresh')}
              </button>
            )}
          </div>
        </div>

        {/* Custom Range Date Inputs + Search */}
        <div className="flex flex-col md:flex-row md:items-center gap-2.5">
          {preset === 'custom' && (
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 shrink-0">
              <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-1.5 text-xs text-slate-600">
                <span className="font-medium">{t('sales.from')}</span>
                <input
                  type="date"
                  value={customStart}
                  max={customEnd || undefined}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="h-9 px-2.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </label>
              <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-1.5 text-xs text-slate-600">
                <span className="font-medium">{t('sales.to')}</span>
                <input
                  type="date"
                  value={customEnd}
                  min={customStart || undefined}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="h-9 px-2.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </label>
            </div>
          )}

          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('sales.searchPlaceholder')}
              aria-label={t('sales.searchPlaceholder')}
              className="w-full h-10 pl-9 pr-3 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
            />
          </div>
        </div>
      </div>

      {/* 3 Sales Summary KPI Cards (Sales-only — no Profit, COGS, or Wholesale metrics) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">{t('sales.kpiTotalSales')}</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatINR(summary.totalSales)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">{t('sales.kpiBillsCount')}</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900">
            {summary.billCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">{t('sales.kpiAvgBill')}</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatINR(summary.avgBillValue)}
          </div>
        </div>
      </div>

      {rangeError && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl px-4 py-3 flex items-center justify-between gap-3">
          <span>{rangeError}</span>
          <button
            type="button"
            onClick={() => void loadRangeBills(true)}
            className="px-2.5 py-1 text-xs font-semibold bg-white border border-rose-200 rounded-md hover:bg-rose-100 shrink-0"
          >
            {t('common.retry')}
          </button>
        </div>
      )}

      {/* Bills List */}
      {isLoadingList ? (
        <div className="bg-white border border-slate-200 rounded-xl py-12 px-4 text-center text-sm text-slate-500">
          {t('sales.loading')}
        </div>
      ) : filteredBills.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl py-12 px-4 text-center">
          <Receipt className="w-8 h-8 text-slate-300 mx-auto mb-2.5" />
          <p className="text-sm font-semibold text-slate-900">{t('sales.emptyTitle')}</p>
          <p className="text-xs text-slate-500 mt-1">
            {searchQuery.trim() ? t('sales.emptySearchHint') : t('sales.emptyDefaultHint')}
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Cards (< md) */}
          <div className="md:hidden space-y-2.5">
            {filteredBills.map((bill) => {
              const wa = getWhatsAppInfo(bill);
              const itemCount = bill.items.length;
              return (
                <article
                  key={bill.id || bill.billNo}
                  className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {bill.billNo}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-md border ${paymentBadgeClass(
                            bill.paymentMode,
                          )}`}
                        >
                          {paymentLabel(bill.paymentMode)}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {formatDateTime(bill.createdAtMs)} · {itemCount}{' '}
                        {itemCount === 1 ? t('common.item') : t('common.items')}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                        {formatINR(bill.grandTotal)}
                      </div>
                    </div>
                  </div>

                  {wa && (
                    <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-700 font-mono text-xs">
                      <Phone className="w-3 h-3 text-slate-500" />
                      +91 {wa.phone}
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                    {wa && (
                      <a
                        href={wa.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 min-h-[40px] px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        {t('common.whatsapp')}
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onExplicitPrintBill(bill)}
                      className={`${
                        wa ? 'flex-1' : 'w-full'
                      } min-h-[40px] px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap`}
                    >
                      <Printer className="w-3.5 h-3.5" />
                      {t('common.print')}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Desktop Table (md+) */}
          <div className="hidden md:block bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-3 px-4">{t('sales.colBillNo')}</th>
                    <th className="py-3 px-4">{t('sales.colDateTime')}</th>
                    <th className="py-3 px-4">{t('sales.colItems')}</th>
                    <th className="py-3 px-4">{t('sales.colPayment')}</th>
                    <th className="py-3 px-4">{t('sales.colMobile')}</th>
                    <th className="py-3 px-4 text-right">{t('sales.colGrandTotal')}</th>
                    <th className="py-3 px-4 text-right">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredBills.map((bill) => {
                    const wa = getWhatsAppInfo(bill);
                    const itemCount = bill.items.length;
                    return (
                      <tr
                        key={bill.id || bill.billNo}
                        className="hover:bg-slate-50/70 transition-colors"
                      >
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {bill.billNo}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                          {formatDateTime(bill.createdAtMs)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                          {itemCount} {itemCount === 1 ? t('common.item') : t('common.items')}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-md border ${paymentBadgeClass(
                              bill.paymentMode,
                            )}`}
                          >
                            {paymentLabel(bill.paymentMode)}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {wa ? (
                            <span className="inline-flex items-center gap-1 font-mono text-xs text-slate-700">
                              <Phone className="w-3 h-3 text-slate-400" />
                              +91 {wa.phone}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-sm font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {formatINR(bill.grandTotal)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {wa && (
                              <a
                                href={wa.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                {t('common.whatsapp')}
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => onExplicitPrintBill(bill)}
                              className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              {t('common.print')}
                            </button>
                          </div>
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
    </div>
  );
}
