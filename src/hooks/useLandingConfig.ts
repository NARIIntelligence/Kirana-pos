import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../lib/firebase';
import { timestampToMs } from '../lib/firestoreOps';
import { LandingPageConfig } from '../types/models';
import {
  DEFAULT_LANDING_CONFIG,
  mergeLandingConfig,
  stripLandingConfigForCompare,
} from '../utils/landingDefaults';

const STORAGE_KEY = 'quickbill_landing_cfg';

interface CachedLandingEntry {
  config: Partial<LandingPageConfig>;
  updatedAtMs?: number;
  updatedBy?: string;
}

function readCachedLandingState(): {
  config: LandingPageConfig;
  lastUpdatedMs: number | null;
} {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { config: DEFAULT_LANDING_CONFIG, lastUpdatedMs: null };
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { config: DEFAULT_LANDING_CONFIG, lastUpdatedMs: null };
    }
    const parsed = JSON.parse(raw) as CachedLandingEntry | Partial<LandingPageConfig>;
    if (parsed && typeof parsed === 'object' && 'config' in parsed) {
      const merged = mergeLandingConfig(parsed.config);
      merged.updatedBy = typeof parsed.updatedBy === 'string' ? parsed.updatedBy : merged.updatedBy;
      return {
        config: merged,
        lastUpdatedMs: typeof parsed.updatedAtMs === 'number' && parsed.updatedAtMs > 0 ? parsed.updatedAtMs : null,
      };
    }
    return {
      config: mergeLandingConfig(parsed as Partial<LandingPageConfig>),
      lastUpdatedMs: null,
    };
  } catch {
    return { config: DEFAULT_LANDING_CONFIG, lastUpdatedMs: null };
  }
}

function writeCachedLandingState(config: LandingPageConfig, lastUpdatedMs: number | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload: CachedLandingEntry = {
      config: stripLandingConfigForCompare(config),
      updatedAtMs: lastUpdatedMs ?? undefined,
      updatedBy: config.updatedBy,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export interface LandingConfigState {
  config: LandingPageConfig;
  lastUpdatedMs: number | null;
  hasPublishedDoc: boolean;
}

export function useLandingConfig(): LandingConfigState {
  const [initial] = useState(() => readCachedLandingState());
  const [config, setConfig] = useState<LandingPageConfig>(initial.config);
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(initial.lastUpdatedMs);
  const [hasPublishedDoc, setHasPublishedDoc] = useState(false);

  useEffect(() => {
    const ref = doc(db, 'site_config', 'landing_page');
    const unsubscribe = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          setConfig(DEFAULT_LANDING_CONFIG);
          setLastUpdatedMs(null);
          setHasPublishedDoc(false);
          writeCachedLandingState(DEFAULT_LANDING_CONFIG, null);
          return;
        }
        const raw = snap.data() as Partial<LandingPageConfig>;
        const merged = mergeLandingConfig(raw);
        const updatedMs = timestampToMs(raw.updatedAt) || null;
        setConfig(merged);
        setLastUpdatedMs(updatedMs);
        setHasPublishedDoc(true);
        writeCachedLandingState(merged, updatedMs);
      },
      () => {
        // Keep cached / default landing page live if offline or unavailable
      },
    );

    return unsubscribe;
  }, []);

  return {
    config,
    lastUpdatedMs,
    hasPublishedDoc,
  };
}
