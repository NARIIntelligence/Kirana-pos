import {
  ArrowRight,
  BarChart3,
  Database,
  ScanBarcode,
  ShieldCheck,
} from 'lucide-react';

const ECOSYSTEM_STAGES = [
  {
    num: '01',
    title: 'Pre-Loaded Global FMCG Catalog',
    description:
      'Super Admin maintains verified barcodes, MRPs, pack variations, and shelf life across India’s top FMCG houses—instantly available to every shop.',
    icon: Database,
  },
  {
    num: '02',
    title: 'Fast Retailer Counter Billing (USB + Camera Scan)',
    description:
      'Local kirana, cosmetics, and FMCG shops install the lightweight PWA, scan any pack via phone camera or USB scanner, print thermal/A4 receipts, and track stock & P&L automatically.',
    icon: ScanBarcode,
  },
  {
    num: '03',
    title: 'Real-Time Pincode Telemetry & Privacy Firewall',
    description:
      'Every checkout and stock update maps cleanly to official Indian State → District → Area → Pincode boundaries while isolating each company’s data behind Super Admin-approved keywords and a k-Anonymity Privacy Gate.',
    icon: ShieldCheck,
  },
  {
    num: '04',
    title: 'Manufacturer Intelligence & AI Analyst',
    description:
      'Verified brands log into their private desktop command center to inspect own-brand sell-out, retailer selling price vs. MRP compliance, live store stock & OOS alerts, 10-sheet Excel workbooks, and AI market insights.',
    icon: BarChart3,
  },
];

export function PublicSystemFlowSection() {
  return (
    <section
      id="system-architecture"
      className="scroll-mt-20 py-14 sm:py-18 bg-slate-50 border-b border-slate-200"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
            How the QuickBill System Works
          </div>
          <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
            From Verified Master Catalog to Pincode-Level Brand Intelligence
          </h2>
          <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
            One connected retail ecosystem built for speed at the shop counter and strict privacy
            for every participating FMCG company.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {ECOSYSTEM_STAGES.map((stage, idx) => {
            const Icon = stage.icon;
            const isLast = idx === ECOSYSTEM_STAGES.length - 1;
            return (
              <div key={stage.num} className="relative flex flex-col">
                <div className="h-full bg-white border border-slate-200 rounded-xl p-6 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-emerald-700">
                      {stage.num}
                    </span>
                    <span className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-100 text-emerald-700 inline-flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 leading-snug">
                    {stage.title}
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {stage.description}
                  </p>
                </div>
                {!isLast && (
                  <div
                    aria-hidden="true"
                    className="hidden lg:flex items-center justify-center absolute -right-4 top-1/2 -translate-y-1/2 z-10 w-6 h-6 rounded-full bg-white border border-slate-300 text-emerald-700 shadow-xs"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
