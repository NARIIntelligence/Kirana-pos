import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getAdminApp, getFirebaseAppletConfig } from './authGuard.ts';
import { invalidateGlobalCatalogBundleCache } from './catalogBundleService.ts';
import {
  FIELD_LIMITS,
  type CatalogApprovalActionType,
  type CatalogApprovalContributor,
  type CatalogApprovalCounts,
  type CatalogApprovalImageAction,
  type CatalogApprovalProposal,
  type CatalogApprovalSource,
  type CatalogApprovalStatus,
  type ProposedGlobalProduct,
} from '../src/types/models.ts';
import {
  computeConsensusProduct,
  isEligibleConsensusBarcode,
  normalizeConsensusContributor,
  shouldEnqueueConsensusProposal,
} from '../src/utils/catalogApproval.ts';
import { sanitizeBarcode } from '../src/utils/inventory.ts';
import { sanitizeHttpsUrl } from '../src/utils/blinkitNormalizer.ts';
import { sanitizeProductAttributes } from '../src/utils/productSanitizer.ts';
import { safeTimestampToMillis } from '../src/utils/timestamp.ts';

export class CatalogApprovalError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let cachedDb: Firestore | null = null;
function getDb(): Firestore {
  if (cachedDb) return cachedDb;
  const app = getAdminApp();
  const { firestoreDatabaseId } = getFirebaseAppletConfig();
  cachedDb =
    firestoreDatabaseId && firestoreDatabaseId !== '(default)'
      ? getFirestore(app, firestoreDatabaseId)
      : getFirestore(app);
  return cachedDb;
}

function clamp(val: unknown, max: number): string {
  return String(val ?? '').trim().slice(0, max);
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

function snapshotFromGlobalDoc(
  barcode: string,
  d: Record<string, unknown> | undefined,
): Partial<ProposedGlobalProduct> | null {
  if (!d) return null;
  return stripUndefined({
    barcode: String(d.barcode ?? barcode),
    name: String(d.name ?? ''),
    brand: String(d.brand ?? ''),
    companyName: d.companyName ? String(d.companyName) : undefined,
    category: String(d.category ?? ''),
    subCategory: d.subCategory ? String(d.subCategory) : undefined,
    mrp: round2(Number(d.mrp ?? 0)),
    basePrice: round2(Number(d.basePrice ?? 0)),
    mfgDate: String(d.mfgDate ?? ''),
    expiryDate: String(d.expiryDate ?? ''),
    unit: String(d.unit ?? 'pcs') || 'pcs',
    variantLabel: d.variantLabel ? String(d.variantLabel) : undefined,
    shelfLife: d.shelfLife ? String(d.shelfLife) : undefined,
    description: d.description ? String(d.description) : undefined,
    imageUrl: d.imageUrl ? String(d.imageUrl) : undefined,
    images: Array.isArray(d.images)
      ? d.images.filter((x): x is string => typeof x === 'string')
      : undefined,
  });
}

function mapProposalDoc(id: string, d: Record<string, unknown>): CatalogApprovalProposal {
  const rawProposed = (d.proposedProduct ?? {}) as Record<string, unknown>;
  const proposedProduct: ProposedGlobalProduct = stripUndefined({
    barcode: String(rawProposed.barcode ?? d.barcode ?? ''),
    name: String(rawProposed.name ?? ''),
    brand: String(rawProposed.brand ?? ''),
    companyName: rawProposed.companyName ? String(rawProposed.companyName) : undefined,
    category: String(rawProposed.category ?? ''),
    subCategory: rawProposed.subCategory ? String(rawProposed.subCategory) : undefined,
    mrp: round2(Number(rawProposed.mrp ?? 0)),
    basePrice: round2(Number(rawProposed.basePrice ?? 0)),
    mfgDate: String(rawProposed.mfgDate ?? ''),
    expiryDate: String(rawProposed.expiryDate ?? ''),
    unit: String(rawProposed.unit ?? 'pcs') || 'pcs',
    variantLabel: rawProposed.variantLabel ? String(rawProposed.variantLabel) : undefined,
    variantGroupId: rawProposed.variantGroupId ? String(rawProposed.variantGroupId) : undefined,
    shelfLife: rawProposed.shelfLife ? String(rawProposed.shelfLife) : undefined,
    description: rawProposed.description ? String(rawProposed.description) : undefined,
    imageUrl: rawProposed.imageUrl ? String(rawProposed.imageUrl) : undefined,
    images: Array.isArray(rawProposed.images)
      ? rawProposed.images.filter((x): x is string => typeof x === 'string')
      : undefined,
    highlights: Array.isArray(rawProposed.highlights)
      ? rawProposed.highlights.filter((x): x is string => typeof x === 'string')
      : undefined,
    attributes:
      rawProposed.attributes && typeof rawProposed.attributes === 'object'
        ? (rawProposed.attributes as Record<string, string>)
        : undefined,
    source:
      rawProposed.source === 'excel'
        ? ('excel' as const)
        : rawProposed.source === 'blinkit_datablue'
          ? ('blinkit_datablue' as const)
          : ('manual' as const),
  });

  const currentGlobal =
    d.currentGlobal && typeof d.currentGlobal === 'object'
      ? (d.currentGlobal as Partial<ProposedGlobalProduct>)
      : null;

  const contributorsSummary = Array.isArray(d.contributorsSummary)
    ? (d.contributorsSummary as CatalogApprovalContributor[])
    : undefined;

  return stripUndefined({
    id,
    sourceType:
      d.sourceType === 'manufacturer'
        ? ('manufacturer' as CatalogApprovalSource)
        : ('retailer_consensus' as CatalogApprovalSource),
    status:
      d.status === 'approved' || d.status === 'rejected'
        ? (d.status as CatalogApprovalStatus)
        : ('pending' as CatalogApprovalStatus),
    actionType:
      d.actionType === 'update'
        ? ('update' as CatalogApprovalActionType)
        : ('create' as CatalogApprovalActionType),
    barcode: String(d.barcode ?? proposedProduct.barcode),
    contributorCount:
      typeof d.contributorCount === 'number' ? d.contributorCount : contributorsSummary?.length,
    contributorsSummary,
    submittedByUid: d.submittedByUid ? String(d.submittedByUid) : undefined,
    submittedByEmail: d.submittedByEmail ? String(d.submittedByEmail) : undefined,
    submittedByCompany: d.submittedByCompany ? String(d.submittedByCompany) : undefined,
    matchedKeyword: d.matchedKeyword ? String(d.matchedKeyword) : undefined,
    imageAction:
      d.imageAction === 'replace' || d.imageAction === 'remove'
        ? (d.imageAction as CatalogApprovalImageAction)
        : d.imageAction === 'keep'
          ? ('keep' as CatalogApprovalImageAction)
          : undefined,
    proposedProduct,
    currentGlobal,
    reviewedByEmail: d.reviewedByEmail ? String(d.reviewedByEmail) : undefined,
    reviewedAtMs:
      typeof d.reviewedAtMs === 'number' && Number.isFinite(d.reviewedAtMs)
        ? d.reviewedAtMs
        : undefined,
    rejectionReason: d.rejectionReason ? String(d.rejectionReason) : undefined,
    createdAtMs: Number(d.createdAtMs ?? safeTimestampToMillis(d.createdAt)) || 0,
    updatedAtMs: Number(d.updatedAtMs ?? safeTimestampToMillis(d.updatedAt)) || 0,
  });
}

async function bumpCatalogMetaAsAdmin(
  db: Firestore,
  lastAction: string,
  adminEmail: string,
): Promise<void> {
  try {
    invalidateGlobalCatalogBundleCache();
    await db
      .collection('site_config')
      .doc('catalog_meta')
      .set(
        {
          version: FieldValue.increment(1),
          updatedAtMs: Date.now(),
          updatedAt: FieldValue.serverTimestamp(),
          lastAction: clamp(lastAction, 120),
          updatedByRole: 'super_admin',
          updatedByEmail: clamp(adminEmail, 254),
        },
        { merge: true },
      );
  } catch {
    // Non-fatal metadata bump
  }
}

async function invalidateAllProductCaches(barcode?: string): Promise<void> {
  invalidateGlobalCatalogBundleCache();
  try {
    const mfg = await import('./manufacturerService.ts');
    mfg.invalidateGlobalProductsCache(barcode);
  } catch {
    // Non-fatal if manufacturerService has not been loaded yet
  }
}

// ---------------------------------------------------------------------------
// 1. Retailer Custom Inventory Consensus (>= 2 Distinct Retailers -> Queue)
// ---------------------------------------------------------------------------

export async function recordRetailerCustomContribution(
  user: { uid: string; email: string },
  rawBody: Record<string, unknown>,
): Promise<{
  recorded: boolean;
  queuedForApproval: boolean;
  contributorCount: number;
  proposalId?: string;
}> {
  const barcode = sanitizeBarcode(String(rawBody.barcode ?? ''));
  if (!isEligibleConsensusBarcode(barcode)) {
    return { recorded: false, queuedForApproval: false, contributorCount: 0 };
  }

  const name = clamp(rawBody.name, FIELD_LIMITS.NAME_MAX);
  if (!name) {
    return { recorded: false, queuedForApproval: false, contributorCount: 0 };
  }

  const db = getDb();
  const nowMs = Date.now();

  // Safely fetch retailer's shopName from users/{uid}
  let shopName = 'Retail Store';
  try {
    const userSnap = await db.collection('users').doc(user.uid).get();
    if (userSnap.exists) {
      const userData = userSnap.data() ?? {};
      const s = clamp(userData.shopName, FIELD_LIMITS.SHOP_NAME_MAX);
      if (s) shopName = s;
    }
  } catch {
    // Fallback to 'Retail Store'
  }

  const consensusRef = db.collection('custom_barcode_consensus').doc(barcode);
  const consensusSnap = await consensusRef.get();
  const consensusData = consensusSnap.exists
    ? ((consensusSnap.data() ?? {}) as Record<string, unknown>)
    : {};

  const existingContributorsRaw =
    consensusData.contributors && typeof consensusData.contributors === 'object'
      ? (consensusData.contributors as Record<string, Record<string, unknown>>)
      : {};

  const contributorsMap: Record<string, CatalogApprovalContributor> = {};
  for (const [uidKey, val] of Object.entries(existingContributorsRaw)) {
    if (!val || typeof val !== 'object') continue;
    contributorsMap[uidKey] = normalizeConsensusContributor(
      uidKey,
      String(val.shopName ?? 'Retail Store'),
      val,
      Number(val.updatedAtMs ?? 0) || nowMs,
    );
  }

  contributorsMap[user.uid] = normalizeConsensusContributor(
    user.uid,
    shopName,
    {
      name,
      brand: rawBody.brand,
      category: rawBody.category,
      mrp: rawBody.mrp,
      unit: rawBody.unit,
      mfgDate: rawBody.mfgDate,
      expiryDate: rawBody.expiryDate,
    },
    nowMs,
  );

  const contributorsList = Object.values(contributorsMap).sort(
    (a, b) => b.updatedAtMs - a.updatedAtMs,
  );
  const contributorCount = contributorsList.length;
  const lastApprovedAtMs = Number(consensusData.lastApprovedAtMs ?? 0) || 0;

  await consensusRef.set(
    {
      barcode,
      contributors: contributorsMap,
      contributorCount,
      ...(lastApprovedAtMs > 0 ? { lastApprovedAtMs } : {}),
      updatedAtMs: nowMs,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  // Check if there is an existing pending proposal for this consensus barcode
  const baseProposalId = `consensus_${barcode}`;
  const baseSnap = await db.collection('catalog_approval_queue').doc(baseProposalId).get();
  const baseData = baseSnap.exists ? (baseSnap.data() as Record<string, unknown>) : null;
  const hasPendingBase = Boolean(baseData && baseData.status === 'pending');

  // Also check if a newer pending proposal exists (if baseProposalId was already resolved earlier)
  let existingPendingDocId: string | null = hasPendingBase ? baseProposalId : null;
  let existingCreatedAtMs: number = hasPendingBase
    ? Number(baseData?.createdAtMs ?? nowMs) || nowMs
    : nowMs;

  if (!existingPendingDocId && baseSnap.exists) {
    const activePendingSnap = await db
      .collection('catalog_approval_queue')
      .where('barcode', '==', barcode)
      .where('sourceType', '==', 'retailer_consensus')
      .where('status', '==', 'pending')
      .limit(1)
      .get();
    if (!activePendingSnap.empty) {
      existingPendingDocId = activePendingSnap.docs[0].id;
      existingCreatedAtMs = Number(activePendingSnap.docs[0].data()?.createdAtMs ?? nowMs) || nowMs;
    }
  }

  const shouldQueue = shouldEnqueueConsensusProposal({
    distinctRetailerCount: contributorCount,
    latestSubmissionMs: nowMs,
    hasPendingProposal: Boolean(existingPendingDocId),
    lastApprovedAtMs,
  });

  if (!shouldQueue) {
    return { recorded: true, queuedForApproval: false, contributorCount };
  }

  const proposedProduct = computeConsensusProduct(barcode, contributorsList);
  if (!proposedProduct) {
    return { recorded: true, queuedForApproval: false, contributorCount };
  }

  const globalSnap = await db.collection('global_products').doc(barcode).get();
  const currentGlobal = globalSnap.exists
    ? snapshotFromGlobalDoc(barcode, (globalSnap.data() ?? {}) as Record<string, unknown>)
    : null;
  const actionType: CatalogApprovalActionType = currentGlobal ? 'update' : 'create';

  const proposalId = existingPendingDocId
    ? existingPendingDocId
    : baseSnap.exists
      ? `consensus_${barcode}_${nowMs}`
      : baseProposalId;

  await db
    .collection('catalog_approval_queue')
    .doc(proposalId)
    .set({
      id: proposalId,
      sourceType: 'retailer_consensus',
      status: 'pending',
      actionType,
      barcode,
      contributorCount,
      contributorsSummary: contributorsList.slice(0, 50),
      proposedProduct,
      currentGlobal,
      createdAtMs: existingCreatedAtMs,
      updatedAtMs: nowMs,
      updatedAt: FieldValue.serverTimestamp(),
    });

  return {
    recorded: true,
    queuedForApproval: true,
    contributorCount,
    proposalId,
  };
}

// ---------------------------------------------------------------------------
// 2. Manufacturer Catalog Proposals -> Super Admin Approval Gate
// ---------------------------------------------------------------------------

export interface ManufacturerProposalInput {
  manufacturerUid: string;
  manufacturerEmail: string;
  submittedByCompany: string;
  matchedKeyword: string;
  barcode: string;
  proposedProduct: ProposedGlobalProduct;
  imageAction: CatalogApprovalImageAction;
  currentGlobal: Partial<ProposedGlobalProduct> | null;
}

export async function submitManufacturerCatalogProposal(
  input: ManufacturerProposalInput,
): Promise<{ proposalId: string; actionType: CatalogApprovalActionType }> {
  const db = getDb();
  const nowMs = Date.now();
  const actionType: CatalogApprovalActionType = input.currentGlobal ? 'update' : 'create';

  const baseId = `mfr_${input.manufacturerUid}_${input.barcode}`.slice(0, 120);
  const baseRef = db.collection('catalog_approval_queue').doc(baseId);
  const baseSnap = await baseRef.get();
  const baseData = baseSnap.exists ? (baseSnap.data() as Record<string, unknown>) : null;

  let proposalId = baseId;
  let createdAtMs = nowMs;

  if (baseData && baseData.status === 'pending') {
    proposalId = baseId;
    createdAtMs = Number(baseData.createdAtMs ?? nowMs) || nowMs;
  } else if (baseSnap.exists) {
    // Previous base doc was already approved/rejected; check for any active pending doc or create new
    const activeSnap = await db
      .collection('catalog_approval_queue')
      .where('barcode', '==', input.barcode)
      .where('submittedByUid', '==', input.manufacturerUid)
      .where('status', '==', 'pending')
      .limit(1)
      .get();
    if (!activeSnap.empty) {
      proposalId = activeSnap.docs[0].id;
      createdAtMs = Number(activeSnap.docs[0].data()?.createdAtMs ?? nowMs) || nowMs;
    } else {
      proposalId = `mfr_${input.manufacturerUid}_${input.barcode}_${nowMs}`.slice(0, 128);
    }
  }

  await db
    .collection('catalog_approval_queue')
    .doc(proposalId)
    .set({
      id: proposalId,
      sourceType: 'manufacturer',
      status: 'pending',
      actionType,
      barcode: input.barcode,
      submittedByUid: input.manufacturerUid,
      submittedByEmail: clamp(input.manufacturerEmail, 254),
      submittedByCompany: clamp(input.submittedByCompany, FIELD_LIMITS.COMPANY_MAX),
      matchedKeyword: clamp(input.matchedKeyword, FIELD_LIMITS.KEYWORD_MAX),
      imageAction: input.imageAction,
      proposedProduct: stripUndefined(input.proposedProduct as unknown as Record<string, unknown>),
      currentGlobal: input.currentGlobal
        ? stripUndefined(input.currentGlobal as unknown as Record<string, unknown>)
        : null,
      createdAtMs,
      updatedAtMs: nowMs,
      updatedAt: FieldValue.serverTimestamp(),
    });

  return { proposalId, actionType };
}

export async function submitManufacturerBulkProposals(
  entries: ManufacturerProposalInput[],
): Promise<{ submittedCount: number }> {
  if (entries.length === 0) return { submittedCount: 0 };
  const db = getDb();
  const nowMs = Date.now();

  // Fetch existing pending proposals for this manufacturer in one query to coalesce duplicates cleanly
  const uid = entries[0].manufacturerUid;
  const existingPendingByBarcode = new Map<string, { id: string; createdAtMs: number }>();
  try {
    const snap = await db
      .collection('catalog_approval_queue')
      .where('submittedByUid', '==', uid)
      .limit(500)
      .get();
    for (const docSnap of snap.docs) {
      const d = docSnap.data() as Record<string, unknown>;
      if (d.status === 'pending' && d.barcode) {
        existingPendingByBarcode.set(String(d.barcode), {
          id: docSnap.id,
          createdAtMs: Number(d.createdAtMs ?? nowMs) || nowMs,
        });
      }
    }
  } catch {
    // Proceed with fresh timestamped IDs if lookup fails
  }

  let submittedCount = 0;
  for (let i = 0; i < entries.length; i += 350) {
    const chunk = entries.slice(i, i + 350);
    const batch = db.batch();
    for (const entry of chunk) {
      const existingPending = existingPendingByBarcode.get(entry.barcode);
      const proposalId = existingPending
        ? existingPending.id
        : `mfr_${entry.manufacturerUid}_${entry.barcode}_${nowMs}`.slice(0, 128);
      const createdAtMs = existingPending ? existingPending.createdAtMs : nowMs;
      const actionType: CatalogApprovalActionType = entry.currentGlobal ? 'update' : 'create';

      batch.set(db.collection('catalog_approval_queue').doc(proposalId), {
        id: proposalId,
        sourceType: 'manufacturer',
        status: 'pending',
        actionType,
        barcode: entry.barcode,
        submittedByUid: entry.manufacturerUid,
        submittedByEmail: clamp(entry.manufacturerEmail, 254),
        submittedByCompany: clamp(entry.submittedByCompany, FIELD_LIMITS.COMPANY_MAX),
        matchedKeyword: clamp(entry.matchedKeyword, FIELD_LIMITS.KEYWORD_MAX),
        imageAction: entry.imageAction,
        proposedProduct: stripUndefined(entry.proposedProduct as unknown as Record<string, unknown>),
        currentGlobal: entry.currentGlobal
          ? stripUndefined(entry.currentGlobal as unknown as Record<string, unknown>)
          : null,
        createdAtMs,
        updatedAtMs: nowMs,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    await batch.commit();
    submittedCount += chunk.length;
  }

  return { submittedCount };
}

export async function listManufacturerOwnProposals(manufacturerUid: string): Promise<{
  items: CatalogApprovalProposal[];
  counts: { pending: number; approved: number; rejected: number };
}> {
  const db = getDb();
  const snap = await db
    .collection('catalog_approval_queue')
    .where('submittedByUid', '==', manufacturerUid)
    .limit(200)
    .get();

  const all = snap.docs
    .map((docSnap) => mapProposalDoc(docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>))
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);

  const counts = { pending: 0, approved: 0, rejected: 0 };
  for (const item of all) {
    if (item.status === 'pending') counts.pending += 1;
    else if (item.status === 'approved') counts.approved += 1;
    else if (item.status === 'rejected') counts.rejected += 1;
  }

  return {
    items: all.slice(0, 100),
    counts,
  };
}

// ---------------------------------------------------------------------------
// 3. Super Admin Review, Approve, Reject & Bulk-Approve APIs
// ---------------------------------------------------------------------------

export async function listAdminCatalogApprovals(filters: {
  status?: string;
  source?: string;
}): Promise<{
  items: CatalogApprovalProposal[];
  counts: CatalogApprovalCounts;
}> {
  const db = getDb();
  const snap = await db.collection('catalog_approval_queue').limit(500).get();
  const all = snap.docs
    .map((docSnap) => mapProposalDoc(docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>))
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);

  const counts: CatalogApprovalCounts = {
    pending: 0,
    approved: 0,
    rejected: 0,
    retailerConsensusPending: 0,
    manufacturerPending: 0,
  };

  for (const item of all) {
    if (item.status === 'pending') {
      counts.pending += 1;
      if (item.sourceType === 'retailer_consensus') counts.retailerConsensusPending += 1;
      else counts.manufacturerPending += 1;
    } else if (item.status === 'approved') {
      counts.approved += 1;
    } else if (item.status === 'rejected') {
      counts.rejected += 1;
    }
  }

  const statusFilter = String(filters.status ?? 'pending').toLowerCase();
  const sourceFilter = String(filters.source ?? 'all').toLowerCase();

  const filtered = all.filter((item) => {
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;
    if (sourceFilter !== 'all' && item.sourceType !== sourceFilter) return false;
    return true;
  });

  return { items: filtered, counts };
}

function buildFinalGlobalPayloadFromProposal(
  proposal: CatalogApprovalProposal,
  overrides?: Record<string, unknown>,
): {
  barcode: string;
  mergedProposed: ProposedGlobalProduct;
  firestorePayload: Record<string, unknown>;
} {
  const base = proposal.proposedProduct;
  const barcode = sanitizeBarcode(base.barcode || proposal.barcode);
  if (!barcode || barcode.length > FIELD_LIMITS.BARCODE_MAX || !FIELD_LIMITS.BARCODE_REGEX.test(barcode)) {
    throw new CatalogApprovalError(400, `Invalid barcode "${barcode}" in proposal.`);
  }

  const ov = overrides && typeof overrides === 'object' ? overrides : {};
  const pickText = (key: keyof ProposedGlobalProduct, max: number, fallback = ''): string => {
    if (key in ov && ov[key] !== undefined) return clamp(ov[key], max);
    return clamp(base[key] ?? fallback, max);
  };

  const name = pickText('name', FIELD_LIMITS.NAME_MAX);
  if (!name) {
    throw new CatalogApprovalError(400, 'Product name cannot be empty when approving.');
  }

  const brand = pickText('brand', FIELD_LIMITS.BRAND_MAX);
  const companyName = pickText('companyName', FIELD_LIMITS.COMPANY_MAX);
  const category = pickText('category', FIELD_LIMITS.CATEGORY_MAX);
  const subCategory = pickText('subCategory', FIELD_LIMITS.SUBCATEGORY_MAX);
  const unit = pickText('unit', FIELD_LIMITS.UNIT_MAX, 'pcs') || 'pcs';
  const mfgDate = pickText('mfgDate', FIELD_LIMITS.DATE_MAX);
  const expiryDate = pickText('expiryDate', FIELD_LIMITS.DATE_MAX);
  const variantLabel = pickText('variantLabel', FIELD_LIMITS.VARIANT_LABEL_MAX);
  const shelfLife = pickText('shelfLife', FIELD_LIMITS.SHELF_LIFE_MAX);
  const description = pickText('description', FIELD_LIMITS.DESCRIPTION_MAX);

  const mrp = round2(
    Math.max(0, Number('mrp' in ov && ov.mrp !== undefined ? ov.mrp : base.mrp) || 0),
  );
  const basePrice = round2(
    Math.max(
      0,
      Number('basePrice' in ov && ov.basePrice !== undefined ? ov.basePrice : base.basePrice) || 0,
    ),
  );

  const mergedProposed: ProposedGlobalProduct = stripUndefined({
    ...base,
    barcode,
    name,
    brand,
    companyName: companyName || undefined,
    category,
    subCategory: subCategory || undefined,
    mrp,
    basePrice,
    mfgDate,
    expiryDate,
    unit,
    variantLabel: variantLabel || undefined,
    shelfLife: shelfLife || undefined,
    description: description || undefined,
  });

  const firestorePayload: Record<string, unknown> = {
    barcode,
    name,
    brand,
    ...(companyName ? { companyName } : {}),
    category,
    ...(subCategory ? { subCategory } : {}),
    mrp,
    basePrice,
    mfgDate,
    expiryDate,
    unit,
    ...(variantLabel ? { variantLabel } : {}),
    ...(base.variantGroupId
      ? { variantGroupId: clamp(base.variantGroupId, FIELD_LIMITS.VARIANT_GROUP_MAX) }
      : {}),
    ...(shelfLife ? { shelfLife } : {}),
    ...(description ? { description } : {}),
    source: base.source === 'excel' || base.source === 'blinkit_datablue' ? base.source : 'manual',
    lastUpdatedByRole: 'super_admin',
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (Array.isArray(base.highlights) && base.highlights.length > 0) {
    firestorePayload.highlights = base.highlights
      .map((h) => clamp(h, FIELD_LIMITS.HIGHLIGHT_MAX))
      .filter(Boolean)
      .slice(0, FIELD_LIMITS.MAX_HIGHLIGHTS);
  }

  if (base.attributes && Object.keys(base.attributes).length > 0) {
    const cleanAttrs = sanitizeProductAttributes(base.attributes);
    if (Object.keys(cleanAttrs).length > 0) {
      firestorePayload.attributes = cleanAttrs;
    }
  }

  // Respect explicit manufacturer image mutations safely; preserve existing images on 'keep'
  if (proposal.imageAction === 'remove') {
    firestorePayload.imageUrl = FieldValue.delete();
    firestorePayload.images = FieldValue.delete();
  } else if (proposal.imageAction === 'replace') {
    const cleanImages = Array.isArray(base.images)
      ? base.images.map((u) => sanitizeHttpsUrl(u)).filter(Boolean).slice(0, FIELD_LIMITS.MAX_IMAGES)
      : [];
    const primaryImg = sanitizeHttpsUrl(base.imageUrl) || cleanImages[0] || '';
    if (primaryImg) {
      firestorePayload.imageUrl = primaryImg;
      firestorePayload.images = cleanImages.length > 0 ? cleanImages : [primaryImg];
    }
  }

  return { barcode, mergedProposed, firestorePayload };
}

export async function approveCatalogProposal(
  proposalId: string,
  adminEmail: string,
  overrides?: Record<string, unknown>,
): Promise<{ proposal: CatalogApprovalProposal; barcode: string }> {
  const cleanId = clamp(proposalId, 128);
  if (!cleanId) throw new CatalogApprovalError(400, 'Proposal ID is required.');

  const db = getDb();
  const proposalRef = db.collection('catalog_approval_queue').doc(cleanId);
  const snap = await proposalRef.get();
  if (!snap.exists) {
    throw new CatalogApprovalError(404, 'Catalog approval proposal not found.');
  }

  const proposal = mapProposalDoc(snap.id, (snap.data() ?? {}) as Record<string, unknown>);
  if (proposal.status === 'approved') {
    throw new CatalogApprovalError(409, 'This proposal has already been approved and synced.');
  }

  const { barcode, mergedProposed, firestorePayload } = buildFinalGlobalPayloadFromProposal(
    proposal,
    overrides,
  );

  const nowMs = Date.now();
  const batch = db.batch();

  // Merge: true preserves any existing rich Blinkit fields (images, attributes, inlineVariants) unless overwritten
  batch.set(db.collection('global_products').doc(barcode), firestorePayload, { merge: true });
  batch.update(proposalRef, {
    status: 'approved',
    proposedProduct: stripUndefined(mergedProposed as unknown as Record<string, unknown>),
    reviewedByEmail: clamp(adminEmail, 254),
    reviewedAtMs: nowMs,
    updatedAtMs: nowMs,
    updatedAt: FieldValue.serverTimestamp(),
  });

  if (proposal.sourceType === 'retailer_consensus') {
    batch.set(
      db.collection('custom_barcode_consensus').doc(barcode),
      {
        lastApprovedAtMs: nowMs,
        updatedAtMs: nowMs,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  await batch.commit();
  await bumpCatalogMetaAsAdmin(db, `admin_approve:${barcode}`, adminEmail);
  await invalidateAllProductCaches(barcode);

  return {
    barcode,
    proposal: {
      ...proposal,
      status: 'approved',
      proposedProduct: mergedProposed,
      reviewedByEmail: clamp(adminEmail, 254),
      reviewedAtMs: nowMs,
      updatedAtMs: nowMs,
    },
  };
}

export async function rejectCatalogProposal(
  proposalId: string,
  adminEmail: string,
  reason?: string,
): Promise<{ proposal: CatalogApprovalProposal }> {
  const cleanId = clamp(proposalId, 128);
  if (!cleanId) throw new CatalogApprovalError(400, 'Proposal ID is required.');

  const db = getDb();
  const proposalRef = db.collection('catalog_approval_queue').doc(cleanId);
  const snap = await proposalRef.get();
  if (!snap.exists) {
    throw new CatalogApprovalError(404, 'Catalog approval proposal not found.');
  }

  const proposal = mapProposalDoc(snap.id, (snap.data() ?? {}) as Record<string, unknown>);
  if (proposal.status === 'approved') {
    throw new CatalogApprovalError(409, 'Approved proposals cannot be rejected.');
  }

  const nowMs = Date.now();
  const cleanReason = clamp(reason, 300);

  await proposalRef.update({
    status: 'rejected',
    rejectionReason: cleanReason,
    reviewedByEmail: clamp(adminEmail, 254),
    reviewedAtMs: nowMs,
    updatedAtMs: nowMs,
    updatedAt: FieldValue.serverTimestamp(),
  });

  return {
    proposal: {
      ...proposal,
      status: 'rejected',
      rejectionReason: cleanReason,
      reviewedByEmail: clamp(adminEmail, 254),
      reviewedAtMs: nowMs,
      updatedAtMs: nowMs,
    },
  };
}

export async function bulkApproveCatalogProposals(
  rawIds: unknown,
  adminEmail: string,
): Promise<{ approvedCount: number; skippedCount: number; approvedIds: string[] }> {
  const ids = Array.isArray(rawIds)
    ? Array.from(new Set(rawIds.map((id) => clamp(id, 128)).filter(Boolean))).slice(0, 100)
    : [];

  if (ids.length === 0) {
    throw new CatalogApprovalError(400, 'Select at least one pending proposal to approve.');
  }

  const db = getDb();
  const refs = ids.map((id) => db.collection('catalog_approval_queue').doc(id));
  const snaps = await db.getAll(...refs);

  const nowMs = Date.now();
  const cleanAdminEmail = clamp(adminEmail, 254);

  const pendingItems: Array<{
    proposal: CatalogApprovalProposal;
    barcode: string;
    mergedProposed: ProposedGlobalProduct;
    firestorePayload: Record<string, unknown>;
  }> = [];

  let skippedCount = 0;

  for (const snap of snaps) {
    if (!snap.exists) {
      skippedCount += 1;
      continue;
    }
    const proposal = mapProposalDoc(snap.id, (snap.data() ?? {}) as Record<string, unknown>);
    if (proposal.status !== 'pending') {
      skippedCount += 1;
      continue;
    }
    try {
      const built = buildFinalGlobalPayloadFromProposal(proposal);
      pendingItems.push({ proposal, ...built });
    } catch {
      skippedCount += 1;
    }
  }

  const approvedIds: string[] = [];
  // Up to 3 writes per proposal -> chunk size 100 keeps batch <= 300 writes (well below 500 limit)
  for (let i = 0; i < pendingItems.length; i += 100) {
    const chunk = pendingItems.slice(i, i + 100);
    const batch = db.batch();
    for (const entry of chunk) {
      batch.set(db.collection('global_products').doc(entry.barcode), entry.firestorePayload, {
        merge: true,
      });
      batch.update(db.collection('catalog_approval_queue').doc(entry.proposal.id), {
        status: 'approved',
        reviewedByEmail: cleanAdminEmail,
        reviewedAtMs: nowMs,
        updatedAtMs: nowMs,
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (entry.proposal.sourceType === 'retailer_consensus') {
        batch.set(
          db.collection('custom_barcode_consensus').doc(entry.barcode),
          {
            lastApprovedAtMs: nowMs,
            updatedAtMs: nowMs,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
      approvedIds.push(entry.proposal.id);
    }
    await batch.commit();
  }

  if (approvedIds.length > 0) {
    await bumpCatalogMetaAsAdmin(db, `admin_bulk_approve:${approvedIds.length}`, cleanAdminEmail);
    await invalidateAllProductCaches();
  }

  return {
    approvedCount: approvedIds.length,
    skippedCount,
    approvedIds,
  };
}
