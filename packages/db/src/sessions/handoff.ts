import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { HANDOFF_MAX_BYTES, INJECT_MAX_AGE_MS, branchSlug, cutBytes, redactText } from '@acc/hooks-runtime';
import { configInjectDefault } from '@acc/core';
import type { AccDatabase } from '../client.js';
import { contentIndex, contentStateOf, readSessionContent } from './content.js';
import { ulid } from '../ids.js';

/*
 * Session handoff. A thread is one repo plus one branch. ACC keeps a short brief per thread so a new
 * session, on another account or in another tool, can pick up where the last one stopped.
 * PRIVACY: handoffs stay on this machine (`~/.acc/handoff/` and acc.db). Everything written passes through redactText.
 */

export const HANDOFF_DIR = 'handoff';
/** A session that started a turn and then went quiet for this long was cut off (out of credit, closed app). */
export const INTERRUPT_AFTER_MS = 10 * 60_000;
/** Threads with no event for this long are dropped, like session content. */
export const HANDOFF_RETENTION_DAYS = 30;
const DEFAULT_BRANCHES = new Set(['main', 'master', 'develop']);
// Each git call is a local read, and gitFacts never runs on a hook's hot path (ingest, the periodic check and the CLI).
// Under a loaded machine (load 20+, swap nearly full) a single `git symbolic-ref` took up to 1.9 s and 2 s killed it,
// so the branch read as unknown. The timeout only guards against a git that hangs.
const GIT_TIMEOUT_MS = 10_000;
const PROMPT_CUT = 500;
const MAX_FILES = 30;

export type HandoffStatus = 'running' | 'turn_done' | 'interrupted' | 'ended';

export interface HandoffNarrative {
  goal?: string;
  done?: string;
  decisions?: string;
  next?: string;
  notes?: string;
}

export interface HandoffAuto {
  status: HandoffStatus;
  /** Set while an interrupted turn has not been followed by a finished turn. */
  interrupted: { at: string; tool: string; prompt?: string } | null;
  firstPrompt?: string;
  lastPrompt?: string;
  /** `by` and `session` name the session that edited the file last. Absent for files that only git knows about. */
  files: { path: string; added: number; removed: number; edits: number; by?: string; session?: string }[];
  /** Every tool and surface that worked on the thread, most recent first (`Kiro CLI`, `Kiro IDE`). Absent on rows from before 27/11. */
  tools?: string[];
  failedCommands: { command: string; count: number; at: string }[];
  spec: { feature: string; stage: string; tasksDone: number; tasksTotal: number; openTasks: string[] } | null;
  git: {
    branch: string;
    lastCommit: string | null;
    /** ISO time of the last commit. Edits and failures older than this are already in history. */
    lastCommitAt?: string | null;
    uncommitted: string[];
    /** For uncommitted lines whose file an agent session edited: who left it unfinished. Keyed by the line. */
    uncommittedBy?: Record<string, { by: string; session: string }>;
    diffStat: string | null;
  } | null;
  sessions: number;
  turns: number;
  lastEventAt: string;
}

export interface HandoffRow {
  id: string;
  workspaceId: string;
  branch: string;
  spec: string;
  status: HandoffStatus;
  auto: HandoffAuto;
  narrative: HandoffNarrative | null;
  narrativeAt: string | null;
  updatedAt: string;
  lastSessionId: string | null;
  lastTool: string | null;
  lastSurface: string | null;
}

/** Facts about the repo's git state. Injected in tests so they do not need a real repository. */
export interface GitFacts {
  branch: string | null;
  lastCommit: string | null;
  /** ISO time of the last commit of the branch. Optional so probes in tests can leave it out. */
  lastCommitAt?: string | null;
  uncommitted: string[];
  diffStat: string | null;
  files: { path: string; added: number; removed: number }[];
}

export type GitProbe = (repo: string, branch: string) => GitFacts | null;

/* ------------------------------------------------------------------ settings */

export type SummarizeTool = 'kiro' | 'cursor' | 'off';
export const SUMMARIZE_TOOLS: readonly SummarizeTool[] = ['kiro', 'cursor', 'off'];
export const DEFAULT_SUMMARIZE_TOOL: SummarizeTool = 'kiro';

export interface HandoffSettings {
  enabled: boolean;
  inject: boolean;
  /** Which CLI writes the narrative for `acc handoff write --summarize`. Kiro unless set. */
  summarizeTool: SummarizeTool;
}

interface SettingRow {
  workspace_id: string;
  enabled: string | null;
  inject: string | null;
  summarize_tool: string | null;
}

function settingRows(db: AccDatabase): Map<string, SettingRow> {
  const rows = db.$sqlite.prepare('SELECT workspace_id, enabled, inject, summarize_tool FROM handoff_settings').all() as unknown as SettingRow[];
  return new Map(rows.map((row) => [row.workspace_id, row]));
}

function resolveSettings(rows: Map<string, SettingRow>, workspaceId: string): HandoffSettings {
  const own = rows.get(workspaceId);
  const global = rows.get('*');
  const enabled = (own?.enabled ?? global?.enabled ?? 'on') === 'on';
  const injectDefault = configInjectDefault() ? 'on' : 'off';
  const inject = (own?.inject ?? global?.inject ?? injectDefault) === 'on';
  const summarizeTool = (own?.summarize_tool ?? global?.summarize_tool ?? DEFAULT_SUMMARIZE_TOOL) as SummarizeTool;
  return { enabled, inject: enabled && inject, summarizeTool };
}

/** Effective switches of one workspace: its own row, then the global row, then the built-in default. */
export function handoffSettings(db: AccDatabase, workspaceId: string): HandoffSettings {
  return resolveSettings(settingRows(db), workspaceId);
}

/** `workspaceId` `'*'` sets the global switch. `inherit` removes the override. */
export function setHandoffSetting(db: AccDatabase, workspaceId: string, key: 'enabled' | 'inject', value: 'on' | 'off' | 'inherit', now = Date.now()): void {
  const column = key === 'enabled' ? 'enabled' : 'inject';
  const stored = value === 'inherit' ? null : value;
  db.$sqlite
    .prepare(
      `INSERT INTO handoff_settings (workspace_id, ${column}, updated_at) VALUES (?, ?, ?) ON CONFLICT (workspace_id) DO UPDATE SET ${column} = excluded.${column}, updated_at = excluded.updated_at`
    )
    .run(workspaceId, stored, new Date(now).toISOString());
}

/** `workspaceId` `'*'` sets the global tool. `inherit` removes the override. */
export function setHandoffSummarizeTool(db: AccDatabase, workspaceId: string, value: SummarizeTool | 'inherit', now = Date.now()): void {
  db.$sqlite
    .prepare(
      'INSERT INTO handoff_settings (workspace_id, summarize_tool, updated_at) VALUES (?, ?, ?) ON CONFLICT (workspace_id) DO UPDATE SET summarize_tool = excluded.summarize_tool, updated_at = excluded.updated_at'
    )
    .run(workspaceId, value === 'inherit' ? null : value, new Date(now).toISOString());
}

export function listHandoffSettings(db: AccDatabase): {
  workspaceId: string;
  enabled: boolean;
  inject: boolean;
  summarizeTool: SummarizeTool;
  global: { enabled: boolean | null; inject: boolean | null; summarizeTool: SummarizeTool | null };
}[] {
  const rows = settingRows(db);
  const global = rows.get('*');
  const ids = (db.$sqlite.prepare('SELECT id FROM workspaces ORDER BY id').all() as { id: string }[]).map((row) => row.id);
  return ids.map((workspaceId) => ({
    workspaceId,
    ...resolveSettings(rows, workspaceId),
    global: {
      enabled: global?.enabled ? global.enabled === 'on' : null,
      inject: global?.inject ? global.inject === 'on' : null,
      summarizeTool: (global?.summarize_tool as SummarizeTool | null | undefined) ?? null,
    },
  }));
}

/* ------------------------------------------------------------------ git */

function git(repo: string, args: string[]): string | null {
  try {
    return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/** Branch checked out in `repo`, or null (no repository, a detached HEAD, or git failed). One git call. */
export function gitBranch(repo: string): string | null {
  if (!existsSync(path.join(repo, '.git'))) return null;
  // `symbolic-ref` also works in a repository with no commit yet.
  return git(repo, ['symbolic-ref', '--short', 'HEAD']);
}

/** Real git probe: branch, last commit, uncommitted files and a diff against the merge-base with main/master/develop. Each call has a 10 s timeout. */
export const gitFacts: GitProbe = (repo, wanted) => {
  const current = gitBranch(repo);
  if (current === null) return null;
  const facts: GitFacts = { branch: current, lastCommit: null, uncommitted: [], diffStat: null, files: [] };
  const tip = current === wanted ? 'HEAD' : wanted;
  facts.lastCommit = git(repo, ['log', '-1', '--format=%h %s', tip]) || null;
  facts.lastCommitAt = git(repo, ['log', '-1', '--format=%cI', tip]) || null;
  // Working tree facts only describe the branch that is checked out now.
  if (current !== wanted) return facts;
  const porcelain = git(repo, ['status', '--porcelain']);
  if (porcelain)
    facts.uncommitted = porcelain
      .split('\n')
      .slice(0, MAX_FILES)
      .map((line) => line.trim());
  for (const base of ['main', 'master', 'develop']) {
    if (base === current || git(repo, ['rev-parse', '--verify', '--quiet', base]) === null) continue;
    const mergeBase = git(repo, ['merge-base', 'HEAD', base]);
    if (!mergeBase) continue;
    const numstat = git(repo, ['diff', '--numstat', mergeBase]);
    if (numstat) {
      for (const line of numstat.split('\n').slice(0, MAX_FILES)) {
        const [added = '0', removed = '0', ...rest] = line.split('\t');
        facts.files.push({ path: rest.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0 });
      }
    }
    facts.diffStat = git(repo, ['diff', '--shortstat', mergeBase]) || null;
    break;
  }
  return facts;
};

/* ------------------------------------------------------------------ computing */

export interface ComputeOptions {
  accHome: string;
  now?: number;
  git?: GitProbe;
  /** Limit to one workspace. */
  workspaceId?: string;
  /** Limit to one thread. */
  branch?: string;
  spec?: string;
  /** Recompute even when nothing changed since the last run. */
  force?: boolean;
  /** Path of acc.js: how the hook starts `acc handoff tick`. Kept in handoff.json for the hot path. */
  tick?: string;
}

export interface ComputeResult {
  updated: number;
  removed: number;
}

interface SessionInfo {
  id: string;
  target: string;
  surface: string;
  branch: string | null;
  startedAt: string;
  lastEventAt: string;
  endedAt: string | null;
  status: string;
  specFeature: string | null;
  turns: number;
}

interface Marker {
  type: string;
  ts: string;
}

function threadSpec(branch: string, sessions: SessionInfo[]): string {
  if (!DEFAULT_BRANCHES.has(branch)) return '';
  return [...sessions].reverse().find((session) => session.specFeature)?.specFeature ?? '';
}

function cut(text: string | undefined, max: number): string | undefined {
  if (!text) return undefined;
  const clean = redactText(text).replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/** Last turn marker of a session, newest first. Only turn start/stop/error count; tool events do not. */
function lastMarker(db: AccDatabase, sessionId: string): Marker | null {
  const row = db.$sqlite
    .prepare("SELECT type, ts FROM agent_events WHERE session_id = ? AND type IN ('turn.start', 'turn.stop', 'turn.error') ORDER BY seq DESC LIMIT 1")
    .get(sessionId) as Marker | undefined;
  return row ?? null;
}

type SessionState = 'interrupted' | 'running' | 'turn_done' | 'ended';

function sessionState(session: SessionInfo, marker: Marker | null, now: number): SessionState {
  if (!marker) return session.status === 'error' ? 'interrupted' : session.status === 'running' ? 'running' : 'ended';
  if (marker.type === 'turn.error') return 'interrupted';
  if (marker.type === 'turn.start') {
    const quiet = now - Date.parse(session.lastEventAt);
    return quiet > INTERRUPT_AFTER_MS ? 'interrupted' : 'running';
  }
  return session.endedAt || session.status === 'ended' ? 'ended' : 'turn_done';
}

function promptsOf(db: AccDatabase, accHome: string, sessionId: string): string[] {
  const ids = new Set(
    contentIndex(db, sessionId)
      .filter((row) => row.kind === 'prompt' && row.eventId !== null)
      .map((row) => row.eventId as string)
  );
  if (ids.size === 0) return [];
  return readSessionContent(db, accHome, sessionId, { eventIds: ids })
    .filter((record) => record.kind === 'prompt' && record.text)
    .map((record) => record.text as string);
}

function openTasksOf(repo: string, feature: string): string[] {
  try {
    const text = readFileSync(path.join(repo, 'specs', feature, 'tasks.md'), 'utf8');
    return text
      .split('\n')
      .filter((line) => /^\s*[-*]\s+\[ \]/.test(line))
      .slice(0, 5)
      .map((line) => cut(line.replace(/^\s*[-*]\s+\[ \]\s*/, ''), 120) ?? '');
  } catch {
    return [];
  }
}

/** Path of a `git status --porcelain` line (trimmed): `M a`, `?? dir/`, `R old -> new`. */
export function porcelainPath(line: string): string {
  const rest = line.trim().replace(/^\S+\s+/, '');
  const target = rest.includes(' -> ') ? (rest.split(' -> ').pop() ?? rest) : rest;
  return target.replace(/^"|"$/g, '');
}

interface Editor {
  session: string;
  by: string;
  at: string;
}

/** Match each uncommitted line to the session that last edited that file (or a file under that untracked folder). */
function uncommittedBy(lines: string[], editors: Map<string, Editor>): { uncommittedBy?: Record<string, { by: string; session: string }> } {
  const out: Record<string, { by: string; session: string }> = {};
  for (const line of lines) {
    const target = porcelainPath(line);
    let found: Editor | undefined;
    for (const [file, editor] of editors) {
      const hit = file === target || (target.endsWith('/') && file.startsWith(target));
      if (hit && (!found || editor.at > found.at)) found = editor;
    }
    if (found) out[redactText(line)] = { by: found.by, session: found.session };
  }
  return Object.keys(out).length > 0 ? { uncommittedBy: out } : {};
}

function computeThread(
  db: AccDatabase,
  options: { accHome: string; now: number; git: GitProbe },
  workspace: { id: string; path: string },
  branch: string,
  sessions: SessionInfo[],
  contentOn: boolean
): { auto: HandoffAuto; latest: SessionInfo; spec: string } {
  const { now } = options;
  const spec = threadSpec(branch, sessions);
  let pending: HandoffAuto['interrupted'] = null;
  let state: SessionState = 'ended';
  const prompts = new Map<string, string[]>();
  const promptsFor = (id: string): string[] => {
    if (!contentOn) return [];
    let list = prompts.get(id);
    if (!list) {
      list = promptsOf(db, options.accHome, id);
      prompts.set(id, list);
    }
    return list;
  };
  for (const session of sessions) {
    const marker = lastMarker(db, session.id);
    state = sessionState(session, marker, now);
    if (state === 'interrupted') {
      const last = promptsFor(session.id).at(-1);
      pending = { at: marker?.ts ?? session.lastEventAt, tool: session.target, ...(last ? { prompt: cut(last, PROMPT_CUT) } : {}) };
    } else if (marker?.type === 'turn.stop') pending = null;
  }
  const latest = sessions.at(-1) as SessionInfo;
  const first = promptsFor((sessions[0] as SessionInfo).id)[0];
  const lastPrompt = promptsFor(latest.id).at(-1);

  const ids = sessions.map((session) => session.id);
  const marks = ids.map(() => '?').join(',');
  const fileRows = db.$sqlite
    .prepare(
      `SELECT path, SUM(edits) AS edits, SUM(COALESCE(added, 0)) AS added, SUM(COALESCE(removed, 0)) AS removed, MAX(last_at) AS lastAt FROM agent_session_files WHERE session_id IN (${marks}) GROUP BY path ORDER BY MAX(last_at) DESC LIMIT ${MAX_FILES}`
    )
    .all(...ids) as unknown as { path: string; edits: number; added: number; removed: number; lastAt: string }[];
  const facts = options.git(workspace.path, branch);
  // Only what is not in history yet: edits and failures after the last commit (failures of the latest session always count).
  const commitMs = facts?.lastCommitAt ? Date.parse(facts.lastCommitAt) : Number.NaN;
  const sinceCommit = Number.isNaN(commitMs) ? null : commitMs;
  const failRows = (
    db.$sqlite
      .prepare(
        `SELECT json_extract(meta_json, '$.program') AS program, json_extract(meta_json, '$.sub') AS sub, COUNT(*) AS n, MAX(ts) AS at, MAX(CASE WHEN session_id = ? THEN 1 ELSE 0 END) AS latest
         FROM agent_events WHERE session_id IN (${marks}) AND type = 'shell.exec' AND ok = 0 GROUP BY program, sub ORDER BY MAX(ts) DESC LIMIT 20`
      )
      .all(sessions.at(-1)?.id ?? '', ...ids) as unknown as { program: string | null; sub: string | null; n: number; at: string; latest: number }[]
  )
    .filter((row) => sinceCommit === null || row.latest === 1 || Date.parse(row.at) > sinceCommit)
    .slice(0, 8);

  // Who edited what: the session with the newest edit of each file.
  const labelOf = new Map(sessions.map((session) => [session.id, toolLabel(session.target, session.surface)]));
  const editors = db.$sqlite
    .prepare(`SELECT path, session_id AS session, last_at AS at FROM agent_session_files WHERE session_id IN (${marks}) ORDER BY last_at`)
    .all(...ids) as unknown as { path: string; session: string; at: string }[];
  const lastEditor = new Map<string, Editor>();
  for (const row of editors) lastEditor.set(row.path, { session: row.session, by: labelOf.get(row.session) ?? 'không rõ', at: row.at });
  const tools = [...sessions]
    .sort((a, b) => (a.lastEventAt < b.lastEventAt ? 1 : -1))
    .map((session) => toolLabel(session.target, session.surface))
    .filter((label, index, all) => all.indexOf(label) === index);

  const turns = sessions.reduce((sum, session) => sum + session.turns, 0);
  const feature = db.$sqlite
    .prepare('SELECT feature_id AS feature, stage, tasks_total AS total, tasks_done AS done FROM spec_features WHERE workspace_id = ? AND feature_id = ?')
    .get(
      workspace.id,
      spec ||
        (sessions
          .map((s) => s.specFeature)
          .filter(Boolean)
          .at(-1) ??
          branch)
    ) as { feature: string; stage: string; total: number; done: number } | undefined;

  const gitInfo: HandoffAuto['git'] = facts
    ? {
        branch: facts.branch ?? branch,
        lastCommit: cut(facts.lastCommit ?? undefined, 160) ?? null,
        lastCommitAt: facts.lastCommitAt ?? null,
        uncommitted: facts.uncommitted.map((line) => redactText(line)),
        ...uncommittedBy(facts.uncommitted, lastEditor),
        diffStat: facts.diffStat,
      }
    : null;
  const pendingFile = (row: { path: string; lastAt: string }): boolean => sinceCommit === null || Date.parse(row.lastAt) > sinceCommit;
  const files = fileRows.filter(pendingFile).map((row) => {
    const editor = lastEditor.get(row.path);
    return {
      path: redactText(row.path),
      added: Number(row.added),
      removed: Number(row.removed),
      edits: Number(row.edits),
      ...(editor ? { by: editor.by, session: editor.session } : {}),
    };
  });
  // Uncommitted files that no agent edit event explains (changed by hand or by a shell command). Files already committed are left out.
  for (const line of facts?.uncommitted ?? []) {
    if (files.length >= MAX_FILES) break;
    const target = porcelainPath(line);
    if (files.some((item) => item.path === target || (target.endsWith('/') && item.path.startsWith(target)))) continue;
    files.push({ path: redactText(target), added: 0, removed: 0, edits: 0 });
  }

  const auto: HandoffAuto = {
    status: state,
    interrupted: pending,
    ...(first ? { firstPrompt: cut(first, 300) } : {}),
    ...(lastPrompt ? { lastPrompt: cut(lastPrompt, PROMPT_CUT) } : {}),
    files,
    tools,
    failedCommands: failRows.map((row) => ({ command: failedLabel(row.program, row.sub), count: Number(row.n), at: row.at })),
    spec: feature
      ? {
          feature: feature.feature,
          stage: feature.stage,
          tasksDone: feature.done,
          tasksTotal: feature.total,
          openTasks: openTasksOf(workspace.path, feature.feature),
        }
      : null,
    git: gitInfo,
    sessions: sessions.length,
    turns,
    lastEventAt: latest.lastEventAt,
  };
  return { auto, latest, spec };
}

/** Programs that older rows stored as the head of a chain (`cd repo && pnpm test`); the real program was not kept. */
const SETUP_PROGRAMS = new Set(['cd', 'echo', 'export', 'set', 'source', 'pushd', 'popd']);

export function failedLabel(program: string | null, sub: string | null): string {
  if (!program) return 'command';
  if (SETUP_PROGRAMS.has(program)) return `lệnh sau ${program} (không rõ)`;
  return [program, sub].filter(Boolean).join(' ');
}

function parseAuto(text: string): HandoffAuto {
  return JSON.parse(text) as HandoffAuto;
}

function rowOf(raw: Record<string, unknown>): HandoffRow {
  return {
    id: String(raw.id),
    workspaceId: String(raw.workspace_id),
    branch: String(raw.branch),
    spec: String(raw.spec ?? ''),
    status: raw.status as HandoffStatus,
    auto: parseAuto(String(raw.auto_json)),
    narrative: raw.narrative_json ? (JSON.parse(String(raw.narrative_json)) as HandoffNarrative) : null,
    narrativeAt: (raw.narrative_at as string | null) ?? null,
    updatedAt: String(raw.updated_at),
    lastSessionId: (raw.last_session_id as string | null) ?? null,
    lastTool: (raw.last_tool as string | null) ?? null,
    lastSurface: (raw.last_surface as string | null) ?? null,
  };
}

/**
 * Recompute the automatic part of every thread that changed (or all with `force`), no LLM involved. Runs from ingest and
 * from the periodic check, never on the hook's hot path. Threads of a workspace with handoff off are removed.
 */
export function computeHandoffs(db: AccDatabase, options: ComputeOptions): ComputeResult {
  const now = options.now ?? Date.now();
  const probe = options.git ?? gitFacts;
  const sqlite = db.$sqlite;
  const result: ComputeResult = { updated: 0, removed: 0 };
  const settings = settingRows(db);
  const workspaces = (sqlite.prepare('SELECT id, path FROM workspaces ORDER BY id').all() as { id: string; path: string }[]).filter(
    (row) => !options.workspaceId || row.id === options.workspaceId
  );
  const cutoff = new Date(now - HANDOFF_RETENTION_DAYS * 86_400_000).toISOString();
  for (const workspace of workspaces) {
    if (!resolveSettings(settings, workspace.id).enabled) {
      result.removed += removeHandoffs(db, options.accHome, workspace.id);
      continue;
    }
    const contentOn = contentStateOf(db, workspace.id) === 'on';
    const rows = sqlite
      .prepare(
        `SELECT id, target_id AS target, surface, git_branch AS branch, started_at AS startedAt, last_event_at AS lastEventAt, ended_at AS endedAt, status, spec_feature AS specFeature, turns
         FROM agent_sessions WHERE workspace_id = ? AND last_event_at >= ? AND COALESCE(source, '') <> 'import' ORDER BY started_at, id`
      )
      .all(workspace.id, cutoff) as unknown as SessionInfo[];
    const threads = new Map<string, SessionInfo[]>();
    for (const session of rows) {
      const branch = session.branch ?? '(detached)';
      if (options.branch && branch !== options.branch) continue;
      const list = threads.get(branch) ?? [];
      list.push(session);
      threads.set(branch, list);
    }
    const keep = new Set<string>();
    for (const [branch, sessions] of threads) {
      const spec = threadSpec(branch, sessions);
      if (options.spec !== undefined && options.spec !== spec) continue;
      const existing = sqlite.prepare('SELECT * FROM handoffs WHERE workspace_id = ? AND branch = ? AND spec = ?').get(workspace.id, branch, spec) as
        Record<string, unknown> | undefined;
      const latestEvent = sessions.reduce((max, session) => (session.lastEventAt > max ? session.lastEventAt : max), '');
      const cleared = sqlite
        .prepare("SELECT MAX(cleared_at) AS at FROM handoff_cleared WHERE workspace_id = ? AND branch IN (?, '*')")
        .get(workspace.id, branch) as { at: string | null };
      // Cleared by the user and nothing happened since: leave it gone.
      if (cleared.at && cleared.at >= latestEvent && !options.force) continue;
      keep.add(`${branch}\u0000${spec}`);
      // A thread keeps its row while it is quiet. Running threads depend on the clock (a turn goes stale after 10 minutes), and a
      // finished turn may become an ended session within two hours, so those are looked at again.
      const quiet = existing && String(existing.updated_at) >= latestEvent;
      const clockBound = existing?.status === 'running' || (existing?.status === 'turn_done' && now - Date.parse(latestEvent) < 2 * 3_600_000);
      if (quiet && !clockBound && !options.force) continue;
      const computed = computeThread(db, { accHome: options.accHome, now, git: probe }, workspace, branch, sessions, contentOn);
      const id = (existing?.id as string | undefined) ?? ulid(now);
      sqlite
        .prepare(
          `INSERT INTO handoffs (id, workspace_id, branch, spec, status, auto_json, updated_at, last_session_id, last_tool, last_surface)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (workspace_id, branch, spec) DO UPDATE SET status = excluded.status, auto_json = excluded.auto_json, updated_at = excluded.updated_at,
             last_session_id = excluded.last_session_id, last_tool = excluded.last_tool, last_surface = excluded.last_surface`
        )
        .run(
          id,
          workspace.id,
          branch,
          computed.spec,
          computed.auto.status,
          JSON.stringify(computed.auto),
          new Date(now).toISOString(),
          computed.latest.id,
          computed.latest.target,
          computed.latest.surface
        );
      sqlite.prepare('DELETE FROM handoff_sessions WHERE handoff_id = ?').run(id);
      for (const session of sessions) sqlite.prepare('INSERT OR IGNORE INTO handoff_sessions (handoff_id, session_id) VALUES (?, ?)').run(id, session.id);
      result.updated += 1;
    }
    // Threads with no event for 30 days leave with their sessions.
    if (!options.branch) {
      const stale = sqlite.prepare('SELECT id, branch, spec FROM handoffs WHERE workspace_id = ?').all(workspace.id) as {
        id: string;
        branch: string;
        spec: string;
      }[];
      for (const row of stale) {
        if (keep.has(`${row.branch}\u0000${row.spec}`)) continue;
        removeThread(db, options.accHome, workspace.id, row);
        result.removed += 1;
      }
    }
  }
  writeHandoffFiles(db, options.accHome, now, options.tick);
  return result;
}

/* ------------------------------------------------------------------ reading and writing rows */

export function getHandoff(db: AccDatabase, workspaceId: string, branch: string, spec?: string): HandoffRow | null {
  const sqlite = db.$sqlite;
  const raw =
    spec === undefined
      ? (sqlite.prepare('SELECT * FROM handoffs WHERE workspace_id = ? AND branch = ? ORDER BY updated_at DESC LIMIT 1').get(workspaceId, branch) as
          Record<string, unknown> | undefined)
      : (sqlite.prepare('SELECT * FROM handoffs WHERE workspace_id = ? AND branch = ? AND spec = ?').get(workspaceId, branch, spec) as
          Record<string, unknown> | undefined);
  return raw ? rowOf(raw) : null;
}

export function listHandoffs(db: AccDatabase, filter: { workspaceId?: string; status?: HandoffStatus[] } = {}): HandoffRow[] {
  const raws = db.$sqlite
    .prepare(`SELECT * FROM handoffs ${filter.workspaceId ? 'WHERE workspace_id = ?' : ''} ORDER BY updated_at DESC`)
    .all(...(filter.workspaceId ? [filter.workspaceId] : [])) as Record<string, unknown>[];
  const rows = raws.map(rowOf);
  return filter.status ? rows.filter((row) => filter.status?.includes(row.status)) : rows;
}

/** The handoff that holds a session, for the session page. */
export function handoffOfSession(db: AccDatabase, sessionId: string): HandoffRow | null {
  const raw = db.$sqlite.prepare('SELECT h.* FROM handoffs h JOIN handoff_sessions s ON s.handoff_id = h.id WHERE s.session_id = ? LIMIT 1').get(sessionId) as
    Record<string, unknown> | undefined;
  return raw ? rowOf(raw) : null;
}

const NARRATIVE_KEYS = ['goal', 'done', 'decisions', 'next', 'notes'] as const;
const NARRATIVE_MAX = 2000;

/** Keep the sections the agent wrote, redacted and capped. Empty strings are dropped. */
export function cleanNarrative(input: Record<string, unknown>): HandoffNarrative {
  const out: HandoffNarrative = {};
  for (const key of NARRATIVE_KEYS) {
    const value = input[key];
    if (typeof value !== 'string') continue;
    const text = redactText(value).trim().slice(0, NARRATIVE_MAX);
    if (text) out[key] = text;
  }
  return out;
}

/**
 * Save the narrative part written by an agent. It overwrites the sections it carries and keeps the others. Returns null
 * when the workspace has handoff off. The thread row is created when the sessions are not ingested yet.
 */
export function saveNarrative(
  db: AccDatabase,
  accHome: string,
  input: { workspaceId: string; branch: string; spec?: string; narrative: Record<string, unknown>; tool?: string; surface?: string; now?: number }
): HandoffRow | null {
  const now = input.now ?? Date.now();
  if (!handoffSettings(db, input.workspaceId).enabled) return null;
  const clean = cleanNarrative(input.narrative);
  const spec = input.spec ?? '';
  let row = getHandoff(db, input.workspaceId, input.branch, spec);
  if (!row) {
    const empty: HandoffAuto = {
      status: 'turn_done',
      interrupted: null,
      files: [],
      failedCommands: [],
      spec: null,
      git: null,
      sessions: 0,
      turns: 0,
      lastEventAt: new Date(now).toISOString(),
    };
    db.$sqlite
      .prepare(
        'INSERT INTO handoffs (id, workspace_id, branch, spec, status, auto_json, updated_at, last_tool, last_surface) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        ulid(now),
        input.workspaceId,
        input.branch,
        spec,
        'turn_done',
        JSON.stringify(empty),
        new Date(now).toISOString(),
        input.tool ?? null,
        input.surface ?? null
      );
    row = getHandoff(db, input.workspaceId, input.branch, spec) as HandoffRow;
  }
  const merged = { ...(row.narrative ?? {}), ...clean };
  db.$sqlite
    .prepare('UPDATE handoffs SET narrative_json = ?, narrative_at = ?, updated_at = ?, last_tool = COALESCE(?, last_tool) WHERE id = ?')
    .run(JSON.stringify(merged), new Date(now).toISOString(), new Date(now).toISOString(), input.tool ?? null, row.id);
  writeHandoffFiles(db, accHome, now);
  return getHandoff(db, input.workspaceId, input.branch, spec);
}

function removeThread(db: AccDatabase, accHome: string, workspaceId: string, row: { id: string; branch: string; spec: string }): void {
  db.$sqlite.prepare('DELETE FROM handoff_sessions WHERE handoff_id = ?').run(row.id);
  db.$sqlite.prepare('DELETE FROM handoffs WHERE id = ?').run(row.id);
  const dir = workspaceDir(accHome, workspaceId);
  const base = `${branchSlug(row.branch)}${row.spec ? `@${branchSlug(row.spec)}` : ''}`;
  rmSync(path.join(dir, `${base}.md`), { force: true });
  rmSync(path.join(dir, `${base}.inject.txt`), { force: true });
}

function removeHandoffs(db: AccDatabase, accHome: string, workspaceId: string, branch?: string): number {
  const rows = db.$sqlite
    .prepare(`SELECT id, branch, spec FROM handoffs WHERE workspace_id = ? ${branch ? 'AND branch = ?' : ''}`)
    .all(...(branch ? [workspaceId, branch] : [workspaceId])) as { id: string; branch: string; spec: string }[];
  for (const row of rows) removeThread(db, accHome, workspaceId, row);
  if (!branch) rmSync(workspaceDir(accHome, workspaceId), { recursive: true, force: true });
  return rows.length;
}

/** `acc handoff clear`: delete the handoff of a workspace, or of one branch. */
export function clearHandoffs(db: AccDatabase, accHome: string, workspaceId: string, branch?: string, now = Date.now()): number {
  const removed = removeHandoffs(db, accHome, workspaceId, branch);
  db.$sqlite
    .prepare(
      'INSERT INTO handoff_cleared (workspace_id, branch, cleared_at) VALUES (?, ?, ?) ON CONFLICT (workspace_id, branch) DO UPDATE SET cleared_at = excluded.cleared_at'
    )
    .run(workspaceId, branch ?? '*', new Date(now).toISOString());
  writeHandoffFiles(db, accHome);
  return removed;
}

/* ------------------------------------------------------------------ rendering */

const STATUS_TEXT: Record<HandoffStatus, string> = {
  interrupted: 'bị ngắt giữa lượt',
  running: 'đang chạy',
  turn_done: 'xong lượt',
  ended: 'phiên đã kết thúc',
};

const TOOL_NAMES: Record<string, string> = { kiro: 'Kiro', cursor: 'Cursor', 'claude-code': 'Claude Code', codex: 'Codex', hermes: 'Hermes' };

export function toolLabel(tool: string | null, surface: string | null): string {
  const name = tool ? (TOOL_NAMES[tool] ?? tool) : 'không rõ';
  return surface === 'cli' ? `${name} CLI` : surface === 'ide' ? `${name} IDE` : name;
}

/** `Kiro IDE + Kiro CLI` when a thread mixed tools, otherwise the one tool of the last session. */
export function threadToolsLabel(row: HandoffRow): string {
  const tools = row.auto.tools;
  return tools && tools.length > 1 ? tools.join(' + ') : toolLabel(row.lastTool, row.lastSurface);
}

function stamp(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function narrativeIsStale(row: HandoffRow): boolean {
  return Boolean(row.narrativeAt && row.auto.lastEventAt > row.narrativeAt);
}

function statusLine(row: HandoffRow): string {
  const base = STATUS_TEXT[row.status];
  if (row.status !== 'interrupted' && row.auto.interrupted) return `${base}, đang làm tiếp việc đã bị ngắt lúc ${stamp(row.auto.interrupted.at)}`;
  return base;
}

/** What replaces the file list when nothing is pending: say so, and name the last commit when git is known. */
function noPendingLines(auto: HandoffAuto): string[] {
  if (!auto.git) return ['(không có)'];
  return ['không có thay đổi chưa commit', ...(auto.git.lastCommit ? [`Commit cuối: ${auto.git.lastCommit}`] : [])];
}

/** The full handoff, as written to `~/.acc/handoff/<workspace>/<branch>.md`. */
export function renderHandoff(row: HandoffRow): string {
  const { auto, narrative } = row;
  const stale = narrativeIsStale(row) ? ' (cũ hơn phần tự động)' : '';
  const lines: string[] = [
    `# Bàn giao · ${row.workspaceId} · ${row.branch}${row.spec ? ` · ${row.spec}` : ''} · cập nhật ${stamp(row.updatedAt)} (${threadToolsLabel(row)})`,
    `Trạng thái: ${statusLine(row)}`,
    '',
    `## Mục tiêu${narrative?.goal ? stale : ''}`,
    narrative?.goal ?? auto.firstPrompt ?? '(chưa ghi)',
    '',
    `## Đã làm${narrative?.done ? stale : ''}`,
  ];
  if (narrative?.done) lines.push(narrative.done);
  lines.push(`Tự động: ${auto.sessions} phiên, ${auto.turns} lượt, ${auto.files.length} file đã đổi.`);
  if (narrative?.decisions) lines.push('', `## Quyết định${stale}`, narrative.decisions);
  const next = narrative?.next ?? (auto.interrupted?.prompt ? `Làm tiếp yêu cầu bị ngắt: ${auto.interrupted.prompt}` : undefined);
  lines.push('', `## Việc tiếp theo${narrative?.next ? stale : ''}`, next ?? '(chưa ghi)');
  if (narrative?.notes) lines.push('', '## Ghi chú', narrative.notes);
  lines.push('', '## File đã đổi');
  if (auto.files.length === 0) lines.push(...noPendingLines(auto));
  const mixed = (auto.tools?.length ?? 0) > 1;
  for (const file of auto.files) {
    const who = mixed && file.by ? ` · ${file.by}${file.session ? ` (session ${file.session})` : ''}` : '';
    lines.push(`- ${file.path} (+${file.added}/-${file.removed})${file.edits === 0 ? ' · từ git' : ''}${who}`);
  }
  lines.push('', '## Lệnh lỗi gần đây');
  if (auto.failedCommands.length === 0) lines.push('(không có)');
  for (const command of auto.failedCommands) lines.push(`- ${command.command} (${command.count} lần, gần nhất ${stamp(command.at)})`);
  if (auto.spec) {
    lines.push('', '## Spec / tasks', `${auto.spec.feature} · ${auto.spec.stage} · ${auto.spec.tasksDone}/${auto.spec.tasksTotal} task`);
    for (const task of auto.spec.openTasks) lines.push(`- [ ] ${task}`);
  }
  if (auto.git) {
    lines.push('', '## Git', `Nhánh: ${auto.git.branch}`);
    if (auto.git.lastCommit) lines.push(`Commit cuối: ${auto.git.lastCommit}`);
    if (auto.git.diffStat) lines.push(`So với nhánh gốc:${auto.git.diffStat}`);
    if (auto.git.uncommitted.length > 0) {
      const by = auto.git.uncommittedBy ?? {};
      lines.push(
        'Chưa commit:',
        ...auto.git.uncommitted.slice(0, 15).map((line) => `- ${line}${by[line] ? ` · đang sửa dở bởi ${by[line].by} (session ${by[line].session})` : ''}`)
      );
    }
  }
  if (auto.interrupted?.prompt || auto.lastPrompt) {
    lines.push('', '## Prompt cuối', auto.interrupted?.prompt ?? auto.lastPrompt ?? '');
  }
  return `${redactText(lines.join('\n')).trim()}\n`;
}

/** One line for the inject: uncommitted files an agent session left unfinished, with who. Empty when nobody is known. */
function unfinishedLine(auto: HandoffAuto): string[] {
  const by = auto.git?.uncommittedBy;
  if (!by) return [];
  const items = Object.entries(by)
    .slice(0, 4)
    .map(([line, who]) => `${porcelainPath(line)} (${who.by})`);
  return items.length > 0 ? [`Đang sửa dở: ${items.join(', ')}`] : [];
}

/** At most 2 KB, printed at session start by the hook. Cuts the least useful lines first. */
export function renderInject(row: HandoffRow): string {
  const { auto, narrative } = row;
  const goal = narrative?.goal ?? auto.firstPrompt ?? '(chưa ghi)';
  const next = narrative?.next ?? (auto.interrupted?.prompt ? `làm tiếp yêu cầu bị ngắt: ${auto.interrupted.prompt}` : '(chưa ghi)');
  const parts: string[] = [
    `[ACC handoff · ${row.workspaceId} · ${row.branch} · ${stamp(row.updatedAt)} · ${threadToolsLabel(row)}]`,
    `Trạng thái: ${statusLine(row)}.`,
    `Mục tiêu: ${cut(goal, 400)}`,
    ...(narrative?.done ? [`Đã làm: ${cut(narrative.done, 300)}`] : []),
    ...(narrative?.decisions ? [`Quyết định: ${cut(narrative.decisions, 250)}`] : []),
    `Việc tiếp theo: ${cut(next, 400)}`,
    ...(auto.files.length > 0
      ? [
          `File đã đổi: ${auto.files
            .slice(0, 8)
            .map((file) => file.path)
            .join(', ')}`,
        ]
      : auto.git
        ? [`File đã đổi: không có thay đổi chưa commit${auto.git.lastCommit ? ` (commit cuối: ${cut(auto.git.lastCommit, 100)})` : ''}`]
        : []),
    ...unfinishedLine(auto),
    ...(auto.failedCommands.length > 0
      ? [
          `Lệnh lỗi: ${auto.failedCommands
            .slice(0, 3)
            .map((command) => command.command)
            .join(', ')}`,
        ]
      : []),
    'Đủ chi tiết hơn: gọi resume_context. Xác nhận lại mục tiêu và bước tiếp theo trong 3 dòng, rồi làm tiếp.',
  ];
  const header = `# acc-handoff updated=${row.updatedAt} status=${row.status} last=${auto.lastEventAt}\n`;
  let body = redactText(parts.join('\n'));
  // The 2 KB cap covers the whole file; the header is not printed.
  while (Buffer.byteLength(body) > HANDOFF_MAX_BYTES - 16 && parts.length > 4) {
    parts.splice(parts.length - 2, 1);
    body = redactText(parts.join('\n'));
  }
  return `${header}${cutBytes(body, HANDOFF_MAX_BYTES - 16)}\n`;
}

/**
 * Three one-line lines for the top of `resume_context`: goal, last thing done, next step. An agent can state them back
 * without reading the whole brief. Each line is cut to 200 characters; secrets are redacted by `cut`.
 */
export function renderSummary(row: HandoffRow): string {
  const { auto, narrative } = row;
  const goal = cut(narrative?.goal ?? auto.firstPrompt, 200) ?? '(chưa ghi)';
  const automatic = `${auto.sessions} phiên, ${auto.turns} lượt, ${auto.files.length} file đã đổi${auto.git?.lastCommit ? `; commit cuối: ${auto.git.lastCommit}` : ''}`;
  const done = cut(narrative?.done, 200) ?? cut(automatic, 200);
  const next = cut(narrative?.next ?? (auto.interrupted?.prompt ? `Làm tiếp yêu cầu bị ngắt: ${auto.interrupted.prompt}` : undefined), 200) ?? '(chưa ghi)';
  return `Mục tiêu: ${goal}\nĐã làm: ${done}\nViệc tiếp theo: ${next}`;
}

/** Prompt to paste into any tool (`acc handoff copy`, the dashboard button). */
export function renderResumePrompt(row: HandoffRow): string {
  return `Đây là bản bàn giao của việc đang dở trong repo ${row.workspaceId}, nhánh ${row.branch}. Đọc nó, xác nhận lại mục tiêu và bước tiếp theo trong 3 dòng, rồi làm tiếp.\n\n${renderHandoff(row)}`;
}

/* ------------------------------------------------------------------ files */

export function handoffRoot(accHome: string): string {
  return path.join(accHome, HANDOFF_DIR);
}

function workspaceDir(accHome: string, workspaceId: string): string {
  return path.join(handoffRoot(accHome), workspaceId.replace(/[^\w.-]/g, '_'));
}

function writePrivate(file: string, text: string): boolean {
  try {
    if (readFileSync(file, 'utf8') === text) return false;
  } catch {
    // Not written yet.
  }
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text, { mode: 0o600 });
  renameSync(temporary, file);
  try {
    chmodSync(file, 0o600);
  } catch {
    // Not every file system supports modes.
  }
  return true;
}

type FilesListener = (db: AccDatabase, accHome: string, now: number) => void;
const filesListeners = new Set<FilesListener>();

/**
 * Run `fn` after every `writeHandoffFiles`, so other files the hook reads (the memory block) are refreshed by the same
 * triggers: ingest, tick and handoff edits. A listener must not throw; if it does it is ignored.
 */
export function onHandoffFilesWritten(fn: FilesListener): void {
  filesListeners.add(fn);
}

/**
 * Bring `~/.acc/handoff/` and `~/.acc/handoff.json` in line with the database: one `.md` per thread, one `.inject.txt`
 * per branch (the newest thread of the branch), and the list of repos the hot path may print for. Never throws.
 */
export function writeHandoffFiles(db: AccDatabase, accHome: string, now = Date.now(), tick?: string): void {
  try {
    const settings = settingRows(db);
    const workspaces = db.$sqlite.prepare('SELECT id, path FROM workspaces ORDER BY id').all() as { id: string; path: string }[];
    const roots: { root: string; id: string; inject: boolean }[] = [];
    const wanted = new Set<string>();
    for (const workspace of workspaces) {
      const effective = resolveSettings(settings, workspace.id);
      if (!effective.enabled) continue;
      if (workspace.path) roots.push({ root: workspace.path, id: workspace.id, inject: effective.inject });
      const rows = listHandoffs(db, { workspaceId: workspace.id });
      const injected = new Set<string>();
      for (const row of rows) {
        const dir = workspaceDir(accHome, workspace.id);
        const base = `${branchSlug(row.branch)}${row.spec ? `@${branchSlug(row.spec)}` : ''}`;
        wanted.add(path.join(dir, `${base}.md`));
        writePrivate(path.join(dir, `${base}.md`), renderHandoff(row));
        // Rows are newest first: the first thread of a branch is the one the hook prints.
        if (!injected.has(row.branch) && now - Date.parse(row.updatedAt) <= INJECT_MAX_AGE_MS) {
          injected.add(row.branch);
          const file = path.join(dir, `${branchSlug(row.branch)}.inject.txt`);
          wanted.add(file);
          writePrivate(file, renderInject(row));
        }
      }
    }
    // Files of threads that no longer exist are removed so nothing stale is ever printed.
    const top = handoffRoot(accHome);
    if (existsSync(top)) {
      for (const entry of readdirSync(top, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        for (const name of readdirSync(path.join(top, entry.name))) {
          const file = path.join(top, entry.name, name);
          if ((name.endsWith('.md') || name.endsWith('.inject.txt')) && !wanted.has(file)) rmSync(file, { force: true });
        }
      }
    }
    // The hook needs the tick command even when the caller does not know it (the MCP server): keep the one already there.
    let known: string | undefined = tick;
    if (!known) {
      try {
        const old = JSON.parse(readFileSync(path.join(accHome, 'handoff.json'), 'utf8')) as { tick?: unknown };
        if (typeof old.tick === 'string') known = old.tick;
      } catch {
        // First write.
      }
    }
    writePrivate(path.join(accHome, 'handoff.json'), `${JSON.stringify(known ? { roots, tick: known } : { roots }, null, 1)}\n`);
  } catch {
    // A read-only ACC_HOME only means the files stay as they were.
  }
  for (const listener of filesListeners) {
    try {
      listener(db, accHome, now);
    } catch {
      // A listener problem must not stop handoffs.
    }
  }
}

/* ------------------------------------------------------------------ resume_context */

export interface ResumeContext {
  found: boolean;
  /** Goal, last thing done and next step, one line each. First field of the answer. */
  summary?: string;
  workspace: string;
  branch: string;
  status?: HandoffStatus;
  updatedAt?: string;
  handoff?: string;
  /** What happened after the narrative was saved, so the agent knows the brief may be behind. */
  since?: { files: string[]; failedCommands: string[]; turns: number } | null;
  resumePrompt?: string;
  reason?: string;
}

/** What `resume_context` returns: the brief of the thread plus the notable events since the agent last wrote it. Empty when handoff is off. */
export function resumeContext(db: AccDatabase, accHome: string, input: { workspaceId: string; branch: string; spec?: string; now?: number }): ResumeContext {
  const base = { workspace: input.workspaceId, branch: input.branch };
  if (!handoffSettings(db, input.workspaceId).enabled) return { found: false, ...base, reason: 'handoff is off for this workspace' };
  computeHandoffs(db, { accHome, now: input.now, workspaceId: input.workspaceId, branch: input.branch, spec: input.spec });
  const row = getHandoff(db, input.workspaceId, input.branch, input.spec);
  if (!row) return { found: false, ...base, reason: 'no handoff for this branch yet' };
  let since: ResumeContext['since'] = null;
  if (row.narrativeAt) {
    const ids = (db.$sqlite.prepare('SELECT session_id FROM handoff_sessions WHERE handoff_id = ?').all(row.id) as { session_id: string }[]).map(
      (item) => item.session_id
    );
    if (ids.length > 0) {
      const marks = ids.map(() => '?').join(',');
      const files = db.$sqlite
        .prepare(`SELECT DISTINCT path FROM agent_events WHERE session_id IN (${marks}) AND type = 'file.edit' AND ts > ? AND path IS NOT NULL LIMIT 20`)
        .all(...ids, row.narrativeAt) as { path: string }[];
      const failed = db.$sqlite
        .prepare(
          `SELECT DISTINCT json_extract(meta_json, '$.program') AS program FROM agent_events WHERE session_id IN (${marks}) AND type = 'shell.exec' AND ok = 0 AND ts > ? LIMIT 10`
        )
        .all(...ids, row.narrativeAt) as { program: string | null }[];
      const turns = db.$sqlite
        .prepare(`SELECT COUNT(*) AS n FROM agent_events WHERE session_id IN (${marks}) AND type = 'turn.start' AND ts > ?`)
        .get(...ids, row.narrativeAt) as { n: number };
      since = { files: files.map((file) => redactText(file.path)), failedCommands: failed.map((item) => item.program ?? 'command'), turns: Number(turns.n) };
    }
  }
  return {
    found: true,
    summary: renderSummary(row),
    ...base,
    status: row.status,
    updatedAt: row.updatedAt,
    handoff: renderHandoff(row),
    since,
    resumePrompt: renderResumePrompt(row),
  };
}
