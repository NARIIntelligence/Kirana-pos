import { AlertCircle, CheckCircle2, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

export function Toast({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;
  const isError = toast.kind === 'error';
  const isInfo = toast.kind === 'info';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`no-print fixed bottom-5 right-5 z-50 flex items-center gap-2.5 max-w-md px-4 py-3 rounded-lg border text-sm font-medium shadow-sm transition-opacity ${
        isError
          ? 'bg-red-50 border-red-200 text-red-900'
          : isInfo
            ? 'bg-amber-50 border-amber-200 text-amber-950'
            : 'bg-emerald-50 border-emerald-200 text-emerald-900'
      }`}
    >
      {isError ? (
        <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
      ) : isInfo ? (
        <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
      ) : (
        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
      )}
      <span className="leading-snug">{toast.text}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="ml-2 p-1 rounded hover:bg-black/5 transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
