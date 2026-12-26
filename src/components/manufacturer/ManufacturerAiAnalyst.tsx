import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  ChevronDown,
  Download,
  Filter,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { UserProfile } from '../../types/models';
import type {
  DistrictFilterSelection,
  IntelligenceDateRange,
  IntelligenceGeoLevel,
} from '../../utils/marketIntelligence';
import type { SuggestedFiltersPatch } from './MarketIntelligenceTab';
import { SafeMarkdown } from './SafeMarkdown';

interface AiKpiHighlight {
  label: string;
  value: string;
  delta?: string;
}

interface AiDataTable {
  title: string;
  columns: string[];
  rows: Array<Array<string | number>>;
}

interface AiAuditTrail {
  companyName: string;
  toolsCalled: string[];
  dateWindow: string;
  geographySummary: string;
  activeStores: number;
  categoryStores: number;
  benchmarkAvailable: boolean;
  suppressionNote?: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  kpiHighlights?: AiKpiHighlight[];
  dataTable?: AiDataTable;
  suggestedFilters?: SuggestedFiltersPatch;
  followUpQuestions?: string[];
  audit?: AiAuditTrail;
  error?: boolean;
}

export interface ActiveIntelligenceFiltersContext {
  dateRange: IntelligenceDateRange;
  startDate?: string;
  endDate?: string;
  geoLevel: IntelligenceGeoLevel;
  states: string[];
  cities: string[];
  districts?: DistrictFilterSelection[];
  pincodes: string[];
  brand?: string;
  category?: string;
  approvedKeyword?: string;
}

interface ManufacturerAiAnalystProps {
  open: boolean;
  mode?: 'docked' | 'drawer';
  onClose: () => void;
  profile: UserProfile;
  filters: ActiveIntelligenceFiltersContext;
  onApplySuggestedFilters?: (patch: SuggestedFiltersPatch) => void;
}

const PROMPT_CHIPS = [
  'Which SKUs are driving my sales velocity vs last period?',
  'Show my top white-space store opportunities by pincode.',
  'Which approved-keyword catalog SKUs are dormant with zero sales?',
  'Flag any retailers selling my SKUs heavily below MRP.',
];

function exportAiTableCsv(table: AiDataTable) {
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [table.columns.map(esc).join(','), ...table.rows.map((r) => r.map(esc).join(','))];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${table.title.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'ai_table'}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function ManufacturerAiAnalyst({
  open,
  mode = 'drawer',
  onClose,
  profile,
  filters,
  onApplySuggestedFilters,
}: ManufacturerAiAnalystProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [expandedAudits, setExpandedAudits] = useState<Record<string, boolean>>({});
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  if (!open) return null;

  const scopeLabel =
    profile.assignedCompanyName ||
    (profile.assignedBrands || []).join(', ') ||
    (profile.approvedKeywords || []).slice(0, 3).join(', ');

  const sendPrompt = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    const prevMessages = messages;
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    try {
      const user = auth.currentUser;
      if (!user) throw new Error('Session expired. Please sign in again.');
      const token = await user.getIdToken();

      const resp = await fetch('/api/manufacturer/ai-analyst', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          question: trimmed,
          filters: {
            dateRange: filters.dateRange,
            startDate: filters.startDate,
            endDate: filters.endDate,
            geoLevel: filters.geoLevel,
            states: filters.states,
            cities: filters.cities,
            districts: filters.districts,
            pincodes: filters.pincodes,
            brand: filters.brand || undefined,
            category: filters.category || undefined,
            approvedKeyword: filters.approvedKeyword || undefined,
          },
          history: prevMessages
            .filter((m) => !m.error)
            .slice(-8)
            .map((m) => ({
              role: m.role,
              content: m.text.slice(0, 1200),
            })),
        }),
      });

      const payload = (await resp.json().catch(() => ({}))) as {
        answer?: string;
        answerMarkdown?: string;
        kpiHighlights?: AiKpiHighlight[];
        dataTable?: AiDataTable;
        suggestedFilters?: SuggestedFiltersPatch;
        followUpQuestions?: string[];
        audit?: AiAuditTrail;
        error?: string;
      };

      if (!resp.ok) {
        throw new Error(payload.error || `Request failed (${resp.status}).`);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: payload.answerMarkdown || payload.answer || 'No response generated.',
          kpiHighlights: Array.isArray(payload.kpiHighlights) ? payload.kpiHighlights : [],
          dataTable: payload.dataTable,
          suggestedFilters: payload.suggestedFilters,
          followUpQuestions: Array.isArray(payload.followUpQuestions) ? payload.followUpQuestions : [],
          audit: payload.audit,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text:
            err instanceof Error
              ? err.message
              : 'Unable to reach AI Analyst right now. Please try again.',
          error: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  const panelBody = (
    <div
      role={mode === 'drawer' ? 'dialog' : 'region'}
      aria-modal={mode === 'drawer' ? 'true' : undefined}
      aria-label="Manufacturer AI Intelligence Analyst"
      className={
        mode === 'docked'
          ? 'w-full h-full flex flex-col bg-white'
          : 'w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col'
      }
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-950 text-white shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-white" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold leading-tight truncate">AI Market Analyst</div>
            <div className="text-[10px] text-slate-300 truncate">
              Tool-grounded · {scopeLabel || 'Approved scope'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              title="Clear chat"
              aria-label="Clear chat"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Analyst"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Firewall Bar */}
      <div className="px-3.5 py-2 bg-emerald-50 border-b border-emerald-200/70 flex items-center gap-2 text-[10px] text-emerald-950 shrink-0">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
        <span className="truncate font-medium">
          Zero-Exposure Firewall · Queries only your approved SKUs &amp; k-anonymized totals.
        </span>
      </div>

      {/* Message List */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5 bg-slate-50/70">
        {messages.length === 0 ? (
          <div className="space-y-3.5 pt-1">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Bot className="w-4 h-4 text-indigo-700" />
                Live Tool-Grounded Assistant
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Ask about SKU velocity, dormant catalog items, retailer pricing vs MRP, white-space
                outlets, or any 6-digit pincode cluster. Every figure is fetched live from backend
                intelligence tools.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 px-1">
                Try Asking
              </div>
              {PROMPT_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => void sendPrompt(chip)}
                  className="w-full text-left px-3 py-2 text-[11px] font-medium text-slate-700 bg-white hover:bg-indigo-50 hover:text-indigo-900 border border-slate-200 hover:border-indigo-200 rounded-lg transition-colors"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const auditOpen = Boolean(expandedAudits[msg.id]);
            return (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[96%] rounded-xl px-3.5 py-2.5 text-xs ${
                    msg.role === 'user'
                      ? 'bg-indigo-700 text-white'
                      : msg.error
                        ? 'bg-rose-50 border border-rose-200 text-rose-900'
                        : 'bg-white border border-slate-200 text-slate-800 shadow-xs space-y-2.5 w-full'
                  }`}
                >
                  {msg.role === 'user' ? (
                    <p className="leading-relaxed whitespace-pre-wrap">{msg.text}</p>
                  ) : msg.error ? (
                    <p className="leading-relaxed">{msg.text}</p>
                  ) : (
                    <>
                      {/* KPI Highlight Strip */}
                      {msg.kpiHighlights && msg.kpiHighlights.length > 0 && (
                        <div className="grid grid-cols-2 gap-1.5">
                          {msg.kpiHighlights.map((kpi, idx) => (
                            <div
                              key={`${msg.id}-kpi-${idx}`}
                              className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"
                            >
                              <div className="text-[10px] font-medium text-slate-500 truncate">
                                {kpi.label}
                              </div>
                              <div className="text-xs font-bold font-mono tabular-nums text-slate-900 truncate">
                                {kpi.value}
                              </div>
                              {kpi.delta && (
                                <div className="text-[10px] text-emerald-700 truncate">
                                  {kpi.delta}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      <SafeMarkdown content={msg.text} />

                      {/* Structured Inline Data Table */}
                      {msg.dataTable && msg.dataTable.rows.length > 0 && (
                        <div className="border border-slate-200 rounded-lg overflow-hidden">
                          <div className="px-2.5 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold text-slate-700 truncate">
                              {msg.dataTable.title}
                            </span>
                            <button
                              type="button"
                              onClick={() => msg.dataTable && exportAiTableCsv(msg.dataTable)}
                              className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 hover:underline shrink-0"
                            >
                              <Download className="w-3 h-3" />
                              CSV
                            </button>
                          </div>
                          <div className="overflow-x-auto max-h-56">
                            <table className="w-full text-left border-collapse text-[10px]">
                              <thead>
                                <tr className="bg-slate-100/70 border-b border-slate-200 text-slate-600">
                                  {msg.dataTable.columns.map((col, idx) => (
                                    <th key={idx} className="py-1.5 px-2 font-semibold whitespace-nowrap">
                                      {col}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {msg.dataTable.rows.map((row, rIdx) => (
                                  <tr key={rIdx} className="hover:bg-slate-50">
                                    {row.map((cell, cIdx) => (
                                      <td
                                        key={cIdx}
                                        className={`py-1.5 px-2 whitespace-nowrap ${
                                          typeof cell === 'number' ? 'font-mono tabular-nums text-right' : ''
                                        }`}
                                      >
                                        {String(cell)}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Apply Scope Action */}
                      {msg.suggestedFilters && onApplySuggestedFilters && (
                        <button
                          type="button"
                          onClick={() =>
                            msg.suggestedFilters && onApplySuggestedFilters(msg.suggestedFilters)
                          }
                          className="h-7 px-2.5 text-[10px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md inline-flex items-center gap-1"
                        >
                          <Filter className="w-3 h-3" />
                          Apply Scope to Dashboard
                        </button>
                      )}

                      {/* Collapsible Data Audit Pill */}
                      {msg.audit && (
                        <div className="pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAudits((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                            }
                            className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 hover:text-slate-800"
                          >
                            <ShieldCheck className="w-3 h-3 text-emerald-600" />
                            <span>
                              Data Audit · {msg.audit.toolsCalled.length || 1} tool
                              {msg.audit.toolsCalled.length === 1 ? '' : 's'} ·{' '}
                              {msg.audit.benchmarkAvailable ? 'k-anonymized' : 'privacy-gated'}
                            </span>
                            <ChevronDown
                              className={`w-3 h-3 transition-transform ${auditOpen ? 'rotate-180' : ''}`}
                            />
                          </button>
                          {auditOpen && (
                            <div className="mt-1.5 p-2 rounded-lg bg-slate-50 border border-slate-200 text-[10px] text-slate-600 space-y-1">
                              <div>
                                <strong>Window:</strong> {msg.audit.dateWindow}
                              </div>
                              <div>
                                <strong>Geography:</strong> {msg.audit.geographySummary}
                              </div>
                              <div>
                                <strong>Stores:</strong> {msg.audit.activeStores} active /{' '}
                                {msg.audit.categoryStores} category
                              </div>
                              {msg.audit.toolsCalled.length > 0 && (
                                <div>
                                  <strong>Tools:</strong> {msg.audit.toolsCalled.join(', ')}
                                </div>
                              )}
                              {msg.audit.suppressionNote && (
                                <div className="text-amber-700">{msg.audit.suppressionNote}</div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Dynamic Follow-Up Chips */}
                      {msg.followUpQuestions && msg.followUpQuestions.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {msg.followUpQuestions.map((fq) => (
                            <button
                              key={fq}
                              type="button"
                              disabled={sending}
                              onClick={() => void sendPrompt(fq)}
                              className="px-2 py-1 text-[10px] font-medium bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-800 border border-slate-200 rounded-md transition-colors text-left"
                            >
                              {fq}
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex justify-start">
            <div className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-[11px] text-slate-500 flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-indigo-600 animate-pulse" />
              Querying live intelligence tools...
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* Input Bar */}
      <form onSubmit={handleSubmit} className="p-3 border-t border-slate-200 bg-white flex gap-2 shrink-0">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={sending}
          placeholder="Ask about SKUs, pincodes, pricing..."
          className="flex-1 h-9 px-3 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-indigo-700 outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          aria-label="Send question"
          className="h-9 px-3.5 bg-indigo-700 hover:bg-indigo-800 disabled:bg-indigo-300 text-white rounded-lg inline-flex items-center justify-center transition-colors shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );

  if (mode === 'docked') return panelBody;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
      {panelBody}
    </div>
  );
}
