import { z } from 'zod';
import type { SessionsQuery } from '@acc/server-client/browser';

/*
 * The Sessions URL (?page=&size=&sort=&dir=&range=&repo=&tool=&feature=&status=&norules=1&locked=1&sub=1), the same parameters as
 * apps/web. A bad value falls back to its default instead of failing the route.
 */

export const SESSION_RANGES = [0, 7, 30, 180] as const;
export const DEFAULT_RANGE = 30;
export const SESSION_STATUSES = ['running', 'idle', 'ended', 'error', 'attention'] as const;
/** Rows per page and sortable columns, as apps/web lib/sessions-list.ts. */
export const SESSION_PAGE_SIZES = [25, 50, 100] as const;
export const SESSION_SORT_KEYS = ['started', 'duration', 'turns', 'calls', 'files', 'tokens'] as const;

/** The router parses `?repo=123` as a number; text filters accept both and keep text. */
const text = (max: number) => z.union([z.string(), z.number()]).transform(String).pipe(z.string().max(max)).optional().catch(undefined);
const flag = z.literal(1).optional().catch(undefined);

export const sessionsSearchSchema = z.object({
  page: z.number().int().min(1).optional().catch(undefined),
  size: z
    .union([z.literal(25), z.literal(50), z.literal(100)])
    .optional()
    .catch(undefined),
  sort: z.enum(SESSION_SORT_KEYS).optional().catch(undefined),
  dir: z.literal('asc').optional().catch(undefined),
  range: z
    .union([z.literal(0), z.literal(7), z.literal(30), z.literal(180)])
    .optional()
    .catch(undefined),
  repo: text(200),
  tool: text(100),
  feature: text(200),
  status: z.enum(SESSION_STATUSES).optional().catch(undefined),
  norules: flag,
  locked: flag,
  sub: flag,
});

export type SessionsSearch = z.output<typeof sessionsSearchSchema>;
export type SessionsSearchKey = keyof SessionsSearch;

/** The query of GET /api/v1/sessions for a URL: only the values that are set, as text. */
export function toSessionsQuery(search: SessionsSearch): SessionsQuery {
  const query: SessionsQuery = {};
  for (const [key, value] of Object.entries(search) as [SessionsSearchKey, unknown][]) {
    if (value === undefined || value === '' || value === null) continue;
    query[key] = String(value);
  }
  return query;
}

/** The URL after one filter change: a new filter goes back to page 1, and the default range is left out. */
export function withFilter(search: SessionsSearch, key: Exclude<SessionsSearchKey, 'page'>, value: string | number | null): SessionsSearch {
  const next: Record<string, unknown> = { ...search };
  delete next.page;
  if (value === null || value === '' || (key === 'range' && Number(value) === DEFAULT_RANGE)) delete next[key];
  else next[key] = key === 'range' || key === 'norules' || key === 'locked' || key === 'sub' ? Number(value) : value;
  return sessionsSearchSchema.parse(next);
}

/** The URL for another page; page 1 is left out. */
export function withPage(search: SessionsSearch, page: number): SessionsSearch {
  const next = { ...search };
  if (page <= 1) delete next.page;
  else next.page = page;
  return next;
}
