interface PageSkeletonProps {
  label?: string;
}

export function PageSkeleton({ label }: PageSkeletonProps) {
  return (
    <div
      className="min-h-screen bg-slate-50 flex flex-col"
      role="status"
      aria-live="polite"
      aria-label={label || 'Loading QuickBill Global'}
    >
      <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-7 h-7 rounded-lg bg-emerald-700/15 animate-pulse" />
          <div className="h-4 w-32 rounded bg-slate-200 animate-pulse" />
        </div>
        <div className="hidden md:flex items-center gap-4">
          <div className="h-3.5 w-16 rounded bg-slate-200 animate-pulse" />
          <div className="h-3.5 w-20 rounded bg-slate-200 animate-pulse" />
          <div className="h-3.5 w-16 rounded bg-slate-200 animate-pulse" />
        </div>
        <div className="h-8 w-20 rounded-lg bg-slate-200 animate-pulse" />
      </header>
      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="h-24 rounded-xl bg-white border border-slate-200/80 p-4 space-y-3">
            <div className="h-3 w-24 rounded bg-slate-200 animate-pulse" />
            <div className="h-6 w-32 rounded bg-slate-200/80 animate-pulse" />
          </div>
          <div className="h-24 rounded-xl bg-white border border-slate-200/80 p-4 space-y-3">
            <div className="h-3 w-28 rounded bg-slate-200 animate-pulse" />
            <div className="h-6 w-24 rounded bg-slate-200/80 animate-pulse" />
          </div>
          <div className="h-24 rounded-xl bg-white border border-slate-200/80 p-4 space-y-3">
            <div className="h-3 w-20 rounded bg-slate-200 animate-pulse" />
            <div className="h-6 w-28 rounded bg-slate-200/80 animate-pulse" />
          </div>
        </div>
        <div className="rounded-xl bg-white border border-slate-200/80 p-5 space-y-4">
          <div className="h-5 w-48 rounded bg-slate-200 animate-pulse" />
          <div className="space-y-2.5">
            <div className="h-10 w-full rounded-lg bg-slate-100 animate-pulse" />
            <div className="h-10 w-full rounded-lg bg-slate-100 animate-pulse" />
            <div className="h-10 w-4/5 rounded-lg bg-slate-100 animate-pulse" />
          </div>
        </div>
      </main>
    </div>
  );
}

export function TabSkeleton() {
  return (
    <div
      className="rounded-xl bg-white border border-slate-200/80 p-5 space-y-4"
      role="status"
      aria-live="polite"
      aria-label="Loading workspace tab"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="h-5 w-44 rounded bg-slate-200 animate-pulse" />
        <div className="h-8 w-28 rounded-lg bg-slate-200 animate-pulse" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="h-20 rounded-lg bg-slate-100 animate-pulse" />
        <div className="h-20 rounded-lg bg-slate-100 animate-pulse" />
        <div className="h-20 rounded-lg bg-slate-100 animate-pulse" />
      </div>
      <div className="space-y-2.5">
        <div className="h-10 w-full rounded-lg bg-slate-100 animate-pulse" />
        <div className="h-10 w-full rounded-lg bg-slate-100 animate-pulse" />
        <div className="h-10 w-5/6 rounded-lg bg-slate-100 animate-pulse" />
      </div>
    </div>
  );
}
