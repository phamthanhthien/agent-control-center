import type { InsightsResponse } from '@acc/server-client/browser';

/*
 * One table of the Insights page as CSV (same output as `usageCsv` of @acc/db, which the browser cannot import).
 * "Not reported" tokens are an empty cell, never 0.
 */

export type UsageCsvKind = 'agent' | 'repo' | 'day' | 'tool' | 'slow' | 'file';
export const USAGE_CSV_KINDS: readonly UsageCsvKind[] = ['agent', 'repo', 'day', 'tool', 'slow', 'file'];

/** A text cell: quoted when it holds a separator, and prefixed so a spreadsheet does not run a leading `=`, `+`, `-` or `@` as a formula. */
function cell(value: string | number | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(text) || text !== value ? `"${text.replaceAll('"', '""')}"` : text;
}

const line = (cells: (string | number | null)[]): string => `${cells.map(cell).join(',')}\n`;

export function usageCsv(insights: InsightsResponse, kind: UsageCsvKind): string {
  if (kind === 'tool') return line(['tool', 'calls', 'failures']) + insights.topTools.map((r) => line([r.tool, r.calls, r.failures])).join('');
  if (kind === 'slow')
    return line(['tool', 'avg_ms', 'max_ms', 'timed_calls']) + insights.slowTools.map((r) => line([r.tool, r.avgMs, r.maxMs, r.timed])).join('');
  if (kind === 'file') return line(['repo', 'path', 'edits']) + insights.topFiles.map((r) => line([r.repo, r.path, r.edits])).join('');
  const rows = kind === 'agent' ? insights.byAgent : kind === 'repo' ? insights.byRepo : insights.byDay;
  const head = [
    kind,
    'sessions',
    'turns',
    'tool_calls',
    'tool_failures',
    'failure_rate',
    'edits',
    'tokens',
    'input_tokens',
    'output_tokens',
    'cached_tokens',
    'peak_context_pct',
  ];
  return (
    line(head) +
    rows
      .map((r) =>
        line([
          r.key,
          r.sessions,
          r.turns,
          r.toolCalls,
          r.toolFailures,
          r.failureRate,
          r.edits,
          r.tokens,
          r.inputTokens,
          r.outputTokens,
          r.cachedTokens,
          r.peakContextPct,
        ])
      )
      .join('')
  );
}

/** File name of a download: `acc-insights-day-2026-05-01_2026-05-20.csv`. */
export function usageCsvName(kind: UsageCsvKind, range: { from: string; to: string }): string {
  return `acc-insights-${kind}-${range.from}_${range.to}.csv`;
}
