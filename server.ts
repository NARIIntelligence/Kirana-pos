import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import { requireActiveManufacturer, requireSignedIn, requireSuperAdmin } from './server/authGuard.ts';
import type { ManufacturerRequest } from './server/authGuard.ts';
import {
  BlinkitServiceError,
  enrichBlinkitItems,
  runOnDemandBarcodeOcr,
  searchBlinkitProducts,
} from './server/blinkitService.ts';
import {
  bulkSaveManufacturerCatalog,
  listManufacturerCatalog,
  ManufacturerServiceError,
  queryManufacturerIntelligence,
  queryOwnSkuDrilldown,
  saveManufacturerCatalogItem,
} from './server/manufacturerService.ts';
import { runManufacturerAiAnalyst } from './server/manufacturerAiService.ts';
import {
  fetchAllStatesServer,
  fetchDistrictPincodesServer,
  fetchPincodeDetailsServer,
  fetchStateDistrictsServer,
} from './server/pincodeService.ts';

const PORT = 3000;
const HOST = '0.0.0.0';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/admin/blinkit/search', requireSuperAdmin, async (req: Request, res: Response) => {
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
  });

  app.post('/api/admin/blinkit/enrich', requireSuperAdmin, async (req: Request, res: Response) => {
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
  });

  app.post('/api/admin/blinkit/ocr-barcode', requireSuperAdmin, async (req: Request, res: Response) => {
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
  });

  app.get(
    '/api/manufacturer/catalog',
    requireActiveManufacturer,
    async (req: ManufacturerRequest, res: Response) => {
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
    requireActiveManufacturer,
    async (req: ManufacturerRequest, res: Response) => {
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
    requireActiveManufacturer,
    async (req: ManufacturerRequest, res: Response) => {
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

  app.post(
    '/api/manufacturer/intelligence/query',
    requireActiveManufacturer,
    async (req: ManufacturerRequest, res: Response) => {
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
    requireActiveManufacturer,
    async (req: ManufacturerRequest, res: Response) => {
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
    requireActiveManufacturer,
    async (req: ManufacturerRequest, res: Response) => {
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

  // Shared 24h-cached India Pincode API proxy routes (read-only, any signed-in user)
  app.get('/api/geo/states', requireSignedIn, async (_req: Request, res: Response) => {
    try {
      const states = await fetchAllStatesServer();
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.json({ states });
    } catch {
      res.json({ states: [] });
    }
  });

  app.get('/api/geo/states/:stateSlug', requireSignedIn, async (req: Request, res: Response) => {
    try {
      const districts = await fetchStateDistrictsServer(String(req.params.stateSlug ?? ''));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.json({ districts });
    } catch {
      res.json({ districts: [] });
    }
  });

  app.get(
    '/api/geo/districts/:stateSlug/:districtSlug',
    requireSignedIn,
    async (req: Request, res: Response) => {
      try {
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

  app.get('/api/geo/pincodes/:pincode', requireSignedIn, async (req: Request, res: Response) => {
    try {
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

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(500).send('Build output missing. Run npm run build first.');
      }
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`QuickBill server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start QuickBill server:', err);
  process.exit(1);
});
