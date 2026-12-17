import type { SidebarUsage } from '@/services/api/types';
import { formatTokens } from '@/lib/usage-range';

/** The translate function the sidebar widget uses (`useV()`), reduced to the keys this file needs. */
export type FactKey = 'usage_turns' | 'usage_fail' | 'usage_ctx' | 'usage_tokens';
export type Say = (key: FactKey, vars: Record<string, string | number>) => string;

type Row = SidebarUsage['agents'][number];

/** `1.5` for a failure rate of 0.015; two decimals only for a rate under 0.1% that is not zero. */
export const failurePercent = (rate: number): string => (rate * 100).toFixed(rate > 0 && rate < 0.001 ? 2 : 1);

/**
 * What the sidebar says about one tool today, in order: turns, the share of tool calls that failed (left out with no tool
 * calls), the peak context fill (left out when the agent reported none) and tokens (left out when the agent reported none).
 * A missing fact is left out, never written as "not reported" or as zero.
 */
export function usageFacts(row: Row, say: Say): string[] {
  const tokens = formatTokens(row.tokens);
  return [
    say('usage_turns', { n: row.turns }),
    row.toolCalls > 0 && row.failureRate !== null ? say('usage_fail', { n: failurePercent(row.failureRate) }) : null,
    row.peakContextPct === null ? null : say('usage_ctx', { n: row.peakContextPct }),
    tokens === null ? null : say('usage_tokens', { n: tokens }),
  ].filter((fact): fact is string => fact !== null);
}
