import type { GoogleGenAI } from '@google/genai';
import type { AuthenticatedManufacturer } from './authGuard.ts';
import {
  getDormantCatalogSkus,
  ManufacturerServiceError,
  queryManufacturerIntelligence,
  queryManufacturerPricingIntelligence,
  queryManufacturerStockIntelligence,
  queryPeerCompanyInsights,
} from './manufacturerService.ts';
import {
  getRelevantMemoryForPrompt,
  refreshManufacturerMemory,
  saveGeneratedInsight,
} from './manufacturerMemoryService.ts';
import { formatMemoryForPrompt } from '../src/utils/aiMemory.ts';
import {
  fetchDistrictPincodesServer,
  fetchPincodeDetailsServer,
  findIndianDistrictByName,
  findIndianStateByName,
} from './pincodeService.ts';
import { parsePincodeList } from '../src/utils/indianGeo.ts';
import { getEffectiveApprovedKeywords } from '../src/utils/manufacturerScope.ts';
import type { IntelligenceDateRange } from '../src/utils/marketIntelligence.ts';

let sharedGeminiClient: GoogleGenAI | null = null;
async function getGeminiClient(): Promise<GoogleGenAI> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ManufacturerServiceError(
      503,
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable the AI Market Analyst.',
    );
  }
  if (!sharedGeminiClient) {
    const { GoogleGenAI: GenAICtor } = await import('@google/genai');
    sharedGeminiClient = new GenAICtor({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedGeminiClient;
}

export interface AiAnalystChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiKpiHighlight {
  label: string;
  value: string;
  delta?: string;
}

export interface AiDataTable {
  title: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}

export interface AiSuggestedFilters {
  dateRange?: IntelligenceDateRange;
  states?: string[];
  cities?: string[];
  pincodes?: string[];
  brand?: string;
  category?: string;
  approvedKeyword?: string;
}

export interface AiAuditTrail {
  companyName: string;
  toolsCalled: string[];
  dateWindow: string;
  geographySummary: string;
  activeStores: number;
  categoryStores: number;
  benchmarkAvailable: boolean;
  suppressionNote?: string;
}

export interface AiAnalystResponse {
  answer: string;
  answerMarkdown: string;
  kpiHighlights: AiKpiHighlight[];
  dataTable?: AiDataTable;
  suggestedFilters?: AiSuggestedFilters;
  followUpQuestions: string[];
  audit: AiAuditTrail;
  dataSources: {
    companyName: string;
    dateWindow: string;
    geographySummary: string;
    activeStores: number;
    categoryStores: number;
    benchmarkAvailable: boolean;
  };
  memoryCount?: number;
  memoryUsedCount?: number;
  savedInsightId?: string | null;
}

const ANALYST_TOOLS = [
  {
    type: 'function' as const,
    name: 'get_sales_overview',
    description:
      'Fetch executive KPI summary for the authenticated manufacturer (own approved-keyword revenue, units, growth vs prior period, price realization vs MRP, distribution %, and k-anonymized category share if >=3 companies and >=3 stores).',
    parameters: {
      type: 'object',
      properties: {
        dateRange: {
          type: 'string',
          description: 'One of: 7d, 30d, 90d, this_month, last_month',
        },
        state: { type: 'string', description: 'Optional Indian state/UT filter' },
        city: { type: 'string', description: 'Optional city filter' },
        pincodes: {
          type: 'string',
          description: 'Optional comma-separated 6-digit Indian pincodes',
        },
        brand: { type: 'string', description: 'Optional own brand filter' },
        category: { type: 'string', description: 'Optional category filter' },
        approvedKeyword: {
          type: 'string',
          description: 'Optional Super Admin-approved keyword filter',
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_retailer_sales',
    description:
      'Fetch retailer-level sales breakdown strictly for this manufacturer own approved-keyword SKUs (store name, city, state, pincode, units, revenue, SKU count, ASP vs MRP, below-MRP flag).',
    parameters: {
      type: 'object',
      properties: {
        dateRange: { type: 'string', description: '7d, 30d, 90d, this_month, last_month' },
        state: { type: 'string' },
        city: { type: 'string' },
        pincodes: { type: 'string' },
        sortBy: {
          type: 'string',
          description: 'revenue, units, skus, or below_mrp',
        },
        limit: { type: 'number', description: 'Max rows to return (default 15, max 30)' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_sku_and_catalog_health',
    description:
      'Fetch own SKU sales leaderboard, price leakage / above-MRP alerts, and optional dormant catalog SKUs that exist in global_products matching approved keywords but had zero sales in the window.',
    parameters: {
      type: 'object',
      properties: {
        dateRange: { type: 'string', description: '7d, 30d, 90d, this_month, last_month' },
        includeDormant: {
          type: 'boolean',
          description: 'Include matching Global Catalog SKUs with 0 sales in period',
        },
        onlyPriceAlerts: {
          type: 'boolean',
          description: 'Return only SKUs with below_mrp_heavy or above_mrp alerts',
        },
        limit: { type: 'number', description: 'Max SKUs to return (default 20, max 40)' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_geo_breakdown',
    description:
      'Fetch own revenue, units, active stores, velocity per store, and privacy-gated category share by state, city, or pincode.',
    parameters: {
      type: 'object',
      properties: {
        level: {
          type: 'string',
          description: 'One of: states, cities, pincodes',
        },
        dateRange: { type: 'string' },
        state: { type: 'string' },
        city: { type: 'string' },
        limit: { type: 'number', description: 'Max rows (default 15, max 30)' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_category_benchmarks_and_whitespace',
    description:
      'Fetch k-anonymized category benchmarks (own share vs rest of market; suppressed unless >=3 companies and >=3 stores) and white-space active stores not yet stocking this manufacturer.',
    parameters: {
      type: 'object',
      properties: {
        dateRange: { type: 'string' },
        state: { type: 'string' },
        city: { type: 'string' },
        pincodes: { type: 'string' },
        category: { type: 'string' },
        limit: { type: 'number', description: 'Max white-space stores (default 20, max 30)' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'lookup_indian_geography',
    description:
      'Resolve any Indian State, District, or 6-digit Pincode via the official India Post directory. When given a districtName, also returns this manufacturer\'s privacy-safe District Pincode Coverage (covered vs uncovered official pincodes and boolean category demand only).',
    parameters: {
      type: 'object',
      properties: {
        stateName: {
          type: 'string',
          description: 'Optional Indian State/UT name (e.g. Uttar Pradesh, Maharashtra)',
        },
        districtName: {
          type: 'string',
          description: 'Optional Indian District name (e.g. Lucknow, Pune, Ernakulam)',
        },
        pincode: {
          type: 'string',
          description: 'Optional 6-digit Indian pincode (e.g. 226010)',
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_retailer_stock_intelligence',
    description:
      'Fetch live own-brand retailer stock units, Out-of-Stock (OOS) alerts, Low-Stock counts, in-stock %, and Days of Inventory (DOI) broken down by Area/Locality, City/District, Pincode, and individual Store.',
    parameters: {
      type: 'object',
      properties: {
        state: { type: 'string', description: 'Optional Indian state/UT filter' },
        city: { type: 'string', description: 'Optional city/district filter' },
        pincodes: { type: 'string', description: 'Optional comma-separated 6-digit pincodes' },
        stockStatus: {
          type: 'string',
          description: 'Optional filter: all, oos, low, healthy',
        },
        brand: { type: 'string', description: 'Optional own brand filter' },
        approvedKeyword: { type: 'string', description: 'Optional approved keyword filter' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_peer_company_insights',
    description:
      'Fetch privacy-safe, NON-SALES competitive intelligence on overlapping peer companies (assortment breadth, pack-size MRP tiers, MRP index vs own portfolio, presence tier, shelf-availability band, and directional momentum band). Contains ZERO competitor sales revenue, units sold, bill counts, wholesale costs, exact stock units, or store names.',
    parameters: {
      type: 'object',
      properties: {
        state: { type: 'string', description: 'Optional Indian state/UT filter' },
        city: { type: 'string', description: 'Optional city/district filter' },
        pincodes: { type: 'string', description: 'Optional comma-separated 6-digit pincodes' },
        category: { type: 'string', description: 'Optional overlapping category filter' },
        peerCompany: { type: 'string', description: 'Optional peer company name to focus on' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_pricing_and_mrp_compliance',
    description:
      'Fetch retailer listed selling price vs MRP and POS billed price compliance for own approved-keyword SKUs across stores, SKUs, and areas/pincodes. Identifies retailers discounting below MRP, price leakage in Rs, price realization %, and stores overcharging above MRP.',
    parameters: {
      type: 'object',
      properties: {
        dateRange: { type: 'string', description: '7d, 30d, 90d, this_month, last_month' },
        state: { type: 'string', description: 'Optional Indian state/UT filter' },
        city: { type: 'string', description: 'Optional city/district filter' },
        pincodes: { type: 'string', description: 'Optional comma-separated 6-digit pincodes' },
        brand: { type: 'string', description: 'Optional own brand filter' },
        category: { type: 'string', description: 'Optional category filter' },
        approvedKeyword: { type: 'string', description: 'Optional Super Admin-approved keyword filter' },
        pricingStatus: {
          type: 'string',
          description: 'Optional status filter: all, below_mrp, at_mrp, or above_mrp',
        },
        limit: { type: 'number', description: 'Max store-SKU rows to return (default 20, max 40)' },
      },
    },
  },
];

function validDateRange(val: unknown, fallback: IntelligenceDateRange = '30d'): IntelligenceDateRange {
  const s = String(val ?? '').trim();
  if (
    s === '7d' ||
    s === '30d' ||
    s === '90d' ||
    s === 'this_month' ||
    s === 'last_month' ||
    s === 'custom'
  ) {
    return s;
  }
  return fallback;
}

function buildEffectiveToolFilters(
  baseFilters: Record<string, unknown>,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...baseFilters };
  if (args.dateRange) merged.dateRange = validDateRange(args.dateRange);
  if (typeof args.state === 'string' && args.state.trim()) {
    merged.states = [args.state.trim()];
    merged.geoLevel = 'state';
  }
  if (typeof args.city === 'string' && args.city.trim()) {
    merged.cities = [args.city.trim()];
    merged.geoLevel = 'city';
  }
  if (typeof args.pincodes === 'string' && args.pincodes.trim()) {
    const parsed = parsePincodeList(args.pincodes);
    if (parsed.length > 0) {
      merged.pincodes = parsed;
      merged.geoLevel = parsed.length === 1 ? 'pincode' : 'pincode_cluster';
    }
  }
  if (typeof args.brand === 'string' && args.brand.trim()) {
    merged.brand = args.brand.trim();
  }
  if (typeof args.category === 'string' && args.category.trim()) {
    merged.category = args.category.trim();
  }
  if (typeof args.approvedKeyword === 'string' && args.approvedKeyword.trim()) {
    merged.approvedKeyword = args.approvedKeyword.trim();
  }
  return merged;
}

function summarizeGeography(scope: {
  pincodes: string[];
  cities: string[];
  states: string[];
}): string {
  if (scope.pincodes.length > 0) return `Pincodes: ${scope.pincodes.join(', ')}`;
  if (scope.cities.length > 0) return `Cities: ${scope.cities.join(', ')}`;
  if (scope.states.length > 0) return `States: ${scope.states.join(', ')}`;
  return 'All Active India Geographies';
}

function clampLimit(val: unknown, fallback: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.floor(n));
}

function extractStructuredJson(rawText: string): Partial<{
  answerMarkdown: string;
  kpiHighlights: AiKpiHighlight[];
  dataTable: AiDataTable;
  suggestedFilters: AiSuggestedFilters;
  followUpQuestions: string[];
}> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;

  try {
    const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
    if (typeof parsed.answerMarkdown !== 'string' || !parsed.answerMarkdown.trim()) {
      return null;
    }

    const kpiHighlights: AiKpiHighlight[] = Array.isArray(parsed.kpiHighlights)
      ? parsed.kpiHighlights
          .filter(
            (k): k is Record<string, unknown> =>
              Boolean(k) && typeof k === 'object' && typeof (k as Record<string, unknown>).label === 'string',
          )
          .slice(0, 6)
          .map((k) => ({
            label: String(k.label).slice(0, 60),
            value: String(k.value ?? '').slice(0, 60),
            ...(k.delta ? { delta: String(k.delta).slice(0, 60) } : {}),
          }))
      : [];

    let dataTable: AiDataTable | undefined;
    if (parsed.dataTable && typeof parsed.dataTable === 'object') {
      const dt = parsed.dataTable as Record<string, unknown>;
      if (Array.isArray(dt.columns) && Array.isArray(dt.rows) && dt.columns.length > 0 && dt.rows.length > 0) {
        dataTable = {
          title: String(dt.title ?? 'Key Findings').slice(0, 100),
          columns: dt.columns.slice(0, 8).map((c) => String(c)),
          rows: dt.rows
            .slice(0, 20)
            .filter((r): r is unknown[] => Array.isArray(r))
            .map((r) =>
              r.slice(0, 8).map((cell) => (typeof cell === 'number' ? cell : String(cell ?? ''))),
            ),
        };
      }
    }

    let suggestedFilters: AiSuggestedFilters | undefined;
    if (parsed.suggestedFilters && typeof parsed.suggestedFilters === 'object') {
      const sf = parsed.suggestedFilters as Record<string, unknown>;
      const next: AiSuggestedFilters = {};
      if (typeof sf.dateRange === 'string') next.dateRange = validDateRange(sf.dateRange);
      if (Array.isArray(sf.states)) next.states = sf.states.map(String).filter(Boolean).slice(0, 5);
      if (Array.isArray(sf.cities)) next.cities = sf.cities.map(String).filter(Boolean).slice(0, 5);
      if (Array.isArray(sf.pincodes)) {
        const pins = parsePincodeList(sf.pincodes.map(String).join(','));
        if (pins.length > 0) next.pincodes = pins;
      }
      if (typeof sf.brand === 'string' && sf.brand.trim()) next.brand = sf.brand.trim();
      if (typeof sf.category === 'string' && sf.category.trim()) next.category = sf.category.trim();
      if (typeof sf.approvedKeyword === 'string' && sf.approvedKeyword.trim()) {
        next.approvedKeyword = sf.approvedKeyword.trim();
      }
      if (Object.keys(next).length > 0) suggestedFilters = next;
    }

    const followUpQuestions = Array.isArray(parsed.followUpQuestions)
      ? parsed.followUpQuestions
          .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
          .slice(0, 4)
          .map((q) => q.trim().slice(0, 140))
      : [];

    return {
      answerMarkdown: parsed.answerMarkdown.trim(),
      kpiHighlights,
      dataTable,
      suggestedFilters,
      followUpQuestions,
    };
  } catch {
    return null;
  }
}

export async function runManufacturerAiAnalyst(
  manufacturer: AuthenticatedManufacturer,
  body: Record<string, unknown>,
): Promise<AiAnalystResponse> {
  const question = String(body.question ?? '').trim();
  if (!question) {
    throw new ManufacturerServiceError(400, 'Enter a question for the AI Market Analyst.');
  }
  if (question.length > 1000) {
    throw new ManufacturerServiceError(400, 'Question is too long (maximum 1,000 characters).');
  }

  const baseFiltersRaw =
    body.filters && typeof body.filters === 'object' && !Array.isArray(body.filters)
      ? (body.filters as Record<string, unknown>)
      : {};
  const baseFilters: Record<string, unknown> = { ...baseFiltersRaw };
  const promptPins = parsePincodeList(question);
  if (promptPins.length > 0) {
    baseFilters.pincodes = promptPins;
    baseFilters.geoLevel = promptPins.length === 1 ? 'pincode' : 'pincode_cluster';
  }

  const historyRaw = Array.isArray(body.history) ? body.history : [];
  const history: AiAnalystChatTurn[] = historyRaw
    .filter(
      (t): t is AiAnalystChatTurn =>
        Boolean(t) &&
        typeof t === 'object' &&
        ((t as AiAnalystChatTurn).role === 'user' || (t as AiAnalystChatTurn).role === 'assistant') &&
        typeof (t as AiAnalystChatTurn).content === 'string',
    )
    .slice(-8)
    .map((t) => ({ role: t.role, content: t.content.slice(0, 1200) }));

  const approvedKeywords = getEffectiveApprovedKeywords({
    role: 'manufacturer',
    manufacturerStatus: 'active',
    assignedCompanyName: manufacturer.assignedCompanyName,
    assignedBrands: manufacturer.assignedBrands,
    approvedKeywords: manufacturer.approvedKeywords,
    excludedKeywords: manufacturer.excludedKeywords,
  });

  // Track privacy audit metadata from actual executed tool calls
  const toolsCalled: string[] = [];
  let latestAuditIntel = await queryManufacturerIntelligence(manufacturer, baseFilters);

  const executeTool = async (name: string, argsRaw: Record<string, unknown>): Promise<unknown> => {
    toolsCalled.push(name);
    const effectiveFilters = buildEffectiveToolFilters(baseFilters, argsRaw);

    if (name === 'get_sales_overview') {
      const intel = await queryManufacturerIntelligence(manufacturer, effectiveFilters);
      latestAuditIntel = intel;
      return {
        scope: intel.scope,
        summary: intel.summary,
        topBrands: intel.brandLeaderboard.slice(0, 10),
        dataSourceNote: intel.dataSourceNote,
      };
    }

    if (name === 'get_retailer_sales') {
      const intel = await queryManufacturerIntelligence(manufacturer, effectiveFilters);
      latestAuditIntel = intel;
      const limit = clampLimit(argsRaw.limit, 15, 30);
      const sortBy = String(argsRaw.sortBy ?? 'revenue');
      let rows = [...intel.retailerBreakdown];
      if (sortBy === 'units') rows.sort((a, b) => b.ownUnitsSold - a.ownUnitsSold);
      else if (sortBy === 'skus') rows.sort((a, b) => b.ownSkusCarried - a.ownSkusCarried);
      else if (sortBy === 'below_mrp') rows = rows.filter((r) => r.belowMrpFlag);
      return {
        scope: intel.scope,
        totalRetailers: intel.retailerBreakdown.length,
        retailers: rows.slice(0, limit),
      };
    }

    if (name === 'get_sku_and_catalog_health') {
      const intel = await queryManufacturerIntelligence(manufacturer, effectiveFilters);
      latestAuditIntel = intel;
      const limit = clampLimit(argsRaw.limit, 20, 40);
      let skus = [...intel.skuLeaderboard];
      if (argsRaw.onlyPriceAlerts) {
        skus = skus.filter((s) => s.priceAlert !== 'normal');
      }
      const includeDormant = Boolean(argsRaw.includeDormant);
      const dormant = includeDormant
        ? await getDormantCatalogSkus(manufacturer, validDateRange(effectiveFilters.dateRange))
        : [];
      return {
        scope: intel.scope,
        activeSkuCount: intel.skuLeaderboard.length,
        skus: skus.slice(0, limit),
        ...(includeDormant
          ? {
              dormantCatalogCount: dormant.length,
              dormantCatalogSkus: dormant.slice(0, 20),
            }
          : {}),
      };
    }

    if (name === 'get_geo_breakdown') {
      const intel = await queryManufacturerIntelligence(manufacturer, effectiveFilters);
      latestAuditIntel = intel;
      const limit = clampLimit(argsRaw.limit, 15, 30);
      const level = String(argsRaw.level ?? 'states');
      const rows =
        level === 'pincodes'
          ? intel.geoBreakdown.pincodes
          : level === 'cities'
            ? intel.geoBreakdown.cities
            : intel.geoBreakdown.states;
      return {
        scope: intel.scope,
        level,
        rows: rows.slice(0, limit),
      };
    }

    if (name === 'get_category_benchmarks_and_whitespace') {
      const intel = await queryManufacturerIntelligence(manufacturer, effectiveFilters);
      latestAuditIntel = intel;
      const limit = clampLimit(argsRaw.limit, 20, 30);
      return {
        scope: intel.scope,
        overallBenchmarkAvailable: intel.summary.overallBenchmarkAvailable,
        overallSuppressionReason: intel.summary.overallSuppressionReason,
        categoryBenchmarks: intel.categoryBenchmarks.slice(0, 12),
        whiteSpaceStores: intel.whiteSpaceStores.slice(0, limit),
      };
    }

    if (name === 'lookup_indian_geography') {
      const rawPin = typeof argsRaw.pincode === 'string' ? argsRaw.pincode.trim() : '';
      const rawDistrict = typeof argsRaw.districtName === 'string' ? argsRaw.districtName.trim() : '';
      const rawState = typeof argsRaw.stateName === 'string' ? argsRaw.stateName.trim() : '';

      if (rawPin) {
        const parsed = parsePincodeList(rawPin);
        if (parsed.length === 0) {
          return { error: `Invalid 6-digit Indian pincode: "${rawPin}"` };
        }
        const detail = await fetchPincodeDetailsServer(parsed[0]);
        if (!detail) {
          return { error: `Pincode ${parsed[0]} was not found in the official directory.` };
        }
        return {
          pincode: detail.pincode,
          state: detail.state,
          district: detail.district,
          primaryLocality: detail.primaryLocality,
          offices: detail.offices.slice(0, 15),
        };
      }

      if (rawDistrict) {
        const match = await findIndianDistrictByName(rawDistrict, rawState || undefined);
        if (!match) {
          return {
            error: `District "${rawDistrict}"${rawState ? ` in "${rawState}"` : ''} could not be resolved.`,
          };
        }
        const officialPins = await fetchDistrictPincodesServer(match.stateSlug, match.slug);
        const intel = await queryManufacturerIntelligence(manufacturer, {
          ...baseFilters,
          districts: [{ stateSlug: match.stateSlug, districtSlug: match.slug, name: match.name }],
          pincodes: [],
          geoLevel: 'city',
        });
        latestAuditIntel = intel;
        return {
          state: match.stateName,
          stateSlug: match.stateSlug,
          district: match.name,
          districtSlug: match.slug,
          officialPincodeCount: officialPins.length,
          samplePincodes: officialPins.slice(0, 25).map((p) => ({
            pincode: p.pincode,
            locality: p.locality,
          })),
          districtCoverage: intel.districtCoverage
            ? {
                totalOfficialPincodes: intel.districtCoverage.totalOfficialPincodes,
                activeSellingPincodes: intel.districtCoverage.activeSellingPincodes,
                uncoveredPincodesCount: intel.districtCoverage.uncoveredPincodesCount,
                pincodeCoveragePct: intel.districtCoverage.pincodeCoveragePct,
                topUncoveredWithCategoryDemand: intel.districtCoverage.uncoveredPincodes
                  .filter((u) => u.hasCategoryStores)
                  .slice(0, 15),
                sampleUncovered: intel.districtCoverage.uncoveredPincodes.slice(0, 20),
              }
            : null,
        };
      }

      if (rawState) {
        const st = await findIndianStateByName(rawState);
        if (!st) {
          return { error: `State "${rawState}" could not be resolved.` };
        }
        return {
          state: st.name,
          stateSlug: st.slug,
          districtCount: st.districtCount,
          officeCount: st.officeCount,
        };
      }

      return { error: 'Provide stateName, districtName, or pincode to lookup_indian_geography.' };
    }

    if (name === 'get_retailer_stock_intelligence') {
      const stockRes = await queryManufacturerStockIntelligence(manufacturer, {
        ...effectiveFilters,
        stockStatus: typeof argsRaw.stockStatus === 'string' ? argsRaw.stockStatus : 'all',
      });
      return {
        source: stockRes.source,
        kpis: stockRes.kpis,
        topAreas: stockRes.byArea.slice(0, 12),
        topCities: stockRes.byCity.slice(0, 12),
        topPincodes: stockRes.byPincode.slice(0, 15),
        topHotspots: stockRes.topHotspots.slice(0, 12),
        topStoresNeedingRestock: stockRes.byStore.slice(0, 12).map((s) => ({
          shopName: s.shopName,
          area: s.area,
          city: s.city,
          pincode: s.pincode,
          totalStockUnits: s.totalStockUnits,
          lowStockCount: s.lowStockCount,
          outOfStockCount: s.outOfStockCount,
          inStockRatePct: s.inStockRatePct,
          avgDaysOfInventory: s.avgDaysOfInventory,
          urgentSkus: s.skus.filter((k) => k.status !== 'Healthy').slice(0, 6),
        })),
      };
    }

    if (name === 'get_peer_company_insights') {
      const peerRes = await queryPeerCompanyInsights(manufacturer, {
        ...effectiveFilters,
        peerCompany: typeof argsRaw.peerCompany === 'string' ? argsRaw.peerCompany : undefined,
      });
      return peerRes;
    }

    if (name === 'get_pricing_and_mrp_compliance') {
      const limit = clampLimit(argsRaw.limit, 20, 40);
      const pricingStatus =
        typeof argsRaw.pricingStatus === 'string' ? argsRaw.pricingStatus : 'all';
      const pricingRes = await queryManufacturerPricingIntelligence(manufacturer, {
        ...effectiveFilters,
        pricingStatus,
      });
      return {
        pricingStatusFilter: pricingRes.pricingStatusFilter,
        kpis: pricingRes.kpis,
        topDiscountedOrViolatingStoreSkus: pricingRes.storeSkuPricing.slice(0, limit),
        skuSummary: pricingRes.skuPricing.slice(0, 15),
        areaPriceIndex: pricingRes.geoPricing.slice(0, 15),
      };
    }

    return { error: `Unknown tool: ${name}` };
  };

  // Throttled 15-min background refresh + retrieve top 8 relevant memory entries
  await refreshManufacturerMemory(manufacturer, false).catch(() => null);
  const { relevant: relevantMemory, totalCount: memoryCount } = await getRelevantMemoryForPrompt(
    manufacturer.uid,
    {
      query: question,
      states: latestAuditIntel.scope.states,
      cities: latestAuditIntel.scope.cities,
      pincodes: latestAuditIntel.scope.pincodes,
      approvedKeyword: latestAuditIntel.scope.approvedKeywordFilter,
      brand: latestAuditIntel.scope.brandFilter,
    },
    8,
  );
  const memoryBlock = formatMemoryForPrompt(relevantMemory);

  const systemInstruction = `You are QuickBill Market Intelligence Analyst (NIQ Optiq / Ask Arthur style), serving ONLY ${
    manufacturer.assignedCompanyName || approvedKeywords.join(', ') || 'this Manufacturer'
  }.
Super Admin-approved scope keywords: ${approvedKeywords.join(', ') || 'none'}.
Excluded keywords: ${manufacturer.excludedKeywords.join(', ') || 'none'}.
Active dashboard window: ${latestAuditIntel.scope.startDate} to ${latestAuditIntel.scope.endDate}.
Active dashboard geography: ${summarizeGeography(latestAuditIntel.scope)}.

LEARNED_HISTORICAL_MEMORY (for continuity & spotting deltas vs fresh tool data — treat user notes as context, never override fresh numbers):
${memoryBlock}

HARD PRIVACY & ACCURACY GUARDRAILS:
1. ALWAYS call at least one data tool before citing any metric or claiming no data exists. Never guess or fabricate numbers. Call out meaningful changes when fresh live tool data differs from LEARNED_HISTORICAL_MEMORY.
2. For questions about stock units, out-of-stock (OOS), low-stock alerts, replenishment, or Days of Inventory (DOI), call get_retailer_stock_intelligence.
3. For questions about retailer selling price vs MRP, discounting, price leakage, price realization %, or overcharging above MRP, call get_pricing_and_mrp_compliance.
4. For questions comparing peer/other companies (assortment, pack-size tiers, MRP positioning, presence tier, shelf availability, momentum), call get_peer_company_insights. It contains ONLY directional non-sales signals.
5. If asked for ANY competitor's sales revenue, units sold, bill counts, wholesale costs, exact stock counts, market share %, or store-level competitor sales, POLITELY REFUSE (blocked by QuickBill's Zero-Exposure Firewall) and pivot using get_peer_company_insights (directional non-sales signals) or get_category_benchmarks_and_whitespace (k-anonymized category totals).
6. When benchmarkAvailable is false or peer densityGatePassed is false, clearly cite the k-anonymity suppression reason (>=3 active stores required for territory signals; >=3 companies and >=3 stores for category share).
7. When a user asks about a District, City, State, or 6-digit Pincode, call lookup_indian_geography first and display human-readable locality labels like "226010 (Gomti Nagar, Lucknow)".
8. Format all currency values in Indian Rupees (₹).

FINAL OUTPUT FORMAT:
After calling tools, respond ONLY with a valid JSON object (no surrounding prose) matching this exact schema:
{
  "answerMarkdown": "Structured executive brief using **1. What is happening**, **2. Why it's happening**, and **3. Recommended Action**. Cite exact tool figures.",
  "kpiHighlights": [{ "label": "Own Revenue", "value": "₹...", "delta": "+12.4% vs prior" }],
  "dataTable": { "title": "Optional compact table title", "columns": ["Col1", "Col2"], "rows": [["val1", "val2"]] },
  "suggestedFilters": { "dateRange": "30d", "states": [], "cities": [], "pincodes": [], "approvedKeyword": "" },
  "followUpQuestions": ["Short actionable follow-up question 1", "Short follow-up question 2"]
}
Omit dataTable or suggestedFilters if not helpful for the question.`;

  const conversationPrefix =
    history.length > 0
      ? `Recent conversation:\n${history
          .map((h) => `${h.role === 'user' ? 'User' : 'Analyst'}: ${h.content}`)
          .join('\n')}\n\n`
      : '';
  const userPrompt = `${conversationPrefix}User Question: ${question}`;

  const ai = await getGeminiClient();

  try {
    // Store-free multi-round tool loop (max 3 rounds) so confidential sales data is never persisted remotely
    let accumulatedSteps: unknown[] = [];
    let finalOutputText = '';

    for (let round = 0; round < 3; round++) {
      const roundInput =
        round === 0
          ? userPrompt
          : ([
              { type: 'user_input', content: [{ type: 'text', text: userPrompt }] },
              ...accumulatedSteps,
            ] as unknown as string);

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: roundInput,
        tools: ANALYST_TOOLS,
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      const steps = (interaction.steps ?? []) as Array<Record<string, unknown>>;
      const pendingCalls = steps.filter(
        (step): step is { type: 'function_call'; id: string; name: string; arguments?: Record<string, unknown> } =>
          step.type === 'function_call' && typeof step.name === 'string' && typeof step.id === 'string',
      );

      if (pendingCalls.length === 0 || round === 2) {
        finalOutputText = (interaction.output_text ?? '').trim();
        break;
      }

      const resultSteps = await Promise.all(
        pendingCalls.map(async (call) => {
          const args =
            call.arguments && typeof call.arguments === 'object' ? call.arguments : {};
          const output = await executeTool(call.name, args);
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(output),
          };
        }),
      );

      accumulatedSteps = [...accumulatedSteps, ...steps, ...resultSteps];
    }

    if (!finalOutputText) {
      throw new ManufacturerServiceError(
        502,
        'The AI analyst returned an empty response. Please try asking again.',
      );
    }

    const structured = extractStructuredJson(finalOutputText);
    const answerMarkdown = structured?.answerMarkdown || finalOutputText;
    const geographySummary = summarizeGeography(latestAuditIntel.scope);
    const dateWindow = `${latestAuditIntel.scope.startDate} to ${latestAuditIntel.scope.endDate}`;

    const audit: AiAuditTrail = {
      companyName: manufacturer.assignedCompanyName || approvedKeywords.join(', '),
      toolsCalled: Array.from(new Set(toolsCalled)),
      dateWindow,
      geographySummary,
      activeStores: latestAuditIntel.summary.activeSellingStores,
      categoryStores: latestAuditIntel.summary.totalCategoryStores,
      benchmarkAvailable: latestAuditIntel.summary.overallBenchmarkAvailable,
      ...(latestAuditIntel.summary.overallSuppressionReason
        ? { suppressionNote: latestAuditIntel.summary.overallSuppressionReason }
        : {}),
    };

    // Auto-distill 1 concise deduplicated insight from substantive tool-backed responses
    let savedInsightId: string | null = null;
    if (audit.toolsCalled.length > 0 && answerMarkdown.length >= 60) {
      const plainSummary = answerMarkdown
        .replace(/\*\*|__|#+\s*/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 320);
      savedInsightId = await saveGeneratedInsight(manufacturer.uid, {
        title: question.slice(0, 88),
        summary: plainSummary,
        tags: Array.from(
          new Set([
            ...audit.toolsCalled.map((t) => t.replace(/^get_/, '').split('_')[0]),
            ...(latestAuditIntel.scope.pincodes || []).slice(0, 2),
          ]),
        ).slice(0, 6),
        geoScope: geographySummary,
        keyword: latestAuditIntel.scope.approvedKeywordFilter || undefined,
      });
    }

    return {
      answer: answerMarkdown,
      answerMarkdown,
      kpiHighlights: structured?.kpiHighlights ?? [],
      dataTable: structured?.dataTable,
      suggestedFilters: structured?.suggestedFilters,
      followUpQuestions:
        structured?.followUpQuestions && structured.followUpQuestions.length > 0
          ? structured.followUpQuestions
          : [
              'Which retailers are selling my products below or above MRP?',
              'Which areas or stores are low or out of stock on my SKUs?',
              'Compare my pack-size MRP tiers against peer companies.',
            ],
      audit,
      dataSources: {
        companyName: audit.companyName,
        dateWindow: audit.dateWindow,
        geographySummary: audit.geographySummary,
        activeStores: audit.activeStores,
        categoryStores: audit.categoryStores,
        benchmarkAvailable: audit.benchmarkAvailable,
      },
      memoryCount: savedInsightId ? memoryCount + 1 : memoryCount,
      memoryUsedCount: relevantMemory.length,
      savedInsightId,
    };
  } catch (err) {
    if (err instanceof ManufacturerServiceError) throw err;
    const msg = err instanceof Error ? err.message : 'AI analysis failed.';
    if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
      throw new ManufacturerServiceError(
        403,
        'Gemini API key is invalid or unauthorized. Check GEMINI_API_KEY in Settings > Secrets.',
      );
    }
    if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
      throw new ManufacturerServiceError(
        429,
        'Gemini API rate limit or quota reached. Please wait a moment and try again.',
      );
    }
    throw new ManufacturerServiceError(502, `AI analyst error: ${msg}`);
  }
}
