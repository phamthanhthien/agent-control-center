/*
 * The date range of the Insights page and of its CSV export (same rules as apps/web lib/usage-range.ts, which the
 * server's /api/v1/insights accepts). A range is local calendar days, both ends inclusive, and lives in the URL.
 */

/** Longest range the server accepts (`USAGE_MAX_DAYS` of @acc/db; this file stays free of the database package). */
export const MAX_DAYS = 366;

/** True for a real calendar day written `YYYY-MM-DD`. */
export function isDay(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  // A month 13 gives NaN, a day 31 of February rolls over into March: both differ from what was written.
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export type UsagePreset = 'today' | '7' | '30' | '90' | 'custom';

export interface UsageRangeChoice {
  preset: UsagePreset;
  from: string;
  to: string;
}

export interface UsageRangeParams {
  range?: string;
  from?: string;
  to?: string;
}

export const DEFAULT_PRESET = '30' as const;
export const PRESETS: readonly Exclude<UsagePreset, 'custom'>[] = ['today', '7', '30', '90'];

function dayOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `day` moved by `plus` calendar days (no time zone involved). */
function shift(day: string, plus: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + plus * 86_400_000).toISOString().slice(0, 10);
}

function preset(today: string, kind: Exclude<UsagePreset, 'custom'>): UsageRangeChoice {
  const days = kind === 'today' ? 1 : Number(kind);
  return { preset: kind, from: shift(today, 1 - days), to: today };
}

/** The range a request asks for: a preset, a custom `from` and `to`, or the last 30 days. Bad input falls back to the default. */
export function resolveUsageRange(params: UsageRangeParams, now: Date = new Date()): UsageRangeChoice {
  const today = dayOf(now);
  if (isDay(params.from) && isDay(params.to)) {
    let [from, to] = params.from <= params.to ? [params.from, params.to] : [params.to, params.from];
    if (to > today) to = today;
    if (from > to) from = to;
    if (shift(to, 1 - MAX_DAYS) > from) from = shift(to, 1 - MAX_DAYS);
    return { preset: 'custom', from, to };
  }
  const named = PRESETS.find((kind) => kind === params.range);
  return preset(today, named ?? DEFAULT_PRESET);
}

/** The URL search that gives `choice` back (empty for the default). */
export function usageRangeSearch(choice: UsageRangeChoice): UsageRangeParams {
  if (choice.preset === 'custom') return { from: choice.from, to: choice.to };
  return choice.preset === DEFAULT_PRESET ? {} : { range: choice.preset };
}

/** `1234` as `1.2K`, `2500000` as `2.5M`. Null (not reported) stays null: the caller says "not reported". */
export function formatTokens(value: number | null): string | null {
  if (value === null) return null;
  if (value < 1000) return String(value);
  const unit = value >= 1_000_000 ? ['M', 1_000_000] : ['K', 1000];
  const scaled = value / (unit[1] as number);
  return `${scaled >= 10 ? Math.round(scaled) : Math.round(scaled * 10) / 10}${unit[0]}`;
}

/** localStorage key of the optional daily token budget the user sets on the Insights page (same key as apps/web). */
export const USAGE_BUDGET_KEY = 'acc-usage-budget';

/** `1.25 USD`; several currencies are joined with `+`. Callers hide a cost that was not reported; this never prints zero for it. */
export function formatCost(cost: { amount: number; currency: string }[]): string {
  return cost.map((c) => `${c.amount.toFixed(c.amount < 1 ? 4 : 2)} ${c.currency}`).join(' + ');
}
