import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bot,
  Brain,
  ChevronDown,
  Download,
  Filter,
  Loader2,
  Pin,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { UserProfile } from '../../types/models';
import type { AiMemoryEntry } from '../../utils/aiMemory';
import type {
  DistrictFilterSelection,
  IntelligenceDateRange,
  IntelligenceGeoLevel,
} from '../../utils/marketIntelligence';
import type { SuggestedFiltersPatch } from './MarketIntelligenceTab';
import { SafeMarkdown } from './SafeMarkdown';
import { buildContextualLoadingText } from '../../utils/aiIntent';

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
  savedInsightId?: string | null;
  memoryUsedCount?: number;
  latencyMs?: number;
  fastMode?: boolean;
  rating?: 'up' | 'down';
  pinned?: boolean;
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
  'Which retailers are selling my products below or above MRP?',
  'Which areas, pincodes, or stores are out of stock or low on my SKUs?',
  'Compare my assortment, pack-size MRP tiers, and availability vs peer companies.',
  'What changed since my previous learned insights across sales and stock?',
  'Which SKUs are driving my sales velocity vs last period?',
  'Show my top white-space store opportunities by pincode.',
  'Which approved-keyword catalog SKUs are dormant with zero sales?',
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
  const [loadingLabel, setLoadingLabel] = useState('Analyzing approved-scope data...');
  const [expandedAudits, setExpandedAudits] = useState<Record<string, boolean>>({});
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryEntries, setMemoryEntries] = useState<AiMemoryEntry[]>([]);
  const [memoryCount, setMemoryCount] = useState(0);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memorySyncing, setMemorySyncing] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteSummary, setNoteSummary] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [memoryError, setMemoryError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const getToken = useCallback(async () => {
    try {
      return (await auth.currentUser?.getIdToken()) || null;
    } catch {
      return null;
    }
  }, []);

  const loadMemory = useCallback(async () => {
    setMemoryLoading(true);
    setMemoryError('');
    try {
      const token = await getToken();
      if (!token) return;
      const resp = await fetch('/api/manufacturer/ai-memory', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      const json = (await resp.json()) as { entries?: AiMemoryEntry[]; count?: number };
      setMemoryEntries(Array.isArray(json.entries) ? json.entries : []);
      setMemoryCount(typeof json.count === 'number' ? json.count : (json.entries?.length || 0));
    } catch {
      // Keep UI quiet on background load failure
    } finally {
      setMemoryLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    if (open) {
      void loadMemory();
    }
  }, [open, loadMemory]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleSyncMemory = async () => {
    setMemorySyncing(true);
    setMemoryError('');
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const resp = await fetch('/api/manufacturer/ai-memory/refresh', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await resp.json().catch(() => ({}))) as {
        entries?: AiMemoryEntry[];
        count?: number;
        error?: string;
      };
      if (!resp.ok) throw new Error(json.error || 'Sync failed.');
      setMemoryEntries(Array.isArray(json.entries) ? json.entries : []);
      setMemoryCount(typeof json.count === 'number' ? json.count : 0);
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : 'Unable to sync AI memory.');
    } finally {
      setMemorySyncing(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteSummary.trim()) return;
    setSavingNote(true);
    setMemoryError('');
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const resp = await fetch('/api/manufacturer/ai-memory/notes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: noteTitle.trim(),
          summary: noteSummary.trim(),
          pinned: true,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as { entry?: AiMemoryEntry; error?: string };
      if (!resp.ok || !json.entry) throw new Error(json.error || 'Failed to save note.');
      setMemoryEntries((prev) => [json.entry!, ...prev]);
      setMemoryCount((c) => c + 1);
      setNoteTitle('');
      setNoteSummary('');
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : 'Unable to save note.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteMemory = async (entryId: string) => {
    try {
      const token = await getToken();
      if (!token) return;
      const resp = await fetch(`/api/manufacturer/ai-memory/notes/${encodeURIComponent(entryId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      setMemoryEntries((prev) => prev.filter((e) => e.id !== entryId));
      setMemoryCount((c) => Math.max(0, c - 1));
    } catch {
      // ignore
    }
  };

  const handleMessageFeedback = async (
    msg: ChatMessage,
    action: { rating?: 'up' | 'down'; pin?: boolean },
  ) => {
    try {
      const token = await getToken();
      if (!token) return;
      const nextRating = action.rating ?? msg.rating;
      const nextPin = action.pin !== undefined ? action.pin : msg.pinned;
      const resp = await fetch('/api/manufacturer/ai-memory/feedback', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          entryId: msg.savedInsightId || undefined,
          rating: nextRating,
          pin: nextPin,
          title: msg.text.replace(/\*\*|__|#+\s*/g, '').slice(0, 72),
          summary: msg.text.replace(/\*\*|__|#+\s*/g, '').slice(0, 320),
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as { entryId?: string };
      if (resp.ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id
              ? {
                  ...m,
                  savedInsightId: json.entryId || m.savedInsightId,
                  rating: nextRating,
                  pinned: nextPin,
                }
              : m,
          ),
        );
        void loadMemory();
      }
    } catch {
      // ignore
    }
  };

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
    setLoadingLabel(buildContextualLoadingText(trimmed, 'manufacturer'));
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
        memoryCount?: number;
        memoryUsedCount?: number;
        savedInsightId?: string | null;
        latencyMs?: number;
        fastMode?: boolean;
        error?: string;
      };

      if (!resp.ok) {
        throw new Error(payload.error || `Request failed (${resp.status}).`);
      }

      if (typeof payload.memoryCount === 'number') {
        setMemoryCount(payload.memoryCount);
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
          savedInsightId: payload.savedInsightId,
          memoryUsedCount: payload.memoryUsedCount,
          latencyMs: payload.latencyMs,
          fastMode: payload.fastMode,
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

      {/* Firewall + Memory Bar */}
      <div className="px-3 py-2 bg-emerald-50 border-b border-emerald-200/70 flex items-center justify-between gap-2 text-[10px] text-emerald-950 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          <span className="truncate font-medium">Zero-Exposure Firewall · Non-sales peer signals</span>
        </div>
        <button
          type="button"
          onClick={() => {
            const next = !memoryOpen;
            setMemoryOpen(next);
            if (next) void loadMemory();
          }}
          className={`px-2 py-0.5 rounded-md border font-semibold inline-flex items-center gap-1 shrink-0 transition-colors ${
            memoryOpen
              ? 'bg-indigo-700 text-white border-indigo-700'
              : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-50'
          }`}
        >
          <Brain className="w-3 h-3" />
          AI Memory ({memoryCount})
        </button>
      </div>

      {/* Learned Knowledge Drawer */}
      {memoryOpen ? (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-slate-50">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-900">Learned Knowledge Base</div>
              <div className="text-[10px] text-slate-500">
                Scoped privately to your account · Injected automatically on every chat.
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleSyncMemory()}
              disabled={memorySyncing}
              className="h-7 px-2.5 text-[10px] font-semibold bg-indigo-700 hover:bg-indigo-800 text-white rounded-md inline-flex items-center gap-1 disabled:opacity-60 shrink-0"
            >
              <RefreshCw className={`w-3 h-3 ${memorySyncing ? 'animate-spin' : ''}`} />
              Sync Latest
            </button>
          </div>

          {memoryError && (
            <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-[10px] text-rose-800">
              {memoryError}
            </div>
          )}

          {/* Add Custom Business Note */}
          <form onSubmit={handleAddNote} className="bg-white border border-slate-200 rounded-xl p-2.5 space-y-2">
            <div className="text-[10px] font-bold text-slate-700 flex items-center gap-1">
              <Plus className="w-3 h-3 text-indigo-600" />
              Teach AI a Note (e.g. promo, distributor delay, launch)
            </div>
            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Short title"
              maxLength={100}
              className="w-full h-8 px-2.5 text-[11px] bg-slate-50 border border-slate-300 rounded-md outline-none focus:border-indigo-700"
            />
            <textarea
              value={noteSummary}
              onChange={(e) => setNoteSummary(e.target.value)}
              placeholder="Details to remember in future answers..."
              rows={2}
              maxLength={450}
              className="w-full p-2 text-[11px] bg-slate-50 border border-slate-300 rounded-md outline-none focus:border-indigo-700 resize-none"
            />
            <button
              type="submit"
              disabled={savingNote || !noteTitle.trim() || !noteSummary.trim()}
              className="h-7 px-3 text-[10px] font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-md"
            >
              {savingNote ? 'Saving...' : 'Save Note'}
            </button>
          </form>

          {memoryLoading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
              Loading memory...
            </div>
          ) : memoryEntries.length === 0 ? (
            <div className="py-6 text-center text-[11px] text-slate-500 bg-white border border-slate-200 rounded-xl">
              No learned insights yet. Click &ldquo;Sync Latest&rdquo; or ask a question to begin building
              memory.
            </div>
          ) : (
            <div className="space-y-2">
              {memoryEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-slate-900 truncate">{entry.title}</div>
                      <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[9px] font-semibold">
                        <span
                          className={`px-1.5 py-0.5 rounded ${
                            entry.confidence === 'user_provided'
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          {entry.confidence === 'user_provided' ? 'User Note' : 'Verified Data'}
                        </span>
                        {entry.pinned && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                            Pinned
                          </span>
                        )}
                        {entry.geoScope && (
                          <span className="text-slate-400">{entry.geoScope}</span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMemory(entry.id)}
                      aria-label="Delete memory entry"
                      className="p-1 text-slate-400 hover:text-rose-600 rounded"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-600 leading-relaxed">{entry.summary}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
      /* Message List */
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
                  disabled={sending}
                  onClick={() => void sendPrompt(chip)}
                  className="w-full text-left px-3 py-2 text-[11px] font-medium text-slate-700 bg-white hover:bg-indigo-50 hover:text-indigo-900 disabled:opacity-50 border border-slate-200 hover:border-indigo-200 rounded-lg transition-colors"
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

                      {/* Feedback + Pin + Collapsible Data Audit Pill */}
                      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                        {msg.audit ? (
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
                              {msg.audit.toolsCalled.length === 1 ? '' : 's'}
                              {msg.memoryUsedCount ? ` · ${msg.memoryUsedCount} mem` : ''}
                              {msg.latencyMs !== undefined
                                ? ` · ${(msg.latencyMs / 1000).toFixed(1)}s${msg.fastMode ? ' · Fast Mode' : ''}`
                                : ''}
                            </span>
                            <ChevronDown
                              className={`w-3 h-3 transition-transform ${auditOpen ? 'rotate-180' : ''}`}
                            />
                          </button>
                        ) : (
                          <span />
                        )}
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleMessageFeedback(msg, { rating: 'up' })}
                            title="Helpful insight"
                            className={`p-1 rounded transition-colors ${
                              msg.rating === 'up'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'text-slate-400 hover:text-emerald-700 hover:bg-slate-100'
                            }`}
                          >
                            <ThumbsUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMessageFeedback(msg, { rating: 'down' })}
                            title="Needs refinement"
                            className={`p-1 rounded transition-colors ${
                              msg.rating === 'down'
                                ? 'bg-rose-100 text-rose-800'
                                : 'text-slate-400 hover:text-rose-700 hover:bg-slate-100'
                            }`}
                          >
                            <ThumbsDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMessageFeedback(msg, { pin: !msg.pinned })}
                            title={msg.pinned ? 'Unpin insight' : 'Pin insight to AI memory'}
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-semibold rounded transition-colors ${
                              msg.pinned
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'text-slate-500 hover:text-indigo-700 hover:bg-slate-100'
                            }`}
                          >
                            <Pin className="w-2.5 h-2.5" />
                            {msg.pinned ? 'Pinned' : 'Pin'}
                          </button>
                        </div>
                      </div>
                      {msg.audit && auditOpen && (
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
              {loadingLabel}
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>
      )}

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
