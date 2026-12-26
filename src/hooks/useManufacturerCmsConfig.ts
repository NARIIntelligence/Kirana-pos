import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../lib/firebase';
import { timestampToMs } from '../lib/firestoreOps';
import type { ManufacturerCmsConfig } from '../types/models';
import {
  DEFAULT_MANUFACTURER_CMS_CONFIG,
  mergeManufacturerCmsConfig,
  stripManufacturerCmsForCompare,
} from '../utils/manufacturerCmsDefaults';

const STORAGE_KEY = 'quickbill_manufacturer_cms_cfg';

interface CachedEntry {
  config: Omit<ManufacturerCmsConfig, 'updatedAt' | 'updatedBy'>;
  updatedAtMs?: number;
  updatedBy?: string;
}

function readCachedState(): { config: ManufacturerCmsConfig; lastUpdatedMs: number | null } {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { config: DEFAULT_MANUFACTURER_CMS_CONFIG, lastUpdatedMs: null };
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { config: DEFAULT_MANUFACTURER_CMS_CONFIG, lastUpdatedMs: null };
    const parsed = JSON.parse(raw) as CachedEntry | Partial<ManufacturerCmsConfig>;
    if (parsed && typeof parsed === 'object' && 'config' in parsed) {
      const merged = mergeManufacturerCmsConfig(parsed.config);
      merged.updatedBy = typeof parsed.updatedBy === 'string' ? parsed.updatedBy : undefined;
      return {
        config: merged,
        lastUpdatedMs:
          typeof parsed.updatedAtMs === 'number' && parsed.updatedAtMs > 0
            ? parsed.updatedAtMs
            : null,
      };
    }
    return {
      config: mergeManufacturerCmsConfig(parsed as Partial<ManufacturerCmsConfig>),
      lastUpdatedMs: null,
    };
  } catch {
    return { config: DEFAULT_MANUFACTURER_CMS_CONFIG, lastUpdatedMs: null };
  }
}

function writeCachedState(config: ManufacturerCmsConfig, lastUpdatedMs: number | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload: CachedEntry = {
      config: stripManufacturerCmsForCompare(config),
      updatedAtMs: lastUpdatedMs ?? undefined,
      updatedBy: config.updatedBy,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

export interface ManufacturerCmsConfigState {
  config: ManufacturerCmsConfig;
  lastUpdatedMs: number | null;
  hasPublishedDoc: boolean;
}

export function useManufacturerCmsConfig(): ManufacturerCmsConfigState {
  const [initial] = useState(() => readCachedState());
  const [config, setConfig] = useState<ManufacturerCmsConfig>(initial.config);
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(initial.lastUpdatedMs);
  const [hasPublishedDoc, setHasPublishedDoc] = useState(false);

  useEffect(() => {
    const ref = doc(db, 'site_config', 'manufacturer_cms');
    const unsubscribe = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          setConfig(DEFAULT_MANUFACTURER_CMS_CONFIG);
          setLastUpdatedMs(null);
          setHasPublishedDoc(false);
          writeCachedState(DEFAULT_MANUFACTURER_CMS_CONFIG, null);
          return;
        }
        const raw = snap.data() as Partial<ManufacturerCmsConfig>;
        const merged = mergeManufacturerCmsConfig(raw);
        const updatedMs = timestampToMs(raw.updatedAt) || null;
        setConfig(merged);
        setLastUpdatedMs(updatedMs);
        setHasPublishedDoc(true);
        writeCachedState(merged, updatedMs);
      },
      () => {
        // Keep cached/default manufacturer CMS copy if offline or unavailable
      },
    );
    return unsubscribe;
  }, []);

  return { config, lastUpdatedMs, hasPublishedDoc };
}
