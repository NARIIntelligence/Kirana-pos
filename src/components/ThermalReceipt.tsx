import { useLanguage } from '../i18n/LanguageContext';
import { SalesBill, UserProfile } from '../types/models';
import {
  formatReceiptQty,
  formatReceiptWeightCalculation,
  roundQty,
} from '../utils/billing';
import { formatDateTime, formatINR } from '../utils/format';

interface ThermalReceiptProps {
  bill: SalesBill | null;
  profile: UserProfile;
}

/**
 * Clean 80mm thermal / standard printer receipt rendered only during @media print.
 */
export function ThermalReceipt({ bill, profile }: ThermalReceiptProps) {
  const { t } = useLanguage();
  if (!bill) return null;

  const totalQty = roundQty(bill.items.reduce((sum, item) => sum + item.qty, 0));
  const mrpTotal = bill.items.reduce(
    (sum, item) => sum + Math.max(item.mrp, item.sellingPrice) * item.qty,
    0,
  );
  const savings = Math.max(0, mrpTotal - bill.grandTotal);
  const cityPin = [profile.city?.trim(), profile.pincode?.trim()].filter(Boolean).join(' - ');
  const paymentLabel =
    bill.paymentMode === 'Cash'
      ? t('common.cash')
      : bill.paymentMode === 'UPI'
        ? t('common.upi')
        : bill.paymentMode === 'Card'
          ? t('common.card')
          : bill.paymentMode;

  return (
    <div id="thermal-receipt" className="print-only text-black bg-white p-2">
      <div className="text-center border-b border-dashed border-black pb-2 mb-2">
        <div className="text-sm font-bold tracking-tight">
          {profile.shopName || t('receipt.retailStore')}
        </div>
        {profile.address && (
          <div className="text-[10px] leading-snug mt-0.5">{profile.address}</div>
        )}
        {cityPin && <div className="text-[10px] leading-snug">{cityPin}</div>}
        {profile.phone && (
          <div className="text-[10px] leading-snug">
            {t('receipt.ph')}: {profile.phone}
          </div>
        )}
        {profile.gstin && (
          <div className="text-[10px] leading-snug">
            {t('receipt.gstin')}: {profile.gstin}
          </div>
        )}
        <div className="text-[11px] font-semibold mt-1">{t('receipt.cashMemo')}</div>
      </div>

      <div className="text-[11px] space-y-0.5 border-b border-dashed border-black pb-2 mb-2">
        <div className="flex justify-between">
          <span>{t('receipt.billNo')}:</span>
          <span className="font-semibold">{bill.billNo}</span>
        </div>
        <div className="flex justify-between">
          <span>{t('receipt.date')}:</span>
          <span>{formatDateTime(bill.createdAtMs)}</span>
        </div>
        <div className="flex justify-between">
          <span>{t('receipt.payment')}:</span>
          <span className="font-semibold">{paymentLabel}</span>
        </div>
        {bill.customerPhone && (
          <div className="flex justify-between">
            <span>{t('receipt.customer')}:</span>
            <span className="font-semibold">+91 {bill.customerPhone}</span>
          </div>
        )}
      </div>

      <table className="w-full text-[11px] border-b border-dashed border-black mb-2">
        <thead>
          <tr className="border-b border-black">
            <th className="text-left py-1 font-semibold">{t('receipt.colItem')}</th>
            <th className="text-right py-1 font-semibold">{t('receipt.colQty')}</th>
            <th className="text-right py-1 font-semibold">{t('receipt.colRate')}</th>
            <th className="text-right py-1 font-semibold">{t('receipt.colAmt')}</th>
          </tr>
        </thead>
        <tbody>
          {bill.items.map((item) => {
            const weightCalc = formatReceiptWeightCalculation(item);
            const qtyDisplay = formatReceiptQty(item.qty, item.unit);
            return (
              <tr key={item.barcode} className="align-top">
                <td className="py-1 pr-1">
                  <div className="font-medium leading-tight">{item.name}</div>
                  <div className="text-[10px]">
                    {weightCalc
                      ? weightCalc
                      : item.isAdHoc || item.itemKind === 'loose' || item.barcode.startsWith('LOOSE_')
                        ? t('receipt.looseItem')
                        : `${item.barcode} · ${t('common.mrp')} ${formatINR(item.mrp, true)}`}
                  </div>
                </td>
                <td className="text-right py-1 tabular-nums">{qtyDisplay}</td>
                <td className="text-right py-1 tabular-nums">{item.sellingPrice.toFixed(2)}</td>
                <td className="text-right py-1 tabular-nums font-medium">
                  {item.lineTotal.toFixed(2)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="text-[11px] space-y-1 border-b border-dashed border-black pb-2 mb-2">
        <div className="flex justify-between">
          <span>{t('receipt.totalItemsQty')}:</span>
          <span className="tabular-nums">
            {bill.items.length} / {totalQty}
          </span>
        </div>
        {savings > 0.01 && (
          <div className="flex justify-between">
            <span>{t('receipt.youSaved')}:</span>
            <span className="tabular-nums">{formatINR(savings)}</span>
          </div>
        )}
        <div className="flex justify-between text-sm font-bold pt-1">
          <span>{t('receipt.grandTotal')}</span>
          <span className="tabular-nums">{formatINR(bill.grandTotal)}</span>
        </div>
      </div>

      <div className="text-center text-[10px] pt-1">
        <div>{profile.receiptFooter?.trim() || t('receipt.thankYou')}</div>
      </div>
    </div>
  );
}
