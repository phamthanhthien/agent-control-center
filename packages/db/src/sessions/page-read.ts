import { listSessionAlerts, type SessionAlert } from './watchdog.js';
import { createHash } from 'node:crypto';
import type { AccDatabase } from '../client.js';
import {
  countSessions,
  getSession,
  listSessions,
  sessionFacets,
  sessionsWatermark,
  type AgentSessionRow,
  type SessionFacets,
  SESSION_SORT_KEYS,
  type SessionFilter,
  type SessionSort,
} from './sessions.js';

/* Shared reads behind the Sessions list and the session summary. The web app (direct mode) and the local server call the
 * same functions, so both modes return the same values. */

export type RulesSource = 'mcp' | 'mcp_est' | 'files' | 'none';
export type SessionStatus = 'running' | 'idle' | 'ended' | 'error';

/** Token usage of one session as the agent's own history reports it. A field is null when the source holds none. */
export interface TokenCounts {
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  reasoning: number | null;
}

export interface SessionRow {
  alerts?: Pick<SessionAlert, 'kind' | 'severity'>[];
  id: string;
  /** Imported sub-agent run: its label (agent type, nickname). Null for a top-level session. */
  subagent: string | null;
  /** Input + output + cache tokens, or null when the source holds no usage. */
  tokens: number | null;
  tool: string;
  repo: string;
  inferred: boolean;
  /** Read from the agent's own chat history by `acc sessions import`, not captured by hooks. */
  imported: boolean;
  /** Started from the ACC console (ACP), not captured by hooks. */
  acp: boolean;
  /** Folder an imported session ran in. The repo column shows it when the session belongs to no registered workspace. */
  originPath: string | null;
  surface: string;
  startedAt: string;
  endedAt: string | null;
  lastEventAt: string;
  durationMs: number;
  /** Calendar days between the local day of the last activity and today (0 = today). Range filters and the Today KPI use it. */
  d: number;
  /** Calendar days between the local day of the start and today. Differs from `d` for a chat that went on across days. */
  startD: number;
  /** Chat title copied from the agent's own session file (Kiro) or imported; null when unknown. */
  title: string | null;
  status: SessionStatus;
  mode: string | null;
  model: string | null;
  turns: number;
  calls: number;
  fail: number;
  files: number;
  rules: RulesSource;
  locked: number;
  /** Spec Kit feature the session worked on (`005-account-address`), when known. */
  feature: string | null;
}

const DAY = 86_400_000;

function localDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Calendar days between the local day of `iso` and the local day of `nowMs` (never negative). */
export function daysAgo(iso: string, nowMs: number): number {
  return Math.max(0, Math.round((localDay(nowMs) - localDay(new Date(iso).getTime())) / DAY));
}

export function tokenCounts(s: AgentSessionRow): TokenCounts {
  return { input: s.tokensInput, output: s.tokensOutput, cacheRead: s.tokensCacheRead, cacheWrite: s.tokensCacheWrite, reasoning: s.tokensReasoning };
}

/** The four counts that never overlap (reasoning is part of the output). Null when none is known. */
export function tokenTotal(t: TokenCounts): number | null {
  const parts = [t.input, t.output, t.cacheRead, t.cacheWrite];
  return parts.every((value) => value === null) ? null : parts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

export function toSessionRow(s: AgentSessionRow, nowMs: number): SessionRow {
  const end = new Date(s.endedAt ?? s.lastEventAt).getTime();
  const start = new Date(s.startedAt).getTime();
  return {
    id: s.id,
    subagent: s.subagentLabel,
    tokens: tokenTotal(tokenCounts(s)),
    tool: s.targetId,
    repo: s.workspaceId,
    inferred: s.inferred,
    imported: s.source === 'import',
    acp: s.source === 'acp',
    originPath: s.originPath,
    surface: s.surface,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    lastEventAt: s.lastEventAt,
    durationMs: Math.max(0, end - start),
    d: daysAgo(s.lastEventAt, nowMs),
    startD: daysAgo(s.startedAt, nowMs),
    title: s.title,
    status: (['running', 'idle', 'ended', 'error'].includes(s.status) ? s.status : 'ended') as SessionStatus,
    mode: s.mode,
    model: s.model,
    turns: s.turns,
    calls: s.toolCalls,
    fail: s.toolFailures,
    files: s.fileEdits,
    rules: (['mcp', 'mcp_est', 'files', 'none'].includes(s.rulesSource) ? s.rulesSource : 'none') as RulesSource,
    locked: s.lockedEdits,
    feature: s.specFeature,
  };
}

type StampRow = Pick<
  AgentSessionRow,
  'id' | 'status' | 'title' | 'model' | 'lastEventAt' | 'endedAt' | 'turns' | 'toolCalls' | 'fileEdits' | 'mcpCalls' | 'subagents' | 'toolFailures'
>;

/** Short digest of everything on a session row that the pages show and that moves while a session runs. */
export function liveStamp(rows: StampRow[], alerts: SessionAlert[] = []): string {
  const text = rows
    .map((r) =>
      [
        r.id,
        r.status,
        r.title ?? '',
        r.model ?? '',
        r.lastEventAt,
        r.endedAt ?? '',
        r.turns,
        r.toolCalls,
        r.toolFailures,
        r.fileEdits,
        r.mcpCalls,
        r.subagents,
      ].join(':')
    )
    .join('|');
  return `${rows.length}-${createHash('sha1')
    .update(text)
    .update(alerts.length ? JSON.stringify(alerts) : '')
    .digest('hex')
    .slice(0, 12)}`;
}

/* ------------------------------------------------------- paginated list */

/** Rows per page the Sessions list offers. The first one is the default. */
export const SESSIONS_PAGE_SIZES = [25, 50, 100] as const;
export const SESSIONS_PAGE_SIZE = SESSIONS_PAGE_SIZES[0];
/** Most rows read to count today's sessions for the KPI strip. They stay in the reader; only the five numbers leave. */
const KPI_LIMIT = 5000;
const LIST_SINCE_DAYS = 180;
export const SESSION_RANGES = [0, 7, 30, 180] as const;
const STATUS_VALUES = ['running', 'idle', 'ended', 'error', 'attention'];

/** Query string of `/sessions`. Every value is optional text; `sessionsFilters` turns it into `SessionsFilters`. */
export interface SessionsParams {
  page?: string;
  /** Rows per page: 25 (default), 50 or 100. */
  size?: string;
  range?: string;
  repo?: string;
  tool?: string;
  feature?: string;
  status?: string;
  norules?: string;
  locked?: string;
  /** `1` lists imported sub-agent runs too. */
  sub?: string;
  /** Column to order by: started, duration, turns, calls, files or tokens. Without it live sessions come first. */
  sort?: string;
  /** `asc` or `desc` (default) for `sort`. */
  dir?: string;
}

export interface SessionsFilters {
  range: number;
  repo: string;
  tool: string;
  feature: string;
  status: string;
  noRules: boolean;
  locked: boolean;
  /** Imported sub-agent runs are listed too. */
  subagents: boolean;
}

export interface SessionsKpis {
  today: number;
  running: number;
  withRules: number;
  locked: number;
  failures: number;
}

/** `?size=` → rows per page. Anything not offered falls back to the default. */
export function sessionsPageSize(param: string | undefined): number {
  const n = Number(param);
  return (SESSIONS_PAGE_SIZES as readonly number[]).includes(n) ? n : SESSIONS_PAGE_SIZE;
}

/** `?sort=tokens&dir=asc` → `{ key: 'tokens', desc: false }`. No or an unknown key → null (live first, newest first). */
export function sessionsSort(sort: string | undefined, dir: string | undefined): SessionSort | null {
  if (!sort || !(SESSION_SORT_KEYS as readonly string[]).includes(sort)) return null;
  return { key: sort as SessionSort['key'], desc: dir !== 'asc' };
}

export function sessionsFilters(params: SessionsParams): SessionsFilters {
  const range = Number(params.range ?? 30);
  return {
    range: (SESSION_RANGES as readonly number[]).includes(range) ? range : 30,
    repo: (params.repo ?? '').slice(0, 200),
    tool: (params.tool ?? '').slice(0, 100),
    feature: (params.feature ?? '').slice(0, 200),
    status: STATUS_VALUES.includes(params.status ?? '') ? (params.status as string) : '',
    noRules: params.norules === '1',
    locked: params.locked === '1',
    subagents: params.sub === '1',
  };
}

/** Start of the local day `days` days ago. A range keeps the sessions whose last activity falls on or after it. */
export function rangeStart(nowMs: number, days: number): Date {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days);
}

function sessionFilter(f: SessionsFilters, nowMs: number): SessionFilter {
  return {
    since: rangeStart(nowMs, f.range),
    pinLive: true,
    workspaceId: f.repo || undefined,
    targetId: f.tool || undefined,
    specFeature: f.feature || undefined,
    status: f.status || undefined,
    noRules: f.noRules || undefined,
    locked: f.locked || undefined,
    includeSubagents: f.subagents || undefined,
  };
}

/** The database part of one Sessions page (everything except hook health). */
export interface SessionsPageCore {
  filters: SessionsFilters;
  /** Sessions in the last 180 days, any filter. Zero means the table holds nothing to show. */
  any: number;
  /** Rows that match the filters, across all pages. */
  total: number;
  page: number;
  pageSize: number;
  /** Order the user picked, or null for live first and newest activity. */
  sort: SessionSort | null;
  /** Only the rows of the current page. */
  rows: SessionRow[];
  facets: SessionFacets;
  kpis: SessionsKpis;
  /** Digest of the whole sessions table. The live poller compares against it. */
  stamp: string;
}

/**
 * One page of the Sessions list. Filters run in the database across the whole range, so a page never hides a match.
 * Live (running or idle) sessions are listed first and stay in every range.
 */
export async function readSessionsPageCore(db: AccDatabase, params: SessionsParams, nowMs: number): Promise<SessionsPageCore> {
  const filters = sessionsFilters(params);
  const requested = Math.max(1, Math.floor(Number(params.page)) || 1);
  const pageSize = sessionsPageSize(params.size);
  const sort = sessionsSort(params.sort, params.dir);
  const everything = { since: rangeStart(nowMs, LIST_SINCE_DAYS), pinLive: true } satisfies SessionFilter;
  const filter = sessionFilter(filters, nowMs);
  const [any, total, facets, todayRows] = await Promise.all([
    countSessions(db, everything),
    countSessions(db, filter),
    sessionFacets(db, everything),
    listSessions(db, { since: rangeStart(nowMs, 0), pinLive: true, limit: KPI_LIMIT }),
  ]);
  const page = Math.min(requested, Math.max(1, Math.ceil(total / pageSize)));
  const rows = await listSessions(db, { ...filter, sort: sort ?? undefined, limit: pageSize, offset: (page - 1) * pageSize });
  const open = new Map<string, SessionAlert[]>();
  for (const alert of listSessionAlerts(db, { open: true })) {
    const group = open.get(alert.sessionId) ?? [];
    group.push(alert);
    open.set(alert.sessionId, group);
  }
  const today = todayRows.map((row) => toSessionRow(row, nowMs)).filter((x) => x.status === 'running' || x.status === 'idle' || x.d === 0);
  const kpis: SessionsKpis = {
    today: today.length,
    running: today.filter((x) => x.status === 'running').length,
    withRules: today.filter((x) => x.rules === 'mcp' || x.rules === 'mcp_est').length,
    locked: today.filter((x) => x.locked > 0).length,
    failures: today.reduce((sum, x) => sum + x.fail, 0),
  };
  return {
    filters,
    any,
    total,
    page,
    pageSize,
    sort,
    rows: rows.map((row) => ({
      ...toSessionRow(row, nowMs),
      alerts: (open.get(row.id) ?? []).map(({ kind, severity }) => ({ kind, severity })),
    })),
    facets,
    kpis,
    stamp: sessionsWatermark(db),
  };
}

/** One session without its events: the list row, its token counts and the live stamp. */
export interface SessionSummary {
  row: SessionRow;
  tokens: TokenCounts;
  stamp: string;
}

/** Null when the session does not exist. */
export async function readSessionSummary(db: AccDatabase, id: string, nowMs: number): Promise<SessionSummary | null> {
  const session = await getSession(db, id);
  if (!session) return null;
  return {
    row: toSessionRow(session, nowMs),
    tokens: tokenCounts(session),
    stamp: liveStamp([session], listSessionAlerts(db, { open: true, sessionId: id })),
  };
}
