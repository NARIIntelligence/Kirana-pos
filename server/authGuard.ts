import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

export interface AuthenticatedAdmin {
  uid: string;
  email: string;
}

export interface AdminRequest extends Request {
  adminUser?: AuthenticatedAdmin;
}

export interface AuthenticatedManufacturer {
  uid: string;
  email: string;
  assignedCompanyName: string;
  assignedBrands: string[];
  approvedKeywords: string[];
  excludedKeywords: string[];
  manufacturerStatus: 'active';
}

export interface ManufacturerRequest extends Request {
  manufacturerUser?: AuthenticatedManufacturer;
}

let cachedConfig: FirebaseAppletConfig | null = null;

export function getFirebaseAppletConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
  if (!parsed.projectId || !parsed.firestoreDatabaseId) {
    throw new Error('firebase-applet-config.json is missing projectId or firestoreDatabaseId.');
  }
  cachedConfig = {
    projectId: parsed.projectId,
    firestoreDatabaseId: parsed.firestoreDatabaseId,
  };
  return cachedConfig;
}

export function getAdminApp() {
  const { projectId } = getFirebaseAppletConfig();
  return getApps().length > 0 ? getApp() : initializeApp({ projectId });
}

interface FirestoreRestArrayValue {
  values?: Array<{ stringValue?: string }>;
}

interface FirestoreRestDoc {
  fields?: {
    role?: { stringValue?: string };
    email?: { stringValue?: string };
    manufacturerStatus?: { stringValue?: string };
    assignedCompanyName?: { stringValue?: string };
    assignedBrands?: { arrayValue?: FirestoreRestArrayValue };
    approvedKeywords?: { arrayValue?: FirestoreRestArrayValue };
    excludedKeywords?: { arrayValue?: FirestoreRestArrayValue };
  };
}

async function fetchCallerUserDoc(
  idToken: string,
  uid: string,
): Promise<FirestoreRestDoc | null> {
  const { projectId, firestoreDatabaseId } = getFirebaseAppletConfig();
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId,
  )}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents/users/${encodeURIComponent(
    uid,
  )}`;

  const userRes = await fetch(docUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(8000),
  });

  if (!userRes.ok) return null;
  return (await userRes.json()) as FirestoreRestDoc;
}

/**
 * Verifies the Firebase ID token cryptographically via firebase-admin/auth (zero IAM required)
 * and checks `users/{uid}.role == 'super_admin'` against Firestore REST API using the caller's own token
 * under `firestore.rules`.
 */
export async function requireSuperAdmin(
  req: AdminRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing or invalid Authorization Bearer token.' });
      return;
    }

    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      res.status(401).json({ error: 'Authentication token is empty.' });
      return;
    }

    const decoded = await getAuth(getAdminApp()).verifyIdToken(idToken);
    const docJson = await fetchCallerUserDoc(idToken, decoded.uid);
    if (!docJson) {
      res.status(403).json({ error: 'Super Admin profile could not be verified.' });
      return;
    }

    const role = docJson.fields?.role?.stringValue;
    if (role !== 'super_admin') {
      res.status(403).json({ error: 'Forbidden: Super Admin access is required.' });
      return;
    }

    req.adminUser = {
      uid: decoded.uid,
      email: decoded.email || docJson.fields?.email?.stringValue || '',
    };
    next();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Authentication failed.';
    res.status(401).json({ error: `Unauthorized: ${message}` });
  }
}

/**
 * Verifies the Firebase ID token and confirms the caller is an ACTIVE manufacturer account,
 * loading assignedCompanyName and assignedBrands strictly from Firestore (never from request body).
 */
export async function requireActiveManufacturer(
  req: ManufacturerRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing or invalid Authorization Bearer token.' });
      return;
    }

    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      res.status(401).json({ error: 'Authentication token is empty.' });
      return;
    }

    const decoded = await getAuth(getAdminApp()).verifyIdToken(idToken);
    const docJson = await fetchCallerUserDoc(idToken, decoded.uid);
    if (!docJson) {
      res.status(403).json({ error: 'Manufacturer profile could not be verified.' });
      return;
    }

    const role = docJson.fields?.role?.stringValue;
    const status = docJson.fields?.manufacturerStatus?.stringValue;
    if (role !== 'manufacturer') {
      res.status(403).json({ error: 'Forbidden: Manufacturer portal access is required.' });
      return;
    }
    if (status !== 'active') {
      res.status(403).json({
        error:
          status === 'suspended'
            ? 'Your manufacturer account is currently suspended. Contact QuickBill Admin.'
            : 'Your manufacturer account is pending Super Admin approval and brand assignment.',
      });
      return;
    }

    const assignedCompanyName = String(docJson.fields?.assignedCompanyName?.stringValue ?? '').trim();
    const rawBrands = docJson.fields?.assignedBrands?.arrayValue?.values ?? [];
    const assignedBrands = rawBrands
      .map((v) => String(v.stringValue ?? '').trim())
      .filter(Boolean);
    const rawApproved = docJson.fields?.approvedKeywords?.arrayValue?.values ?? [];
    const approvedKeywords = rawApproved
      .map((v) => String(v.stringValue ?? '').trim())
      .filter((s) => s.length >= 2);
    const rawExcluded = docJson.fields?.excludedKeywords?.arrayValue?.values ?? [];
    const excludedKeywords = rawExcluded
      .map((v) => String(v.stringValue ?? '').trim())
      .filter((s) => s.length >= 2);

    if (!assignedCompanyName && assignedBrands.length === 0 && approvedKeywords.length === 0) {
      res.status(403).json({
        error: 'No company, brands, or approved keywords are assigned to your account yet. Contact QuickBill Admin.',
      });
      return;
    }

    req.manufacturerUser = {
      uid: decoded.uid,
      email: decoded.email || docJson.fields?.email?.stringValue || '',
      assignedCompanyName,
      assignedBrands,
      approvedKeywords,
      excludedKeywords,
      manufacturerStatus: 'active',
    };
    next();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Authentication failed.';
    res.status(401).json({ error: `Unauthorized: ${message}` });
  }
}

/**
 * Cryptographically verifies the Authorization Bearer Firebase ID token and returns the decoded claims.
 * Throws an error with HTTP status on missing/invalid tokens.
 */
export async function verifyBearerIdToken(req: Request) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Missing or invalid Authorization Bearer token.');
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    throw new Error('Authentication token is empty.');
  }
  return getAuth(getAdminApp()).verifyIdToken(idToken);
}

export interface SignedInRequest extends Request {
  signedInUser?: {
    uid: string;
    email: string;
  };
}

/**
 * Lightweight Firebase ID token verification for shared authenticated routes
 * (e.g., /api/geo/*, /api/catalog/global-bundle, /api/catalog/custom-contribution).
 * Zero Firestore reads or IAM roles required.
 */
export async function requireSignedIn(
  req: SignedInRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const decoded = await verifyBearerIdToken(req);
    req.signedInUser = {
      uid: decoded.uid,
      email: decoded.email || '',
    };
    next();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Authentication failed.';
    res.status(401).json({ error: `Unauthorized: ${message}` });
  }
}


