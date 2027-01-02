import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { AdminRequest, ManufacturerRequest, SignedInRequest } from './server/authGuard.ts';

const PORT = Number(process.env.PORT) || 8080;
const HOST = '0.0.0.0';

type AuthGuardModule = typeof import('./server/authGuard.ts');
type BlinkitServiceModule = typeof import('./server/blinkitService.ts');
type ManufacturerServiceModule = typeof import('./server/manufacturerService.ts');
type ManufacturerAiServiceModule = typeof import('./server/manufacturerAiService.ts');
type ManufacturerMemoryServiceModule = typeof import('./server/manufacturerMemoryService.ts');
type PincodeServiceModule = typeof import('./server/pincodeService.ts');
type MediaProxyServiceModule = typeof import('./server/mediaProxyService.ts');
type ProfileProvisionServiceModule = typeof import('./server/profileProvisionService.ts');
type PublicCatalogServiceModule = typeof import('./server/publicCatalogService.ts');
type PublicAiServiceModule = typeof import('./server/publicAiService.ts');
type CatalogBundleServiceModule = typeof import('./server/catalogBundleService.ts');
type CatalogApprovalServiceModule = typeof import('./server/catalogApprovalService.ts');

let authGuardPromise: Promise<AuthGuardModule> | null = null;
const getAuthGuard = () => (authGuardPromise ??= import('./server/authGuard.ts'));

let blinkitPromise: Promise<BlinkitServiceModule> | null = null;
const getBlinkitService = () => (blinkitPromise ??= import('./server/blinkitService.ts'));

let mfgServicePromise: Promise<ManufacturerServiceModule> | null = null;
const getMfgService = () => (mfgServicePromise ??= import('./server/manufacturerService.ts'));

let mfgAiPromise: Promise<ManufacturerAiServiceModule> | null = null;
const getMfgAiService = () => (mfgAiPromise ??= import('./server/manufacturerAiService.ts'));

let mfgMemoryPromise: Promise<ManufacturerMemoryServiceModule> | null = null;
const getMfgMemoryService = () =>
  (mfgMemoryPromise ??= import('./server/manufacturerMemoryService.ts'));

let pincodePromise: Promise<PincodeServiceModule> | null = null;
const getPincodeService = () => (pincodePromise ??= import('./server/pincodeService.ts'));

let mediaProxyPromise: Promise<MediaProxyServiceModule> | null = null;
const getMediaProxyService = () => (mediaProxyPromise ??= import('./server/mediaProxyService.ts'));

let profileProvisionPromise: Promise<ProfileProvisionServiceModule> | null = null;
const getProfileProvisionService = () =>
  (profileProvisionPromise ??= import('./server/profileProvisionService.ts'));

let publicCatalogPromise: Promise<PublicCatalogServiceModule> | null = null;
const getPublicCatalogService = () =>
  (publicCatalogPromise ??= import('./server/publicCatalogService.ts'));

let publicAiPromise: Promise<PublicAiServiceModule> | null = null;
const getPublicAiService = () => (publicAiPromise ??= import('./server/publicAiService.ts'));

let catalogBundlePromise: Promise<CatalogBundleServiceModule> | null = null;
const getCatalogBundleService = () =>
  (catalogBundlePromise ??= import('./server/catalogBundleService.ts'));

let catalogApprovalPromise: Promise<CatalogApprovalServiceModule> | null = null;
const getCatalogApprovalService = () =>
  (catalogApprovalPromise ??= import('./server/catalogApprovalService.ts'));

const requireSuperAdminLazy = (req: Request, res: Response, next: NextFunction) => {
  void getAuthGuard()
    .then((m) => m.requireSuperAdmin(req as AdminRequest, res, next))
    .catch(next);
};

const requireActiveManufacturerLazy = (req: Request, res: Response, next: NextFunction) => {
  void getAuthGuard()
    .then((m) => m.requireActiveManufacturer(req as ManufacturerRequest, res, next))
    .catch(next);
};

const requireSignedInLazy = (req: Request, res: Response, next: NextFunction) => {
  void getAuthGuard()
    .then((m) => m.requireSignedIn(req as SignedInRequest, res, next))
    .catch(next);
};

function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '2mb' }));

  // Lightweight Cloud Run readiness / liveness endpoints (zero heavy imports)
  app.get(['/health', '/healthz'], (_req: Request, res: Response) => {
    const rawKey = (process.env.DATABLUE_API_KEY || '').trim();
    const datablueConfigured = Boolean(rawKey && rawKey !== 'your_datablue_api_key_here');
    res.status(200).json({ ok: true, status: 'ok', port: PORT, datablueConfigured });
  });

  // Verified server-side user profile provisioning fallback (never overwrites existing profiles)
  app.post('/api/auth/ensure-profile', async (req: Request, res: Response) => {
    let decoded;
    try {
      const { verifyBearerIdToken } = await getAuthGuard();
      decoded = await verifyBearerIdToken(req);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Authentication failed.';
      res.status(401).json({ error: `Unauthorized: ${message}` });
      return;
    }

    try {
      const { ensureUserProfileServer } = await getProfileProvisionService();
      const result = await ensureUserProfileServer(decoded, req.body ?? {});
      res.status(200).json(result);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to provision user profile on server.';
      res.status(500).json({ error: message });
    }
  });

  // One-time post-signup safeguard for new retailers (e.g., Google Sign-In) to link a reseller code
  // strictly while referredByCode is empty and approved paid subscription count is 0.
  app.post('/api/auth/link-referral', async (req: Request, res: Response) => {
    let decoded;
    try {
      const { verifyBearerIdToken } = await getAuthGuard();
      decoded = await verifyBearerIdToken(req);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Authentication failed.';
      res.status(401).json({ error: `Unauthorized: ${message}` });
      return;
    }

    try {
      const { linkRetailerReferralServer, ProfileProvisionHttpError } =
        await getProfileProvisionService();
      try {
        const result = await linkRetailerReferralServer(decoded, req.body ?? {});
        res.status(200).json(result);
      } catch (err) {
        if (err instanceof ProfileProvisionHttpError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        const message = err instanceof Error ? err.message : 'Unable to link referral code.';
        res.status(500).json({ error: message });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to load referral service.';
      res.status(500).json({ error: message });
    }
  });

  // Versioned cached global catalog bundle for retailers (zero Firestore reads per cache hit)
  app.get('/api/catalog/global-bundle', requireSignedInLazy, async (req: Request, res: Response) => {
    try {
      const { CatalogBundleError, getGlobalCatalogBundle } = await getCatalogBundleService();
      try {
        const requestedVersion = typeof req.query.v === 'string' ? req.query.v : undefined;
        const bundle = await getGlobalCatalogBundle(requestedVersion);
        const ifNoneMatch = typeof req.headers['if-none-match'] === 'string'
          ? req.headers['if-none-match'].trim()
          : '';

        res.setHeader('ETag', bundle.etag);
        res.setHeader('Cache-Control', 'private, max-age=300');

        if (ifNoneMatch && (ifNoneMatch === bundle.etag || ifNoneMatch === `W/${bundle.etag}`)) {
          res.status(304).end();
          return;
        }

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.status(200).send(bundle.jsonPayload);
      } catch (error) {
        if (error instanceof CatalogBundleError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Failed to load catalog bundle.';
        res.status(500).json({ error: message });
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Catalog bundle service failed to initialize.';
      res.status(503).json({ error: message });
    }
  });

  // Retailer custom SKU contribution for >= 2 distinct retailer consensus -> Super Admin Approval Queue
  app.post(
    '/api/catalog/custom-contribution',
    requireSignedInLazy,
    async (req: SignedInRequest, res: Response) => {
      try {
        if (!req.signedInUser?.uid) {
          res.status(401).json({ error: 'Unauthorized session.' });
          return;
        }
        const { CatalogApprovalError, recordRetailerCustomContribution } =
          await getCatalogApprovalService();
        try {
          const result = await recordRetailerCustomContribution(req.signedInUser, req.body ?? {});
          res.json(result);
        } catch (error) {
          if (error instanceof CatalogApprovalError) {
            res.status(error.status).json({ error: error.message });
            return;
          }
          const message =
            error instanceof Error ? error.message : 'Failed to record custom barcode contribution.';
          res.status(500).json({ error: message });
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Catalog approval service failed to initialize.';
        res.status(503).json({ error: message });
      }
    },
  );

  // Super Admin Catalog Approval Queue APIs
  app.get(
    '/api/admin/catalog-approvals',
    requireSuperAdminLazy,
    async (req: AdminRequest, res: Response) => {
      try {
        const { CatalogApprovalError, listAdminCatalogApprovals } =
          await getCatalogApprovalService();
        try {
          const data = await listAdminCatalogApprovals({
            status: typeof req.query.status === 'string' ? req.query.status : 'pending',
            source: typeof req.query.source === 'string' ? req.query.source : 'all',
          });
          res.json(data);
        } catch (error) {
          if (error instanceof CatalogApprovalError) {
            res.status(error.status).json({ error: error.message });
            return;
          }
          const message =
            error instanceof Error ? error.message : 'Failed to load catalog approvals.';
          res.status(500).json({ error: message });
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Catalog approval service failed to initialize.';
        res.status(503).json({ error: message });
      }
    },
  );

  app.post(
    '/api/admin/catalog-approvals/bulk-approve',
    requireSuperAdminLazy,
    async (req: AdminRequest, res: Response) => {
      try {
        const { CatalogApprovalError, bulkApproveCatalogProposals } =
          await getCatalogApprovalService();
        try {
          const data = await bulkApproveCatalogProposals(
            req.body?.ids,
            req.adminUser?.email || 'super_admin',
          );
          res.json(data);
        } catch (error) {
          if (error instanceof CatalogApprovalError) {
            res.status(error.status).json({ error: error.message });
            return;
          }
          const message = error instanceof Error ? error.message : 'Bulk approval failed.';
          res.status(500).json({ error: message });
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Catalog approval service failed to initialize.';
        res.status(503).json({ error: message });
      }
    },
  );

  app.post(
    '/api/admin/catalog-approvals/:id/approve',
    requireSuperAdminLazy,
    async (req: AdminRequest, res: Response) => {
      try {
        const { CatalogApprovalError, approveCatalogProposal } =
          await getCatalogApprovalService();
        try {
          const data = await approveCatalogProposal(
            String(req.params.id ?? ''),
            req.adminUser?.email || 'super_admin',
            req.body?.overrides && typeof req.body.overrides === 'object'
              ? (req.body.overrides as Record<string, unknown>)
              : undefined,
          );
          res.json(data);
        } catch (error) {
          if (error instanceof CatalogApprovalError) {
            res.status(error.status).json({ error: error.message });
            return;
          }
          const message = error instanceof Error ? error.message : 'Failed to approve proposal.';
          res.status(500).json({ error: message });
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Catalog approval service failed to initialize.';
        res.status(503).json({ error: message });
      }
    },
  );

  app.post(
    '/api/admin/catalog-approvals/:id/reject',
    requireSuperAdminLazy,
    async (req: AdminRequest, res: Response) => {
      try {
        const { CatalogApprovalError, rejectCatalogProposal } =
          await getCatalogApprovalService();
        try {
          const data = await rejectCatalogProposal(
            String(req.params.id ?? ''),
            req.adminUser?.email || 'super_admin',
            typeof req.body?.reason === 'string' ? req.body.reason : '',
          );
          res.json(data);
        } catch (error) {
          if (error instanceof CatalogApprovalError) {
            res.status(error.status).json({ error: error.message });
            return;
          }
          const message = error instanceof Error ? error.message : 'Failed to reject proposal.';
          res.status(500).json({ error: message });
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Catalog approval service failed to initialize.';
        res.status(503).json({ error: message });
      }
    },
  );

  app.post('/api/admin/blinkit/search', requireSuperAdminLazy, async (req: Request, res: Response) => {
    try {
      const { BlinkitServiceError, searchBlinkitProducts } = await getBlinkitService();
      try {
        const data = await searchBlinkitProducts(req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof BlinkitServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Blinkit search failed.';
        res.status(500).json({ error: message });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Blinkit service failed to initialize.';
      res.status(503).json({ error: message });
    }
  });

  app.post('/api/admin/blinkit/enrich', requireSuperAdminLazy, async (req: Request, res: Response) => {
    try {
      const { BlinkitServiceError, enrichBlinkitItems } = await getBlinkitService();
      try {
        const data = await enrichBlinkitItems(req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof BlinkitServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Blinkit enrichment failed.';
        res.status(500).json({ error: message });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Blinkit service failed to initialize.';
      res.status(503).json({ error: message });
    }
  });

  app.post(
    '/api/admin/blinkit/ocr-barcode',
    requireSuperAdminLazy,
    async (req: Request, res: Response) => {
      try {
        const { BlinkitServiceError, runOnDemandBarcodeOcr } = await getBlinkitService();
        try {
          const data = await runOnDemandBarcodeOcr(req.body ?? {});
          res.json(data);
        } catch (error) {
          if (error instanceof BlinkitServiceError) {
            res.status(error.status).json({ error: error.message });
            return;
          }
          const message = error instanceof Error ? error.message : 'Barcode OCR extraction failed.';
          res.status(500).json({ error: message });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Blinkit service failed to initialize.';
        res.status(503).json({ error: message });
      }
    },
  );

  app.get(
    '/api/manufacturer/catalog',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const { ManufacturerServiceError, listManufacturerCatalog } = await getMfgService();
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
        const data = await listManufacturerCatalog(req.manufacturerUser, forceRefresh);
        res.json(data);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Failed to load catalog.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/catalog/save',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const { ManufacturerServiceError, saveManufacturerCatalogItem } = await getMfgService();
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const data = await saveManufacturerCatalogItem(req.manufacturerUser, req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Failed to save product.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/catalog/bulk',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const { ManufacturerServiceError, bulkSaveManufacturerCatalog } = await getMfgService();
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const data = await bulkSaveManufacturerCatalog(req.manufacturerUser, req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Bulk catalog save failed.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.get(
    '/api/manufacturer/catalog/pending',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const { CatalogApprovalError, listManufacturerOwnProposals } =
          await getCatalogApprovalService();
        try {
          const data = await listManufacturerOwnProposals(req.manufacturerUser.uid);
          res.json(data);
        } catch (error) {
          if (error instanceof CatalogApprovalError) {
            res.status(error.status).json({ error: error.message });
            return;
          }
          const message =
            error instanceof Error ? error.message : 'Failed to load submitted catalog approvals.';
          res.status(500).json({ error: message });
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Catalog approval service failed to initialize.';
        res.status(503).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/intelligence/query',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const { ManufacturerServiceError, queryManufacturerIntelligence } = await getMfgService();
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const data = await queryManufacturerIntelligence(req.manufacturerUser, req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Market intelligence query failed.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/intelligence/drilldown',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const { ManufacturerServiceError, queryOwnSkuDrilldown } = await getMfgService();
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const data = await queryOwnSkuDrilldown(req.manufacturerUser, req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'SKU drilldown query failed.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/ai-analyst',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const [{ ManufacturerServiceError }, { runManufacturerAiAnalyst }] = await Promise.all([
        getMfgService(),
        getMfgAiService(),
      ]);
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const data = await runManufacturerAiAnalyst(req.manufacturerUser, req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'AI Market Analyst failed.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/intelligence/stock',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const { ManufacturerServiceError, queryManufacturerStockIntelligence } = await getMfgService();
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const data = await queryManufacturerStockIntelligence(req.manufacturerUser, req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Stock intelligence query failed.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/intelligence/peer-insights',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const { ManufacturerServiceError, queryPeerCompanyInsights } = await getMfgService();
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const data = await queryPeerCompanyInsights(req.manufacturerUser, req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Peer insights query failed.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/intelligence/pricing',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const { ManufacturerServiceError, queryManufacturerPricingIntelligence } = await getMfgService();
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const data = await queryManufacturerPricingIntelligence(req.manufacturerUser, req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Pricing compliance query failed.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/intelligence/export-bundle',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const { ManufacturerServiceError, queryManufacturerExportBundle } = await getMfgService();
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const data = await queryManufacturerExportBundle(req.manufacturerUser, req.body ?? {});
        res.json(data);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Excel export bundle generation failed.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.get(
    '/api/manufacturer/ai-memory',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const [{ ManufacturerServiceError }, { listManufacturerMemory }] = await Promise.all([
        getMfgService(),
        getMfgMemoryService(),
      ]);
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const entries = await listManufacturerMemory(req.manufacturerUser.uid);
        res.json({ entries, count: entries.length });
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Failed to load AI memory.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/ai-memory/refresh',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const [{ ManufacturerServiceError }, { refreshManufacturerMemory }] = await Promise.all([
        getMfgService(),
        getMfgMemoryService(),
      ]);
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const result = await refreshManufacturerMemory(req.manufacturerUser, true);
        res.json(result);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Failed to refresh AI memory.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/ai-memory/notes',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const [{ ManufacturerServiceError }, { saveUserMemoryNote }] = await Promise.all([
        getMfgService(),
        getMfgMemoryService(),
      ]);
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const entry = await saveUserMemoryNote(req.manufacturerUser.uid, req.body ?? {});
        res.status(201).json({ entry });
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Failed to save memory note.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.delete(
    '/api/manufacturer/ai-memory/notes/:entryId',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const [{ ManufacturerServiceError }, { deleteManufacturerMemoryEntry }] = await Promise.all([
        getMfgService(),
        getMfgMemoryService(),
      ]);
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        await deleteManufacturerMemoryEntry(req.manufacturerUser.uid, String(req.params.entryId ?? ''));
        res.json({ deleted: true });
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Failed to delete memory note.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.post(
    '/api/manufacturer/ai-memory/feedback',
    requireActiveManufacturerLazy,
    async (req: ManufacturerRequest, res: Response) => {
      const [{ ManufacturerServiceError }, { recordManufacturerMemoryFeedback }] = await Promise.all([
        getMfgService(),
        getMfgMemoryService(),
      ]);
      try {
        if (!req.manufacturerUser) {
          res.status(401).json({ error: 'Unauthorized manufacturer session.' });
          return;
        }
        const result = await recordManufacturerMemoryFeedback(req.manufacturerUser.uid, req.body ?? {});
        res.json(result);
      } catch (error) {
        if (error instanceof ManufacturerServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Failed to record feedback.';
        res.status(500).json({ error: message });
      }
    },
  );

  // Shared 24h-cached India Pincode API proxy routes (read-only, any signed-in user)
  app.get('/api/geo/states', requireSignedInLazy, async (_req: Request, res: Response) => {
    try {
      const { fetchAllStatesServer } = await getPincodeService();
      const states = await fetchAllStatesServer();
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.json({ states });
    } catch {
      res.json({ states: [] });
    }
  });

  app.get('/api/geo/states/:stateSlug', requireSignedInLazy, async (req: Request, res: Response) => {
    try {
      const { fetchStateDistrictsServer } = await getPincodeService();
      const districts = await fetchStateDistrictsServer(String(req.params.stateSlug ?? ''));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.json({ districts });
    } catch {
      res.json({ districts: [] });
    }
  });

  app.get(
    '/api/geo/districts/:stateSlug/:districtSlug',
    requireSignedInLazy,
    async (req: Request, res: Response) => {
      try {
        const { fetchDistrictPincodesServer } = await getPincodeService();
        const pincodes = await fetchDistrictPincodesServer(
          String(req.params.stateSlug ?? ''),
          String(req.params.districtSlug ?? ''),
        );
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.json({ pincodes });
      } catch {
        res.json({ pincodes: [] });
      }
    },
  );

  app.get('/api/geo/pincodes/:pincode', requireSignedInLazy, async (req: Request, res: Response) => {
    try {
      const { fetchPincodeDetailsServer } = await getPincodeService();
      const detail = await fetchPincodeDetailsServer(String(req.params.pincode ?? ''));
      if (!detail) {
        res.status(404).json({ error: 'Pincode not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.json(detail);
    } catch {
      res.status(404).json({ error: 'Pincode lookup unavailable.' });
    }
  });

  // First-party cached image proxy for Global Catalog SKUs (masks third-party CDN URLs)
  const handleProductImageProxy = async (req: Request, res: Response) => {
    try {
      const { getProxiedProductImage } = await getMediaProxyService();
      const barcode = String(req.params.barcode ?? '');
      const index = typeof req.params.index === 'string' ? req.params.index : '0';
      const payload = await getProxiedProductImage(barcode, index);
      if (!payload) {
        res.status(404).json({ error: 'Product image not available.' });
        return;
      }
      res.setHeader('Content-Type', payload.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(200).send(payload.buffer);
    } catch {
      res.status(404).json({ error: 'Product image not available.' });
    }
  };
  app.get('/api/media/product-image/:barcode', handleProductImageProxy);
  app.get('/api/media/product-image/:barcode/:index', handleProductImageProxy);

  // Public, non-sales Global Catalog summary (cached 5 min, rate-limited per IP)
  app.get('/api/public/catalog-summary', async (req: Request, res: Response) => {
    try {
      const { checkPublicRateLimit, extractClientIp, getPublicCatalogSummary, PublicServiceError } =
        await getPublicCatalogService();
      const clientIp = extractClientIp(req.headers, req.socket.remoteAddress);
      if (!checkPublicRateLimit(`cat:${clientIp}`, 60)) {
        res.status(429).json({ error: 'Too many catalog requests. Please wait a minute and retry.' });
        return;
      }
      try {
        const summary = await getPublicCatalogSummary();
        res.setHeader('Cache-Control', 'public, max-age=120');
        res.status(200).json(summary);
      } catch (error) {
        if (error instanceof PublicServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Unable to load public catalog summary.';
        res.status(500).json({ error: message });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Public catalog service unavailable.';
      res.status(503).json({ error: message });
    }
  });

  // Universal Public AI Assistant (open to all visitors, zero sales/stock access, 15 req/min/IP)
  app.post('/api/public/ai-assistant', async (req: Request, res: Response) => {
    try {
      const [{ checkPublicRateLimit, extractClientIp, PublicServiceError }, { runPublicAiAssistant }] =
        await Promise.all([getPublicCatalogService(), getPublicAiService()]);
      const clientIp = extractClientIp(req.headers, req.socket.remoteAddress);
      if (!checkPublicRateLimit(`ai:${clientIp}`, 15)) {
        res.status(429).json({
          error: 'Rate limit reached (15 questions per minute). Please wait a few seconds and try again.',
        });
        return;
      }
      try {
        const result = await runPublicAiAssistant(req.body ?? {});
        res.status(200).json(result);
      } catch (error) {
        if (error instanceof PublicServiceError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : 'Public AI assistant failed.';
        res.status(500).json({ error: message });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Public AI assistant unavailable.';
      res.status(503).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexPath = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      if (fs.existsSync(indexPath)) {
        res.status(200).sendFile(indexPath);
      } else {
        res.status(200).send('QuickBill POS server is running.');
      }
    });
  } else {
    // Attach Vite dev middleware lazily so httpServer binds to HOST:PORT immediately
    let viteMiddleware: ((req: Request, res: Response, next: NextFunction) => void) | null = null;
    const viteReady = (async () => {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          ws: { server: httpServer },
          hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        },
        appType: 'spa',
      });
      viteMiddleware = vite.middlewares as unknown as (
        req: Request,
        res: Response,
        next: NextFunction,
      ) => void;
    })();

    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.path === '/health' || req.path === '/healthz' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      if (viteMiddleware) {
        viteMiddleware(req, res, next);
        return;
      }
      void viteReady
        .then(() => {
          if (viteMiddleware) {
            viteMiddleware(req, res, next);
          } else {
            next();
          }
        })
        .catch(next);
    });
  }

  // Global error handler for async lazy-import errors
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error.';
    if (!res.headersSent) {
      res.status(500).json({ error: message });
    }
  });

  // Bind immediately to 0.0.0.0:${PORT} without waiting for Vite or heavy modules
  httpServer.listen(PORT, HOST, () => {
    console.log(`QuickBill server listening on http://${HOST}:${PORT}`);
    setTimeout(() => {
      void getPublicCatalogService()
        .then((m) => m.prewarmPublicCatalogCache())
        .catch(() => {});
    }, 1500);
  });
}

startServer();
