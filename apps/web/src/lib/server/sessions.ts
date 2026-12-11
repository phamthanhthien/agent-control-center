import 'server-only';
import { measureSessionLiveRead } from './session-live-measurement';
import { measureSessionDetail } from './session-detail-measurement';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { hooksStatus, ingestNow, listWorkspaces, workflowStatus } from '@acc/cli';
import { observeAgents, specHeadlineAgent } from '@acc/core';
import {
  closeDatabase,
  contentExpired,
  countSessions,
  contentStateOf,
  getParentSession,
  getSession,
  listMcpCalls,
  listSessionEvents,
  listSessionEventsAfter,
  listSessionEventsBySeq,
  listSessionFiles,
  listSessions,
  listSpecSessionFacts,
  listSubagentSessions,
  openDatabase,
  readFlowAssignments,
  readSessionContent,
  sessionFacets,
  sessionMaxSeq,
  sessionsWatermark,
  type AccDatabase,
  type AgentEventRow,
  type SessionFilter,
} from '@acc/db';

import { onlyEnabled } from '@/lib/agents';
import type { Stage } from '@/lib/stages';
import { readEnabledAgents } from './enabled-agents';
import { refreshForRead } from './request-ingest';
import { measureSessionIngest } from './session-ingest-measurement';
import { measureSessionsPageRead } from './sessions-page-measurement';

/* Read helpers for the Agent sessions, Session detail and Workflow pages. Server only. */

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

export type HookRowStatus = 'ok' | 'bad' | 'off';

export interface HookHealthRow {
  tool: string;
  repo: string;
  /** Kiro only: IDE and kiro-cli are reported as separate rows. */
  surface: 'ide' | 'cli' | null;
  scope: 'workspace' | 'user' | null;
  lastSeenAt: string | null;
  p95Ms: number | null;
  status: HookRowStatus;
  /** Dictionary key suffix for the "what to do" cell, plus the optional raw text from `acc hooks status`. */
  todo: 'none' | 't1' | 't2' | 't3' | 't4' | 't5' | 't6';
  problem: string | null;
}

export type SessionsState = 'data' | 'nohooks' | 'noevents' | 'silent';

export interface SessionsData {
  nowMs: number;
  /** Changes whenever a session appears, changes status or gets a new event. The live poller compares against it. */
  stamp: string;
  state: SessionsState;
  sessions: SessionRow[];
  repos: string[];
  health: HookHealthRow[];
}

const home = () => process.env.ACC_HOME ?? path.join(homedir(), '.acc');
const dbFile = () => path.join(home(), 'acc.db');
const DAY = 86_400_000;

function localDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function daysAgo(iso: string, nowMs: number): number {
  return Math.max(0, Math.round((localDay(nowMs) - localDay(new Date(iso).getTime())) / DAY));
}

function safeIngest() {
  // Direct mode ingests here; server mode leaves ingest to the local server and only reads the pending spool status.
  refreshForRead(() => measureSessionIngest(() => ingestNow({ autoPrune: false })));
}

type DbSession = Awaited<ReturnType<typeof listSessions>>[number];

function tokenCounts(s: DbSession): TokenCounts {
  return { input: s.tokensInput, output: s.tokensOutput, cacheRead: s.tokensCacheRead, cacheWrite: s.tokensCacheWrite, reasoning: s.tokensReasoning };
}

/** The four counts that never overlap (reasoning is part of the output). Null when none is known. */
function tokenTotal(t: TokenCounts): number | null {
  const parts = [t.input, t.output, t.cacheRead, t.cacheWrite];
  return parts.every((value) => value === null) ? null : parts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

function sumCounts(rows: TokenCounts[]): TokenCounts {
  const add = (pick: (t: TokenCounts) => number | null): number | null => {
    const known = rows.map(pick).filter((value): value is number => value !== null);
    return known.length > 0 ? known.reduce((a, b) => a + b, 0) : null;
  };
  return {
    input: add((t) => t.input),
    output: add((t) => t.output),
    cacheRead: add((t) => t.cacheRead),
    cacheWrite: add((t) => t.cacheWrite),
    reasoning: add((t) => t.reasoning),
  };
}

function toRow(s: DbSession, nowMs: number): SessionRow {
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
  DbSession,
  'id' | 'status' | 'title' | 'model' | 'lastEventAt' | 'endedAt' | 'turns' | 'toolCalls' | 'fileEdits' | 'mcpCalls' | 'subagents' | 'toolFailures'
>;

/** Short digest of everything on a session row that the pages show and that moves while a session runs. */
export function liveStamp(rows: StampRow[]): string {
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
  return `${rows.length}-${createHash('sha1').update(text).digest('hex').slice(0, 12)}`;
}

const LIST_SINCE_DAYS = 180;
const LIST_LIMIT = 1000;

/**
 * Stamp for the live poller: of the sessions list (no id) or of one session. Ingests the spool first, like the pages do.
 * Null when the session does not exist.
 */
export async function readLiveStamp(id?: string): Promise<string | null> {
  safeIngest();
  return withDb(async (db) => {
    if (id) {
      const row = await getSession(db, id);
      return row ? liveStamp([row]) : null;
    }
    // One aggregate query over the table, not the rows: the list page is paginated and must not load them all to probe.
    return sessionsWatermark(db);
  }, null);
}

async function withDb<T>(fn: (db: AccDatabase) => Promise<T>, fallback: T): Promise<T> {
  if (!existsSync(dbFile())) return fallback;
  const db = openDatabase(dbFile());
  try {
    return await fn(db);
  } catch {
    return fallback;
  } finally {
    closeDatabase(db);
  }
}

/*
 * The live stream reads the database several times per tick (every 100 ms while a session page is open). Opening the file runs the
 * schema checks each time, which took 5 to 100 ms on a busy machine, so the stream keeps one read handle open and closes it after
 * a few idle seconds. Each statement starts its own read, so it sees every commit (WAL), and the handle is opened again when the
 * file was replaced (`acc db reset`).
 */
const LIVE_IDLE_MS = 5000;
let live: { db: AccDatabase; file: string; ino: number; timer: ReturnType<typeof setTimeout> | null } | null = null;

function liveHandle(): AccDatabase | null {
  const file = dbFile();
  if (!existsSync(file)) return null;
  const ino = statSync(file).ino;
  if (live && (live.file !== file || live.ino !== ino)) {
    closeDatabase(live.db);
    if (live.timer) clearTimeout(live.timer);
    live = null;
  }
  live ??= { db: openDatabase(file), file, ino, timer: null };
  if (live.timer) clearTimeout(live.timer);
  live.timer = setTimeout(() => {
    if (!live) return;
    closeDatabase(live.db);
    live = null;
  }, LIVE_IDLE_MS);
  live.timer.unref?.();
  return live.db;
}

async function withLiveDb<T>(fn: (db: AccDatabase) => Promise<T>, fallback: T): Promise<T> {
  try {
    const db = liveHandle();
    return db ? await fn(db) : fallback;
  } catch {
    return fallback;
  }
}

/** Hook health rows for the table, from `acc hooks status` (spec §10). */
async function readHealth(): Promise<HookHealthRow[]> {
  try {
    const status = await hooksStatus({ workspaces: await listWorkspaces() });
    // Hook health is about the tools that are switched on; a tool that is off is not listed.
    const enabled = readEnabledAgents();
    const hermes = status.hermes;
    const hermesRow: HookHealthRow[] =
      hermes && onlyEnabled([{ target: 'hermes' }], enabled, (row) => row.target).length > 0
        ? [
            {
              tool: 'hermes',
              // Hermes has one config for every repo, so its hooks are not listed per repo.
              repo: '—',
              surface: null,
              scope: hermes.installed ? 'user' : null,
              lastSeenAt: hermes.lastSeenAt,
              p95Ms: hermes.p95Ms,
              status: !hermes.installed ? 'off' : hermes.lastSeenAt ? 'ok' : 'bad',
              todo: !hermes.installed ? 't3' : hermes.lastSeenAt ? 'none' : 't6',
              // Never run against a real Hermes: said on the row, not only in the docs.
              problem: 'untested with real Hermes',
            },
          ]
        : [];
    const rows = onlyEnabled(status.rows, enabled, (row) => row.target).map((row) => {
      const health: HookRowStatus = !row.installed ? 'off' : row.lastSeenAt ? 'ok' : 'bad';
      const manual = row.target === 'claude-code' || row.target === 'codex';
      const todo: HookHealthRow['todo'] =
        health === 'off' ? (manual ? 't3' : 't5') : health === 'ok' ? (row.scope === 'user' ? 't4' : 'none') : row.target === 'codex' ? 't2' : 't1';
      return {
        tool: row.target,
        repo: row.workspace,
        surface: row.surface ?? null,
        scope: row.scope,
        lastSeenAt: row.lastSeenAt,
        p95Ms: row.p95Ms,
        status: health,
        todo,
        problem: row.problems[0] ?? null,
      };
    });
    return [...rows, ...hermesRow];
  } catch {
    return [];
  }
}

export async function readSessions(): Promise<SessionsData> {
  const nowMs = Date.now();
  safeIngest();
  const since = new Date(nowMs - LIST_SINCE_DAYS * DAY);
  const [rows, health] = await Promise.all([withDb((db) => listSessions(db, { since, limit: LIST_LIMIT, pinLive: true }), [] as DbSession[]), readHealth()]);
  const sessions = rows.map((row) => toRow(row, nowMs));
  const installed = health.some((row) => row.status !== 'off');
  let state: SessionsState = 'data';
  if (sessions.length === 0) {
    if (!installed) state = 'nohooks';
    else state = health.some((row) => row.status === 'bad' && (row.tool === 'codex' || row.problem)) ? 'silent' : 'noevents';
  }
  const repos = [...new Set([...health.map((row) => row.repo), ...sessions.map((row) => row.repo)])].sort();
  return { nowMs, stamp: liveStamp(rows), state, sessions, repos, health };
}

/* ------------------------------------------------------- paginated list */

/** Rows per page of the Sessions list. Same size as the Memory list. */
export const SESSIONS_PAGE_SIZE = 50;
/** Most rows read to count today's sessions for the KPI strip. They stay on the server; only the four numbers go to the page. */
const KPI_LIMIT = 5000;
export const SESSION_RANGES = [0, 7, 30, 180] as const;

/** Query string of `/sessions`. Every value is optional text; `sessionsParams` turns it into `SessionsFilters`. */
export interface SessionsParams {
  page?: string;
  range?: string;
  repo?: string;
  tool?: string;
  feature?: string;
  status?: string;
  norules?: string;
  locked?: string;
  /** `1` lists imported sub-agent runs too. */
  sub?: string;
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

export interface SessionsPageData {
  nowMs: number;
  /** Digest of the whole sessions table. The live poller compares against it. */
  stamp: string;
  state: SessionsState;
  /** Only the rows of the current page. */
  sessions: SessionRow[];
  /** Rows that match the filters, across all pages. */
  total: number;
  page: number;
  pageSize: number;
  filters: SessionsFilters;
  kpis: SessionsKpis;
  repos: string[];
  tools: string[];
  features: string[];
  health: HookHealthRow[];
}

const STATUS_VALUES = ['running', 'idle', 'ended', 'error'];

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
function rangeStart(nowMs: number, days: number): Date {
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

const NO_KPIS: SessionsKpis = { today: 0, running: 0, withRules: 0, locked: 0, failures: 0 };

/**
 * One page of the Sessions list. Filters run in the database across the whole range, so a page never hides a match.
 * Live (running or idle) sessions are listed first and stay in every range, as before.
 */
export async function readSessionsPage(params: SessionsParams = {}): Promise<SessionsPageData> {
  return measureSessionsPageRead((stage) => readSessionsPageMeasured(params, stage));
}

async function readSessionsPageMeasured(
  params: SessionsParams,
  stage: <T>(name: 'databaseMs' | 'healthMs', read: () => Promise<T>) => Promise<T>
): Promise<SessionsPageData> {
  const nowMs = Date.now();
  safeIngest();
  const filters = sessionsFilters(params);
  const requested = Math.max(1, Math.floor(Number(params.page)) || 1);
  const empty: SessionsPageData = {
    nowMs,
    stamp: '',
    state: 'noevents',
    sessions: [],
    total: 0,
    page: 1,
    pageSize: SESSIONS_PAGE_SIZE,
    filters,
    kpis: NO_KPIS,
    repos: [],
    tools: [],
    features: [],
    health: [],
  };
  const [found, health] = await Promise.all([
    stage('databaseMs', () =>
      withDb(async (db) => {
        const everything = { since: rangeStart(nowMs, LIST_SINCE_DAYS), pinLive: true } satisfies SessionFilter;
        const filter = sessionFilter(filters, nowMs);
        const [any, total, facets, todayRows] = await Promise.all([
          countSessions(db, everything),
          countSessions(db, filter),
          sessionFacets(db, everything),
          listSessions(db, { since: rangeStart(nowMs, 0), pinLive: true, limit: KPI_LIMIT }),
        ]);
        const page = Math.min(requested, Math.max(1, Math.ceil(total / SESSIONS_PAGE_SIZE)));
        const rows = await listSessions(db, { ...filter, limit: SESSIONS_PAGE_SIZE, offset: (page - 1) * SESSIONS_PAGE_SIZE });
        const today = todayRows.map((row) => toRow(row, nowMs)).filter((x) => x.status === 'running' || x.status === 'idle' || x.d === 0);
        const kpis: SessionsKpis = {
          today: today.length,
          running: today.filter((x) => x.status === 'running').length,
          withRules: today.filter((x) => x.rules === 'mcp' || x.rules === 'mcp_est').length,
          locked: today.filter((x) => x.locked > 0).length,
          failures: today.reduce((sum, x) => sum + x.fail, 0),
        };
        return { any, total, page, rows, facets, kpis, stamp: sessionsWatermark(db) };
      }, null)
    ),
    stage('healthMs', readHealth),
  ]);
  if (!found)
    return {
      ...empty,
      health,
      state: health.some((row) => row.status !== 'off') ? 'noevents' : 'nohooks',
      repos: [...new Set(health.map((row) => row.repo))].sort(),
    };
  const installed = health.some((row) => row.status !== 'off');
  let state: SessionsState = 'data';
  if (found.any === 0) {
    if (!installed) state = 'nohooks';
    else state = health.some((row) => row.status === 'bad' && (row.tool === 'codex' || row.problem)) ? 'silent' : 'noevents';
  }
  return {
    nowMs,
    stamp: found.stamp,
    state,
    sessions: found.rows.map((row) => toRow(row, nowMs)),
    total: found.total,
    page: found.page,
    pageSize: SESSIONS_PAGE_SIZE,
    filters,
    kpis: found.kpis,
    repos: [...new Set([...health.map((row) => row.repo), ...found.facets.repos])].sort(),
    tools: found.facets.tools,
    features: found.facets.features,
    health,
  };
}

/* ------------------------------------------------------------------ detail */

export type TimelineKind = 'tool' | 'mcp' | 'file' | 'shell' | 'sub' | 'compact';

export interface TimelineEvent {
  seq: number;
  kind: TimelineKind;
  at: string;
  name: string;
  detail: string;
  ok: boolean | null;
  running: boolean;
  ms: number | null;
  path: string | null;
  op: string | null;
  added: number | null;
  removed: number | null;
  locked: boolean;
  managed: boolean;
  calls: number | null;
  files: number | null;
  pct: number | null;
  /** Tool use id from the hook payload; null on tools that send none (Kiro). Ties a shell row to its tool call. */
  useId: string | null;
  /** Turn key from the hook payload, when the tool sends one. */
  turn: string | null;
  /** Session content of the call (already redacted when it was recorded). Null when content is off or not recorded. */
  content: EventContent | null;
}

/** PRIVACY: this text comes from `~/.acc/content/` and stays on this machine. It is never sent anywhere. */
export interface EventContent {
  input: string | null;
  output: string | null;
  command: string | null;
  files: ContentFile[];
}

export interface ContentFile {
  path: string;
  op: string;
  added: number;
  removed: number;
  diff: string | null;
  redacted: boolean;
}

export interface TimelineTurn {
  start: string;
  end: string | null;
  /** Turn key from the hook payload (or a counter); streamed rows find their turn with it. */
  key: string | null;
  events: TimelineEvent[];
  prompt: string | null;
  reply: string | null;
  thoughts: string[];
  /** Client only: the finished part of `reply` / `thoughts`, and the replies and thoughts the agent still writes, by event seq. */
  finalReply?: string | null;
  finalThoughts?: string[];
  live?: Record<number, { kind: 'reply' | 'thought'; text: string }>;
  /** The agent that ran the turn in a multi-agent session (`kiro`, `cursor`, `claude`...), and its model. Absent for other sessions. */
  agent?: string | null;
  model?: string | null;
}

/** `off`: the repo records metadata only. `expired`: the session is older than the 30 days content is kept. */
export interface ContentState {
  state: 'on' | 'off';
  expired: boolean;
  records: number;
}

export interface DebugEvent {
  seq: number;
  at: string;
  type: string;
  native: string;
  tool: string | null;
  /** `program` or `program sub` of a shell.exec event; null for other events. */
  program: string | null;
  path: string | null;
  ok: boolean | null;
  ms: number | null;
}

export interface SessionFile {
  path: string;
  edits: number;
  added: number | null;
  removed: number | null;
  managed: boolean;
  locked: boolean;
  lastAt: string;
}

export interface SessionDetailData {
  id: string;
  tool: string;
  surface: string;
  repo: string;
  machine: string;
  branch: string | null;
  feature: string | null;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  endReason: string | null;
  model: string | null;
  mode: string | null;
  rulesVersion: string | null;
  status: SessionStatus;
  inferred: boolean;
  imported: boolean;
  title: string | null;
  rules: RulesSource;
  ruleIds: string[];
  lockedFiles: { path: string; n: number }[];
  managedFiles: { path: string; n: number }[];
  counters: { turns: number; calls: number; fail: number; files: number; mcp: number; sub: number; ctx: number | null };
  /** Token usage of this session alone; every field null when the source holds none. */
  tokens: TokenCounts;
  /** This session plus its imported sub-agent runs. Null when nothing is known. */
  tokensWithSubagents: TokenCounts | null;
  /** Set when this session is itself an imported sub-agent run. */
  subagent: string | null;
  /** The session this run belongs to; null for a top-level one, or when the parent is not stored. */
  parent: { id: string; title: string | null } | null;
  /** Imported sub-agent runs of this session. */
  subagents: { id: string; label: string; title: string | null; status: SessionStatus; turns: number; startedAt: string; tokens: number | null }[];
  turns: TimelineTurn[];
  files: SessionFile[];
  events: DebugEvent[];
  /** Kiro IDE sends no tool events: the page shows a note instead of an empty timeline. */
  fileEventsOnly: boolean;
  content: ContentState;
  /** See `SessionsData.stamp`. */
  stamp: string;
  nowMs: number;
}

function parseMeta(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** `git commit` from a shell.exec meta; null when the hook stored no program. */
const shellName = (meta: Record<string, unknown>): string | null => [str(meta.program), str(meta.sub)].filter(Boolean).join(' ') || null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const KIND: Record<string, TimelineKind> = {
  'tool.call': 'tool',
  'tool.failed': 'tool',
  'mcp.call': 'mcp',
  'file.edit': 'file',
  'shell.exec': 'shell',
  'subagent.stop': 'sub',
  'context.compact': 'compact',
};

function artifactIds(json: unknown): string[] {
  if (typeof json === 'string') {
    try {
      return artifactIds(JSON.parse(json));
    } catch {
      return [];
    }
  }
  return Array.isArray(json) ? json.filter((x): x is string => typeof x === 'string') : [];
}

/** One timeline row from a tool, MCP, file, shell, subagent or compact event. The page and the live stream share it. */
export function timelineEvent(e: AgentEventRow, meta: Record<string, unknown>): TimelineEvent {
  const kind = KIND[e.type] as TimelineKind;
  const sub = meta.subagent && typeof meta.subagent === 'object' ? (meta.subagent as Record<string, unknown>) : {};
  const name =
    kind === 'shell'
      ? (shellName(meta) ?? e.tool ?? 'shell')
      : kind === 'mcp'
        ? [str(meta.server), e.tool].filter(Boolean).join('.')
        : kind === 'sub'
          ? (str(sub.type) ?? 'subagent')
          : (e.tool ?? e.type);
  return {
    seq: e.seq,
    kind,
    at: e.ts,
    name,
    detail: kind === 'mcp' ? (e.tool ?? '') : '',
    ok: e.type === 'tool.failed' ? false : e.ok,
    // A tool call that an ACP session started and has not finished yet; the end updates the same row.
    running: e.type === 'tool.call' && e.ok === null && meta.running === true,
    ms: e.durationMs,
    path: e.path,
    op: str(meta.op),
    added: num(meta.added),
    removed: num(meta.removed),
    locked: false,
    managed: false,
    calls: num(sub.toolCalls),
    files: num(sub.files),
    pct: num(meta.pct),
    useId: str(meta.useId),
    turn: str(meta.turn),
    content: null,
  };
}

/** Applies one stored content record (not a prompt or reply) to the call row it belongs to. */
function applyCallContent(
  tl: TimelineEvent,
  record: {
    input?: string | null;
    output?: string | null;
    command?: string | null;
    files?: { path: string; op: string; added: number; removed: number; diff?: string | null; redacted?: boolean }[];
  }
) {
  const files: ContentFile[] = (record.files ?? []).map((f) => ({
    path: f.path,
    op: f.op,
    added: f.added,
    removed: f.removed,
    diff: f.diff ?? null,
    redacted: f.redacted === true,
  }));
  const prev = tl.content;
  tl.content = {
    input: record.input ?? prev?.input ?? null,
    output: record.output ?? prev?.output ?? null,
    command: record.command ?? prev?.command ?? null,
    files: [...(prev?.files ?? []), ...files],
  };
}

/** The tool call and its file edits share one hook payload: show each diff on its own file row. */
function spreadFileDiffs(events: TimelineEvent[]) {
  for (const tl of events) {
    if (tl.kind === 'file' || !tl.content?.files.length) continue;
    const rest: ContentFile[] = [];
    for (const f of tl.content.files) {
      const row = events.find((x) => x.kind === 'file' && !x.content && x.path && (f.path === x.path || f.path.endsWith(`/${x.path}`)));
      if (row) row.content = { input: null, output: null, command: null, files: [f] };
      else rest.push(f);
    }
    tl.content.files = rest;
  }
}

export async function readSessionDetail(id: string): Promise<SessionDetailData | null> {
  return measureSessionDetail(() => readSessionDetailMeasured(id));
}

async function readSessionDetailMeasured(id: string): Promise<SessionDetailData | null> {
  const nowMs = Date.now();
  safeIngest();
  return withDb(async (db) => {
    const s = await getSession(db, id);
    if (!s) return null;
    const [events, files, calls] = await Promise.all([listSessionEvents(db, s.id), listSessionFiles(db, s.id), listMcpCalls(db, { sessionId: s.id })]);
    const [children, parentRow] = await Promise.all([listSubagentSessions(db, s), getParentSession(db, s)]);

    const ruleIds = new Set<string>();
    for (const call of calls) if (call.tool === 'get_rules') for (const rid of artifactIds(call.artifactIdsJson)) ruleIds.add(rid);
    for (const e of events) if (e.type === 'rules.fetched') for (const rid of artifactIds(parseMeta(e.metaJson).artifactIds)) ruleIds.add(rid);

    const turns: TimelineTurn[] = [];
    const byKey = new Map<string, TimelineTurn>();
    let anon = 0;
    const lastKey = { v: '' };
    const debug: DebugEvent[] = events.map((e) => ({
      seq: e.seq,
      at: e.ts,
      type: e.type,
      native: e.native,
      tool: e.tool,
      program: e.type === 'shell.exec' ? shellName(parseMeta(e.metaJson)) : null,
      path: e.path,
      ok: e.ok,
      ms: e.durationMs,
    }));
    const stored = readSessionContent(db, home(), s.id);
    const tlById = new Map<string, TimelineEvent>();
    const turnById = new Map<string, TimelineTurn>();
    const blank = (at: string): TimelineTurn => ({ start: at, end: null, key: null, events: [], prompt: null, reply: null, thoughts: [] });
    for (const e of events) {
      const meta = parseMeta(e.metaJson);
      if (e.type === 'turn.start') {
        // A prompt always opens a turn, even when the previous one never got a stop event.
        let key = str(meta.turn);
        if (!key) {
          anon += 1;
          key = `t${anon}`;
        }
        lastKey.v = key;
        let turn = byKey.get(key);
        if (!turn) {
          turn = blank(e.ts);
          byKey.set(key, turn);
          turn.key = key;
          turns.push(turn);
        }
        turnById.set(e.id, turn);
        const who = e.agentId ?? str(meta.agent);
        if (who) turn.agent = who;
        const model = str(meta.model);
        if (model) turn.model = model;
      } else if (e.type === 'agent.reply' || e.type === 'agent.thought') {
        const turn = (str(meta.turn) ? byKey.get(str(meta.turn)!) : undefined) ?? turns[turns.length - 1];
        if (turn) turnById.set(e.id, turn);
        // A reply the agent still writes: its text so far, kept apart by seq so the live stream can replace it.
        if (turn && meta.streaming === true)
          turn.live = { ...turn.live, [e.seq]: { kind: e.type === 'agent.reply' ? 'reply' : 'thought', text: str(meta.partial) ?? '' } };
      } else if (KIND[e.type]) {
        const key = str(meta.turn) ?? (lastKey.v || `t${anon}`);
        lastKey.v = key;
        let turn = byKey.get(key);
        if (!turn) {
          turn = blank(e.ts);
          byKey.set(key, turn);
          turn.key = key;
          turns.push(turn);
        }
        turn.events.push(timelineEvent(e, meta));
        tlById.set(e.id, turn.events[turn.events.length - 1]!);
        turnById.set(e.id, turn);
        turn.end = e.ts;
      } else if (e.type === 'turn.stop' || e.type === 'turn.error') {
        const key = str(meta.turn);
        if (!key) {
          anon += 1;
          lastKey.v = '';
        }
        const turn = (key ? byKey.get(key) : turns[turns.length - 1]) ?? null;
        if (turn) {
          turn.end = e.ts;
          turnById.set(e.id, turn);
        }
      }
    }

    // Session content: prompts and replies go to the turn, tool input/output and diffs to the call that made them.
    for (const record of stored) {
      const turn = record.eid ? turnById.get(record.eid) : undefined;
      if (!turn) continue;
      if (record.kind === 'prompt' && record.text) turn.prompt = turn.prompt ? `${turn.prompt}\n\n${record.text}` : record.text;
      else if (record.kind === 'reply' && record.text) turn.reply = turn.reply ? `${turn.reply}\n\n${record.text}` : record.text;
      else if (record.kind === 'thought' && record.text) turn.thoughts.push(record.text);
      else {
        const tl = record.eid ? tlById.get(record.eid) : undefined;
        if (!tl) continue;
        applyCallContent(tl, record);
      }
    }
    for (const turn of turns) spreadFileDiffs(turn.events);
    for (const turn of turns) if (turn.live) showLive(turn);

    // Locked and managed flags come from the derived policy events and the per-file table.
    const lockedSet = new Set(files.filter((f) => f.locked).map((f) => f.path));
    const managedSet = new Set(files.filter((f) => f.managed).map((f) => f.path));
    for (const turn of turns)
      for (const ev of turn.events)
        if (ev.kind === 'file' && ev.path) Object.assign(ev, { locked: lockedSet.has(ev.path), managed: managedSet.has(ev.path) && !lockedSet.has(ev.path) });
    // A turn still open at the end of a running session has no end time.
    const lastTurn = turns[turns.length - 1];
    const status = (['running', 'idle', 'ended', 'error'].includes(s.status) ? s.status : 'ended') as SessionStatus;
    if (status === 'ended' || status === 'error') for (const turn of turns) for (const ev of turn.events) ev.running = false;
    if (status === 'running' && lastTurn) {
      lastTurn.end = null;
      const lastEv = lastTurn.events[lastTurn.events.length - 1];
      if (lastEv && lastEv.kind === 'tool' && lastEv.ok === null) lastEv.running = true;
    }

    const fileRows: SessionFile[] = files
      .map((f) => ({ path: f.path, edits: f.edits, added: f.added, removed: f.removed, managed: f.managed, locked: f.locked, lastAt: f.lastAt }))
      .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
    const end = new Date(s.endedAt ?? s.lastEventAt).getTime();
    return {
      id: s.id,
      tool: s.targetId,
      surface: s.surface,
      repo: s.workspaceId,
      machine: s.machineId,
      branch: s.gitBranch,
      feature: s.specFeature,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      durationMs: Math.max(0, end - new Date(s.startedAt).getTime()),
      endReason: s.endReason,
      model: s.model,
      mode: s.mode,
      rulesVersion: s.rulesVersion,
      status,
      inferred: s.inferred,
      imported: s.source === 'import',
      title: s.title,
      rules: (['mcp', 'mcp_est', 'files', 'none'].includes(s.rulesSource) ? s.rulesSource : 'none') as RulesSource,
      ruleIds: [...ruleIds],
      lockedFiles: files.filter((f) => f.locked).map((f) => ({ path: f.path, n: f.edits })),
      managedFiles: files.filter((f) => f.managed && !f.locked).map((f) => ({ path: f.path, n: f.edits })),
      counters: { turns: s.turns, calls: s.toolCalls, fail: s.toolFailures, files: s.fileEdits, mcp: s.mcpCalls, sub: s.subagents, ctx: s.contextPeakPct },
      tokens: tokenCounts(s),
      tokensWithSubagents: children.length > 0 ? sumCounts([tokenCounts(s), ...children.map(tokenCounts)]) : null,
      subagent: s.subagentLabel,
      parent: parentRow ? { id: parentRow.id, title: parentRow.title } : null,
      subagents: children.map((c) => ({
        id: c.id,
        label: c.subagentLabel ?? 'sub-agent',
        title: c.title,
        status: (['running', 'idle', 'ended', 'error'].includes(c.status) ? c.status : 'ended') as SessionStatus,
        turns: c.turns,
        startedAt: c.startedAt,
        tokens: tokenTotal(tokenCounts(c)),
      })),
      turns,
      files: fileRows,
      events: debug,
      content: { state: contentStateOf(db, s.workspaceId), expired: contentExpired(s.lastEventAt, nowMs), records: stored.length },
      fileEventsOnly: s.targetId === 'kiro' && s.surface === 'ide' && s.toolCalls === 0 && s.fileEdits > 0,
      stamp: liveStamp([s]),
      nowMs,
    };
  }, null);
}

/* ---------------------------------------------------------------- workflow */

export interface WorkflowSession {
  id: string;
  tool: string;
  startedAt: string;
  d: number;
  status: SessionStatus;
}

export interface WorkflowFeature {
  id: string;
  name: string;
  stage: Stage;
  tasksDone: number;
  tasksTotal: number;
  updatedAt: string;
  d: number;
  artifacts: string[];
  /** The Spec Kit flow went past clarify without a Clarifications section. */
  skipClarify: boolean;
  live: boolean;
  sessions: WorkflowSession[];
  /** Tools of the sessions that worked on this spec: linked by `spec_feature` or by files edited under `specs/<feature>/`. */
  agents: string[];
  /** The agent assigned to the whole flow, else the tool of the latest linked session. */
  agent: { id: string; source: 'assigned' | 'session' } | null;
}

export interface WorkflowPageData {
  nowMs: number;
  repos: string[];
  repo: string | null;
  features: WorkflowFeature[];
}

const CLARIFICATIONS = /^#{2,3}\s+Clarifications?\b/im;

/** Features of one repo (default: the repo with the most recent session, else the first registered one). */
export async function readWorkflowPage(wsParam?: string): Promise<WorkflowPageData> {
  const nowMs = Date.now();
  safeIngest();
  const refs = await listWorkspaces().catch(() => []);
  const recent = await withDb(async (db) => {
    const rows = await listSessions(db, { limit: 1000 });
    return rows;
  }, [] as DbSession[]);
  const lastSeen = new Map<string, string>();
  for (const row of recent) if (!lastSeen.has(row.workspaceId)) lastSeen.set(row.workspaceId, row.startedAt);
  const repos = refs.map((r) => r.id).sort();
  const byRecent = [...repos].sort((a, b) => (lastSeen.get(b) ?? '').localeCompare(lastSeen.get(a) ?? '') || a.localeCompare(b));
  const repo = (wsParam && repos.includes(wsParam) ? wsParam : byRecent[0]) ?? null;
  if (!repo) return { nowMs, repos, repo: null, features: [] };
  const ref = refs.find((r) => r.id === repo);
  const rows = ref ? await workflowStatus(ref.id).catch(() => []) : [];
  const found = rows.find((r) => r.workspaceId === repo)?.features ?? [];
  const sessions = recent.filter((s) => s.workspaceId === repo);
  const facts = await withDb(async (db) => listSpecSessionFacts(db, repo), [] as ReturnType<typeof listSpecSessionFacts>);
  const assignments = await withDb(
    async (db) => Object.fromEntries(found.map((f) => [f.featureId, readFlowAssignments(db, repo, f.featureId)])),
    {} as Record<string, Record<string, string>>
  );
  const features: WorkflowFeature[] = found.map((f) => {
    const observed = observeAgents({ featureId: f.featureId, stage: undefined, hasClarifications: false, hasConvergence: false, sessions: facts });
    const headline = specHeadlineAgent(assignments[f.featureId] ?? {}, facts, observed.sessionIds);
    const related = sessions.filter((s) => s.specFeature === f.featureId);
    let skipClarify = false;
    if (ref && ['plan', 'tasks', 'implement', 'converge', 'done'].includes(f.stage)) {
      try {
        skipClarify = !CLARIFICATIONS.test(readFileSync(path.join(ref.path, 'specs', f.featureId, 'spec.md'), 'utf8'));
      } catch {
        skipClarify = false;
      }
    }
    return {
      id: f.featureId,
      name: f.name,
      stage: f.stage,
      tasksDone: f.tasksDone,
      tasksTotal: f.tasksTotal,
      updatedAt: f.updatedAt,
      d: daysAgo(f.updatedAt, nowMs),
      artifacts: f.artifacts,
      skipClarify,
      live: related.some((s) => s.status === 'running'),
      sessions: related.map((s) => ({ id: s.id, tool: s.targetId, startedAt: s.startedAt, d: daysAgo(s.startedAt, nowMs), status: toRow(s, nowMs).status })),
      agents: observed.flow,
      agent: headline ? { id: headline.agent, source: headline.source } : null,
    };
  });
  features.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { nowMs, repos, repo, features };
}

/** Recent sessions for the ⌘K palette (shell.js PAL `k_session`). */
export async function recentSessionEntries(limit = 5): Promise<{ id: string; tool: string }[]> {
  return withDb(async (db) => (await listSessions(db, { limit })).map((s) => ({ id: s.id, tool: s.targetId })), [] as { id: string; tool: string }[]);
}

/* ------------------------------------------------------------- live stream */

/** A turn or reply event of the live stream. The client store folds it into its turns the same way the page does. */
export interface StreamTurn {
  type: 'turn.start' | 'turn.stop' | 'turn.error' | 'agent.reply' | 'agent.thought';
  at: string;
  /** Turn key from the hook payload, when there is one. */
  key: string | null;
  /** Prompt, reply or thought text from the stored content (already redacted). Null when content is off. */
  text: string | null;
  /** The agent and model of a `turn.start`, for a session with several agents. */
  agent?: string | null;
  model?: string | null;
  /** A reply or thought the agent still writes: `text` is what it has so far, and the same seq is sent again as it grows. */
  running?: boolean;
}

/** Puts the text a turn still streams after its finished text, and keeps the finished part apart for the client. */
function showLive(turn: TimelineTurn): void {
  turn.finalReply = turn.reply;
  turn.finalThoughts = [...turn.thoughts];
  const parts = Object.entries(turn.live ?? {})
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, v]) => v);
  const replies = parts.filter((v) => v.kind === 'reply' && v.text).map((v) => v.text);
  turn.reply = [turn.reply, ...replies].filter(Boolean).join('\n\n') || null;
  turn.thoughts = [...turn.thoughts, ...parts.filter((v) => v.kind === 'thought' && v.text).map((v) => v.text)];
}

/** One new event for the live stream: a timeline row, or a turn event in `turn`. */
export interface StreamRow {
  seq: number;
  row: TimelineEvent | null;
  turn?: StreamTurn;
}

/** Marks a row that was already sent and changed in place (a running tool call that ended). It replaces the row with that seq. */
export type StreamUpdate = StreamRow;

/** Live header numbers of a session, sent with every session message. */
export interface SessionLive {
  status: SessionStatus;
  endedAt: string | null;
  lastEventAt: string;
  maxSeq: number;
  counters: SessionDetailData['counters'];
}

const STRUCTURAL = new Set(['turn.start', 'turn.stop', 'turn.error', 'agent.reply', 'agent.thought']);

/** Ingests the spool. The stream hub calls it once per tick for all clients. */
export function ingestForLive() {
  safeIngest();
}

/** Cheap digest of the whole sessions table for the list stream. Null when there is no database yet. */
export async function readListWatermark(): Promise<string | null> {
  return measureSessionLiveRead('list.watermark', () => withDb(async (db) => sessionsWatermark(db), null));
}

/** Row stamp and highest event seq of one session, from a primary-key lookup and an index lookup. Null when it does not exist. */
export async function readSessionMark(id: string): Promise<({ stamp: string } & SessionLive) | null> {
  return measureSessionLiveRead('session.mark', () =>
    withLiveDb(async (db) => {
      const row = await getSession(db, id);
      if (!row) return null;
      const status = (['running', 'idle', 'ended', 'error'].includes(row.status) ? row.status : 'ended') as SessionStatus;
      return {
        stamp: liveStamp([row]),
        status,
        endedAt: row.endedAt,
        lastEventAt: row.lastEventAt,
        maxSeq: sessionMaxSeq(db, id),
        counters: {
          turns: row.turns,
          calls: row.toolCalls,
          fail: row.toolFailures,
          files: row.fileEdits,
          mcp: row.mcpCalls,
          sub: row.subagents,
          ctx: row.contextPeakPct,
        },
      };
    }, null)
  );
}

/**
 * Events of one session after `after`, shaped like the timeline rows. Reads only the new events and only their stored
 * content; the content is already redacted when it was recorded, the same as on the page.
 */
export async function readStreamRows(id: string, after: number, limit = 500): Promise<{ rows: StreamRow[]; last: number }> {
  return measureSessionLiveRead('session.rows', () =>
    withLiveDb(
      async (db) => {
        const events = await listSessionEventsAfter(db, id, after, limit);
        if (events.length === 0) return { rows: [], last: after };
        return { rows: await buildStreamRows(db, id, events), last: events[events.length - 1]!.seq };
      },
      { rows: [], last: after }
    )
  );
}

/** The current state of these events, for rows the client already has and that may have changed in place (a running tool call). */
export async function readStreamRowsBySeq(id: string, seqs: number[]): Promise<StreamRow[]> {
  return measureSessionLiveRead('session.rows-by-seq', () =>
    withLiveDb(async (db) => buildStreamRows(db, id, await listSessionEventsBySeq(db, id, seqs)), [] as StreamRow[])
  );
}

async function buildStreamRows(db: AccDatabase, id: string, events: Awaited<ReturnType<typeof listSessionEventsAfter>>): Promise<StreamRow[]> {
  {
    {
      const rows: StreamRow[] = [];
      const tl: TimelineEvent[] = [];
      const byId = new Map<string, TimelineEvent>();
      const structural = new Map<string, StreamTurn>();
      for (const e of events) {
        if (STRUCTURAL.has(e.type)) {
          const meta = parseMeta(e.metaJson);
          const turn: StreamTurn = { type: e.type as StreamTurn['type'], at: e.ts, key: str(meta.turn), text: null };
          if (e.type === 'turn.start') {
            turn.agent = e.agentId ?? str(meta.agent);
            turn.model = str(meta.model);
          }
          if ((e.type === 'agent.reply' || e.type === 'agent.thought') && meta.streaming === true) {
            turn.running = true;
            turn.text = str(meta.partial);
          }
          rows.push({ seq: e.seq, row: null, turn });
          structural.set(e.id, turn);
        } else if (KIND[e.type]) {
          const row = timelineEvent(e, parseMeta(e.metaJson));
          rows.push({ seq: e.seq, row });
          tl.push(row);
          byId.set(e.id, row);
        }
      }
      if (structural.size > 0) {
        for (const record of readSessionContent(db, home(), id, { eventIds: new Set(structural.keys()) })) {
          const turn = record.eid ? structural.get(record.eid) : undefined;
          if (turn && !turn.running && record.text && (record.kind === 'prompt' || record.kind === 'reply' || record.kind === 'thought'))
            turn.text = turn.text ? `${turn.text}\n\n${record.text}` : record.text;
        }
      }
      if (tl.length > 0) {
        const ids = new Set(byId.keys());
        for (const record of readSessionContent(db, home(), id, { eventIds: ids })) {
          const row = record.eid ? byId.get(record.eid) : undefined;
          if (row && record.kind !== 'prompt' && record.kind !== 'reply' && record.kind !== 'thought') applyCallContent(row, record);
        }
        spreadFileDiffs(tl);
        const files = await listSessionFiles(db, id);
        const locked = new Set(files.filter((f) => f.locked).map((f) => f.path));
        const managed = new Set(files.filter((f) => f.managed).map((f) => f.path));
        for (const row of tl)
          if (row.kind === 'file' && row.path) Object.assign(row, { locked: locked.has(row.path), managed: managed.has(row.path) && !locked.has(row.path) });
      }
      return rows;
    }
  }
}
