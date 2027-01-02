import { type AppLanguage, useLanguage } from '../i18n/LanguageContext';

interface LanguageToggleProps {
  compact?: boolean;
  dark?: boolean;
  className?: string;
}

const OPTIONS: { id: AppLanguage; label: string; ariaLabel: string }[] = [
  { id: 'en', label: 'EN', ariaLabel: 'English' },
  { id: 'hi', label: 'हिं', ariaLabel: 'Hindi' },
  { id: 'hinglish', label: 'Hinglish', ariaLabel: 'Hinglish' },
];

export function LanguageToggle({ compact = false, dark = false, className = '' }: LanguageToggleProps) {
  const { lang, setLang, t } = useLanguage();

  return (
    <div
      role="group"
      aria-label={t('common.languageLabel')}
      className={`inline-flex items-center rounded-lg border p-0.5 whitespace-nowrap shrink-0 ${
        dark
          ? 'border-slate-700 bg-slate-800/90'
          : 'border-slate-200 bg-slate-100'
      } ${className}`}
    >
      {OPTIONS.map((opt) => {
        const active = lang === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            aria-label={opt.ariaLabel}
            onClick={() => setLang(opt.id)}
            className={`${
              compact ? 'min-h-[28px] px-1.5 text-[11px]' : 'min-h-[30px] px-2 text-[11px] sm:text-xs'
            } font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              active
                ? dark
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-white text-emerald-800 shadow-xs'
                : dark
                  ? 'text-slate-300 hover:text-white'
                  : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
