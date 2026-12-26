import { Check, Copy, ExternalLink, QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { formatINR } from '../utils/format';
import { buildUpiPaymentUri, isValidUpiId } from '../utils/subscription';

interface UpiQrCodeProps {
  upiId: string;
  payeeName: string;
  amount: number;
  note: string;
  compact?: boolean;
}

export function UpiQrCode({ upiId, payeeName, amount, note, compact = false }: UpiQrCodeProps) {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const cleanUpi = upiId.trim();
  const valid = isValidUpiId(cleanUpi) && amount > 0;
  const upiUri = valid
    ? buildUpiPaymentUri({ upiId: cleanUpi, payeeName, amount, note })
    : '';

  useEffect(() => {
    let cancelled = false;
    if (!upiUri) {
      setDataUrl('');
      return;
    }
    QRCode.toDataURL(upiUri, {
      width: compact ? 180 : 220,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [upiUri, compact]);

  const handleCopyUpi = async () => {
    if (!cleanUpi) return;
    try {
      await navigator.clipboard.writeText(cleanUpi);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  };

  if (!cleanUpi) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-center text-sm text-amber-800">
        <QrCode className="mx-auto mb-2 h-6 w-6 text-amber-600" />
        <p className="font-semibold">UPI ID not configured yet</p>
        <p className="mt-1 text-xs text-amber-700">
          Super Admin needs to set the receiving UPI ID in Subscriptions &amp; Resellers settings.
        </p>
      </div>
    );
  }

  return (
    <div
      className={`flex flex-col items-center rounded-xl border border-slate-200 bg-white ${
        compact ? 'p-3' : 'p-5'
      } text-center shadow-sm`}
    >
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
        Scan &amp; Pay with Any UPI App
      </div>
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={`UPI payment QR for ${payeeName}`}
          className={`${
            compact ? 'h-40 w-40' : 'h-48 w-48'
          } rounded-lg border border-slate-100 bg-white p-1.5`}
        />
      ) : (
        <div
          className={`flex ${
            compact ? 'h-40 w-40' : 'h-48 w-48'
          } items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-xs text-slate-400`}
        >
          Generating QR...
        </div>
      )}

      <div className="mt-3 text-xl font-bold text-slate-900">{formatINR(amount)}</div>
      <div className="mt-0.5 text-xs font-medium text-slate-600">{payeeName}</div>

      <div className="mt-2.5 flex w-full max-w-xs items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
        <span className="truncate font-mono text-xs text-slate-800">{cleanUpi}</span>
        <button
          type="button"
          onClick={handleCopyUpi}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      {upiUri && (
        <a
          href={upiUri}
          className="mt-3 inline-flex w-full max-w-xs items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Pay with UPI App
        </a>
      )}
    </div>
  );
}
