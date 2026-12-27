import type { GoogleGenAI } from '@google/genai';
import {
  buildCompactPublicContext,
  getPublicCatalogSummary,
  PublicServiceError,
} from './publicCatalogService.ts';
import { KeyedTtlCache } from './ttlCache.ts';
import {
  findForbiddenPublicPayloadIssues,
  isPrivateSalesOrStockQuery,
  sanitizePublicChatInput,
  sanitizeSuggestedAction,
  type PublicAiActionTarget,
  type PublicCatalogSearchMatch,
} from '../src/utils/publicCatalogSanitizer.ts';
import { shouldAttachPublicCatalogCards } from '../src/utils/aiIntent.ts';

// Hard public security boundary: this AI service ONLY imports publicCatalogService.
// It never accesses sales, stock, retailers, users, payments, commissions, or private AI memory.

const PUBLIC_AI_RESPONSE_CACHE_TTL_MS = 2 * 60 * 1000;
const PUBLIC_AI_CACHE_MAX_ENTRIES = 200;
const publicAiResponseCache = new KeyedTtlCache<PublicAiAssistantResponse>(
  PUBLIC_AI_RESPONSE_CACHE_TTL_MS,
  PUBLIC_AI_CACHE_MAX_ENTRIES,
);

let sharedPublicGeminiClient: GoogleGenAI | null = null;
async function getPublicGeminiClient(): Promise<GoogleGenAI> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new PublicServiceError(
      503,
      'Public AI assistant is temporarily unavailable because GEMINI_API_KEY is not configured on the server.',
    );
  }
  if (!sharedPublicGeminiClient) {
    const { GoogleGenAI: GenAICtor } = await import('@google/genai');
    sharedPublicGeminiClient = new GenAICtor({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedPublicGeminiClient;
}

export interface PublicAiAssistantResponse {
  answerMarkdown: string;
  catalogMatches?: PublicCatalogSearchMatch[];
  suggestedAction?: PublicAiActionTarget;
  followUpQuestions: string[];
  latencyMs: number;
  cached?: boolean;
}

function normalizeCacheKey(message: string): string {
  return message.toLowerCase().replace(/\s+/g, ' ').trim();
}

function extractStructuredJson(raw: string): {
  answerMarkdown?: string;
  suggestedAction?: PublicAiActionTarget;
  followUpQuestions?: string[];
} | null {
  const trimmed = raw.trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.unshift(fenced[1].trim());
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        return {
          answerMarkdown:
            typeof parsed.answerMarkdown === 'string' && parsed.answerMarkdown.trim()
              ? parsed.answerMarkdown.trim()
              : undefined,
          suggestedAction: sanitizeSuggestedAction(parsed.suggestedAction),
          followUpQuestions: Array.isArray(parsed.followUpQuestions)
            ? parsed.followUpQuestions
                .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
                .map((q) => q.trim().slice(0, 120))
                .slice(0, 2)
            : undefined,
        };
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

async function generatePublicSinglePass(
  ai: GoogleGenAI,
  systemInstruction: string,
  userPrompt: string,
): Promise<string> {
  const callModel = async (model: string): Promise<string> => {
    const interaction = await ai.interactions.create({
      model,
      system_instruction: systemInstruction,
      input: userPrompt,
      generation_config: {
        thinking_level: 'minimal',
        max_output_tokens: 700,
      },
      store: false,
    });
    return (interaction.output_text ?? '').trim();
  };

  try {
    return await callModel('gemini-3.5-flash-lite');
  } catch (primaryErr) {
    const primaryMsg = primaryErr instanceof Error ? primaryErr.message : '';
    console.warn('[publicAiService] Primary model failed, falling back to gemini-helium:', primaryMsg);
    return await callModel('gemini-helium');
  }
}

export async function runPublicAiAssistant(rawBody: unknown): Promise<PublicAiAssistantResponse> {
  const startedAt = Date.now();
  const parsedInput = sanitizePublicChatInput(rawBody);
  if (!parsedInput) {
    throw new PublicServiceError(400, 'Please enter a valid question (up to 600 characters).');
  }

  const { message, history } = parsedInput;

  // Immediate privacy firewall refusal before invoking any model or cache lookup.
  if (isPrivateSalesOrStockQuery(message)) {
    const overview = await getPublicCatalogSummary().catch(() => null);
    const catalogLine =
      overview && overview.totalSkus > 0
        ? `Publicly, I can share live Global Catalog coverage (**${overview.totalSkus.toLocaleString('en-IN')} listed SKUs** across **${overview.totalBrands} brands**), official MRPs, pack sizes, and how the platform works.`
        : 'Publicly, I can share live Global Catalog listings, official MRPs, pack sizes, and how QuickBill works for retailers and manufacturers.';

    return {
      answerMarkdown:
        `I can’t share private retailer sales, revenue, units sold, store selling prices, retailer names/addresses, or store stock quantities.\n\n` +
        `All granular sell-out and inventory telemetry in **QuickBill Global** is protected by our **Two-Tier Privacy Firewall**—accessible only inside a verified, Super Admin-approved Manufacturer Portal workspace scoped to that company’s own approved keywords.\n\n` +
        `${catalogLine}`,
      suggestedAction: {
        label: 'Request Manufacturer Onboarding',
        target: 'manufacturer_onboard',
      },
      followUpQuestions: [
        'Which HUL, ITC, Dabur & Fortune Foods items are on the Global Catalog?',
        'How is competitor data kept private between HUL and ITC?',
      ],
      latencyMs: Date.now() - startedAt,
    };
  }

  // Fast 2-minute response cache for identical first-turn public questions (starter chips <50ms)
  const cacheKey = history.length === 0 ? normalizeCacheKey(message) : null;
  if (cacheKey) {
    const cached = publicAiResponseCache.get(cacheKey);
    if (cached) {
      return {
        ...cached,
        cached: true,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  // Deterministic local pre-retrieval (<5ms when warm) — zero multi-round tool calls
  const [ai, context] = await Promise.all([
    getPublicGeminiClient(),
    buildCompactPublicContext(message),
  ]);

  const systemInstruction = `You are the **QuickBill Universal Public Assistant** on the public landing page of QuickBill Global Retail POS & Manufacturer Intelligence.

STYLE & SPEED:
- Audience: Indian retail/kirana shop owners, FMCG brand managers, distributors, and reseller partners.
- Keep answers crisp: 3–5 concise sentences or a tight bullet list. If asked in Hinglish, reply in crisp Hinglish/English mix.
- Ground ALL SKU counts, brand lists, MRPs, and subscription pricing strictly in LIVE_PUBLIC_CONTEXT below. Never invent counts, SKUs, or prices.

HARD PRIVACY RULE:
- You ONLY have public catalog metadata (name, brand, company, category, unit, official MRP, shelf life) and public platform facts.
- Refuse any request for retailer sales, revenue, units sold, store selling prices, retailer identities/addresses, or store stock counts. Explain QuickBill's Two-Tier Privacy Firewall and offer onboarding or catalog info.
- Never output third-party CDN URLs (grofers.com, blinkit.com, zomato.com, hyperpure.com).

OUTPUT:
Return ONLY valid JSON:
{"answerMarkdown":"Concise Markdown answer","suggestedAction":{"label":"Short CTA","target":"retailer_signup"|"manufacturer_onboard"|"manufacturer_landing"|"partner_program"},"followUpQuestions":["Short follow-up 1","Short follow-up 2"]}
Omit suggestedAction if not needed. Return at most 2 short followUpQuestions.`;

  const conversationPrefix =
    history.length > 0
      ? `Recent conversation:\n${history
          .map((h) => `${h.role === 'user' ? 'Visitor' : 'Assistant'}: ${h.content}`)
          .join('\n')}\n\n`
      : '';

  const contextJson = JSON.stringify({
    catalogOverview: context.catalogOverview,
    pricing: context.pricing,
    topicFacts: context.topicFacts,
    matchedPublicSkus: context.matchedSkus.map((m) => ({
      name: m.name,
      brand: m.brand,
      company: m.companyName,
      category: m.category,
      unit: m.unit,
      mrp: m.mrp,
      ...(m.shelfLife ? { shelfLife: m.shelfLife } : {}),
    })),
  });

  const userPrompt = `LIVE_PUBLIC_CONTEXT (zero sales/stock data):\n${contextJson}\n\n${conversationPrefix}Visitor Question: ${message}`;

  let finalOutputText = '';
  try {
    finalOutputText = await generatePublicSinglePass(ai, systemInstruction, userPrompt);
  } catch (err) {
    if (err instanceof PublicServiceError) throw err;
    const msg = err instanceof Error ? err.message : 'Unable to reach AI assistant.';
    throw new PublicServiceError(502, `Public AI assistant error: ${msg}`);
  }

  if (!finalOutputText) {
    throw new PublicServiceError(502, 'The assistant returned an empty response. Please try again.');
  }

  const structured = extractStructuredJson(finalOutputText);
  const answerMarkdown = (structured?.answerMarkdown || finalOutputText).trim();
  const attachCards = shouldAttachPublicCatalogCards(message) && context.matchedSkus.length > 0;

  const response: PublicAiAssistantResponse = {
    answerMarkdown,
    ...(attachCards ? { catalogMatches: context.matchedSkus.slice(0, 6) } : {}),
    ...(structured?.suggestedAction ? { suggestedAction: structured.suggestedAction } : {}),
    followUpQuestions:
      structured?.followUpQuestions && structured.followUpQuestions.length > 0
        ? structured.followUpQuestions.slice(0, 2)
        : [
            'How does a small kirana shop start billing in 5 minutes?',
            'How do FMCG brands get pincode-wise sales & MRP compliance data?',
          ],
    latencyMs: Date.now() - startedAt,
  };

  const leaks = findForbiddenPublicPayloadIssues(response);
  if (leaks.length > 0) {
    console.error('[publicAiService] Blocked unsafe AI response:', leaks);
    throw new PublicServiceError(500, 'Response blocked by public privacy firewall.');
  }

  if (cacheKey) {
    publicAiResponseCache.set(cacheKey, response);
  }

  return response;
}
