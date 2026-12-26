import { safeTimestampToMillis } from './timestamp';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrCompactFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatINR(value: number, compact = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  return compact ? inrCompactFormatter.format(safe) : inrFormatter.format(safe);
}

export function todayISO(now = new Date()): string {
  const safeDate = Number.isFinite(now.getTime()) ? now : new Date();
  const year = safeDate.getFullYear();
  const month = String(safeDate.getMonth() + 1).padStart(2, '0');
  const day = String(safeDate.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function startOfMonthISO(now = new Date()): string {
  const safeDate = Number.isFinite(now.getTime()) ? now : new Date();
  const year = safeDate.getFullYear();
  const month = String(safeDate.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
}

export function formatDateTime(value: unknown): string {
  const ms = safeTimestampToMillis(value);
  if (!ms) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(ms));
}

export function toDateKey(value: unknown): string {
  const ms = safeTimestampToMillis(value);
  if (!ms) return todayISO(new Date());
  return todayISO(new Date(ms));
}

export function isDateKeyInRange(dateKey: string, startISO: string, endISO: string): boolean {
  if (!dateKey) return false;
  if (startISO && dateKey < startISO) return false;
  if (endISO && dateKey > endISO) return false;
  return true;
}

export function clampText(value: string | undefined | null, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

export function parseSafeNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const cleaned = String(value ?? '').replace(/[₹,\s]/g, '').trim();
  if (!cleaned) return fallback;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}
