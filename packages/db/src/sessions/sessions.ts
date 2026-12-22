import { contentHash } from '@acc/core';
import { and, asc, desc, eq, gte, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import type { AccDatabase } from '../client.js';
import { GHOST_PREDICATE } from '../migrations.js';
import { agentEvents, agentSessionFiles, agentSessions, hookHealth, mcpCalls } from '../schema.js';

export type AgentSessionRow = InferSelectModel<typeof agentSessions>;
export type AgentEventRow = InferSelectModel<typeof agentEvents>;
export type AgentSessionFileRow = InferSelectModel<typeof agentSessionFiles>;
export type McpCallRow = InferSelectModel<typeof mcpCalls>;
export type HookHealthRow = InferSelectModel<typeof hookHealth>;

export interface SessionFilter {
  workspaceId?: string;
  targetId?: string;
  status?: string;
  /** ISO string or Date. Sessions with activity at or after this moment. */
  since?: string | Date;
  /** Only sessions that never got rules (rules_source = 'none'). */
  noRules?: boolean;
  /** Only sessions that edited a locked file. */
  locked?: boolean;
  /**
   * Keep running and idle sessions even when their last activity is before `since`, and list them first.
   * A chat that was opened days ago and is still in use must not drop out of a range filter.
   */
  pinLive?: boolean;
  /** Keep sessions that opened and closed in under 2 s with no events (Cursor empty chat tabs). Hidden by default. */
  includeGhosts?: boolean;
  /** Imported sub-agent runs are hidden unless this is true. They are listed under their parent. */
  includeSubagents?: boolean;
  /** Only sessions that worked on this Spec Kit feature (`005-account-address`). */
  specFeature?: string;
  /**
   * Order by this column instead of the last activity. Ties keep the last activity, newest first. Live sessions are
   * not listed first when a sort is set, so the order is the one the user asked for.
   */
  sort?: SessionSort;
  limit?: number;
  offset?: number;
}

/** Columns the session list can be ordered by. */
export const SESSION_SORT_KEYS = ['started', 'duration', 'turns', 'calls', 'files', 'tokens'] as const;
export type SessionSortKey = (typeof SESSION_SORT_KEYS)[number];
export interface SessionSort {
  key: SessionSortKey;
  desc: boolean;
}

/** Input + output + cache tokens, NULL when the session holds no usage at all (same sum as the list shows). */
const TOKENS_SQL = sql`CASE WHEN ${agentSessions.tokensInput} IS NULL AND ${agentSessions.tokensOutput} IS NULL AND ${agentSessions.tokensCacheRead} IS NULL AND ${agentSessions.tokensCacheWrite} IS NULL THEN NULL ELSE coalesce(${agentSessions.tokensInput}, 0) + coalesce(${agentSessions.tokensOutput}, 0) + coalesce(${agentSessions.tokensCacheRead}, 0) + coalesce(${agentSessions.tokensCacheWrite}, 0) END`;

function sortColumn(key: SessionSortKey): SQL {
  switch (key) {
    case 'started':
      return sql`${agentSessions.startedAt}`;
    case 'duration':
      return sql`(julianday(coalesce(${agentSessions.endedAt}, ${agentSessions.lastEventAt})) - julianday(${agentSessions.startedAt}))`;
    case 'turns':
      return sql`${agentSessions.turns}`;
    case 'calls':
      return sql`${agentSessions.toolCalls}`;
    case 'files':
      return sql`${agentSessions.fileEdits}`;
    case 'tokens':
      return TOKENS_SQL;
  }
}

/** ORDER BY of `listSessions`: the requested column (sessions without a value last), else live first and newest activity. */
function sessionOrder(filter: SessionFilter): SQL[] {
  const recent = [desc(agentSessions.lastEventAt), desc(agentSessions.startedAt)];
  if (filter.sort && (SESSION_SORT_KEYS as readonly string[]).includes(filter.sort.key)) {
    const column = sortColumn(filter.sort.key);
    return [sql`CASE WHEN ${column} IS NULL THEN 1 ELSE 0 END`, filter.sort.desc ? desc(column) : asc(column), ...recent];
  }
  return [...(filter.pinLive ? [sql`CASE WHEN ${agentSessions.status} IN ('running', 'idle') THEN 0 ELSE 1 END`] : []), ...recent];
}

/** Statuses of a session that is still in use. */
export const LIVE_STATUSES = ['running', 'idle'];

function iso(value: string | Date): string {
  return typeof value === 'string' ? value : value.toISOString();
}

function sessionWhere(filter: SessionFilter): SQL | undefined {
  const where: SQL[] = [];
  if (filter.workspaceId) where.push(eq(agentSessions.workspaceId, filter.workspaceId));
  if (filter.targetId) where.push(eq(agentSessions.targetId, filter.targetId));
  if (filter.status === 'attention') where.push(sql`${agentSessions.id} IN (SELECT session_id FROM session_alerts WHERE closed_at IS NULL)`);
  else if (filter.status) where.push(eq(agentSessions.status, filter.status));
  if (filter.specFeature) where.push(eq(agentSessions.specFeature, filter.specFeature));
  if (filter.since) {
    const recent = gte(agentSessions.lastEventAt, iso(filter.since));
    where.push(filter.pinLive ? (or(recent, inArray(agentSessions.status, LIVE_STATUSES)) as SQL) : recent);
  }
  if (filter.noRules) where.push(eq(agentSessions.rulesSource, 'none'));
  if (filter.locked) where.push(sql`${agentSessions.lockedEdits} > 0`);
  if (!filter.includeSubagents) where.push(sql`${agentSessions.subagentLabel} IS NULL`);
  if (!filter.includeGhosts) where.push(sql`NOT ${sql.raw(GHOST_PREDICATE)}`);
  return where.length > 0 ? and(...where) : undefined;
}

export async function listSessions(db: AccDatabase, filter: SessionFilter = {}): Promise<AgentSessionRow[]> {
  return db
    .select()
    .from(agentSessions)
    .where(sessionWhere(filter))
    .orderBy(...sessionOrder(filter))
    .limit(filter.limit ?? 200)
    .offset(filter.offset ?? 0);
}

/** How many sessions `listSessions` would return for this filter without `limit` and `offset`. */
export async function countSessions(db: AccDatabase, filter: SessionFilter = {}): Promise<number> {
  const rows = await db
    .select({ n: sql<number>`count(*)` })
    .from(agentSessions)
    .where(sessionWhere(filter));
  return Number(rows[0]?.n ?? 0);
}

export interface SessionFacets {
  repos: string[];
  tools: string[];
  features: string[];
}

/** Distinct repos, tools and Spec Kit features of the sessions in range, for the filter dropdowns of the list. */
export async function sessionFacets(db: AccDatabase, filter: Pick<SessionFilter, 'since' | 'pinLive'> = {}): Promise<SessionFacets> {
  const rows = await db
    .selectDistinct({ repo: agentSessions.workspaceId, tool: agentSessions.targetId, feature: agentSessions.specFeature })
    .from(agentSessions)
    .where(sessionWhere(filter));
  const sorted = (values: (string | null)[]) => [...new Set(values.filter((v): v is string => Boolean(v)))].sort();
  return { repos: sorted(rows.map((r) => r.repo)), tools: sorted(rows.map((r) => r.tool)), features: sorted(rows.map((r) => r.feature)) };
}

/** Sub-agent runs of one session (imported), oldest first. */
export async function listSubagentSessions(db: AccDatabase, parent: Pick<AgentSessionRow, 'targetId' | 'machineId' | 'nativeId'>): Promise<AgentSessionRow[]> {
  if (!parent.nativeId) return [];
  return db
    .select()
    .from(agentSessions)
    .where(and(eq(agentSessions.targetId, parent.targetId), eq(agentSessions.machineId, parent.machineId), eq(agentSessions.parentNativeId, parent.nativeId)))
    .orderBy(asc(agentSessions.startedAt));
}

/** The session a sub-agent run belongs to, when it is stored. */
export async function getParentSession(
  db: AccDatabase,
  child: Pick<AgentSessionRow, 'targetId' | 'machineId' | 'parentNativeId'>
): Promise<AgentSessionRow | null> {
  if (!child.parentNativeId) return null;
  const rows = await db
    .select()
    .from(agentSessions)
    .where(and(eq(agentSessions.targetId, child.targetId), eq(agentSessions.machineId, child.machineId), eq(agentSessions.nativeId, child.parentNativeId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function getSession(db: AccDatabase, id: string): Promise<AgentSessionRow | null> {
  const rows = await db.select().from(agentSessions).where(eq(agentSessions.id, id)).limit(1);
  return rows[0] ?? null;
}

/** Events of one session in order. Derived events (rules.fetched, policy.*) are included. */
export async function listSessionEvents(db: AccDatabase, sessionId: string, options: { limit?: number } = {}): Promise<AgentEventRow[]> {
  return db
    .select()
    .from(agentEvents)
    .where(eq(agentEvents.sessionId, sessionId))
    .orderBy(asc(agentEvents.seq))
    .limit(options.limit ?? 5000);
}

/** Events of one session with `seq` above `after`, in order. Used by the live stream to send only what is new. */
export async function listSessionEventsAfter(db: AccDatabase, sessionId: string, after: number, limit = 500): Promise<AgentEventRow[]> {
  return db
    .select()
    .from(agentEvents)
    .where(and(eq(agentEvents.sessionId, sessionId), sql`${agentEvents.seq} > ${after}`))
    .orderBy(asc(agentEvents.seq))
    .limit(limit);
}

/** The events of one session with these `seq` values, in order. Used by the live stream to re-read rows that were updated in place. */
export async function listSessionEventsBySeq(db: AccDatabase, sessionId: string, seqs: number[]): Promise<AgentEventRow[]> {
  if (seqs.length === 0) return [];
  return db
    .select()
    .from(agentEvents)
    .where(and(eq(agentEvents.sessionId, sessionId), inArray(agentEvents.seq, seqs.slice(0, 200))))
    .orderBy(asc(agentEvents.seq));
}

/** Highest event `seq` of a session (0 when it has none). One index lookup. */
export function sessionMaxSeq(db: AccDatabase, sessionId: string): number {
  const row = db.$sqlite.prepare('SELECT MAX(seq) AS m FROM agent_events WHERE session_id = ?').get(sessionId) as { m: number | null } | undefined;
  return row?.m ?? 0;
}

/**
 * Cheap digest of the whole sessions table for change detection: one aggregate query, no rows. It moves when a session
 * appears, gets an event, or changes status.
 */
export function sessionsWatermark(db: AccDatabase): string {
  const row = db.$sqlite
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(MAX(last_event_at), '') AS last,
        COALESCE(SUM(turns + tool_calls + tool_failures + file_edits + mcp_calls + subagents), 0) AS total,
        COALESCE(SUM(CASE status WHEN 'running' THEN 1 WHEN 'idle' THEN 10000 WHEN 'error' THEN 100000000 ELSE 0 END), 0) AS st,
        COUNT(ended_at) AS ended, COUNT(title) AS titles, COUNT(model) AS models
       FROM agent_sessions`
    )
    .get() as { n: number; last: string; total: number; st: number; ended: number; titles: number; models: number };
  const alerts = db.$sqlite.prepare('SELECT id FROM session_alerts WHERE closed_at IS NULL ORDER BY id').all();
  return `${row.n}:${row.last}:${row.total}:${row.st}:${row.ended}:${row.titles}:${row.models}:${contentHash(JSON.stringify(alerts))}`;
}

export async function listSessionFiles(db: AccDatabase, sessionId: string): Promise<AgentSessionFileRow[]> {
  return db.select().from(agentSessionFiles).where(eq(agentSessionFiles.sessionId, sessionId)).orderBy(asc(agentSessionFiles.firstAt));
}

export async function listMcpCalls(
  db: AccDatabase,
  filter: { sessionId?: string; workspaceId?: string; since?: string | Date; limit?: number } = {}
): Promise<McpCallRow[]> {
  const where: SQL[] = [];
  if (filter.sessionId) where.push(eq(mcpCalls.sessionId, filter.sessionId));
  if (filter.workspaceId) where.push(eq(mcpCalls.workspaceId, filter.workspaceId));
  if (filter.since) where.push(gte(mcpCalls.ts, iso(filter.since)));
  return db
    .select()
    .from(mcpCalls)
    .where(where.length > 0 ? and(...where) : undefined)
    .orderBy(desc(mcpCalls.ts))
    .limit(filter.limit ?? 500);
}

export async function listHookHealth(db: AccDatabase): Promise<HookHealthRow[]> {
  return db
    .select()
    .from(hookHealth)
    .where(ne(hookHealth.native, '(unregistered)'))
    .orderBy(asc(hookHealth.targetId), asc(hookHealth.workspaceId), asc(hookHealth.native));
}

export interface SessionKpis {
  sessions: number;
  withRules: number;
  lockedEdits: number;
  toolFailures: number;
}

/** Numbers for the KPI strip of the Agent sessions page. */
export async function sessionKpis(db: AccDatabase, since: string | Date): Promise<SessionKpis> {
  const rows = await db
    .select({
      sessions: sql<number>`count(*)`,
      withRules: sql<number>`coalesce(sum(case when ${agentSessions.rulesSource} != 'none' then 1 else 0 end), 0)`,
      lockedEdits: sql<number>`coalesce(sum(case when ${agentSessions.lockedEdits} > 0 then 1 else 0 end), 0)`,
      toolFailures: sql<number>`coalesce(sum(${agentSessions.toolFailures}), 0)`,
    })
    .from(agentSessions)
    .where(and(or(gte(agentSessions.startedAt, iso(since)), gte(agentSessions.lastEventAt, iso(since))), sql`NOT ${sql.raw(GHOST_PREDICATE)}`));
  const row = rows[0];
  return {
    sessions: Number(row?.sessions ?? 0),
    withRules: Number(row?.withRules ?? 0),
    lockedEdits: Number(row?.lockedEdits ?? 0),
    toolFailures: Number(row?.toolFailures ?? 0),
  };
}
