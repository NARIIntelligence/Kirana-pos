import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auth, db } from '../lib/firebase';
import {
  fetchRecentWholesaleBills,
  fetchRetailerCustomProductsDelta,
  fetchRetailerOverridesDelta,
  flushTelemetryQueue,
} from '../lib/firestoreOps';
import {
  CustomProduct,
  GlobalProduct,
  InlineVariant,
  ManufacturerInquiry,
  MergedProduct,
  RetailerOverride,
  SalesBill,
  SalesBillItem,
  UserRole,
  WholesaleBill,
} from '../types/models';
import { computeWholesaleStockDeltas, isLooseProduct, roundQty } from '../utils/billing';
import { round2 } from '../utils/format';
import { mergeCatalog } from '../utils/inventory';
import {
  loadCachedGlobalCatalog,
  loadCachedRetailerData,
  saveCachedGlobalCatalog,
  saveCachedRetailerData,
} from '../utils/localCatalogCache';
import {
  countPendingQueueItems,
  TELEMETRY_FLUSH_INTERVAL_MS,
  telemetryFlushQueue,
  type TelemetryQueueState,
} from '../utils/telemetryFlushQueue';
import { safeTimestampToMillis } from '../utils/timestamp';

export interface CatalogSyncState {
  globalProducts: GlobalProduct[];
  overrides: RetailerOverride[];
  customProducts: CustomProduct[];
  mergedMap: Map<string, MergedProduct>;
  salesBills: SalesBill[];
  wholesaleBills: WholesaleBill[];
  manufacturerInquiries: ManufacturerInquiry[];
  loadingGlobal: boolean;
  loadingRetailer: boolean;
  loadingWholesale: boolean;
  wholesaleLoaded: boolean;
  loadingInquiries: boolean;
  pendingSyncOps: number;
  pendingSyncSkus: number;
  isSyncingTelemetry: boolean;
  syncError: string;
  loadWholesaleBills: (force?: boolean) => Promise<void>;
  syncNow: () => Promise<{ flushedOps: number; remainingOps: number }>;
  applyOptimisticOverride: (override: RetailerOverride) => void;
  applyOptimisticCustomProduct: (product: CustomProduct) => void;
  removeOptimisticCustomProduct: (barcode: string) => void;
  applyOptimisticPosSale: (items: SalesBillItem[]) => void;
  applyOptimisticWholesaleSave: (savedBill: WholesaleBill, previousBill: WholesaleBill | null) => void;
  removeOptimisticWholesale: (bill: WholesaleBill) => void;
}

function mapDocToGlobalProduct(id: string, d: Record<string, unknown>): GlobalProduct {
  const item: GlobalProduct = {
    barcode: typeof d.barcode === 'string' && d.barcode ? d.barcode : id,
    name: String(d.name ?? ''),
    brand: String(d.brand ?? ''),
    category: String(d.category ?? ''),
    mrp: Number(d.mrp ?? 0),
    basePrice: Number(d.basePrice ?? 0),
    mfgDate: String(d.mfgDate ?? ''),
    expiryDate: String(d.expiryDate ?? ''),
    unit: String(d.unit ?? 'pcs'),
    updatedAtMs: safeTimestampToMillis(d.updatedAt ?? d.updatedAtMs),
  };
  if (typeof d.companyName === 'string' && d.companyName) item.companyName = d.companyName;
  if (typeof d.subCategory === 'string' && d.subCategory) item.subCategory = d.subCategory;
  if (typeof d.imageUrl === 'string' && d.imageUrl) item.imageUrl = d.imageUrl;
  if (Array.isArray(d.images) && d.images.length > 0) {
    item.images = d.images.filter((v): v is string => typeof v === 'string' && Boolean(v));
  }
  if (typeof d.description === 'string' && d.description) item.description = d.description;
  if (Array.isArray(d.highlights) && d.highlights.length > 0) {
    item.highlights = d.highlights.filter((v): v is string => typeof v === 'string' && Boolean(v));
  }
  if (d.attributes && typeof d.attributes === 'object' && !Array.isArray(d.attributes)) {
    const entries = Object.entries(d.attributes as Record<string, unknown>).filter(
      ([k, v]) => typeof k === 'string' && typeof v === 'string',
    ) as Array<[string, string]>;
    if (entries.length > 0) item.attributes = Object.fromEntries(entries);
  }
  if (typeof d.shelfLife === 'string' && d.shelfLife) item.shelfLife = d.shelfLife;
  if (d.source === 'manual' || d.source === 'excel' || d.source === 'blinkit_datablue') {
    item.source = d.source;
  }
  if (typeof d.sourceProductId === 'string' && d.sourceProductId) {
    item.sourceProductId = d.sourceProductId;
  }
  if (typeof d.sourceVariantId === 'string' && d.sourceVariantId) {
    item.sourceVariantId = d.sourceVariantId;
  }
  if (typeof d.sourceUrl === 'string' && d.sourceUrl) item.sourceUrl = d.sourceUrl;
  if (
    d.barcodeStatus === 'verified_ean' ||
    d.barcodeStatus === 'manual' ||
    d.barcodeStatus === 'missing'
  ) {
    item.barcodeStatus = d.barcodeStatus;
  }
  if (typeof d.variantGroupId === 'string' && d.variantGroupId) {
    item.variantGroupId = d.variantGroupId;
  }
  if (typeof d.variantLabel === 'string' && d.variantLabel) {
    item.variantLabel = d.variantLabel;
  }
  if (Array.isArray(d.inlineVariants) && d.inlineVariants.length > 0) {
    item.inlineVariants = d.inlineVariants
      .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
      .map((v): InlineVariant => ({
        label: String(v.label ?? ''),
        mrp: Number(v.mrp ?? 0),
        basePrice: Number(v.basePrice ?? 0),
        ...(typeof v.unit === 'string' && v.unit ? { unit: v.unit } : {}),
        ...(typeof v.imageUrl === 'string' && v.imageUrl ? { imageUrl: v.imageUrl } : {}),
      }));
  }
  return item;
}

function overlayQueueOnOverrides(
  baseMap: Record<string, RetailerOverride>,
  queueState: TelemetryQueueState,
): Record<string, RetailerOverride> {
  const next = { ...baseMap };
  for (const [barcode, delta] of Object.entries(queueState.pendingOverrides)) {
    const existing = next[barcode];
    if (!existing || delta.updatedAtMs >= existing.updatedAtMs) {
      next[barcode] = {
        barcode,
        sellingPrice: delta.sellingPrice,
        wholesaleCost: delta.wholesaleCost,
        stockQty: delta.stockQty,
        updatedAtMs: delta.updatedAtMs,
      };
    }
  }
  return next;
}

function overlayQueueOnCustomProducts(
  baseMap: Record<string, CustomProduct>,
  queueState: TelemetryQueueState,
): Record<string, CustomProduct> {
  const next = { ...baseMap };
  for (const [barcode, delta] of Object.entries(queueState.pendingCustomProducts)) {
    const existing = next[barcode];
    if (existing && delta.updatedAtMs >= existing.updatedAtMs) {
      next[barcode] = {
        ...existing,
        stockQty: delta.stockQty,
        sellingPrice: delta.sellingPrice,
        wholesaleCost: delta.wholesaleCost,
        updatedAtMs: delta.updatedAtMs,
      };
    }
  }
  return next;
}

export function useCatalogSync(
  authReady: boolean,
  uid: string | null,
  role: UserRole | null,
  authVerified = true,
): CatalogSyncState {
  const [globalProducts, setGlobalProducts] = useState<GlobalProduct[]>([]);
  const [overridesMap, setOverridesMap] = useState<Record<string, RetailerOverride>>({});
  const [customProductsMap, setCustomProductsMap] = useState<Record<string, CustomProduct>>({});
  const [salesBills, setSalesBills] = useState<SalesBill[]>([]);
  const [wholesaleBills, setWholesaleBills] = useState<WholesaleBill[]>([]);
  const [manufacturerInquiries, setManufacturerInquiries] = useState<ManufacturerInquiry[]>([]);

  const [loadingGlobal, setLoadingGlobal] = useState(false);
  const [loadingRetailer, setLoadingRetailer] = useState(false);
  const [loadingWholesale, setLoadingWholesale] = useState(false);
  const [wholesaleLoaded, setWholesaleLoaded] = useState(false);
  const [loadingInquiries, setLoadingInquiries] = useState(false);
  const [pendingSyncOps, setPendingSyncOps] = useState(0);
  const [pendingSyncSkus, setPendingSyncSkus] = useState(0);
  const [isSyncingTelemetry, setIsSyncingTelemetry] = useState(false);
  const [syncError, setSyncError] = useState('');

  const overridesRef = useRef<Record<string, RetailerOverride>>({});
  const customRef = useRef<Record<string, CustomProduct>>({});
  const syncTimestampsRef = useRef<{ overridesLastSyncMs: number; customLastSyncMs: number }>({
    overridesLastSyncMs: 0,
    customLastSyncMs: 0,
  });
  const wholesaleLoadedForUidRef = useRef<string | null>(null);
  const wholesaleFetchPromiseRef = useRef<Promise<void> | null>(null);

  const persistRetailerCache = useCallback(
    (
      targetUid: string,
      nextOverrides: Record<string, RetailerOverride>,
      nextCustoms: Record<string, CustomProduct>,
      overridesLastSyncMs?: number,
      customLastSyncMs?: number,
    ) => {
      if (overridesLastSyncMs !== undefined) {
        syncTimestampsRef.current.overridesLastSyncMs = overridesLastSyncMs;
      }
      if (customLastSyncMs !== undefined) {
        syncTimestampsRef.current.customLastSyncMs = customLastSyncMs;
      }
      void saveCachedRetailerData(targetUid, {
        overrides: nextOverrides,
        overridesLastSyncMs: syncTimestampsRef.current.overridesLastSyncMs,
        customProducts: nextCustoms,
        customLastSyncMs: syncTimestampsRef.current.customLastSyncMs,
        savedAtMs: Date.now(),
      });
    },
    [],
  );

  // ---------------------------------------------------------------------------
  // 1. Global Catalog Sync
  //    - Super Admin: direct real-time onSnapshot on global_products
  //    - Retailer: IndexedDB instant hydrate + single-doc catalog_meta listener
  //                + cached GET /api/catalog/global-bundle?v=<version>
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const needsGlobalCatalog = role === 'super_admin' || role === 'retailer';
    if (!authReady || !uid || !needsGlobalCatalog) {
      setGlobalProducts([]);
      setLoadingGlobal(false);
      return;
    }

    if (role === 'super_admin') {
      if (!authVerified) {
        setLoadingGlobal(true);
        return;
      }
      setLoadingGlobal(true);
      const q = query(collection(db, 'global_products'), limit(2000));
      const unsubscribe = onSnapshot(
        q,
        (snap) => {
          const items: GlobalProduct[] = snap.docs.map((docSnap) =>
            mapDocToGlobalProduct(docSnap.id, docSnap.data() as Record<string, unknown>),
          );
          items.sort((a, b) => a.name.localeCompare(b.name));
          setGlobalProducts(items);
          setLoadingGlobal(false);
        },
        (err) => {
          setSyncError(err.message);
          setLoadingGlobal(false);
        },
      );
      return () => unsubscribe();
    }

    // Retailer path: zero global_products onSnapshot!
    let cancelled = false;
    let cachedVersion = -1;
    let cachedEtag = '';
    let hasHydratedItems = false;
    let activeFetchVersion: number | null = null;
    let unsubMeta: (() => void) | null = null;

    const fetchGlobalCatalogOnce = async (targetVersion: number) => {
      if (cancelled) return;
      if (activeFetchVersion === targetVersion) return;
      activeFetchVersion = targetVersion;

      if (!hasHydratedItems) setLoadingGlobal(true);

      try {
        const token = await auth.currentUser?.getIdToken();
        if (!token) throw new Error('Missing auth token for catalog bundle.');

        const headers: Record<string, string> = {
          Authorization: `Bearer ${token}`,
        };
        if (cachedEtag && hasHydratedItems) {
          headers['If-None-Match'] = cachedEtag;
        }

        const qs = targetVersion > 0 ? `?v=${encodeURIComponent(String(targetVersion))}` : '';
        const res = await fetch(`/api/catalog/global-bundle${qs}`, {
          method: 'GET',
          headers,
        });

        if (cancelled) return;

        if (res.status === 304 && hasHydratedItems) {
          cachedVersion = targetVersion;
          const nextEtag = res.headers.get('etag') || cachedEtag;
          cachedEtag = nextEtag;
          const existing = await loadCachedGlobalCatalog();
          if (existing) {
            await saveCachedGlobalCatalog({
              ...existing,
              version: targetVersion,
              etag: nextEtag || existing.etag,
              savedAtMs: Date.now(),
            });
          }
          setLoadingGlobal(false);
          return;
        }

        if (!res.ok) {
          throw new Error(`Catalog bundle HTTP ${res.status}`);
        }

        const data = (await res.json()) as {
          version?: number;
          items?: GlobalProduct[];
        };
        if (cancelled) return;

        const items = Array.isArray(data.items) ? data.items : [];
        const resolvedVersion =
          typeof data.version === 'number' && Number.isFinite(data.version)
            ? data.version
            : targetVersion;
        const nextEtag = res.headers.get('etag') || '';

        cachedVersion = resolvedVersion;
        cachedEtag = nextEtag;
        hasHydratedItems = items.length > 0;
        setGlobalProducts(items);
        setLoadingGlobal(false);
        await saveCachedGlobalCatalog({
          version: resolvedVersion,
          etag: nextEtag || undefined,
          items,
          savedAtMs: Date.now(),
        });
      } catch {
        // Resilient fallback: one-time getDocs ONLY if /api/catalog/global-bundle fails
        try {
          const snap = await getDocs(query(collection(db, 'global_products'), limit(2000)));
          if (cancelled) return;
          const items = snap.docs
            .map((docSnap) =>
              mapDocToGlobalProduct(docSnap.id, docSnap.data() as Record<string, unknown>),
            )
            .sort((a, b) => a.name.localeCompare(b.name));
          cachedVersion = targetVersion;
          hasHydratedItems = items.length > 0;
          setGlobalProducts(items);
          setLoadingGlobal(false);
          await saveCachedGlobalCatalog({
            version: targetVersion,
            items,
            savedAtMs: Date.now(),
          });
        } catch (fallbackErr) {
          if (!cancelled) {
            setSyncError(
              fallbackErr instanceof Error ? fallbackErr.message : 'Unable to sync global catalog.',
            );
            setLoadingGlobal(false);
          }
        }
      } finally {
        if (activeFetchVersion === targetVersion) {
          activeFetchVersion = null;
        }
      }
    };

    void (async () => {
      // Step A: Hydrate immediately from IndexedDB (<50ms, 0 Firestore reads)
      const cached = await loadCachedGlobalCatalog();
      if (cancelled) return;
      if (cached && cached.items.length > 0) {
        cachedVersion = cached.version;
        cachedEtag = cached.etag || '';
        hasHydratedItems = true;
        setGlobalProducts(cached.items);
        setLoadingGlobal(false);
      } else {
        setLoadingGlobal(true);
      }

      // Step B: Wait until Firebase Auth confirms session before subscribing to 1-doc catalog_meta
      if (!authVerified) {
        return;
      }
      unsubMeta = onSnapshot(
        doc(db, 'site_config', 'catalog_meta'),
        (metaSnap) => {
          if (cancelled) return;
          const metaVersion = metaSnap.exists()
            ? Math.max(0, Math.floor(Number(metaSnap.data()?.version ?? 0) || 0))
            : 0;
          if (!hasHydratedItems || cachedVersion !== metaVersion) {
            void fetchGlobalCatalogOnce(metaVersion);
          } else {
            setLoadingGlobal(false);
          }
        },
        () => {
          // If catalog_meta listener fails, still ensure catalog is fetched once if empty
          if (!cancelled && !hasHydratedItems) {
            void fetchGlobalCatalogOnce(0);
          }
        },
      );
    })();

    return () => {
      cancelled = true;
      if (unsubMeta) unsubMeta();
    };
  }, [authReady, authVerified, uid, role]);

  // ---------------------------------------------------------------------------
  // 2. Super Admin Manufacturer Inquiries (real-time, super_admin only)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!authReady || !authVerified || !uid || role !== 'super_admin') {
      setManufacturerInquiries([]);
      setLoadingInquiries(false);
      return;
    }

    setLoadingInquiries(true);
    const q = query(
      collection(db, 'manufacturer_inquiries'),
      orderBy('createdAt', 'desc'),
      limit(200),
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list: ManufacturerInquiry[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          const status =
            d.status === 'contacted' || d.status === 'listed' ? d.status : 'new';
          return {
            id: docSnap.id,
            brandName: String(d.brandName ?? ''),
            contactName: String(d.contactName ?? ''),
            phone: String(d.phone ?? ''),
            email: String(d.email ?? ''),
            category: String(d.category ?? ''),
            skuCount: String(d.skuCount ?? ''),
            notes: String(d.notes ?? ''),
            status,
            createdAtMs: safeTimestampToMillis(d.createdAt),
            updatedAtMs: safeTimestampToMillis(d.updatedAt),
          };
        });
        setManufacturerInquiries(list);
        setLoadingInquiries(false);
      },
      (err) => {
        setSyncError(err.message);
        setLoadingInquiries(false);
      },
    );

    return () => unsubscribe();
  }, [authReady, authVerified, uid, role]);

  // ---------------------------------------------------------------------------
  // 3. Retailer Data Sync:
  //    - overrides & custom_products: IndexedDB hydrate + one-time delta getDocs
  //    - sales_bills: live onSnapshot scoped strictly to Today's bills
  //    - wholesale_bills: NOT loaded on login (loaded lazily via loadWholesaleBills)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!authReady || !uid || role !== 'retailer') {
      overridesRef.current = {};
      customRef.current = {};
      syncTimestampsRef.current = { overridesLastSyncMs: 0, customLastSyncMs: 0 };
      wholesaleLoadedForUidRef.current = null;
      wholesaleFetchPromiseRef.current = null;
      setOverridesMap({});
      setCustomProductsMap({});
      setSalesBills([]);
      setWholesaleBills([]);
      setWholesaleLoaded(false);
      setLoadingWholesale(false);
      setLoadingRetailer(false);
      return;
    }

    let cancelled = false;
    setLoadingRetailer(true);

    // 3A. Hydrate overrides & custom_products from IndexedDB, then run delta sync
    void (async () => {
      try {
        const [cachedRetailer, queueState] = await Promise.all([
          loadCachedRetailerData(uid),
          telemetryFlushQueue.hydrateFromIndexedDb(uid),
        ]);
        if (cancelled) return;

        let localOverrides: Record<string, RetailerOverride> = cachedRetailer?.overrides
          ? { ...cachedRetailer.overrides }
          : {};
        let localCustoms: Record<string, CustomProduct> = cachedRetailer?.customProducts
          ? { ...cachedRetailer.customProducts }
          : {};
        let ovSinceMs = cachedRetailer?.overridesLastSyncMs ?? 0;
        let cpSinceMs = cachedRetailer?.customLastSyncMs ?? 0;

        syncTimestampsRef.current = {
          overridesLastSyncMs: ovSinceMs,
          customLastSyncMs: cpSinceMs,
        };

        // Immediately apply cached state + pending local stock deltas (<50ms)
        const hydratedOverrides = overlayQueueOnOverrides(localOverrides, queueState);
        const hydratedCustoms = overlayQueueOnCustomProducts(localCustoms, queueState);
        overridesRef.current = hydratedOverrides;
        customRef.current = hydratedCustoms;
        setOverridesMap(hydratedOverrides);
        setCustomProductsMap(hydratedCustoms);

        if (cachedRetailer) {
          setLoadingRetailer(false);
        }

        // Wait until Firebase Auth confirms session before querying Firestore deltas
        if (!authVerified) {
          return;
        }

        // Delta fetch from Firestore (only docs modified since lastSyncMs, or full 1-time fetch on cold cache)
        const [ovDelta, cpDelta] = await Promise.all([
          fetchRetailerOverridesDelta(uid, ovSinceMs),
          fetchRetailerCustomProductsDelta(uid, cpSinceMs),
        ]);
        if (cancelled) return;

        let maxOvMs = ovSinceMs;
        for (const item of ovDelta) {
          localOverrides[item.barcode] = item;
          if (item.updatedAtMs > maxOvMs) maxOvMs = item.updatedAtMs;
        }
        let maxCpMs = cpSinceMs;
        for (const item of cpDelta) {
          localCustoms[item.barcode] = item;
          if (item.updatedAtMs > maxCpMs) maxCpMs = item.updatedAtMs;
        }
        // If cold cache had 0 docs, mark lastSyncMs as now so subsequent logins use delta queries
        const nowMs = Date.now();
        if (ovSinceMs === 0 && maxOvMs === 0) maxOvMs = nowMs;
        if (cpSinceMs === 0 && maxCpMs === 0) maxCpMs = nowMs;

        // Re-overlay any un-flushed local POS stock deltas on top of server state
        const latestQueue = telemetryFlushQueue.getState(uid);
        const mergedOverrides = overlayQueueOnOverrides(localOverrides, latestQueue);
        const mergedCustoms = overlayQueueOnCustomProducts(localCustoms, latestQueue);

        overridesRef.current = mergedOverrides;
        customRef.current = mergedCustoms;
        setOverridesMap(mergedOverrides);
        setCustomProductsMap(mergedCustoms);
        persistRetailerCache(uid, localOverrides, localCustoms, maxOvMs, maxCpMs);
      } catch (err) {
        if (!cancelled) {
          setSyncError(err instanceof Error ? err.message : 'Unable to sync store inventory.');
        }
      } finally {
        if (!cancelled) {
          setLoadingRetailer(false);
        }
      }
    })();

    // 3B. Live listener on sales_bills scoped strictly to Today (only once Firebase Auth verifies)
    let unsubSales: (() => void) | null = null;
    if (authVerified) {
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const todayBillsQuery = query(
        collection(db, 'retailers', uid, 'sales_bills'),
        where('createdAt', '>=', Timestamp.fromDate(startOfToday)),
        orderBy('createdAt', 'desc'),
        limit(500),
      );
      unsubSales = onSnapshot(
        todayBillsQuery,
        (snap) => {
          const list: SalesBill[] = snap.docs.map((docSnap) => {
            const d = docSnap.data();
            const customerPhone =
              typeof d.customerPhone === 'string' && d.customerPhone.trim()
                ? d.customerPhone.trim()
                : undefined;
            return {
              id: docSnap.id,
              billNo: String(d.billNo ?? ''),
              items: Array.isArray(d.items) ? (d.items as SalesBill['items']) : [],
              grandTotal: Number(d.grandTotal ?? 0),
              totalCost: Number(d.totalCost ?? 0),
              profit: Number(d.profit ?? 0),
              paymentMode: (d.paymentMode as SalesBill['paymentMode']) || 'Cash',
              ...(customerPhone ? { customerPhone } : {}),
              createdAtMs: safeTimestampToMillis(d.createdAt),
            };
          });
          setSalesBills(list);
        },
        (err) => {
          setSyncError(err.message);
        },
      );
    }

    return () => {
      cancelled = true;
      if (unsubSales) unsubSales();
    };
  }, [authReady, authVerified, uid, role, persistRetailerCache]);

  // ---------------------------------------------------------------------------
  // 4. Durable Telemetry Flush Scheduler (15-min timer, tab hide, pagehide, startup)
  // ---------------------------------------------------------------------------
  const syncNow = useCallback(async () => {
    if (!uid || role !== 'retailer') return { flushedOps: 0, remainingOps: 0 };
    const summaryBefore = telemetryFlushQueue.getPendingSummary(uid);
    if (summaryBefore.totalWriteOps === 0) {
      return { flushedOps: 0, remainingOps: 0 };
    }
    setIsSyncingTelemetry(true);
    try {
      return await flushTelemetryQueue(uid);
    } finally {
      setIsSyncingTelemetry(false);
    }
  }, [uid, role]);

  useEffect(() => {
    if (!authReady || !authVerified || !uid || role !== 'retailer') {
      setPendingSyncOps(0);
      setPendingSyncSkus(0);
      setIsSyncingTelemetry(false);
      return;
    }

    const updateCounts = (state: TelemetryQueueState) => {
      const counts = countPendingQueueItems(state);
      setPendingSyncOps(counts.totalWriteOps);
      setPendingSyncSkus(counts.uniqueSkuCount);
    };

    updateCounts(telemetryFlushQueue.getState(uid));
    const unsubQueue = telemetryFlushQueue.subscribe(uid, updateCounts);

    // On login: hydrate from IndexedDB and immediately flush any leftover items from an abrupt close
    void telemetryFlushQueue.hydrateFromIndexedDb(uid).then((hydrated) => {
      updateCounts(hydrated);
      if (countPendingQueueItems(hydrated).totalWriteOps > 0) {
        void syncNow().catch(() => {
          // Non-fatal: will retry on next timer/visibility change
        });
      }
    });

    const intervalId = window.setInterval(() => {
      if (telemetryFlushQueue.getPendingSummary(uid).totalWriteOps > 0) {
        void syncNow().catch(() => {});
      }
    }, TELEMETRY_FLUSH_INTERVAL_MS);

    const onVisibilityChange = () => {
      if (
        document.visibilityState === 'hidden' &&
        telemetryFlushQueue.getPendingSummary(uid).totalWriteOps > 0
      ) {
        void flushTelemetryQueue(uid).catch(() => {});
      }
    };

    const onPageHide = () => {
      if (telemetryFlushQueue.getPendingSummary(uid).totalWriteOps > 0) {
        void flushTelemetryQueue(uid).catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      unsubQueue();
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [authReady, authVerified, uid, role, syncNow]);

  // ---------------------------------------------------------------------------
  // 5. Lazy Wholesale Bills Loader (called ONLY on Wholesale / P&L tabs)
  // ---------------------------------------------------------------------------
  const loadWholesaleBills = useCallback(
    async (force = false) => {
      if (!uid || role !== 'retailer') return;
      if (!force && wholesaleLoadedForUidRef.current === uid) return;
      if (wholesaleFetchPromiseRef.current) return wholesaleFetchPromiseRef.current;

      setLoadingWholesale(true);
      const task = fetchRecentWholesaleBills(uid, 60)
        .then((list) => {
          wholesaleLoadedForUidRef.current = uid;
          setWholesaleBills(list);
          setWholesaleLoaded(true);
        })
        .catch((err) => {
          setSyncError(err instanceof Error ? err.message : 'Unable to load wholesale bills.');
        })
        .finally(() => {
          setLoadingWholesale(false);
          wholesaleFetchPromiseRef.current = null;
        });

      wholesaleFetchPromiseRef.current = task;
      return task;
    },
    [uid, role],
  );

  // ---------------------------------------------------------------------------
  // 6. Optimistic Local Updaters (instant POS/Inventory/Wholesale UI updates)
  // ---------------------------------------------------------------------------
  const applyOptimisticOverride = useCallback(
    (override: RetailerOverride) => {
      if (!uid) return;
      const next = { ...overridesRef.current, [override.barcode]: override };
      overridesRef.current = next;
      setOverridesMap(next);
      persistRetailerCache(uid, next, customRef.current);
    },
    [uid, persistRetailerCache],
  );

  const applyOptimisticCustomProduct = useCallback(
    (product: CustomProduct) => {
      if (!uid) return;
      const itemKind = isLooseProduct(product)
        ? ('loose' as const)
        : product.itemKind === 'standard'
          ? ('standard' as const)
          : undefined;
      const normalized: CustomProduct = {
        ...product,
        ...(itemKind ? { itemKind } : {}),
      };
      const next = { ...customRef.current, [normalized.barcode]: normalized };
      customRef.current = next;
      setCustomProductsMap(next);
      persistRetailerCache(uid, overridesRef.current, next);
    },
    [uid, persistRetailerCache],
  );

  const removeOptimisticCustomProduct = useCallback(
    (barcode: string) => {
      if (!uid) return;
      const next = { ...customRef.current };
      delete next[barcode];
      customRef.current = next;
      setCustomProductsMap(next);
      persistRetailerCache(uid, overridesRef.current, next);
    },
    [uid, persistRetailerCache],
  );

  const overrides = useMemo(() => Object.values(overridesMap), [overridesMap]);
  const customProducts = useMemo(() => Object.values(customProductsMap), [customProductsMap]);

  const mergedMap = useMemo(
    () => mergeCatalog(globalProducts, overrides, customProducts),
    [globalProducts, overrides, customProducts],
  );

  const mergedMapRef = useRef(mergedMap);
  mergedMapRef.current = mergedMap;

  const applyOptimisticPosSale = useCallback(
    (items: SalesBillItem[]) => {
      if (!uid || items.length === 0) return;
      const nowMs = Date.now();
      const nextOverrides = { ...overridesRef.current };
      const nextCustoms = { ...customRef.current };
      let ovChanged = false;
      let cpChanged = false;

      for (const line of items) {
        if (line.isAdHoc) continue;
        const product = mergedMapRef.current.get(line.barcode);
        if (!product) continue;
        const prevStock =
          product.source === 'custom'
            ? (nextCustoms[line.barcode]?.stockQty ?? product.stockQty)
            : (nextOverrides[line.barcode]?.stockQty ?? product.stockQty);
        const nextStock = roundQty(Math.max(0, prevStock - line.qty));

        if (product.source === 'custom') {
          const existing = nextCustoms[line.barcode];
          if (existing) {
            nextCustoms[line.barcode] = {
              ...existing,
              stockQty: nextStock,
              updatedAtMs: nowMs,
            };
            cpChanged = true;
          }
        } else {
          const existing = nextOverrides[line.barcode];
          nextOverrides[line.barcode] = {
            barcode: line.barcode,
            sellingPrice: existing?.sellingPrice ?? product.sellingPrice,
            wholesaleCost: existing?.wholesaleCost ?? product.wholesaleCost,
            stockQty: nextStock,
            updatedAtMs: nowMs,
          };
          ovChanged = true;
        }
      }

      if (ovChanged) {
        overridesRef.current = nextOverrides;
        setOverridesMap(nextOverrides);
      }
      if (cpChanged) {
        customRef.current = nextCustoms;
        setCustomProductsMap(nextCustoms);
      }
      if (ovChanged || cpChanged) {
        persistRetailerCache(uid, nextOverrides, nextCustoms);
      }
    },
    [uid, persistRetailerCache],
  );

  const applyOptimisticWholesaleSave = useCallback(
    (savedBill: WholesaleBill, previousBill: WholesaleBill | null) => {
      if (!uid) return;
      setWholesaleBills((prev) => {
        const filtered = prev.filter((b) => b.id !== savedBill.id);
        return [savedBill, ...filtered].sort((a, b) =>
          b.date !== a.date ? b.date.localeCompare(a.date) : b.createdAtMs - a.createdAtMs,
        );
      });

      const deltas = computeWholesaleStockDeltas(
        previousBill ? previousBill.items : [],
        savedBill.items,
      );
      if (deltas.length === 0) return;

      const nowMs = Date.now();
      const nextOverrides = { ...overridesRef.current };
      const nextCustoms = { ...customRef.current };
      let ovChanged = false;
      let cpChanged = false;

      for (const delta of deltas) {
        const product = mergedMapRef.current.get(delta.barcode);
        if (!product) continue;
        const nextStock = round2(product.stockQty + delta.qtyDelta);
        const nextCost =
          delta.latestUnitCost !== undefined ? round2(delta.latestUnitCost) : product.wholesaleCost;

        if (product.source === 'custom') {
          const existing = nextCustoms[delta.barcode];
          if (existing) {
            nextCustoms[delta.barcode] = {
              ...existing,
              stockQty: nextStock,
              wholesaleCost: nextCost,
              updatedAtMs: nowMs,
            };
            cpChanged = true;
          }
        } else {
          nextOverrides[delta.barcode] = {
            barcode: delta.barcode,
            sellingPrice: product.sellingPrice,
            wholesaleCost: nextCost,
            stockQty: nextStock,
            updatedAtMs: nowMs,
          };
          ovChanged = true;
        }
      }

      if (ovChanged) {
        overridesRef.current = nextOverrides;
        setOverridesMap(nextOverrides);
      }
      if (cpChanged) {
        customRef.current = nextCustoms;
        setCustomProductsMap(nextCustoms);
      }
      if (ovChanged || cpChanged) {
        persistRetailerCache(uid, nextOverrides, nextCustoms);
      }
    },
    [uid, persistRetailerCache],
  );

  const removeOptimisticWholesale = useCallback(
    (bill: WholesaleBill) => {
      if (!uid) return;
      setWholesaleBills((prev) => prev.filter((b) => b.id !== bill.id));

      const deltas = computeWholesaleStockDeltas(bill.items, []);
      if (deltas.length === 0) return;

      const nowMs = Date.now();
      const nextOverrides = { ...overridesRef.current };
      const nextCustoms = { ...customRef.current };
      let ovChanged = false;
      let cpChanged = false;

      for (const delta of deltas) {
        const product = mergedMapRef.current.get(delta.barcode);
        if (!product) continue;
        const nextStock = round2(product.stockQty + delta.qtyDelta);
        if (product.source === 'custom') {
          const existing = nextCustoms[delta.barcode];
          if (existing) {
            nextCustoms[delta.barcode] = {
              ...existing,
              stockQty: nextStock,
              updatedAtMs: nowMs,
            };
            cpChanged = true;
          }
        } else {
          nextOverrides[delta.barcode] = {
            barcode: delta.barcode,
            sellingPrice: product.sellingPrice,
            wholesaleCost: product.wholesaleCost,
            stockQty: nextStock,
            updatedAtMs: nowMs,
          };
          ovChanged = true;
        }
      }

      if (ovChanged) {
        overridesRef.current = nextOverrides;
        setOverridesMap(nextOverrides);
      }
      if (cpChanged) {
        customRef.current = nextCustoms;
        setCustomProductsMap(nextCustoms);
      }
      if (ovChanged || cpChanged) {
        persistRetailerCache(uid, nextOverrides, nextCustoms);
      }
    },
    [uid, persistRetailerCache],
  );

  return {
    globalProducts,
    overrides,
    customProducts,
    mergedMap,
    salesBills,
    wholesaleBills,
    manufacturerInquiries,
    loadingGlobal,
    loadingRetailer,
    loadingWholesale,
    wholesaleLoaded,
    loadingInquiries,
    pendingSyncOps,
    pendingSyncSkus,
    isSyncingTelemetry,
    syncError,
    loadWholesaleBills,
    syncNow,
    applyOptimisticOverride,
    applyOptimisticCustomProduct,
    removeOptimisticCustomProduct,
    applyOptimisticPosSale,
    applyOptimisticWholesaleSave,
    removeOptimisticWholesale,
  };
}
