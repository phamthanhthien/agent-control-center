import type { DatabaseSync } from 'node:sqlite';
import type { AccDatabase } from '../client.js';
import { GHOST_PREDICATE } from '../migrations.js';

/*
 * Usage and Insights. Everything here is computed from rows ACC already stores, by plain SQL at read time (no view, no
 * background job). Nothing is estimated: a group with no `session_usage` rows has `tokens: null`, which the dashboard
 * shows as "not reported", never as zero. Plan limits of a provider are not observable and are not modelled.
 *
 * Which sessions count: sessions by the day of their last activity (the rule of the Sessions list), ghost sessions
 * hidden. A sub-agent run adds its turns, tool calls, edits and tokens to its group but is not counted as a session.
 * Tokens are counted by the time of the usage row.
 */

/** Token counts as the importer reads them. Same fields as the importer's `TokenUsage`, declared here to keep the layers apart. */
export interface UsageCounts {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: number;
}

export interface SessionUsageRow {
  sessionId: string;
  agentId: string;
  model: string | null;
  turnSeq: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
  ts: string;
  source: string;
}

const num = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function sum(values: (number | undefined)[]): number | null {
  const found = values.filter(num);
  return found.length > 0 ? found.reduce((a, b) => a + b, 0) : null;
}

function cachedOf(usage: UsageCounts): number | undefined {
  return num(usage.cacheRead) || num(usage.cacheWrite) ? (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0) : undefined;
}

export interface UsageRowsInput {
  sessionId: string;
  agentId: string;
  model: string | null;
  /** The end of the session, used as the time of a session-level row. */
  at: string;
  /** The usage the importer kept on events, with the turn each belongs to. */
  turns: { turn: number; ts: string; usage: UsageCounts }[];
  /** The total of the whole session, when the source holds one. */
  total: UsageCounts | undefined;
}

/**
 * The rows to store for one imported session: one per turn that has usage, plus one `import:remainder` row for what the
 * session total holds beyond them (a message that has no event of its own). A session with only a total gets one
 * `import:session` row, one with no usage gets none. Pure.
 */
export function usageRowsFor(input: UsageRowsInput): SessionUsageRow[] {
  const base = { sessionId: input.sessionId, agentId: input.agentId, model: input.model };
  const row = (turnSeq: number | null, ts: string, source: string, i: number | null, o: number | null, c: number | null): SessionUsageRow | null =>
    i === null && o === null && c === null ? null : { ...base, turnSeq, inputTokens: i, outputTokens: o, cachedTokens: c, ts, source };
  const rows: SessionUsageRow[] = [];
  const total = input.total ?? {};
  const byTurn = new Map<number, { ts: string; usages: UsageCounts[] }>();
  for (const item of input.turns) {
    const slot = byTurn.get(item.turn) ?? { ts: item.ts, usages: [] };
    slot.usages.push(item.usage);
    if (item.ts > slot.ts) slot.ts = item.ts;
    byTurn.set(item.turn, slot);
  }
  const sums = { input: [] as (number | undefined)[], output: [] as (number | undefined)[], cached: [] as (number | undefined)[] };
  for (const [turn, slot] of [...byTurn].sort((a, b) => a[0] - b[0])) {
    const i = sum(slot.usages.map((usage) => usage.input));
    const o = sum(slot.usages.map((usage) => usage.output));
    const c = sum(slot.usages.map(cachedOf));
    const made = row(turn, slot.ts, 'import:turn', i, o, c);
    if (!made) continue;
    rows.push(made);
    sums.input.push(i ?? undefined);
    sums.output.push(o ?? undefined);
    sums.cached.push(c ?? undefined);
  }
  const totalCached = cachedOf(total);
  if (rows.length === 0) {
    const only = row(null, input.at, 'import:session', num(total.input) ? total.input : null, num(total.output) ? total.output : null, totalCached ?? null);
    return only ? [only] : [];
  }
  const rest = (whole: number | undefined, parts: (number | undefined)[]): number | null => (num(whole) ? Math.max(0, whole - (sum(parts) ?? 0)) : null);
  const i = rest(total.input, sums.input);
  const o = rest(total.output, sums.output);
  const c = rest(totalCached, sums.cached);
  if ((i ?? 0) > 0 || (o ?? 0) > 0 || (c ?? 0) > 0) {
    const remainder = row(null, input.at, 'import:remainder', i, o, c);
    if (remainder) rows.push(remainder);
  }
  return rows;
}

const INSERT_USAGE =
  'INSERT INTO session_usage (session_id, agent_id, model, turn_seq, input_tokens, output_tokens, cached_tokens, ts, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';

/** Insert rows with a handle that may already be inside a transaction. */
export function insertUsageRows(sqlite: DatabaseSync, rows: SessionUsageRow[]): void {
  if (rows.length === 0) return;
  const statement = sqlite.prepare(INSERT_USAGE);
  for (const r of rows) statement.run(r.sessionId, r.agentId, r.model, r.turnSeq, r.inputTokens, r.outputTokens, r.cachedTokens, r.ts, r.source);
}

/** Replace every usage row of one session, inside a transaction of this call unless the caller has one open. */
export function replaceUsageRows(sqlite: DatabaseSync, sessionId: string, rows: SessionUsageRow[]): void {
  sqlite.prepare('DELETE FROM session_usage WHERE session_id = ?').run(sessionId);
  insertUsageRows(sqlite, rows);
}

export function insertSessionUsage(db: AccDatabase, rows: SessionUsageRow[]): void {
  insertUsageRows(db.$sqlite, rows);
}

export function replaceSessionUsage(db: AccDatabase, sessionId: string, rows: SessionUsageRow[]): void {
  replaceUsageRows(db.$sqlite, sessionId, rows);
}

/* ------------------------------------------------------------------------------------------------ reading */

/** A range of local calendar days, both ends inclusive, as `YYYY-MM-DD`. */
export interface UsageRange {
  from: string;
  to: string;
}

/** Cost the agents reported, summed per currency. */
export interface UsageCost {
  amount: number;
  currency: string;
}

export interface UsageTotals {
  /** Sessions with their last activity in range (sub-agent runs excluded). */
  sessions: number;
  turns: number;
  toolCalls: number;
  toolFailures: number;
  /** `toolFailures / toolCalls`, null when there were no tool calls. */
  failureRate: number | null;
  edits: number;
  /** Input + output + cached tokens; null when no usage row falls in range ("not reported"). */
  tokens: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
  /** Highest context fill of any session in the group, in percent. */
  peakContextPct: number | null;
  /** Cost agents reported for the sessions in the group, one entry per currency. Null when none reported one (never 0). */
  cost: UsageCost[] | null;
}

export interface UsageGroup extends UsageTotals {
  key: string;
}

export interface UsageToolRow {
  tool: string;
  calls: number;
  failures: number;
}

export interface UsageSlowToolRow {
  tool: string;
  avgMs: number;
  maxMs: number;
  /** How many calls carried a duration. */
  timed: number;
}

export interface UsageFileRow {
  repo: string;
  path: string;
  edits: number;
}

export interface UsageShare {
  agent: string;
  turns: number;
  share: number;
}

export interface MultiAgentUsage {
  /** Some turn in range names its agent. Without it every session has one agent and there is nothing to share. */
  attributed: boolean;
  /** Sessions in which more than one agent took turns. */
  sessions: number;
  shares: UsageShare[];
}

export interface UsageSummary {
  range: UsageRange;
  totals: UsageTotals;
  byAgent: UsageGroup[];
}

export interface UsageInsights extends UsageSummary {
  byRepo: UsageGroup[];
  byDay: UsageGroup[];
  topTools: UsageToolRow[];
  slowTools: UsageSlowToolRow[];
  topFiles: UsageFileRow[];
  multiAgent: MultiAgentUsage;
}

export const USAGE_MAX_DAYS = 366;
const TOP = 10;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar day written `YYYY-MM-DD`. */
export function isUsageDay(value: string): boolean {
  const match = DAY.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

/** The days from `from` to `to` (at most a year), as local calendar strings. */
export function usageDays(range: UsageRange): string[] {
  if (!isUsageDay(range.from) || !isUsageDay(range.to)) throw new Error('A usage range needs two days written YYYY-MM-DD');
  const days: string[] = [];
  const end = Date.parse(`${range.to}T00:00:00Z`);
  for (let at = Date.parse(`${range.from}T00:00:00Z`); at <= end && days.length < USAGE_MAX_DAYS; at += 86_400_000)
    days.push(new Date(at).toISOString().slice(0, 10));
  return days;
}

/** The instants of local midnight at both ends of the range, as ISO strings: `[start, end)`. */
function bounds(range: UsageRange): [string, string] {
  const days = usageDays(range);
  const first = days[0] ?? range.from;
  const last = days[days.length - 1] ?? range.to;
  const local = (day: string, plus: number): string => {
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    return new Date(y, m - 1, d + plus).toISOString();
  };
  return [local(first, 0), local(last, 1)];
}

interface SessionAgg {
  key?: string;
  sessions: number | null;
  turns: number | null;
  calls: number | null;
  fails: number | null;
  edits: number | null;
  peak: number | null;
}

interface TokenAgg {
  key?: string;
  n: number;
  i: number | null;
  o: number | null;
  c: number | null;
}

const SESSION_COLUMNS = `SUM(subagent_label IS NULL) AS sessions, SUM(turns) AS turns, SUM(tool_calls) AS calls, SUM(tool_failures) AS fails,
  SUM(file_edits) AS edits, MAX(context_peak_pct) AS peak`;
const NOT_GHOST = `NOT ${GHOST_PREDICATE}`;

function totalsOf(session: SessionAgg | undefined, tokens: TokenAgg | undefined): UsageTotals {
  const calls = Number(session?.calls ?? 0);
  const fails = Number(session?.fails ?? 0);
  const reported = tokens !== undefined && tokens.n > 0;
  const i = reported ? Number(tokens.i ?? 0) : null;
  const o = reported ? Number(tokens.o ?? 0) : null;
  return {
    sessions: Number(session?.sessions ?? 0),
    turns: Number(session?.turns ?? 0),
    toolCalls: calls,
    toolFailures: fails,
    failureRate: calls > 0 ? fails / calls : null,
    edits: Number(session?.edits ?? 0),
    tokens: reported ? (i ?? 0) + (o ?? 0) + Number(tokens.c ?? 0) : null,
    inputTokens: i,
    outputTokens: o,
    cachedTokens: reported && tokens.c !== null ? Number(tokens.c) : null,
    peakContextPct: session?.peak === null || session?.peak === undefined ? null : Number(session.peak),
    cost: null,
  };
}

function merge(sessions: SessionAgg[], tokens: TokenAgg[], order: (a: UsageGroup, b: UsageGroup) => number): UsageGroup[] {
  const keys = new Set([...sessions.map((s) => s.key ?? ''), ...tokens.map((t) => t.key ?? '')]);
  const bySession = new Map(sessions.map((s) => [s.key ?? '', s]));
  const byToken = new Map(tokens.map((t) => [t.key ?? '', t]));
  return [...keys].map((key) => ({ key, ...totalsOf(bySession.get(key), byToken.get(key)) })).sort(order);
}

const byBusiest = (a: UsageGroup, b: UsageGroup): number => b.sessions - a.sessions || b.turns - a.turns || a.key.localeCompare(b.key);
const byTurns = (a: UsageGroup, b: UsageGroup): number => b.turns - a.turns || b.sessions - a.sessions || a.key.localeCompare(b.key);

/** Reported cost of the sessions matching `where`, per group key (`''` for the whole range) and currency. */
function costsBy(sqlite: DatabaseSync, keyExpr: string, where: string, args: string[]): Map<string, UsageCost[]> {
  const rows = sqlite
    .prepare(
      `SELECT ${keyExpr} AS key, cost_currency AS currency, SUM(cost_amount) AS amount FROM agent_sessions
       WHERE ${where} AND cost_amount IS NOT NULL AND cost_currency IS NOT NULL GROUP BY key, cost_currency ORDER BY cost_currency`
    )
    .all(...args) as { key: string | null; currency: string; amount: number }[];
  const out = new Map<string, UsageCost[]>();
  for (const row of rows) out.set(row.key ?? '', [...(out.get(row.key ?? '') ?? []), { amount: Number(row.amount), currency: row.currency }]);
  return out;
}

const withCosts = (groups: UsageGroup[], costs: Map<string, UsageCost[]>): UsageGroup[] =>
  groups.map((group) => ({ ...group, cost: costs.get(group.key) ?? null }));

/** Totals and the split by agent: what the sidebar widget needs. */
export function readUsageSummary(db: AccDatabase, range: UsageRange): UsageSummary {
  const [start, end] = bounds(range);
  const sqlite = db.$sqlite;
  const where = `last_event_at >= ? AND last_event_at < ? AND ${NOT_GHOST}`;
  const whole = sqlite.prepare(`SELECT ${SESSION_COLUMNS} FROM agent_sessions WHERE ${where}`).get(start, end) as unknown as SessionAgg;
  const agents = sqlite
    .prepare(`SELECT target_id AS key, ${SESSION_COLUMNS} FROM agent_sessions WHERE ${where} GROUP BY target_id`)
    .all(start, end) as unknown as SessionAgg[];
  const tokenColumns = 'COUNT(*) AS n, SUM(input_tokens) AS i, SUM(output_tokens) AS o, SUM(cached_tokens) AS c';
  const tokenWhere = 'ts >= ? AND ts < ?';
  const allTokens = sqlite.prepare(`SELECT ${tokenColumns} FROM session_usage WHERE ${tokenWhere}`).get(start, end) as unknown as TokenAgg;
  const agentTokens = sqlite
    .prepare(`SELECT agent_id AS key, ${tokenColumns} FROM session_usage WHERE ${tokenWhere} GROUP BY agent_id`)
    .all(start, end) as unknown as TokenAgg[];
  const totals = { ...totalsOf(whole, allTokens), cost: costsBy(sqlite, "''", where, [start, end]).get('') ?? null };
  return { range, totals, byAgent: withCosts(merge(agents, agentTokens, byTurns), costsBy(sqlite, 'target_id', where, [start, end])) };
}

/** What a range holds when there is nothing to read (no database yet): every count zero, every token total not reported. */
export function emptyUsageInsights(range: UsageRange): UsageInsights {
  const empty = totalsOf(undefined, undefined);
  return {
    range,
    totals: empty,
    byAgent: [],
    byRepo: [],
    byDay: usageDays(range).map((key) => ({ key, ...empty })),
    topTools: [],
    slowTools: [],
    topFiles: [],
    multiAgent: { attributed: false, sessions: 0, shares: [] },
  };
}

/** Everything the Insights page shows for a range of days. */
export function readUsageInsights(db: AccDatabase, range: UsageRange): UsageInsights {
  const summary = readUsageSummary(db, range);
  const [start, end] = bounds(range);
  const sqlite = db.$sqlite;
  const sessionWhere = `last_event_at >= ? AND last_event_at < ? AND ${NOT_GHOST}`;
  const tokenColumns = 'COUNT(*) AS n, SUM(u.input_tokens) AS i, SUM(u.output_tokens) AS o, SUM(u.cached_tokens) AS c';

  const repos = sqlite
    .prepare(`SELECT workspace_id AS key, ${SESSION_COLUMNS} FROM agent_sessions WHERE ${sessionWhere} GROUP BY workspace_id`)
    .all(start, end) as unknown as SessionAgg[];
  const repoTokens = sqlite
    .prepare(
      `SELECT agent_sessions.workspace_id AS key, ${tokenColumns} FROM session_usage u JOIN agent_sessions ON agent_sessions.id = u.session_id
       WHERE u.ts >= ? AND u.ts < ? GROUP BY agent_sessions.workspace_id`
    )
    .all(start, end) as unknown as TokenAgg[];
  const days = sqlite
    .prepare(`SELECT date(last_event_at, 'localtime') AS key, ${SESSION_COLUMNS} FROM agent_sessions WHERE ${sessionWhere} GROUP BY key`)
    .all(start, end) as unknown as SessionAgg[];
  const dayTokens = sqlite
    .prepare(`SELECT date(u.ts, 'localtime') AS key, ${tokenColumns} FROM session_usage u WHERE u.ts >= ? AND u.ts < ? GROUP BY key`)
    .all(start, end) as unknown as TokenAgg[];
  const dayRows = new Map(
    withCosts(merge(days, dayTokens, byBusiest), costsBy(sqlite, "date(last_event_at, 'localtime')", sessionWhere, [start, end])).map((row) => [row.key, row])
  );
  const empty = totalsOf(undefined, undefined);
  const byDay = usageDays(range).map((key) => dayRows.get(key) ?? { key, ...empty });

  const topTools = (
    sqlite
      .prepare(
        `SELECT tool, SUM(type IN ('tool.call', 'mcp.call')) AS calls, SUM(type = 'tool.failed') AS failures FROM agent_events
         WHERE ts >= ? AND ts < ? AND tool IS NOT NULL AND type IN ('tool.call', 'mcp.call', 'tool.failed')
         GROUP BY tool HAVING calls > 0 ORDER BY calls DESC, tool LIMIT ${TOP}`
      )
      .all(start, end) as { tool: string; calls: number; failures: number }[]
  ).map((row) => ({ tool: row.tool, calls: Number(row.calls), failures: Number(row.failures) }));

  const slowTools = (
    sqlite
      .prepare(
        `SELECT tool, AVG(duration_ms) AS avg, MAX(duration_ms) AS max, COUNT(duration_ms) AS timed FROM agent_events
         WHERE ts >= ? AND ts < ? AND tool IS NOT NULL AND type IN ('tool.call', 'mcp.call') AND duration_ms IS NOT NULL
         GROUP BY tool ORDER BY avg DESC, tool LIMIT ${TOP}`
      )
      .all(start, end) as { tool: string; avg: number; max: number; timed: number }[]
  ).map((row) => ({ tool: row.tool, avgMs: Math.round(Number(row.avg)), maxMs: Number(row.max), timed: Number(row.timed) }));

  const topFiles = (
    sqlite
      .prepare(
        `SELECT agent_sessions.workspace_id AS repo, f.path AS path, SUM(f.edits) AS edits FROM agent_session_files f
         JOIN agent_sessions ON agent_sessions.id = f.session_id
         WHERE ${sessionWhere.replaceAll('last_event_at', 'agent_sessions.last_event_at')}
         GROUP BY agent_sessions.workspace_id, f.path ORDER BY edits DESC, f.path LIMIT ${TOP}`
      )
      .all(start, end) as { repo: string; path: string; edits: number }[]
  ).map((row) => ({ repo: row.repo, path: row.path, edits: Number(row.edits) }));

  return {
    ...summary,
    byRepo: withCosts(merge(repos, repoTokens, byBusiest), costsBy(sqlite, 'workspace_id', sessionWhere, [start, end])),
    byDay,
    topTools,
    slowTools,
    topFiles,
    multiAgent: readMultiAgent(db, start, end),
  };
}

/**
 * The share of turns per agent in sessions where more than one agent took turns. A turn names its agent in
 * `meta_json.agent`; a turn without it (an older or imported session) belongs to the adapter of its session. `attributed` is
 * false while no turn names its agent.
 */
function readMultiAgent(db: AccDatabase, start: string, end: string): MultiAgentUsage {
  const rows = db.$sqlite
    .prepare(
      `SELECT e.session_id AS sid, COALESCE(json_extract(e.meta_json, '$.agent'), agent_sessions.target_id) AS agent,
         SUM(json_extract(e.meta_json, '$.agent') IS NOT NULL) AS named, COUNT(*) AS turns
       FROM agent_events e JOIN agent_sessions ON agent_sessions.id = e.session_id
       WHERE e.type = 'turn.start' AND e.ts >= ? AND e.ts < ? GROUP BY e.session_id, agent`
    )
    .all(start, end) as { sid: string; agent: string; named: number; turns: number }[];
  const perSession = new Map<string, { agent: string; turns: number }[]>();
  let attributed = false;
  for (const row of rows) {
    if (Number(row.named) > 0) attributed = true;
    perSession.set(row.sid, [...(perSession.get(row.sid) ?? []), { agent: row.agent, turns: Number(row.turns) }]);
  }
  const totals = new Map<string, number>();
  let sessions = 0;
  for (const parts of perSession.values()) {
    if (parts.length < 2) continue;
    sessions += 1;
    for (const part of parts) totals.set(part.agent, (totals.get(part.agent) ?? 0) + part.turns);
  }
  const all = [...totals.values()].reduce((a, b) => a + b, 0);
  const shares = [...totals]
    .map(([agent, turns]) => ({ agent, turns, share: all > 0 ? turns / all : 0 }))
    .sort((a, b) => b.turns - a.turns || a.agent.localeCompare(b.agent));
  return { attributed, sessions, shares };
}

/* ------------------------------------------------------------------------------------------------ CSV */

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

/** One table of the Insights page as CSV. "Not reported" tokens are an empty cell. */
export function usageCsv(insights: UsageInsights, kind: UsageCsvKind): string {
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
