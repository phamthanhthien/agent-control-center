import { z } from 'zod';
import type { MemoryQuery } from '@acc/server-client/browser';

/*
 * The Memory URL (?tab=&repo=&scope=&type=&status=&method=&tool=&pinned=1&since=&q=&page=), the same parameters as
 * apps/web. A bad value falls back to its default instead of failing the route.
 */

export const MEMORY_TABS = ['all', 'review', 'archive', 'graph', 'recalls'] as const;
export type MemoryTab = (typeof MEMORY_TABS)[number];
export const MEMORY_TYPES = ['decision', 'fix', 'convention', 'lesson', 'fact'] as const;
export const MEMORY_SCOPES = ['global', 'repo'] as const;
export const MEMORY_STATUSES = ['active', 'pending', 'archived', 'superseded', 'forgotten'] as const;
export const MEMORY_METHODS = ['user', 'agent', 'auto-rule', 'llm', 'import', 'home'] as const;

/** The router parses `?q=123` as a number; text filters accept both and keep text. */
const text = (max: number) => z.union([z.string(), z.number()]).transform(String).pipe(z.string().max(max)).optional().catch(undefined);

export const memorySearchSchema = z.object({
  tab: z.enum(MEMORY_TABS).optional().catch(undefined),
  repo: text(200),
  scope: z.enum(MEMORY_SCOPES).optional().catch(undefined),
  type: z.enum(MEMORY_TYPES).optional().catch(undefined),
  status: z.enum(MEMORY_STATUSES).optional().catch(undefined),
  method: z.enum(MEMORY_METHODS).optional().catch(undefined),
  tool: text(100),
  pinned: z.literal(1).optional().catch(undefined),
  since: text(10),
  q: text(200),
  unassigned: text(10),
  rtag: text(20),
  page: z.number().int().min(1).optional().catch(undefined),
});

export type MemorySearch = z.output<typeof memorySearchSchema>;
export type MemorySearchKey = keyof MemorySearch;
export type MemoryFilterKey = Exclude<MemorySearchKey, 'page' | 'tab'>;

/** The query of GET /api/v1/memory/list for a URL: only the values that are set, as text. */
export function toMemoryQuery(search: MemorySearch): MemoryQuery {
  const query: MemoryQuery = {};
  for (const [key, value] of Object.entries(search) as [MemorySearchKey, unknown][]) {
    if (value === undefined || value === '' || value === null) continue;
    query[key] = String(value);
  }
  return query;
}
