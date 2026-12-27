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
  computeGeneratedInsightDocId,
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
import {
  resolveDateWindows,
  type DistrictFilterSelection,
  type IntelligenceDateRange,
  type MarketIntelligenceResponse,
} from '../src/utils/marketIntelligence.ts';
import type { StockIntelligenceResponse } from '../src/utils/stockIntelligence.ts';
import type { PricingComplianceResponse } from '../src/utils/pricingIntelligence.ts';
import type { PeerInsightsResponse } from '../src/utils/peerInsights.ts';
import { detectManufacturerAiIntents } from '../src/utils/aiIntent.ts';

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
  latencyMs: number;
  fastMode: boolean;
}

const ANALYST_TOOLS = [
  {
    type: 'function' as const,
    name: 'lookup_indian_geography',
    description:
      'Resolve any Indian State, District, or 6-digit Pincode via the official India Post directory. When given a districtName, also returns this manufacturer\'s privacy-safe District Pincode Coverage.',
    parameters: {
      type: 'object',
      properties: {
        stateName: { type: 'string', description: 'Optional Indian State/UT name' },
        districtName: { type: 'string', description: 'Optional Indian District name' },
        pincode: { type: 'string', description: 'Optional 6-digit Indian pincode' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_sales_overview',
    description:
      'Fetch executive KPI summary for a different Indian state/city/district than already pre-fetched.',
    parameters: {
      type: 'object',
      properties: {
        dateRange: { type: 'string', description: '7d, 30d, 90d, this_month, last_month' },
        state: { type: 'string' },
        city: { type: 'string' },
        pincodes: { type: 'string' },
        brand: { type: 'string' },
        category: { type: 'string' },
        approvedKeyword: { type: 'string' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_retailer_stock_intelligence',
    description: 'Fetch live own-brand retailer stock & OOS alerts for a different state/city/pincode.',
    parameters: {
      type: 'object',
      properties: {
        state: { type: 'string' },
        city: { type: 'string' },
        pincodes: { type: 'string' },
        stockStatus: { type: 'string', description: 'all, oos, low, healthy' },
        brand: { type: 'string' },
        approvedKeyword: { type: 'string' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_pricing_and_mrp_compliance',
    description: 'Fetch retailer selling price vs MRP compliance for a different state/city/pincode.',
    parameters: {
      type: 'object',
      properties: {
        dateRange: { type: 'string' },
        state: { type: 'string' },
        city: { type: 'string' },
        pincodes: { type: 'string' },
        pricingStatus: { type: 'string', description: 'all, below_mrp, at_mrp, or above_mrp' },
        limit: { type: 'number' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_peer_company_insights',
    description:
      'Fetch privacy-safe, NON-SALES competitive intelligence on overlapping peer companies for a different state/city/pincode.',
    parameters: {
      type: 'object',
      properties: {
        state: { type: 'string' },
        city: { type: 'string' },
        pincodes: { type: 'string' },
        category: { type: 'string' },
        peerCompany: { type: 'string' },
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
  if (typeof args.brand === 'string' && args.brand.trim()) merged.brand = args.brand.trim();
  if (typeof args.category === 'string' && args.category.trim()) merged.category = args.category.trim();
  if (typeof args.approvedKeyword === 'string' && args.approvedKeyword.trim()) {
    merged.approvedKeyword = args.approvedKeyword.trim();
  }
  return merged;
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.map((s) => String(s || '').trim()).filter(Boolean);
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

function trimIntelSummary(intel: MarketIntelligenceResponse) {
  return {
    scope: intel.scope,
    summary: intel.summary,
    topBrands: intel.brandLeaderboard.slice(0, 8),
    topRetailers: intel.retailerBreakdown.slice(0, 12),
    topSkus: intel.skuLeaderboard.slice(0, 12),
    topCities: intel.geoBreakdown.cities.slice(0, 10),
    topPincodes: intel.geoBreakdown.pincodes.slice(0, 10),
    categoryBenchmarks: intel.categoryBenchmarks.slice(0, 8),
    whiteSpaceStores: intel.whiteSpaceStores.slice(0, 10),
    ...(intel.stockSummary ? { stockSummary: intel.stockSummary } : {}),
  };
}

function trimStockSummary(stock: StockIntelligenceResponse) {
  return {
    source: stock.source,
    kpis: stock.kpis,
    topAreas: stock.byArea.slice(0, 10),
    topPincodes: stock.byPincode.slice(0, 10),
    topHotspots: stock.topHotspots.slice(0, 10),
    topStoresNeedingRestock: stock.byStore.slice(0, 12).map((s) => ({
      shopName: s.shopName,
      area: s.area,
      city: s.city,
      pincode: s.pincode,
      totalStockUnits: s.totalStockUnits,
      lowStockCount: s.lowStockCount,
      outOfStockCount: s.outOfStockCount,
      inStockRatePct: s.inStockRatePct,
      avgDaysOfInventory: s.avgDaysOfInventory,
      urgentSkus: s.skus.filter((k) => k.status !== 'Healthy').slice(0, 4),
    })),
  };
}

function trimPricingSummary(pricing: PricingComplianceResponse) {
  return {
    pricingStatusFilter: pricing.pricingStatusFilter,
    kpis: pricing.kpis,
    topStoreSkuAlerts: pricing.storeSkuPricing.slice(0, 12),
    topSkuPricing: pricing.skuPricing.slice(0, 12),
    topAreaPriceIndex: pricing.geoPricing.slice(0, 10),
  };
}

function trimPeerSummary(peer: PeerInsightsResponse) {
  return {
    ownBaseline: peer.ownBaseline,
    availablePeers: peer.availablePeers,
    peers: peer.peers.slice(0, 10),
    privacyNotice: peer.privacyNotice,
  };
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
          .slice(0, 4)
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
            .slice(0, 8)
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
          .slice(0, 3)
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

async function callGeminiWithFallback(
  ai: GoogleGenAI,
  params: {
    systemInstruction: string;
    input: string;
    tools?: typeof ANALYST_TOOLS;
  },
) {
  const invoke = (model: string) =>
    ai.interactions.create({
      model,
      system_instruction: params.systemInstruction,
      input: params.input,
      ...(params.tools && params.tools.length > 0 ? { tools: params.tools } : {}),
      generation_config: {
        thinking_level: 'minimal',
        max_output_tokens: 1100,
      },
      store: false,
    });

  try {
    return await invoke('gemini-helium');
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) throw err;
    console.warn('[manufacturerAiService] gemini-helium failed, falling back to gemini-3.5-flash-lite:', msg);
    return await invoke('gemini-3.5-flash-lite');
  }
}

export async function runManufacturerAiAnalyst(
  manufacturer: AuthenticatedManufacturer,
  body: Record<string, unknown>,
): Promise<AiAnalystResponse> {
  const startedAt = Date.now();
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

  const activeStates = asStringArray(baseFilters.states);
  const activeCities = asStringArray(baseFilters.cities);
  const activePincodes = asStringArray(baseFilters.pincodes);
  const activeDistrictNames = Array.isArray(baseFilters.districts)
    ? (baseFilters.districts as DistrictFilterSelection[])
        .map((d) => (d && typeof d.name === 'string' ? d.name : ''))
        .filter(Boolean)
    : [];

  const historyRaw = Array.isArray(body.history) ? body.history : [];
  const history: AiAnalystChatTurn[] = historyRaw
    .filter(
      (t): t is AiAnalystChatTurn =>
        Boolean(t) &&
        typeof t === 'object' &&
        ((t as AiAnalystChatTurn).role === 'user' || (t as AiAnalystChatTurn).role === 'assistant') &&
        typeof (t as AiAnalystChatTurn).content === 'string',
    )
    .slice(-6)
    .map((t) => ({ role: t.role, content: t.content.slice(0, 900) }));

  const approvedKeywords = getEffectiveApprovedKeywords({
    role: 'manufacturer',
    manufacturerStatus: 'active',
    assignedCompanyName: manufacturer.assignedCompanyName,
    assignedBrands: manufacturer.assignedBrands,
    approvedKeywords: manufacturer.approvedKeywords,
    excludedKeywords: manufacturer.excludedKeywords,
  });

  // Never block chat waiting for background memory refresh
  void refreshManufacturerMemory(manufacturer, false).catch(() => {});

  // Deterministic intent pre-fetch: run ONLY matched domain queries + cached memory + pincode details in parallel
  const intents = detectManufacturerAiIntents(question, {
    states: activeStates,
    cities: activeCities,
    districtNames: activeDistrictNames,
  });

  const toolsCalled: string[] = [];
  let latestAuditIntel: MarketIntelligenceResponse | null = null;

  const dateRangeVal = validDateRange(baseFilters.dateRange);

  const [
    ai,
    intelRes,
    pricingRes,
    stockRes,
    peerRes,
    dormantRes,
    memoryResult,
    pincodeDirectory,
  ] = await Promise.all([
    getGeminiClient(),
    intents.sales
      ? queryManufacturerIntelligence(manufacturer, baseFilters).then((res) => {
          toolsCalled.push('sales_overview');
          return res;
        })
      : Promise.resolve(null),
    intents.pricing
      ? queryManufacturerPricingIntelligence(manufacturer, baseFilters).then((res) => {
          toolsCalled.push('pricing_mrp_compliance');
          return res;
        })
      : Promise.resolve(null),
    intents.stock
      ? queryManufacturerStockIntelligence(manufacturer, baseFilters).then((res) => {
          toolsCalled.push('retailer_stock_intelligence');
          return res;
        })
      : Promise.resolve(null),
    intents.peer
      ? queryPeerCompanyInsights(manufacturer, baseFilters).then((res) => {
          toolsCalled.push('peer_company_insights');
          return res;
        })
      : Promise.resolve(null),
    intents.dormant
      ? getDormantCatalogSkus(manufacturer, dateRangeVal)
          .then((res) => {
            toolsCalled.push('dormant_catalog_skus');
            return res;
          })
          .catch(() => [])
      : Promise.resolve(null),
    getRelevantMemoryForPrompt(
      manufacturer.uid,
      {
        query: question,
        states: activeStates,
        cities: activeCities,
        pincodes: activePincodes,
        approvedKeyword:
          typeof baseFilters.approvedKeyword === 'string' ? baseFilters.approvedKeyword : undefined,
        brand: typeof baseFilters.brand === 'string' ? baseFilters.brand : undefined,
      },
      6,
    ),
    intents.pincodes.length > 0
      ? Promise.all(
          intents.pincodes.map(async (pin) => {
            const detail = await fetchPincodeDetailsServer(pin).catch(() => null);
            return detail
              ? {
                  pincode: detail.pincode,
                  state: detail.state,
                  district: detail.district,
                  primaryLocality: detail.primaryLocality,
                }
              : { pincode: pin, notFound: true };
          }),
        )
      : Promise.resolve([]),
  ]);

  if (intelRes) latestAuditIntel = intelRes;

  const prefetchedPayload: Record<string, unknown> = {};
  if (intelRes) prefetchedPayload.salesIntelligence = trimIntelSummary(intelRes);
  if (pricingRes) prefetchedPayload.pricingCompliance = trimPricingSummary(pricingRes);
  if (stockRes) prefetchedPayload.stockIntelligence = trimStockSummary(stockRes);
  if (peerRes) prefetchedPayload.peerCompanyInsights = trimPeerSummary(peerRes);
  if (dormantRes) {
    prefetchedPayload.dormantCatalogSkus = {
      count: dormantRes.length,
      items: dormantRes.slice(0, 12),
    };
  }
  if (pincodeDirectory.length > 0) {
    prefetchedPayload.pincodeDirectory = pincodeDirectory;
  }

  const executeTool = async (name: string, argsRaw: Record<string, unknown>): Promise<unknown> => {
    toolsCalled.push(name);
    const effectiveFilters = buildEffectiveToolFilters(baseFilters, argsRaw);

    if (name === 'lookup_indian_geography') {
      const rawPin = typeof argsRaw.pincode === 'string' ? argsRaw.pincode.trim() : '';
      const rawDistrict = typeof argsRaw.districtName === 'string' ? argsRaw.districtName.trim() : '';
      const rawState = typeof argsRaw.stateName === 'string' ? argsRaw.stateName.trim() : '';

      if (rawPin) {
        const parsed = parsePincodeList(rawPin);
        if (parsed.length === 0) return { error: `Invalid 6-digit Indian pincode: "${rawPin}"` };
        const detail = await fetchPincodeDetailsServer(parsed[0]);
        if (!detail) return { error: `Pincode ${parsed[0]} was not found.` };
        return {
          pincode: detail.pincode,
          state: detail.state,
          district: detail.district,
          primaryLocality: detail.primaryLocality,
          offices: detail.offices.slice(0, 12),
        };
      }

      if (rawDistrict) {
        const match = await findIndianDistrictByName(rawDistrict, rawState || undefined);
        if (!match) {
          return { error: `District "${rawDistrict}" could not be resolved.` };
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
          district: match.name,
          officialPincodeCount: officialPins.length,
          districtCoverage: intel.districtCoverage
            ? {
                totalOfficialPincodes: intel.districtCoverage.totalOfficialPincodes,
                activeSellingPincodes: intel.districtCoverage.activeSellingPincodes,
                uncoveredPincodesCount: intel.districtCoverage.uncoveredPincodesCount,
                pincodeCoveragePct: intel.districtCoverage.pincodeCoveragePct,
                topUncoveredWithCategoryDemand: intel.districtCoverage.uncoveredPincodes
                  .filter((u) => u.hasCategoryStores)
                  .slice(0, 12),
              }
            : null,
        };
      }

      if (rawState) {
        const st = await findIndianStateByName(rawState);
        if (!st) return { error: `State "${rawState}" could not be resolved.` };
        return { state: st.name, districtCount: st.districtCount, officeCount: st.officeCount };
      }

      return { error: 'Provide stateName, districtName, or pincode.' };
    }

    if (name === 'get_sales_overview') {
      const intel = await queryManufacturerIntelligence(manufacturer, effectiveFilters);
      latestAuditIntel = intel;
      return trimIntelSummary(intel);
    }

    if (name === 'get_retailer_stock_intelligence') {
      const stock = await queryManufacturerStockIntelligence(manufacturer, {
        ...effectiveFilters,
        stockStatus: typeof argsRaw.stockStatus === 'string' ? argsRaw.stockStatus : 'all',
      });
      return trimStockSummary(stock);
    }

    if (name === 'get_pricing_and_mrp_compliance') {
      const pricing = await queryManufacturerPricingIntelligence(manufacturer, {
        ...effectiveFilters,
        pricingStatus: typeof argsRaw.pricingStatus === 'string' ? argsRaw.pricingStatus : 'all',
      });
      const limit = clampLimit(argsRaw.limit, 12, 20);
      return {
        ...trimPricingSummary(pricing),
        topStoreSkuAlerts: pricing.storeSkuPricing.slice(0, limit),
      };
    }

    if (name === 'get_peer_company_insights') {
      const peer = await queryPeerCompanyInsights(manufacturer, {
        ...effectiveFilters,
        peerCompany: typeof argsRaw.peerCompany === 'string' ? argsRaw.peerCompany : undefined,
      });
      return trimPeerSummary(peer);
    }

    return { error: `Unknown tool: ${name}` };
  };

  const resolvedWindow = resolveDateWindows(
    dateRangeVal,
    typeof baseFilters.startDate === 'string' ? baseFilters.startDate : undefined,
    typeof baseFilters.endDate === 'string' ? baseFilters.endDate : undefined,
  );
  const effectiveGeoScope = latestAuditIntel?.scope ?? {
    pincodes: activePincodes,
    cities: activeCities,
    states: activeStates,
  };
  const dateWindow = `${latestAuditIntel?.scope.startDate || resolvedWindow.startDate} to ${
    latestAuditIntel?.scope.endDate || resolvedWindow.endDate
  }`;
  const geographySummary = summarizeGeography(effectiveGeoScope);

  const memoryBlock = formatMemoryForPrompt(memoryResult.relevant);

  const systemInstruction = `You are QuickBill Market Intelligence Analyst for ${
    manufacturer.assignedCompanyName || approvedKeywords.join(', ') || 'this Manufacturer'
  }.
Approved keywords: ${approvedKeywords.join(', ') || 'none'} | Excluded: ${
    manufacturer.excludedKeywords.join(', ') || 'none'
  }.
Window: ${dateWindow} | Geography: ${geographySummary}.

MEMORY:
${memoryBlock}

RULES:
- Use ONLY exact figures from LIVE_PREFETCHED_DATA (or tool outputs if called). Never fabricate metrics.
- Competitor sales revenue, units, bill counts, exact stock, and market share % are blocked by Zero-Exposure Firewall; pivot to non-sales peerCompanyInsights or k-anonymized category benchmarks.
- Cite k-anonymity suppression reason whenever benchmarkAvailable or densityGatePassed is false (>=3 stores; >=3 companies for category share).
- Format money in ₹. Label pincodes with locality when known (e.g. "284003 (Locality, District)").
- Keep answerMarkdown concise (max 180 words) using **What's happening**, **Why**, **Action**. Max 8 rows in dataTable.

OUTPUT ONLY valid JSON:
{"answerMarkdown":"...","kpiHighlights":[{"label":"...","value":"₹...","delta":"..."}],"dataTable":{"title":"...","columns":["..."],"rows":[["..."]]},"suggestedFilters":{"dateRange":"30d","states":[],"cities":[],"pincodes":[]},"followUpQuestions":["...","..."]}
Omit dataTable or suggestedFilters if unneeded.`;

  const conversationPrefix =
    history.length > 0
      ? `Recent chat:\n${history
          .map((h) => `${h.role === 'user' ? 'User' : 'Analyst'}: ${h.content}`)
          .join('\n')}\n\n`
      : '';

  const userPrompt = `LIVE_PREFETCHED_DATA:\n${JSON.stringify(prefetchedPayload)}\n\n${conversationPrefix}User Question: ${question}`;

  try {
    let accumulatedSteps: unknown[] = [];
    let finalOutputText = '';
    const maxRounds = intents.needsGeoTool ? 2 : 1;

    for (let round = 0; round < maxRounds; round++) {
      const roundInput =
        round === 0
          ? userPrompt
          : ([
              { type: 'user_input', content: [{ type: 'text', text: userPrompt }] },
              ...accumulatedSteps,
            ] as unknown as string);

      const interaction = await callGeminiWithFallback(ai, {
        systemInstruction,
        input: roundInput,
        tools: intents.needsGeoTool ? ANALYST_TOOLS : undefined,
      });

      const steps = (interaction.steps ?? []) as Array<Record<string, unknown>>;
      const pendingCalls = intents.needsGeoTool
        ? steps.filter(
            (step): step is { type: 'function_call'; id: string; name: string; arguments?: Record<string, unknown> } =>
              step.type === 'function_call' && typeof step.name === 'string' && typeof step.id === 'string',
          )
        : [];

      if (pendingCalls.length === 0 || round === maxRounds - 1) {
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
    const finalGeoScope = latestAuditIntel?.scope ?? effectiveGeoScope;
    const finalGeographySummary = summarizeGeography(finalGeoScope);
    const finalDateWindow = latestAuditIntel
      ? `${latestAuditIntel.scope.startDate} to ${latestAuditIntel.scope.endDate}`
      : dateWindow;

    const pricingStoreCount = pricingRes
      ? new Set(pricingRes.storeSkuPricing.map((r) => r.retailerUid)).size
      : 0;
    const activeStores =
      latestAuditIntel?.summary.activeSellingStores ??
      stockRes?.kpis.totalStoresTracked ??
      pricingStoreCount;
    const categoryStores =
      latestAuditIntel?.summary.totalCategoryStores ??
      stockRes?.kpis.totalStoresTracked ??
      pricingStoreCount;
    const benchmarkAvailable =
      latestAuditIntel?.summary.overallBenchmarkAvailable ??
      Boolean(peerRes?.peers.some((p) => p.densityGatePassed));
    const suppressionNote = latestAuditIntel?.summary.overallSuppressionReason;

    const audit: AiAuditTrail = {
      companyName: manufacturer.assignedCompanyName || approvedKeywords.join(', '),
      toolsCalled: Array.from(new Set(toolsCalled)),
      dateWindow: finalDateWindow,
      geographySummary: finalGeographySummary,
      activeStores,
      categoryStores,
      benchmarkAvailable,
      ...(suppressionNote ? { suppressionNote } : {}),
    };

    // Deterministic insight ID computed up front; persist strictly in background (never await)
    let savedInsightId: string | null = null;
    if (audit.toolsCalled.length > 0 && answerMarkdown.length >= 60) {
      const title = question.slice(0, 88);
      const plainSummary = answerMarkdown
        .replace(/\*\*|__|#+\s*/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 320);
      const approvedKw =
        latestAuditIntel?.scope.approvedKeywordFilter ||
        (typeof baseFilters.approvedKeyword === 'string' ? baseFilters.approvedKeyword : undefined);
      savedInsightId = computeGeneratedInsightDocId({
        title,
        geoScope: finalGeographySummary,
        keyword: approvedKw,
      });
      void saveGeneratedInsight(manufacturer.uid, {
        title,
        summary: plainSummary,
        tags: Array.from(
          new Set([
            ...audit.toolsCalled.map((t) => t.replace(/^get_/, '').split('_')[0]),
            ...(finalGeoScope.pincodes || []).slice(0, 2),
          ]),
        ).slice(0, 6),
        geoScope: finalGeographySummary,
        keyword: approvedKw,
      }).catch(() => {});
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
      memoryCount: savedInsightId ? memoryResult.totalCount + 1 : memoryResult.totalCount,
      memoryUsedCount: memoryResult.relevant.length,
      savedInsightId,
      latencyMs: Date.now() - startedAt,
      fastMode: true,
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
