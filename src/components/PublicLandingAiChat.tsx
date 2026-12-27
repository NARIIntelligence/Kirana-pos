import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Loader2,
  MessageSquareText,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  PublicAiActionTarget,
  PublicCatalogSearchMatch,
} from '../utils/publicCatalogSanitizer';
import { formatINR } from '../utils/format';
import { SafeMarkdown } from './manufacturer/SafeMarkdown';
import { buildContextualLoadingText } from '../utils/aiIntent';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  catalogMatches?: PublicCatalogSearchMatch[];
  suggestedAction?: PublicAiActionTarget;
  followUpQuestions?: string[];
  latencyMs?: number;
  cached?: boolean;
  error?: boolean;
}

export interface PublicAiHandlers {
  onRetailerSignup: () => void;
  onManufacturerOnboard: () => void;
  onManufacturerLanding: () => void;
  onPartnerProgram: () => void;
}

const STARTER_CHIPS = [
  'Which HUL, ITC, Dabur & Fortune Foods items are on the Global Catalog?',
  'How does a small kirana shop start billing in 5 minutes?',
  'How do FMCG brands get pincode-wise sales & MRP compliance data?',
  'How is competitor data kept private between HUL and ITC?',
  'How does the Reseller Partner program work?',
];

interface PublicLandingAiChatProps {
  handlers: PublicAiHandlers;
  externalPrompt?: { id: number; text: string } | null;
  onConsumeExternalPrompt?: () => void;
  dark?: boolean;
  isPreview?: boolean;
}

export function PublicLandingAiChat({
  handlers,
  externalPrompt,
  onConsumeExternalPrompt,
  dark = false,
  isPreview = false,
}: PublicLandingAiChatProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [input, setInput] = useState('');
  const [embeddedInput, setEmbeddedInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState('Checking live catalog...');
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Hi! I’m the **QuickBill Universal AI Assistant**. Ask me about listed Indian FMCG houses (HUL, ITC, Dabur, P&G, Colgate, Fortune Foods), official MRPs, retailer POS setup, reseller commissions, or how our Privacy Firewall protects store data.',
      followUpQuestions: STARTER_CHIPS.slice(0, 3),
    },
  ]);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (drawerOpen) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, loading, drawerOpen]);

  const triggerAction = (target: PublicAiActionTarget['target']) => {
    if (isPreview) return;
    setDrawerOpen(false);
    if (target === 'retailer_signup') handlers.onRetailerSignup();
    else if (target === 'manufacturer_onboard') handlers.onManufacturerOnboard();
    else if (target === 'manufacturer_landing') handlers.onManufacturerLanding();
    else if (target === 'partner_program') handlers.onPartnerProgram();
  };

  const sendQuestion = async (rawQuestion: string) => {
    const clean = rawQuestion.trim().slice(0, 600);
    if (!clean || loading || isPreview) return;

    setDrawerOpen(true);
    setInput('');
    setEmbeddedInput('');

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: clean,
    };

    const history = messages
      .filter((m) => m.id !== 'welcome' && !m.error)
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 600) }));

    setMessages((prev) => [...prev, userMsg]);
    setLoadingLabel(buildContextualLoadingText(clean, 'public'));
    setLoading(true);

    try {
      const res = await fetch('/api/public/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: clean, history }),
      });

      interface PublicAiApiPayload {
        answerMarkdown?: string;
        catalogMatches?: PublicCatalogSearchMatch[];
        suggestedAction?: PublicAiActionTarget;
        followUpQuestions?: string[];
        latencyMs?: number;
        cached?: boolean;
        error?: string;
      }
      const rawText = await res.text();
      let parsed: PublicAiApiPayload | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as PublicAiApiPayload) : null;
      } catch {
        parsed = null;
      }

      if (!res.ok || !parsed?.answerMarkdown) {
        const errText =
          parsed?.error ||
          `Unable to reach the assistant right now (HTTP ${res.status}). Please retry in a moment.`;
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            content: errText,
            error: true,
          },
        ]);
        return;
      }

      const answerText = parsed.answerMarkdown;
      const matches = parsed.catalogMatches;
      const action = parsed.suggestedAction;
      const followUps = parsed.followUpQuestions;
      const latencyMs = typeof parsed.latencyMs === 'number' ? parsed.latencyMs : undefined;
      const cached = Boolean(parsed.cached);

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: answerText,
          catalogMatches: matches,
          suggestedAction: action,
          followUpQuestions: followUps,
          latencyMs,
          cached,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: 'Network error while reaching QuickBill AI. Please check your connection and retry.',
          error: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!externalPrompt) return;
    setDrawerOpen(true);
    setInput(externalPrompt.text);
    onConsumeExternalPrompt?.();
  }, [externalPrompt, onConsumeExternalPrompt]);

  return (
    <>
      {/* 1. Embedded Interactive AI Bar on Landing Page */}
      <section
        id="public-ai"
        className={`scroll-mt-20 py-14 sm:py-16 border-b ${
          dark ? 'bg-[#0F172A] border-slate-800 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
        }`}
      >
        <div className="max-w-4xl mx-auto px-4 sm:px-6">
          <div
            className={`rounded-2xl border p-6 sm:p-8 ${
              dark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200 shadow-sm'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight">
                    Ask QuickBill Universal AI
                  </h2>
                  <p className={`text-xs mt-0.5 ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
                    Live catalog lookups, MRP checks, POS setup, reseller commissions &amp; privacy FAQs.
                  </p>
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-md border ${
                  dark
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Public Mode · Zero Sales Data Exposed
              </span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendQuestion(embeddedInput);
              }}
              className="mt-5 flex flex-col sm:flex-row gap-2.5"
            >
              <label htmlFor="embedded-public-ai-input" className="sr-only">
                Ask QuickBill AI a question
              </label>
              <input
                id="embedded-public-ai-input"
                type="text"
                maxLength={600}
                disabled={isPreview}
                value={embeddedInput}
                onChange={(e) => setEmbeddedInput(e.target.value)}
                placeholder="Ask about HUL, ITC, Dabur SKUs, retailer setup, pricing, or privacy..."
                className={`flex-1 h-11 px-4 text-sm rounded-xl border outline-none focus:border-emerald-600 ${
                  dark
                    ? 'bg-slate-950 border-slate-700 text-white placeholder:text-slate-500'
                    : 'bg-slate-50 border-slate-300 text-slate-900 placeholder:text-slate-400 focus:bg-white'
                }`}
              />
              <button
                type="submit"
                disabled={isPreview || loading || !embeddedInput.trim()}
                className="h-11 px-5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4" />
                Ask AI
              </button>
            </form>

            <div className="mt-4 flex flex-wrap gap-2">
              {STARTER_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={isPreview || loading}
                  onClick={() => void sendQuestion(chip)}
                  className={`px-3 py-1.5 text-left text-xs rounded-lg border transition-colors disabled:opacity-50 ${
                    dark
                      ? 'bg-slate-800 border-slate-700 text-slate-200 hover:border-emerald-500/60'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-900'
                  }`}
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Floating Bottom-Right AI Assistant Bubble (Public Pages Only) */}
      {!isPreview && (
        <div className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-50 flex flex-col items-end">
          {drawerOpen && (
            <div
              role="dialog"
              aria-label="QuickBill Public AI Assistant"
              className="mb-3 w-[calc(100vw-2rem)] sm:w-[420px] max-h-[75vh] bg-white text-slate-900 border border-slate-300 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
            >
              {/* Header */}
              <div className="bg-[#0F172A] text-white px-4 py-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="truncate">QuickBill AI Assistant</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-emerald-300 flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 shrink-0" />
                    <span>Public Mode · Zero Sales Data Exposed</span>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close AI assistant"
                  onClick={() => setDrawerOpen(false)}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs ${
                        msg.role === 'user'
                          ? 'bg-emerald-700 text-white'
                          : msg.error
                            ? 'bg-rose-50 border border-rose-200 text-rose-900'
                            : 'bg-white border border-slate-200 text-slate-800 shadow-2xs'
                      }`}
                    >
                      {msg.role === 'user' ? (
                        <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                      ) : (
                        <>
                          <SafeMarkdown content={msg.content} />
                          {!msg.error && msg.latencyMs !== undefined && (
                            <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center gap-1.5 text-[10px] font-medium text-slate-400">
                              <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                              <span className="tabular-nums">
                                {msg.latencyMs < 100
                                  ? `${msg.latencyMs}ms`
                                  : `${(msg.latencyMs / 1000).toFixed(1)}s`}{' '}
                                · {msg.cached ? 'Cached' : 'Fast Mode'}
                              </span>
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {msg.catalogMatches && msg.catalogMatches.length > 0 && (
                      <div className="mt-2 w-full grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {msg.catalogMatches.map((item, idx) => (
                          <div
                            key={`${item.name}-${idx}`}
                            className="rounded-lg border border-slate-200 bg-white p-2.5 text-[11px]"
                          >
                            <div className="font-semibold text-slate-900 truncate" title={item.name}>
                              {item.name}
                            </div>
                            <div className="text-slate-500 truncate mt-0.5">
                              {item.brand || item.companyName} · {item.unit}
                            </div>
                            <div className="mt-1 font-mono font-semibold text-emerald-700 tabular-nums">
                              {item.mrp > 0 ? `MRP ${formatINR(item.mrp, true)}` : item.category}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.suggestedAction && (
                      <button
                        type="button"
                        onClick={() => triggerAction(msg.suggestedAction!.target)}
                        className="mt-2 h-8 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                      >
                        {msg.suggestedAction.label}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {msg.followUpQuestions && msg.followUpQuestions.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {msg.followUpQuestions.slice(0, 3).map((q) => (
                          <button
                            key={q}
                            type="button"
                            disabled={loading}
                            onClick={() => void sendQuestion(q)}
                            className="px-2.5 py-1 text-[11px] text-left bg-white hover:bg-emerald-50 disabled:opacity-50 border border-slate-200 hover:border-emerald-300 text-slate-700 rounded-lg transition-colors"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                {loading && (
                  <div className="flex items-center gap-2 text-xs text-slate-600 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 w-fit">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                    <span>{loadingLabel}</span>
                  </div>
                )}
                <div ref={scrollEndRef} />
              </div>

              {/* Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendQuestion(input);
                }}
                className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
              >
                <label htmlFor="floating-public-ai-input" className="sr-only">
                  Ask QuickBill AI
                </label>
                <input
                  id="floating-public-ai-input"
                  type="text"
                  maxLength={600}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask about catalog SKUs, MRP, or setup..."
                  className="flex-1 h-9 px-3 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 outline-none focus:border-emerald-700 focus:bg-white"
                />
                <button
                  type="submit"
                  aria-label="Send question"
                  disabled={loading || !input.trim()}
                  className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 text-white transition-colors shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          )}

          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            className="h-11 px-4 inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-full shadow-lg transition-colors whitespace-nowrap"
          >
            <MessageSquareText className="w-4 h-4 text-emerald-400" />
            <span>{drawerOpen ? 'Hide AI' : 'Ask QuickBill AI'}</span>
          </button>
        </div>
      )}
    </>
  );
}
