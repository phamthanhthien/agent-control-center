import { z } from 'zod';
import type { UsagePreset, UsageRangeParams } from '@/lib/usage-range';

/**
 * The Insights URL: `?range=today|7|30|90` or `?from=YYYY-MM-DD&to=YYYY-MM-DD`, as in apps/web. Bad values are dropped.
 * The router parses `?range=7` as a number, so the numeric presets are literals here.
 */
export const insightsSearchSchema = z.object({
  range: z
    .union([z.literal('today'), z.literal(7), z.literal(30), z.literal(90)])
    .optional()
    .catch(undefined),
  from: z.string().max(10).optional().catch(undefined),
  to: z.string().max(10).optional().catch(undefined),
});

export type InsightsSearch = z.output<typeof insightsSearchSchema>;

/** The URL search of a preset: the default (30 days) is left out. */
export function searchOfPreset(preset: Exclude<UsagePreset, 'custom'>): InsightsSearch {
  if (preset === '30') return {};
  return { range: preset === 'today' ? 'today' : (Number(preset) as 7 | 90) };
}

/** What `resolveUsageRange` reads from a URL search. */
export const toRangeParams = (search: InsightsSearch): UsageRangeParams => ({
  range: search.range === undefined ? undefined : String(search.range),
  from: search.from,
  to: search.to,
});
