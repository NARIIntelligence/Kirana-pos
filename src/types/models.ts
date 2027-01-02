import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'super_admin' | 'retailer' | 'reseller' | 'manufacturer';

export type ManufacturerStatus = 'pending_approval' | 'active' | 'suspended';

export type SubscriptionStatus = 'inactive' | 'pending_verification' | 'active' | 'expired';

export type SubscriptionPlan = 'monthly' | 'yearly';

export type ResellerStatus = 'active' | 'suspended';

export type PaymentReviewStatus = 'pending' | 'approved' | 'rejected';

export type PayoutStatus = 'pending' | 'paid';

export type PaymentMode = 'Cash' | 'UPI' | 'Card';

export type DateRangePreset = 'today' | 'month' | 'custom';

export type ShopCategory =
  | 'Kirana / Grocery'
  | 'Cosmetics & Beauty'
  | 'FMCG / General Store'
  | 'Medical / Wellness'
  | 'Other';

export const SHOP_CATEGORIES: ShopCategory[] = [
  'Kirana / Grocery',
  'Cosmetics & Beauty',
  'FMCG / General Store',
  'Medical / Wellness',
  'Other',
];

export type InquiryStatus = 'new' | 'contacted' | 'listed';

export interface UserProfile {
  uid: string;
  email: string;
  role: UserRole;
  shopName: string;
  ownerName?: string;
  phone?: string;
  shopCategory?: ShopCategory | '';
  address?: string;
  state?: string;
  city?: string;
  pincode?: string;
  gstin?: string;
  receiptFooter?: string;
  // Retailer subscription & referral fields
  referredByResellerUid?: string;
  referredByCode?: string;
  referredAtMs?: number;
  subscriptionStatus?: SubscriptionStatus;
  subscriptionPlan?: SubscriptionPlan;
  subscriptionStartAtMs?: number;
  subscriptionExpiresAtMs?: number;
  // Reseller profile fields
  fullName?: string;
  upiId?: string;
  referralCode?: string;
  resellerStatus?: ResellerStatus;
  // Manufacturer portal fields
  assignedCompanyName?: string;
  assignedBrands?: string[];
  approvedKeywords?: string[];
  excludedKeywords?: string[];
  manufacturerStatus?: ManufacturerStatus;
  contactPerson?: string;
  contactPhone?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CatalogMeta {
  version: number;
  updatedAtMs: number;
  lastAction: string;
  updatedByRole?: UserRole | 'system';
  updatedByEmail?: string;
}

export interface RetailerProfileInput {
  shopName: string;
  ownerName: string;
  phone: string;
  shopCategory: ShopCategory | '';
  address: string;
  state?: string;
  city: string;
  pincode: string;
  gstin: string;
  receiptFooter: string;
}

export interface ResellerProfileInput {
  fullName: string;
  phone: string;
  city: string;
  upiId: string;
}

export interface ManufacturerSignupInput {
  companyName: string;
  contactPerson: string;
  contactPhone: string;
}

export interface PincodeCluster {
  id: string;
  name: string;
  pincodes: string[];
  createdAtMs: number;
  updatedAtMs: number;
}

export type CommissionType = 'first_sale' | 'renewal';

export interface SubscriptionConfig {
  monthlyPrice: number;
  yearlyDiscountPercent: number;
  resellerCommissionPercent: number;
  resellerRenewalCommissionPercent: number;
  companyUpiId: string;
  companyUpiName: string;
  enforcePaywall: boolean;
  freeTrialDays: number;
  retailerTrainingVideoUrl: string;
  resellerTrainingVideoUrl: string;
  updatedAt?: Timestamp;
  updatedBy?: string;
}

export interface ReferralCodeDoc {
  code: string;
  resellerUid: string;
  resellerName: string;
  active: boolean;
  createdAtMs: number;
}

export interface SubscriptionPayment {
  id: string;
  retailerUid: string;
  shopName: string;
  retailerEmail: string;
  retailerPhone: string;
  planType: SubscriptionPlan;
  amountPaid: number;
  upiIdPaidTo: string;
  utrNumber: string;
  payerUpiId?: string;
  referredByResellerUid?: string;
  referredByCode?: string;
  commissionType?: CommissionType;
  commissionPercent: number;
  commissionPercentApplied?: number;
  commissionAmount: number;
  status: PaymentReviewStatus;
  adminNote?: string;
  submittedAtMs: number;
  reviewedAtMs?: number;
  reviewedBy?: string;
}

export interface ResellerCommission {
  id: string;
  resellerUid: string;
  resellerCode?: string;
  resellerName: string;
  resellerUpiId: string;
  retailerUid: string;
  shopName: string;
  retailerShopName?: string;
  paymentId: string;
  planType: SubscriptionPlan;
  retailAmountPaid: number;
  netSubscriptionAmount?: number;
  commissionType?: CommissionType;
  commissionPercent: number;
  commissionPercentApplied?: number;
  commissionAmount: number;
  payoutStatus: PayoutStatus;
  payoutUtr?: string;
  payoutNote?: string;
  payoutBatchAmount?: number;
  paidBy?: string;
  paidAtMs?: number;
  createdAtMs: number;
}

export interface ManufacturerInquiry {
  id: string;
  brandName: string;
  contactName: string;
  phone: string;
  email: string;
  category: string;
  skuCount: string;
  notes: string;
  status: InquiryStatus;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ManufacturerInquiryInput {
  brandName: string;
  contactName: string;
  phone: string;
  email: string;
  category: string;
  skuCount: string;
  notes: string;
}

export type GlobalProductSource = 'manual' | 'excel' | 'blinkit_datablue';

export type BarcodeStatus = 'verified_ean' | 'manual' | 'missing';

export type BarcodeExtractionMethod = 'barcode_scan' | 'ocr_digits' | 'none';

export interface OcrBarcodeResult {
  decodedBarcode: string | null;
  barcodeImageUrl: string | null;
  barcodeMethod: BarcodeExtractionMethod;
  ocrCandidates: string[];
}

export interface InlineVariant {
  label: string;
  mrp: number;
  basePrice: number;
  unit?: string;
  imageUrl?: string;
}

export interface GlobalProduct {
  barcode: string;
  name: string;
  brand: string;
  companyName?: string;
  category: string;
  mrp: number;
  basePrice: number;
  mfgDate: string;
  expiryDate: string;
  unit: string;
  updatedAtMs: number;
  subCategory?: string;
  imageUrl?: string;
  images?: string[];
  description?: string;
  highlights?: string[];
  attributes?: Record<string, string>;
  shelfLife?: string;
  source?: GlobalProductSource;
  sourceProductId?: string;
  sourceVariantId?: string;
  sourceUrl?: string;
  barcodeStatus?: BarcodeStatus;
  variantGroupId?: string;
  variantLabel?: string;
  inlineVariants?: InlineVariant[];
}

export interface RetailerOverride {
  barcode: string;
  sellingPrice: number;
  wholesaleCost: number;
  stockQty: number;
  updatedAtMs: number;
}

export type ProductItemKind = 'standard' | 'loose';

export interface CustomProduct {
  barcode: string;
  name: string;
  brand: string;
  category: string;
  mrp: number;
  sellingPrice: number;
  wholesaleCost: number;
  mfgDate: string;
  expiryDate: string;
  stockQty: number;
  unit: string;
  itemKind?: ProductItemKind;
  updatedAtMs: number;
}

export interface MergedProduct {
  barcode: string;
  source: 'global' | 'custom';
  itemKind?: ProductItemKind;
  name: string;
  brand: string;
  companyName?: string;
  category: string;
  mrp: number;
  basePrice: number;
  sellingPrice: number;
  wholesaleCost: number;
  stockQty: number;
  mfgDate: string;
  expiryDate: string;
  unit: string;
  hasOverride: boolean;
  updatedAtMs: number;
  subCategory?: string;
  imageUrl?: string;
  images?: string[];
  description?: string;
  highlights?: string[];
  attributes?: Record<string, string>;
  shelfLife?: string;
  catalogSource?: GlobalProductSource;
  sourceProductId?: string;
  sourceVariantId?: string;
  sourceUrl?: string;
  barcodeStatus?: BarcodeStatus;
  variantGroupId?: string;
  variantLabel?: string;
  inlineVariants?: InlineVariant[];
}

export interface SalesBillItem {
  barcode: string;
  name: string;
  qty: number;
  mrp: number;
  sellingPrice: number;
  costPrice: number;
  lineTotal: number;
  unit?: string;
  isAdHoc?: boolean;
  itemKind?: ProductItemKind;
}

export interface SalesBill {
  id: string;
  billNo: string;
  items: SalesBillItem[];
  grandTotal: number;
  totalCost: number;
  profit: number;
  paymentMode: PaymentMode;
  customerPhone?: string;
  createdAtMs: number;
}

export type CatalogApprovalSource = 'retailer_consensus' | 'manufacturer';

export type CatalogApprovalStatus = 'pending' | 'approved' | 'rejected';

export type CatalogApprovalActionType = 'create' | 'update';

export type CatalogApprovalImageAction = 'keep' | 'replace' | 'remove';

export interface CatalogApprovalContributor {
  retailerUid: string;
  shopName: string;
  name: string;
  brand: string;
  category: string;
  mrp: number;
  unit: string;
  mfgDate: string;
  expiryDate: string;
  updatedAtMs: number;
}

export interface ProposedGlobalProduct {
  barcode: string;
  name: string;
  brand: string;
  companyName?: string;
  category: string;
  subCategory?: string;
  mrp: number;
  basePrice: number;
  mfgDate: string;
  expiryDate: string;
  unit: string;
  variantLabel?: string;
  variantGroupId?: string;
  shelfLife?: string;
  description?: string;
  imageUrl?: string;
  images?: string[];
  highlights?: string[];
  attributes?: Record<string, string>;
  source?: GlobalProductSource;
}

export interface CatalogApprovalProposal {
  id: string;
  sourceType: CatalogApprovalSource;
  status: CatalogApprovalStatus;
  actionType: CatalogApprovalActionType;
  barcode: string;
  // Retailer consensus metadata
  contributorCount?: number;
  contributorsSummary?: CatalogApprovalContributor[];
  // Manufacturer metadata
  submittedByUid?: string;
  submittedByEmail?: string;
  submittedByCompany?: string;
  matchedKeyword?: string;
  imageAction?: CatalogApprovalImageAction;
  // Payload & diff snapshot
  proposedProduct: ProposedGlobalProduct;
  currentGlobal: Partial<ProposedGlobalProduct> | null;
  // Review metadata
  reviewedByEmail?: string;
  reviewedAtMs?: number;
  rejectionReason?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CatalogApprovalCounts {
  pending: number;
  approved: number;
  rejected: number;
  retailerConsensusPending: number;
  manufacturerPending: number;
}

export interface WholesaleBillItem {
  barcode: string;
  name: string;
  qty: number;
  unitCost: number;
  lineTotal: number;
}

export interface WholesaleBill {
  id: string;
  supplierName: string;
  invoiceNo: string;
  date: string;
  items: WholesaleBillItem[];
  totalAmount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface DailyPnlDoc {
  dateKey: string;
  salesRevenue: number;
  salesCost: number;
  salesProfit: number;
  billCount: number;
  cashTotal: number;
  upiTotal: number;
  cardTotal: number;
  wholesaleTotal: number;
  updatedAtMs: number;
}

export interface ExcelCatalogRow {
  barcode: string;
  name: string;
  brand: string;
  companyName?: string;
  category: string;
  mrp: number;
  basePrice: number;
  mfgDate: string;
  expiryDate: string;
  unit: string;
}

export interface BlinkitSearchRow {
  product_id: string;
  variant_id: string;
  name: string;
  title: string;
  brand: string;
  mrp: number;
  price: number;
  quantity: string;
  in_stock: boolean;
  url: string;
  imageUrl: string;
  subCategory?: string;
  has_more?: boolean;
  page?: number;
  city?: string;
  requested_location?: string;
}

export interface BlinkitSearchResponse {
  items: BlinkitSearchRow[];
  has_more: boolean;
  page: number;
  city: string;
  requested_location: string;
  location_key?: string;
  serviceable?: boolean | null;
}

export interface BlinkitEnrichedItem {
  product_id: string;
  variant_id: string;
  title: string;
  brand: string;
  companyName?: string;
  unit: string;
  price: number;
  mrp: number;
  images: string[];
  category: string;
  sub_category: string;
  breadcrumbs: string[];
  highlights: string[];
  description: string;
  details: Record<string, string>;
  attributes: Record<string, string>;
  shelfLife: string;
  decodedBarcode: string | null;
  barcodeImageUrl: string | null;
  barcodeMethod?: BarcodeExtractionMethod;
  ocrCandidates?: string[];
  variantGroupId?: string;
  variantLabel?: string;
  isVariation?: boolean;
  parentProductId?: string;
  sourceUrl: string;
  error?: string;
}

export const FIELD_LIMITS = {
  BARCODE_MAX: 64,
  BARCODE_REGEX: /^[a-zA-Z0-9_-]+$/,
  NAME_MAX: 160,
  BRAND_MAX: 100,
  COMPANY_MAX: 160,
  CATEGORY_MAX: 100,
  SUBCATEGORY_MAX: 120,
  URL_MAX: 1000,
  DESCRIPTION_MAX: 2000,
  HIGHLIGHT_MAX: 300,
  MAX_IMAGES: 12,
  MAX_HIGHLIGHTS: 20,
  MAX_ATTRIBUTES: 40,
  ATTR_KEY_MAX: 80,
  ATTR_VAL_MAX: 400,
  SHELF_LIFE_MAX: 120,
  SOURCE_ID_MAX: 120,
  VARIANT_GROUP_MAX: 120,
  VARIANT_LABEL_MAX: 48,
  MAX_INLINE_VARIANTS: 20,
  DATE_MAX: 32,
  UNIT_MAX: 32,
  SHOP_NAME_MAX: 120,
  OWNER_NAME_MAX: 120,
  PHONE_MAX: 20,
  ADDRESS_MAX: 240,
  STATE_MAX: 80,
  CITY_MAX: 80,
  PINCODE_MAX: 12,
  CLUSTER_NAME_MAX: 80,
  MAX_ASSIGNED_BRANDS: 100,
  MAX_APPROVED_KEYWORDS: 100,
  KEYWORD_MAX: 64,
  MAX_PINCODES_PER_CLUSTER: 100,
  GSTIN_MAX: 20,
  RECEIPT_FOOTER_MAX: 160,
  INQUIRY_PHONE_MAX: 24,
  SKU_COUNT_MAX: 40,
  INQUIRY_NOTES_MAX: 500,
  SUPPLIER_MAX: 120,
  INVOICE_MAX: 64,
  BILL_NO_MAX: 64,
  MAX_ITEMS_PER_BILL: 100,
} as const;

export interface LandingCmsCardItem {
  id: string;
  title: string;
  description: string;
}

export interface LandingPageConfig {
  brand: {
    appName: string;
    tagline: string;
    supportEmail: string;
    supportWhatsapp: string;
    footerText: string;
  };
  announcement: {
    enabled: boolean;
    text: string;
  };
  hero: {
    badge: string;
    headline: string;
    subheadline: string;
    primaryCta: string;
    secondaryCta: string;
  };
  retailers: {
    visible: boolean;
    badge: string;
    title: string;
    subtitle: string;
    items: LandingCmsCardItem[];
  };
  manufacturers: {
    visible: boolean;
    badge: string;
    title: string;
    subtitle: string;
    items: LandingCmsCardItem[];
    excelColumns: string[];
    showInquiryForm: boolean;
    inquirySuccessMessage: string;
  };
  howItWorks: {
    visible: boolean;
    title: string;
    steps: LandingCmsCardItem[];
  };
  updatedAt?: Timestamp;
  updatedBy?: string;
}

export const LANDING_LIMITS = {
  SHORT_MAX: 120,
  TITLE_MAX: 200,
  BODY_MAX: 600,
  EMAIL_MAX: 254,
  PHONE_MAX: 32,
  CTA_MAX: 80,
  COL_MAX: 64,
  MAX_CARDS: 12,
  MAX_STEPS: 8,
  MAX_EXCEL_COLUMNS: 20,
} as const;

export interface ResellerTeamPreset {
  id: string;
  label: string;
  min: number;
  max: number;
  defaultValue: number;
}

export interface ResellerFaqItem {
  id: string;
  question: string;
  answer: string;
}

export interface ResellerCmsConfig {
  hero: {
    badge: string;
    headline: string;
    subheadline: string;
    primaryCta: string;
    secondaryCta: string;
  };
  calculator: {
    heading: string;
    subtext: string;
    sliderLabel: string;
    teamPresets: ResellerTeamPreset[];
  };
  benefits: {
    visible: boolean;
    title: string;
    subtitle: string;
    items: LandingCmsCardItem[];
  };
  howItWorks: {
    visible: boolean;
    title: string;
    steps: LandingCmsCardItem[];
  };
  training: {
    visible: boolean;
    title: string;
    description: string;
  };
  faqs: {
    visible: boolean;
    title: string;
    items: ResellerFaqItem[];
  };
  ctaBanner: {
    headline: string;
    subtext: string;
    buttonLabel: string;
  };
  updatedAt?: Timestamp;
  updatedBy?: string;
}

export const SUBSCRIPTION_LIMITS = {
  UPI_ID_MAX: 100,
  UPI_NAME_MAX: 80,
  UTR_MAX: 40,
  REF_CODE_MAX: 24,
  ADMIN_NOTE_MAX: 300,
  VIDEO_URL_MAX: 300,
  FULL_NAME_MAX: 120,
  MIN_PRICE: 1,
  MAX_PRICE: 100000,
  MAX_DISCOUNT: 90,
  MAX_COMMISSION: 80,
  MAX_TRIAL_DAYS: 365,
} as const;

export const RESELLER_CMS_LIMITS = {
  MAX_TEAM_PRESETS: 6,
  MAX_FAQS: 12,
  MAX_BENEFITS: 12,
  MAX_STEPS: 6,
} as const;

export interface ManufacturerCmsConfig {
  hero: {
    badge: string;
    headline: string;
    subheadline: string;
    primaryCta: string;
    secondaryCta: string;
    trustNote: string;
  };
  capabilities: {
    visible: boolean;
    badge: string;
    title: string;
    subtitle: string;
    items: LandingCmsCardItem[];
  };
  privacyFirewall: {
    visible: boolean;
    badge: string;
    title: string;
    subtitle: string;
    pillars: LandingCmsCardItem[];
  };
  retailerOnboarding: {
    visible: boolean;
    badge: string;
    title: string;
    subtitle: string;
    pillars: LandingCmsCardItem[];
  };
  salesDataFlow: {
    visible: boolean;
    badge: string;
    title: string;
    subtitle: string;
    steps: LandingCmsCardItem[];
    privacyTitle: string;
    privacyPoints: LandingCmsCardItem[];
  };
  howItWorks: {
    visible: boolean;
    title: string;
    subtitle: string;
    steps: LandingCmsCardItem[];
  };
  analyticsShowcase: {
    visible: boolean;
    title: string;
    subtitle: string;
    metrics: LandingCmsCardItem[];
  };
  inquiry: {
    visible: boolean;
    title: string;
    subtitle: string;
    successMessage: string;
  };
  faqs: {
    visible: boolean;
    title: string;
    items: ResellerFaqItem[];
  };
  ctaBanner: {
    headline: string;
    subtext: string;
    buttonLabel: string;
  };
  updatedAt?: Timestamp;
  updatedBy?: string;
}

export const MANUFACTURER_CMS_LIMITS = {
  MAX_CAPABILITIES: 8,
  MAX_PILLARS: 6,
  MAX_ONBOARDING_PILLARS: 6,
  MAX_DATA_FLOW_STEPS: 6,
  MAX_PRIVACY_POINTS: 6,
  MAX_STEPS: 6,
  MAX_METRICS: 6,
  MAX_FAQS: 12,
} as const;
