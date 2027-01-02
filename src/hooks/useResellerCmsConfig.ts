import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../lib/firebase';
import { timestampToMs } from '../lib/firestoreOps';
import type { ResellerCmsConfig } from '../types/models';
import {
  DEFAULT_RESELLER_CMS_CONFIG,
  mergeResellerCmsConfig,
  stripResellerCmsForCompare,
} from '../utils/resellerCmsDefaults';

const STORAGE_KEY = 'quickbill_reseller_cms_cfg_v3';

interface CachedEntry {
  config: Omit<ResellerCmsConfig, 'updatedAt' | 'updatedBy'>;
  updatedAtMs?: number;
  updatedBy?: string;
}

function readCachedState(): { config: ResellerCmsConfig; lastUpdatedMs: number | null } {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { config: DEFAULT_RESELLER_CMS_CONFIG, lastUpdatedMs: null };
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { config: DEFAULT_RESELLER_CMS_CONFIG, lastUpdatedMs: null };
    const parsed = JSON.parse(raw) as CachedEntry | Partial<ResellerCmsConfig>;
    if (parsed && typeof parsed === 'object' && 'config' in parsed) {
      const merged = mergeResellerCmsConfig(parsed.config);
      merged.updatedBy = typeof parsed.updatedBy === 'string' ? parsed.updatedBy : undefined;
      return {
        config: merged,
        lastUpdatedMs:
          typeof parsed.updatedAtMs === 'number' && parsed.updatedAtMs > 0
            ? parsed.updatedAtMs
            : null,
      };
    }
    return { config: mergeResellerCmsConfig(parsed as Partial<ResellerCmsConfig>), lastUpdatedMs: null };
  } catch {
    return { config: DEFAULT_RESELLER_CMS_CONFIG, lastUpdatedMs: null };
  }
}

function writeCachedState(config: ResellerCmsConfig, lastUpdatedMs: number | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload: CachedEntry = {
      config: stripResellerCmsForCompare(config),
      updatedAtMs: lastUpdatedMs ?? undefined,
      updatedBy: config.updatedBy,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

export interface ResellerCmsConfigState {
  config: ResellerCmsConfig;
  lastUpdatedMs: number | null;
  hasPublishedDoc: boolean;
}

export function useResellerCmsConfig(): ResellerCmsConfigState {
  const [initial] = useState(() => readCachedState());
  const [config, setConfig] = useState<ResellerCmsConfig>(initial.config);
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(initial.lastUpdatedMs);
  const [hasPublishedDoc, setHasPublishedDoc] = useState(false);

  useEffect(() => {
    const ref = doc(db, 'site_config', 'reseller_cms');
    const unsubscribe = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          setConfig(DEFAULT_RESELLER_CMS_CONFIG);
          setLastUpdatedMs(null);
          setHasPublishedDoc(false);
          writeCachedState(DEFAULT_RESELLER_CMS_CONFIG, null);
          return;
        }
        const raw = snap.data() as Partial<ResellerCmsConfig>;
        const merged = mergeResellerCmsConfig(raw);
        const updatedMs = timestampToMs(raw.updatedAt) || null;
        setConfig(merged);
        setLastUpdatedMs(updatedMs);
        setHasPublishedDoc(true);
        writeCachedState(merged, updatedMs);
      },
      () => {
        // Keep cached/default reseller CMS copy if offline or unavailable
      },
    );

    return unsubscribe;
  }, []);

  return { config, lastUpdatedMs, hasPublishedDoc };
}
