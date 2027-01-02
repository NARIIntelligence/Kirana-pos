import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  type AppLanguage,
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  type TranslationKey,
  isAppLanguage,
  resolveInitialLanguage,
  translate,
} from './translations';

export type { AppLanguage, TranslationKey };

export interface LanguageContextValue {
  lang: AppLanguage;
  setLang: (next: AppLanguage) => void;
  cycleLang: () => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function readInitialLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'en';
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    stored = null;
  }
  return resolveInitialLanguage(window.location.search, stored);
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(readInitialLanguage);

  const setLang = useCallback((next: AppLanguage) => {
    if (!isAppLanguage(next)) return;
    setLangState(next);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const cycleLang = useCallback(() => {
    setLangState((prev) => {
      const idx = SUPPORTED_LANGUAGES.indexOf(prev);
      const next = SUPPORTED_LANGUAGES[(idx + 1) % SUPPORTED_LANGUAGES.length];
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang === 'hi' ? 'hi' : 'en';
    }
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    } catch {
      // Ignore storage access errors
    }
  }, [lang]);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => translate(lang, key, params),
    [lang],
  );

  const value = useMemo<LanguageContextValue>(
    () => ({ lang, setLang, cycleLang, t }),
    [lang, setLang, cycleLang, t],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

const fallbackValue: LanguageContextValue = {
  lang: 'en',
  setLang: () => undefined,
  cycleLang: () => undefined,
  t: (key, params) => translate('en', key, params),
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext) ?? fallbackValue;
}
