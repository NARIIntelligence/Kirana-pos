import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import { db } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import { timestampToMs } from '../lib/firestoreOps';
import {
  CustomProduct,
  GlobalProduct,
  InlineVariant,
  InquiryStatus,
  ManufacturerInquiry,
  MergedProduct,
  RetailerOverride,
  SalesBill,
  SalesBillItem,
  UserRole,
  WholesaleBill,
  WholesaleBillItem,
} from '../types/models';
import { mergeCatalog } from '../utils/inventory';
import { sanitizeProductAttributes } from '../utils/productSanitizer';

interface CatalogSyncState {
  globalProducts: GlobalProduct[];
  overrides: RetailerOverride[];
  customProducts: CustomProduct[];
  mergedMap: Map<string, MergedProduct>;
  mergedList: MergedProduct[];
  salesBills: SalesBill[];
  wholesaleBills: WholesaleBill[];
  manufacturerInquiries: ManufacturerInquiry[];
  loadingGlobal: boolean;
  loadingRetailer: boolean;
  loadingInquiries: boolean;
  syncError: string;
}

export function useCatalogSync(
  authReady: boolean,
  uid: string | null,
  role: UserRole | null,
): CatalogSyncState {
  const [globalProducts, setGlobalProducts] = useState<GlobalProduct[]>([]);
  const [overrides, setOverrides] = useState<RetailerOverride[]>([]);
  const [customProducts, setCustomProducts] = useState<CustomProduct[]>([]);
  const [salesBills, setSalesBills] = useState<SalesBill[]>([]);
  const [wholesaleBills, setWholesaleBills] = useState<WholesaleBill[]>([]);
  const [manufacturerInquiries, setManufacturerInquiries] = useState<ManufacturerInquiry[]>([]);
  const [loadingGlobal, setLoadingGlobal] = useState(true);
  const [loadingRetailer, setLoadingRetailer] = useState(true);
  const [loadingInquiries, setLoadingInquiries] = useState(false);
  const [syncError, setSyncError] = useState('');

  // Real-time master catalog subscription (propagates Super Admin updates instantly to all retailers)
  useEffect(() => {
    if (!authReady || !uid || !role || role === 'reseller' || role === 'manufacturer') {
      setGlobalProducts([]);
      setLoadingGlobal(false);
      return;
    }

    setLoadingGlobal(true);
    const path = 'global_products';
    const q = query(collection(db, path), limit(2000));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items: GlobalProduct[] = snapshot.docs.map((docSnap) => {
          const d = docSnap.data();
          const item: GlobalProduct = {
            barcode: String(d.barcode ?? docSnap.id),
            name: String(d.name ?? ''),
            brand: String(d.brand ?? ''),
            category: String(d.category ?? ''),
            mrp: Number(d.mrp ?? 0),
            basePrice: Number(d.basePrice ?? 0),
            mfgDate: String(d.mfgDate ?? ''),
            expiryDate: String(d.expiryDate ?? ''),
            unit: String(d.unit ?? 'pcs'),
            updatedAtMs: timestampToMs(d.updatedAt),
          };
          if (typeof d.companyName === 'string' && d.companyName) item.companyName = d.companyName;
          if (typeof d.subCategory === 'string' && d.subCategory) item.subCategory = d.subCategory;
          if (typeof d.imageUrl === 'string' && d.imageUrl) item.imageUrl = d.imageUrl;
          if (Array.isArray(d.images)) {
            item.images = d.images.filter((u): u is string => typeof u === 'string' && u.length > 0);
          }
          if (typeof d.description === 'string' && d.description) item.description = d.description;
          if (Array.isArray(d.highlights)) {
            item.highlights = d.highlights.filter(
              (h): h is string => typeof h === 'string' && h.length > 0,
            );
          }
          if (d.attributes && typeof d.attributes === 'object' && !Array.isArray(d.attributes)) {
            const rawAttrs: Record<string, string> = {};
            for (const [k, v] of Object.entries(d.attributes as Record<string, unknown>)) {
              if (typeof v === 'string' && v) rawAttrs[k] = v;
            }
            const cleanAttrs = sanitizeProductAttributes(rawAttrs);
            if (Object.keys(cleanAttrs).length > 0) item.attributes = cleanAttrs;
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
          if (Array.isArray(d.inlineVariants)) {
            const variants: InlineVariant[] = [];
            for (const v of d.inlineVariants) {
              if (!v || typeof v !== 'object') continue;
              const rec = v as Record<string, unknown>;
              const label = typeof rec.label === 'string' ? rec.label.trim() : '';
              if (!label) continue;
              const entry: InlineVariant = {
                label,
                mrp: Number(rec.mrp ?? 0),
                basePrice: Number(rec.basePrice ?? 0),
              };
              if (typeof rec.unit === 'string' && rec.unit) entry.unit = rec.unit;
              if (typeof rec.imageUrl === 'string' && rec.imageUrl) entry.imageUrl = rec.imageUrl;
              variants.push(entry);
            }
            if (variants.length > 0) item.inlineVariants = variants;
          }
          return item;
        });
        items.sort((a, b) => a.name.localeCompare(b.name));
        setGlobalProducts(items);
        setLoadingGlobal(false);
        setSyncError('');
      },
      (error) => {
        setLoadingGlobal(false);
        setSyncError(error.message);
        handleFirestoreError(error, OperationType.LIST, path);
      },
    );

    return unsubscribe;
  }, [authReady, uid, role]);

  // Retailer-private live subscriptions (skipped for super_admin workspace)
  useEffect(() => {
    if (!authReady || !uid || role !== 'retailer') {
      setOverrides([]);
      setCustomProducts([]);
      setSalesBills([]);
      setWholesaleBills([]);
      setLoadingRetailer(false);
      return;
    }

    setLoadingRetailer(true);
    const overridesPath = `retailers/${uid}/overrides`;
    const customPath = `retailers/${uid}/custom_products`;
    const salesPath = `retailers/${uid}/sales_bills`;
    const wholesalePath = `retailers/${uid}/wholesale_bills`;

    let readyFlags = 0;
    const markReady = () => {
      readyFlags++;
      if (readyFlags >= 4) setLoadingRetailer(false);
    };

    const unsubOverrides = onSnapshot(
      query(collection(db, overridesPath), limit(2000)),
      (snapshot) => {
        setOverrides(
          snapshot.docs.map((docSnap) => {
            const d = docSnap.data();
            return {
              barcode: String(d.barcode ?? docSnap.id),
              sellingPrice: Number(d.sellingPrice ?? 0),
              wholesaleCost: Number(d.wholesaleCost ?? 0),
              stockQty: Number(d.stockQty ?? 0),
              updatedAtMs: timestampToMs(d.updatedAt),
            };
          }),
        );
        markReady();
      },
      (error) => {
        setLoadingRetailer(false);
        setSyncError(error.message);
        handleFirestoreError(error, OperationType.LIST, overridesPath);
      },
    );

    const unsubCustom = onSnapshot(
      query(collection(db, customPath), limit(2000)),
      (snapshot) => {
        setCustomProducts(
          snapshot.docs.map((docSnap) => {
            const d = docSnap.data();
            return {
              barcode: String(d.barcode ?? docSnap.id),
              name: String(d.name ?? ''),
              brand: String(d.brand ?? ''),
              category: String(d.category ?? ''),
              mrp: Number(d.mrp ?? 0),
              sellingPrice: Number(d.sellingPrice ?? 0),
              wholesaleCost: Number(d.wholesaleCost ?? 0),
              mfgDate: String(d.mfgDate ?? ''),
              expiryDate: String(d.expiryDate ?? ''),
              stockQty: Number(d.stockQty ?? 0),
              unit: String(d.unit ?? 'pcs'),
              updatedAtMs: timestampToMs(d.updatedAt),
            };
          }),
        );
        markReady();
      },
      (error) => {
        setLoadingRetailer(false);
        setSyncError(error.message);
        handleFirestoreError(error, OperationType.LIST, customPath);
      },
    );

    const unsubSales = onSnapshot(
      query(collection(db, salesPath), orderBy('createdAt', 'desc'), limit(500)),
      (snapshot) => {
        setSalesBills(
          snapshot.docs.map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              billNo: String(d.billNo ?? ''),
              items: Array.isArray(d.items) ? (d.items as SalesBillItem[]) : [],
              grandTotal: Number(d.grandTotal ?? 0),
              totalCost: Number(d.totalCost ?? 0),
              profit: Number(d.profit ?? 0),
              paymentMode:
                d.paymentMode === 'UPI' || d.paymentMode === 'Card' ? d.paymentMode : 'Cash',
              createdAtMs: timestampToMs(d.createdAt),
            };
          }),
        );
        markReady();
      },
      (error) => {
        setLoadingRetailer(false);
        setSyncError(error.message);
        handleFirestoreError(error, OperationType.LIST, salesPath);
      },
    );

    const unsubWholesale = onSnapshot(
      query(collection(db, wholesalePath), orderBy('createdAt', 'desc'), limit(500)),
      (snapshot) => {
        setWholesaleBills(
          snapshot.docs.map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              supplierName: String(d.supplierName ?? ''),
              invoiceNo: String(d.invoiceNo ?? ''),
              date: String(d.date ?? ''),
              items: Array.isArray(d.items) ? (d.items as WholesaleBillItem[]) : [],
              totalAmount: Number(d.totalAmount ?? 0),
              createdAtMs: timestampToMs(d.createdAt),
              updatedAtMs: timestampToMs(d.updatedAt),
            };
          }),
        );
        markReady();
      },
      (error) => {
        setLoadingRetailer(false);
        setSyncError(error.message);
        handleFirestoreError(error, OperationType.LIST, wholesalePath);
      },
    );

    return () => {
      unsubOverrides();
      unsubCustom();
      unsubSales();
      unsubWholesale();
    };
  }, [authReady, uid, role]);

  // Super Admin-only live brand / manufacturer inquiry subscription
  useEffect(() => {
    if (!authReady || !uid || role !== 'super_admin') {
      setManufacturerInquiries([]);
      setLoadingInquiries(false);
      return;
    }

    setLoadingInquiries(true);
    const path = 'manufacturer_inquiries';
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        setManufacturerInquiries(
          snapshot.docs.map((docSnap) => {
            const d = docSnap.data();
            const rawStatus = d.status;
            const status: InquiryStatus =
              rawStatus === 'contacted' || rawStatus === 'listed' ? rawStatus : 'new';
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
              createdAtMs: timestampToMs(d.createdAt),
              updatedAtMs: timestampToMs(d.updatedAt),
            };
          }),
        );
        setLoadingInquiries(false);
      },
      (error) => {
        setLoadingInquiries(false);
        setSyncError(error.message);
        handleFirestoreError(error, OperationType.LIST, path);
      },
    );

    return unsubscribe;
  }, [authReady, uid, role]);

  const mergedMap = useMemo(
    () => mergeCatalog(globalProducts, overrides, customProducts),
    [globalProducts, overrides, customProducts],
  );

  const mergedList = useMemo(
    () => Array.from(mergedMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
    [mergedMap],
  );

  return {
    globalProducts,
    overrides,
    customProducts,
    mergedMap,
    mergedList,
    salesBills,
    wholesaleBills,
    manufacturerInquiries,
    loadingGlobal,
    loadingRetailer,
    loadingInquiries,
    syncError,
  };
}
