import { useEffect, useState } from 'react';
import {
  FLAGSHIP_FMCG_HOUSES,
  type PublicCatalogSummary,
} from '../utils/publicCatalogSanitizer';

const FALLBACK_SUMMARY: PublicCatalogSummary = {
  totalSkus: 0,
  totalBrands: 0,
  totalCompanies: 0,
  totalCategories: 0,
  fmcgHouses: FLAGSHIP_FMCG_HOUSES.slice(0, 6).map((h) => ({
    key: h.key,
    displayName: h.displayName,
    legalName: h.legalName,
    monogram: h.monogram,
    isFlagship: true,
    skuCount: 0,
    brands: [],
    categories: [],
    sampleProducts: [],
  })),
  topCategories: [],
  updatedAtIso: '',
};

let cachedClientSummary: PublicCatalogSummary | null = null;
let inflightClientPromise: Promise<PublicCatalogSummary> | null = null;

async function fetchPublicCatalogSummary(): Promise<PublicCatalogSummary> {
  if (cachedClientSummary) return cachedClientSummary;
  if (inflightClientPromise) return inflightClientPromise;

  inflightClientPromise = (async () => {
    const res = await fetch('/api/public/catalog-summary', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const raw = await res.text();
    let parsed: PublicCatalogSummary | null = null;
    try {
      parsed = raw ? (JSON.parse(raw) as PublicCatalogSummary) : null;
    } catch {
      parsed = null;
    }
    if (res.ok && parsed && Array.isArray(parsed.fmcgHouses)) {
      cachedClientSummary = parsed;
      return parsed;
    }
    throw new Error('Unable to load live public catalog summary.');
  })().finally(() => {
    inflightClientPromise = null;
  });

  return inflightClientPromise;
}

export function usePublicCatalogSummary() {
  const [summary, setSummary] = useState<PublicCatalogSummary>(
    () => cachedClientSummary ?? FALLBACK_SUMMARY,
  );
  const [loading, setLoading] = useState(!cachedClientSummary);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (cachedClientSummary) {
      setSummary(cachedClientSummary);
      setLoading(false);
      return;
    }
    fetchPublicCatalogSummary()
      .then((data) => {
        if (!active) return;
        setSummary(data);
        setError('');
      })
      .catch(() => {
        if (!active) return;
        setError('Live SKU counts are temporarily refreshing.');
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return { summary, loading, error };
}
