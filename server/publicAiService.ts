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

  const { message, history, audience, lang } = parsedInput;
  const isRetailerMode = audience === 'retailer';

  // Immediate privacy firewall refusal before invoking any model or cache lookup.
  if (isPrivateSalesOrStockQuery(message)) {
    const overview = await getPublicCatalogSummary().catch(() => null);
    const skuCountStr = overview && overview.totalSkus > 0 ? overview.totalSkus.toLocaleString('en-IN') : '';
    const brandCountStr = overview && overview.totalBrands > 0 ? String(overview.totalBrands) : '';

    if (isRetailerMode) {
      if (lang === 'hi') {
        const catalogLineHi = skuCountStr
          ? `सार्वजनिक रूप से मैं पहले से लोड कैटलॉग (**${skuCountStr} SKUs**, **${brandCountStr} ब्रांड्स**), आधिकारिक MRP और QuickBill POS सुविधाओं की जानकारी दे सकता हूँ।`
          : 'सार्वजनिक रूप से मैं पहले से लोड कैटलॉग, आधिकारिक MRP और QuickBill POS सुविधाओं की जानकारी दे सकता हूँ।';
        return {
          answerMarkdown:
            `मैं किसी भी दुकान की निजी बिक्री, कमाई, बिक्री दर, ग्राहक मोबाइल नंबर या लाइव स्टॉक नहीं दिखा सकता।\n\n` +
            `हर रिटेलर के बिक्री बिल, कस्टम/खुला सामान और स्टॉक की जानकारी पूरी तरह उसी दुकान के खाते में निजी रहती है।\n\n` +
            `${catalogLineHi}`,
          suggestedAction: { label: 'मुफ़्त रिटेलर अकाउंट बनाएं', target: 'retailer_signup' },
          followUpQuestions: [
            'किराना या कॉस्मेटिक्स दुकान 2 मिनट में बिलिंग कैसे शुरू करे?',
            'Maida 250 g या Oil 250 ml जैसे खुले सामान की कीमत अपने-आप कैसे निकलती है?',
          ],
          latencyMs: Date.now() - startedAt,
        };
      }
      if (lang === 'hinglish') {
        const catalogLineHinglish = skuCountStr
          ? `Public mode mein main sirf pre-loaded catalog (**${skuCountStr} SKUs**, **${brandCountStr} brands**), official MRPs aur QuickBill POS features ke baare mein bata sakta hoon.`
          : 'Public mode mein main sirf pre-loaded catalog, official MRPs aur QuickBill POS features ke baare mein bata sakta hoon.';
        return {
          answerMarkdown:
            `Main kisi bhi dukaan ki private sales, revenue, selling prices, customer numbers ya live stock share nahi kar sakta.\n\n` +
            `Har retailer ka billing ledger, loose/custom stock aur Sales Bills bilkul private rehta hai unke apne QuickBill POS account mein.\n\n` +
            `${catalogLineHinglish}`,
          suggestedAction: { label: 'Free Retailer Account Banayein', target: 'retailer_signup' },
          followUpQuestions: [
            'Kirana ya cosmetics shop 2 minute mein billing kaise shuru kare?',
            'Maida 250 g ya Oil 250 ml jaise loose items ka rate auto-calculate kaise hota hai?',
          ],
          latencyMs: Date.now() - startedAt,
        };
      }

      const catalogLine = skuCountStr
        ? `Publicly, I can share pre-loaded catalog coverage (**${skuCountStr} listed SKUs** across **${brandCountStr} brands**), official MRPs, pack sizes, and how QuickBill POS works.`
        : 'Publicly, I can share pre-loaded catalog listings, official MRPs, pack sizes, and how QuickBill POS works.';
      return {
        answerMarkdown:
          `I can’t share any shop’s private sales, revenue, selling prices, customer numbers, or live stock quantities.\n\n` +
          `Every retailer’s billing ledger, selling prices, loose/custom inventory, and Sales Bills stay strictly private inside that shop’s own QuickBill POS account.\n\n` +
          `${catalogLine}`,
        suggestedAction: {
          label: 'Start Free Retailer Account',
          target: 'retailer_signup',
        },
        followUpQuestions: [
          'How does a kirana or cosmetics shop start billing in 2 minutes?',
          'How do loose items like Maida 250 g or Oil 250 ml auto-calculate price?',
        ],
        latencyMs: Date.now() - startedAt,
      };
    }

    const catalogLine = skuCountStr
      ? `Publicly, I can share pre-loaded catalog coverage (**${skuCountStr} listed SKUs** across **${brandCountStr} brands**), official MRPs, pack sizes, and how QuickBill POS works.`
      : 'Publicly, I can share pre-loaded catalog listings, official MRPs, pack sizes, and how QuickBill POS works.';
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
  const cacheKey = history.length === 0 ? `${audience}:${lang}:${normalizeCacheKey(message)}` : null;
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

  const languageDirective =
    lang === 'hi'
      ? 'LANGUAGE REQUIREMENT: Reply strictly in clear, natural everyday Hindi (Devanagari script) suited for Indian shopkeepers, including followUpQuestions and suggestedAction.label. Keep product brand names, units (kg, g, ml, ltr), and ₹ prices easy to read.'
      : lang === 'hinglish'
        ? 'LANGUAGE REQUIREMENT: Reply strictly in natural Roman-script Hinglish (everyday Indian retail phrasing like "Bill save karein", "Barcode scan karein", "WhatsApp bill bhejein"), including followUpQuestions and suggestedAction.label.'
        : 'LANGUAGE REQUIREMENT: Reply in crisp, clear English (unless the visitor writes in Hindi/Hinglish, in which case match their language).';

  const systemInstruction = isRetailerMode
    ? `You are the **QuickBill POS Assistant** on the main retail website of QuickBill POS.

STYLE & FOCUS:
- Audience: Indian retail shop owners (kirana, general stores, cosmetics, mini-marts) and visitors evaluating QuickBill POS.
- ${languageDirective}
- Focus exclusively on retail store workflows: fast phone-camera & USB barcode scanning, pre-loaded barcodes, loose/weight items (Atta, Maida, Rava, Oil in g/kg/ml/ltr with automatic price calculation and stock deduction), 80mm thermal receipt printing, optional customer mobile + WhatsApp bill share, wholesale purchase invoices, Sales Bills history & date filters, mobile/desktop PWA setup, and retailer pricing.
- Do NOT pitch manufacturer intelligence, brand analytics, or manufacturer data plans.
- Keep answers crisp: 3–5 concise sentences or a tight bullet list.
- Ground ALL SKU counts, brand lists, MRPs, and subscription pricing strictly in LIVE_PUBLIC_CONTEXT below. Never invent counts, SKUs, or prices.

HARD PRIVACY RULE:
- You ONLY have public catalog metadata (name, brand, company, category, unit, official MRP, shelf life) and public POS feature facts.
- Refuse any request for any shop's private sales, revenue, units sold, store selling prices, retailer identities/addresses, or store stock counts.
- Never output third-party CDN URLs (grofers.com, blinkit.com, zomato.com, hyperpure.com).

OUTPUT:
Return ONLY valid JSON:
{"answerMarkdown":"Concise Markdown answer","suggestedAction":{"label":"Short CTA","target":"retailer_signup"|"partner_program"},"followUpQuestions":["Short retailer follow-up 1","Short retailer follow-up 2"]}
Omit suggestedAction if not needed. Return at most 2 short retailer-focused followUpQuestions.`
    : `You are the **QuickBill Universal Public Assistant** on the public landing page of QuickBill Global Retail POS & Manufacturer Intelligence.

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

  const rawSuggestedAction = structured?.suggestedAction;
  const safeSuggestedAction =
    isRetailerMode &&
    (rawSuggestedAction?.target === 'manufacturer_onboard' ||
      rawSuggestedAction?.target === 'manufacturer_landing')
      ? undefined
      : rawSuggestedAction;

  const defaultFollowUps = isRetailerMode
    ? lang === 'hi'
      ? [
          'Maida 250 g या Oil 250 ml जैसे खुले सामान की कीमत अपने-आप कैसे निकलती है?',
          'थोक बिल, स्टॉक ट्रैकिंग और बिक्री बिल कैसे काम करते हैं?',
        ]
      : lang === 'hinglish'
        ? [
            'Maida 250 g ya Oil 250 ml jaise loose items ka rate auto-calculate kaise hota hai?',
            'Wholesale bills, stock tracking aur Sales Bills kaise kaam karte hain?',
          ]
        : [
            'How do loose items like Maida 250 g or Oil 250 ml auto-calculate price?',
            'How do wholesale bills, stock tracking, and Sales Bills work?',
          ]
    : [
        'How does a small kirana shop start billing in 5 minutes?',
        'How do FMCG brands get pincode-wise sales & MRP compliance data?',
      ];

  const response: PublicAiAssistantResponse = {
    answerMarkdown,
    ...(attachCards ? { catalogMatches: context.matchedSkus.slice(0, 6) } : {}),
    ...(safeSuggestedAction ? { suggestedAction: safeSuggestedAction } : {}),
    followUpQuestions:
      structured?.followUpQuestions && structured.followUpQuestions.length > 0
        ? structured.followUpQuestions.slice(0, 2)
        : defaultFollowUps,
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
