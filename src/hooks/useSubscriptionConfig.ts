import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../lib/firebase';
import { timestampToMs } from '../lib/firestoreOps';
import type { SubscriptionConfig } from '../types/models';
import {
  DEFAULT_SUBSCRIPTION_CONFIG,
  mergeSubscriptionConfig,
  stripSubscriptionConfigForCompare,
} from '../utils/subscription';

const STORAGE_KEY = 'quickbill_subscription_cfg_v4';

interface CachedEntry {
  config: Omit<SubscriptionConfig, 'updatedAt' | 'updatedBy'>;
  updatedAtMs?: number;
  updatedBy?: string;
}

function readCachedState(): { config: SubscriptionConfig; lastUpdatedMs: number | null } {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { config: DEFAULT_SUBSCRIPTION_CONFIG, lastUpdatedMs: null };
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { config: DEFAULT_SUBSCRIPTION_CONFIG, lastUpdatedMs: null };
    const parsed = JSON.parse(raw) as CachedEntry | Partial<SubscriptionConfig>;
    if (parsed && typeof parsed === 'object' && 'config' in parsed) {
      const merged = mergeSubscriptionConfig(parsed.config);
      merged.updatedBy = typeof parsed.updatedBy === 'string' ? parsed.updatedBy : undefined;
      return {
        config: merged,
        lastUpdatedMs:
          typeof parsed.updatedAtMs === 'number' && parsed.updatedAtMs > 0
            ? parsed.updatedAtMs
            : null,
      };
    }
    return { config: mergeSubscriptionConfig(parsed as Partial<SubscriptionConfig>), lastUpdatedMs: null };
  } catch {
    return { config: DEFAULT_SUBSCRIPTION_CONFIG, lastUpdatedMs: null };
  }
}

function writeCachedState(config: SubscriptionConfig, lastUpdatedMs: number | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload: CachedEntry = {
      config: stripSubscriptionConfigForCompare(config),
      updatedAtMs: lastUpdatedMs ?? undefined,
      updatedBy: config.updatedBy,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export interface SubscriptionConfigState {
  config: SubscriptionConfig;
  lastUpdatedMs: number | null;
  hasPublishedDoc: boolean;
}

export function useSubscriptionConfig(): SubscriptionConfigState {
  const [initial] = useState(() => readCachedState());
  const [config, setConfig] = useState<SubscriptionConfig>(initial.config);
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(initial.lastUpdatedMs);
  const [hasPublishedDoc, setHasPublishedDoc] = useState(false);

  useEffect(() => {
    const ref = doc(db, 'site_config', 'subscription_config');
    const unsubscribe = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          setConfig(DEFAULT_SUBSCRIPTION_CONFIG);
          setLastUpdatedMs(null);
          setHasPublishedDoc(false);
          writeCachedState(DEFAULT_SUBSCRIPTION_CONFIG, null);
          return;
        }
        const raw = snap.data() as Partial<SubscriptionConfig>;
        const merged = mergeSubscriptionConfig(raw);
        const updatedMs = timestampToMs(raw.updatedAt) || null;
        setConfig(merged);
        setLastUpdatedMs(updatedMs);
        setHasPublishedDoc(true);
        writeCachedState(merged, updatedMs);
      },
      () => {
        // Keep cached/default subscription config if offline or unreadable
      },
    );

    return unsubscribe;
  }, []);

  return { config, lastUpdatedMs, hasPublishedDoc };
}
