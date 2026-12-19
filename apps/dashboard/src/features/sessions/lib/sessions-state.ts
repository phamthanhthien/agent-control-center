import type { HookHealthRow, SessionsFilters, SessionsPageResponse, SessionsQuery } from '@acc/server-client/browser';
import type { SessionsPageData } from '@/services/api/types';

/** What the Sessions page shows: rows, or one of the empty states (same rules as apps/web readSessionsPage). */
export type SessionsState = 'data' | 'nohooks' | 'noevents' | 'silent';

/** `any` is the count of sessions in the last 180 days, any filter; null when the server had no database. */
export function sessionsState(any: number | null, health: readonly HookHealthRow[]): SessionsState {
  const installed = health.some((row) => row.status !== 'off');
  if (any === null) return installed ? 'noevents' : 'nohooks';
  if (any > 0) return 'data';
  if (!installed) return 'nohooks';
  return health.some((row) => row.status === 'bad' && (row.tool === 'codex' || row.problem)) ? 'silent' : 'noevents';
}

/** The repo filter lists the repos with hooks and the repos that have sessions. */
export function repoOptions(health: readonly HookHealthRow[], facetRepos: readonly string[]): string[] {
  return [...new Set([...health.map((row) => row.repo), ...facetRepos])].sort();
}

const RANGES = [0, 7, 30, 180];
const STATUSES = ['running', 'idle', 'ended', 'error', 'attention'];
const SIZES = [25, 50, 100];

/** The filters of a query, as the server reads them (@acc/db sessionsFilters), for the page shown without a database. */
export function filtersOf(query: SessionsQuery): SessionsFilters {
  const range = Number(query.range ?? 30);
  return {
    range: RANGES.includes(range) ? range : 30,
    repo: (query.repo ?? '').slice(0, 200),
    tool: (query.tool ?? '').slice(0, 100),
    feature: (query.feature ?? '').slice(0, 200),
    status: STATUSES.includes(query.status ?? '') ? (query.status as string) : '',
    noRules: query.norules === '1',
    locked: query.locked === '1',
    subagents: query.sub === '1',
  };
}

/**
 * One Sessions page from GET /api/v1/sessions (null: no database yet) and the hook health rows, shaped as apps/web's
 *
eadSessionsPage shapes it: the empty state, the repo filter (hook repos and session repos) and the rest of the page.
 */
export function sessionsPageData(found: SessionsPageResponse | null, health: HookHealthRow[], query: SessionsQuery, nowMs: number): SessionsPageData {
  const size = Number(query.size);
  const pageSize = SIZES.includes(size) ? size : 25;
  if (!found)
    return {
      nowMs,
      stamp: '',
      state: sessionsState(null, health),
      sessions: [],
      total: 0,
      page: 1,
      pageSize,
      filters: filtersOf(query),
      sort: null,
      kpis: { today: 0, running: 0, withRules: 0, locked: 0, failures: 0 },
      repos: [...new Set(health.map((row) => row.repo))].sort(),
      tools: [],
      features: [],
      health,
    };
  return {
    nowMs,
    stamp: found.stamp,
    state: sessionsState(found.any, health),
    sessions: found.rows,
    total: found.total,
    page: found.page,
    pageSize: found.pageSize,
    filters: found.filters,
    sort: found.sort,
    kpis: found.kpis,
    repos: repoOptions(health, found.facets.repos),
    tools: found.facets.tools,
    features: found.facets.features,
    health,
  };
}
