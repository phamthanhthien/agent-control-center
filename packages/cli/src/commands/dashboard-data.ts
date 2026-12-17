import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from '@acc/core';
import {
  closeDatabase,
  listSessions,
  openDatabase,
  rangeStart,
  readBudgetCacheAny,
  readWorkspacesCore,
  toSessionRow,
  type SessionRow,
  type WorkspacesCore,
} from '@acc/db';
import type {
  HookHealthReport,
  HookHealthRow,
  HookRowStatus,
  OverviewBudget,
  OverviewFeedItem,
  OverviewReport,
  OverviewRepoStatus,
} from '@acc/server/dashboard';
import { budgetReport, type BudgetReport } from '../budget/service.js';
import { hooksStatus, listWorkspaces } from '../hooks/hooks.js';
import { readMachine, resolveAccRoot } from './engine.js';
import { filterTargetIds } from './tool-detect.js';
import { readSwitchDataForServer, type SwitchChoice, type SwitchData } from './switch-data.js';

/*
 * Shaping of the dashboard view routes (GET /api/v1/overview, GET /api/v1/hooks/health) for the local server.
 * The Overview arrives reduced: counts, the eight feed items and one row per workspace, not the raw tables the
 * Next.js page reads in its own process. Mirrors apps/web (overview-v4.tsx, monitor.ts, sessions.ts readHealth).
 */

const FEED_SIZE = 8;
const WEEK_DAYS = 7;
const WEEK_LIMIT = 1000;
const LIST_SINCE_DAYS = 180;
/** Tools that run sessions, in listing order (agents-md writes a file format; it is not one). */
const AGENT_IDS = ['cursor', 'kiro', 'claude-code', 'codex', 'hermes'];

function enabledTargets(root: string): string[] {
  try {
    return loadConfig(path.join(root, 'acc.config.yaml'))
      .targets.filter((target) => filterTargetIds([target], readMachine()?.targets).length > 0)
      .map((target) => target.id);
  } catch {
    return [];
  }
}

/** The enabled AI tools: known ones in listing order, then custom adapters sorted, never agents-md. */
export function enabledAgents(targets: readonly string[]): string[] {
  const on = new Set(targets);
  const known = AGENT_IDS.filter((id) => on.has(id));
  const custom = [...on].filter((id) => id !== 'agents-md' && !AGENT_IDS.includes(id)).sort();
  return [...known, ...custom];
}

type StatusResult = Awaited<ReturnType<typeof hooksStatus>>;

/** Hook health rows for the tools that are switched on (same rules as the Sessions page of apps/web). */
export function shapeHookHealth(status: Pick<StatusResult, 'rows' | 'hermes'>, enabled: readonly string[]): HookHealthRow[] {
  const on = new Set(enabled);
  const hermes = status.hermes;
  const hermesRows: HookHealthRow[] =
    hermes && on.has('hermes')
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
            problem: 'untested with real Hermes',
          },
        ]
      : [];
  const rows = status.rows
    .filter((row) => on.has(row.target))
    .map((row): HookHealthRow => {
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
  return [...rows, ...hermesRows];
}

export async function readHookHealthCore(start: string = process.cwd()): Promise<HookHealthReport> {
  try {
    const status = await hooksStatus({ workspaces: await listWorkspaces() });
    return { rows: shapeHookHealth(status, enabledAgents(enabledTargets(resolveAccRoot(start)))) };
  } catch {
    return { rows: [] };
  }
}

function storedChoice(rule: { global: SwitchChoice; workspaces: { id: string; choice: SwitchChoice }[] }, workspaceId: string): SwitchChoice {
  return rule.workspaces.find((w) => w.id === workspaceId)?.choice ?? 'inherit';
}

export interface OverviewInput {
  nowMs: number;
  core: WorkspacesCore;
  /** Workspace paths that no longer exist on disk. */
  missing: ReadonlySet<string>;
  rulesVersion: string | null;
  machineId: string | null;
  /** Sessions active in the last 7 local days (live ones pinned first). */
  week: SessionRow[];
  /** Newest sessions in the last 180 days, live ones first. */
  recent: SessionRow[];
  health: HookHealthRow[];
  switches: Pick<SwitchData, 'rules' | 'tables' | 'history'> | null;
  budget: Record<string, OverviewBudget>;
}

/** The Overview page reduced to what it renders. Pure: the readers gather the input. */
export function shapeOverview(input: OverviewInput): OverviewReport {
  const { core } = input;
  const runs = core.runs;
  const repos = core.workspaces.map((ws) => {
    const latest = runs.find((run) => run.workspaceId === ws.id);
    const pathMissing = input.missing.has(ws.path);
    let status: OverviewRepoStatus = 'synced';
    if (ws.disabled) status = 'disabled';
    else if (ws.drift > 0) status = 'drift';
    else if (pathMissing || (latest && latest.result !== 'ok' && latest.result !== 'running')) status = 'error';
    else if (latest?.result === 'running') status = 'running';
    else if (!latest && ws.files === 0) status = 'disabled';
    const rulesOn = input.switches
      ? input.switches.rules.filter((rule) => input.switches?.tables[rule.tableKey]?.[rule.global][storedChoice(rule, ws.id)].on).length
      : 0;
    return {
      id: ws.id,
      status,
      drift: ws.drift,
      rulesOn,
      lastSyncAt: latest?.startedAt ?? null,
      // Only workspaces that can be measured get a total (disabled or missing ones are never primed).
      budget: ws.disabled || pathMissing ? null : (input.budget[ws.id] ?? null),
    };
  });

  const stillDrifting = new Set(core.driftFiles.map((file) => `${file.workspaceId}\0${file.path}`));
  const openDrift = core.drift.filter((d) => !d.resolvedAt && stillDrifting.has(`${d.workspaceId}\0${d.path}`));

  const silent = input.health.filter((row) => row.status === 'bad');
  const silentHooks = [...new Set(silent.map((row) => row.tool))].map((tool) => ({
    tool,
    repos: silent.filter((row) => row.tool === tool).map((row) => row.repo),
  }));

  const week = input.week.filter((s) => s.d < WEEK_DAYS);
  const rules = input.switches?.rules ?? [];

  const feed: OverviewFeedItem[] = [
    ...runs.slice(0, FEED_SIZE).map((run): OverviewFeedItem => ({
      kind: 'run',
      id: run.id,
      at: run.startedAt,
      ok: run.result === 'ok',
      workspaceId: run.workspaceId,
      files: run.files,
      rulesVersion: run.rulesVersion,
    })),
    ...input.recent
      .slice(0, FEED_SIZE)
      .map((s): OverviewFeedItem => ({ kind: 'session', id: s.id, at: s.startedAt, tool: s.tool, repo: s.repo, gotRules: s.rules !== 'none', calls: s.calls })),
    ...(input.switches?.history ?? []).map((change): OverviewFeedItem => ({
      kind: 'switch',
      id: change.id,
      at: change.at,
      workspaceId: change.workspaceId,
      to: change.to,
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, FEED_SIZE);

  return {
    nowMs: input.nowMs,
    rulesVersion: input.rulesVersion,
    machineId: input.machineId,
    repos,
    drift: { files: openDrift.length, repos: [...new Set(openDrift.map((d) => d.workspaceId))] },
    silentHooks,
    week: {
      sessions: week.length,
      withRules: week.filter((s) => s.rules !== 'none').length,
      locked: week.reduce((sum, s) => sum + s.locked, 0),
    },
    rules: { total: rules.length, shared: rules.filter((rule) => rule.defaultOn).length },
    feed,
  };
}

function budgetOf(report: BudgetReport, computedAt: string): OverviewBudget | null {
  const top = [...report.agents].sort((a, b) => b.total - a.total)[0];
  return top ? { agentId: top.agentId, total: top.total, level: top.levels.total, computedAt } : null;
}

/* Budget totals come from the cache only, so the read stays fast. Workspaces with no fresh result are measured one by
 * one in the background of the server process and show up on the next read (same as the Next.js dashboard). */
const PRIME_EVERY_MS = 10 * 60_000;
const primedAt = new Map<string, number>();
let priming: Promise<void> | null = null;

function primeBudgets(ids: string[]): void {
  const stale = ids.filter((id) => Date.now() - (primedAt.get(id) ?? 0) > PRIME_EVERY_MS);
  if (stale.length === 0 || priming) return;
  priming = (async () => {
    for (const id of stale) {
      primedAt.set(id, Date.now());
      try {
        await budgetReport(id);
      } catch {
        // A workspace that cannot be measured (path gone, disabled) just has no total.
      }
    }
  })().finally(() => {
    priming = null;
  });
}

function machineIdOf(home: string): string | null {
  try {
    return /^machineId:\s*(\S+)/m.exec(readFileSync(path.join(home, 'machine.yaml'), 'utf8'))?.[1] ?? null;
  } catch {
    return null;
  }
}

function rulesVersionOf(root: string): string | null {
  try {
    return loadConfig(path.join(root, 'acc.config.yaml')).rulesVersion ?? null;
  } catch {
    return null;
  }
}

export interface OverviewOptions {
  home: string;
  start?: string;
  /** Skip the background budget measurement (tests). */
  prime?: boolean;
}

export async function readOverviewCore(options: OverviewOptions): Promise<OverviewReport> {
  const start = options.start ?? process.cwd();
  const root = resolveAccRoot(start);
  const nowMs = Date.now();
  const file = path.join(options.home, 'acc.db');
  const empty: WorkspacesCore = { ids: [], workspaces: [], runs: [], drift: [], driftFiles: [], targets: [] };
  let core = empty;
  let week: SessionRow[] = [];
  let recent: SessionRow[] = [];
  const budget: Record<string, OverviewBudget> = {};
  if (existsSync(file)) {
    const db = openDatabase(file);
    try {
      core = readWorkspacesCore(db);
      const [weekRows, recentRows] = await Promise.all([
        listSessions(db, { since: rangeStart(nowMs, WEEK_DAYS - 1), pinLive: true, limit: WEEK_LIMIT }),
        listSessions(db, { since: rangeStart(nowMs, LIST_SINCE_DAYS), pinLive: true, limit: FEED_SIZE }),
      ]);
      week = weekRows.map((row) => toSessionRow(row, nowMs));
      recent = recentRows.map((row) => toSessionRow(row, nowMs));
      for (const ws of core.workspaces) {
        const hit = readBudgetCacheAny<BudgetReport>(db, ws.id);
        const total = hit ? budgetOf(hit.payload, hit.computedAt) : null;
        if (total) budget[ws.id] = total;
      }
    } finally {
      closeDatabase(db);
    }
  }
  const missing = new Set(core.workspaces.map((ws) => ws.path).filter((p) => !existsSync(p)));
  if (options.prime !== false) primeBudgets(core.workspaces.filter((ws) => !ws.disabled && !missing.has(ws.path)).map((ws) => ws.id));
  let switches: SwitchData | null = null;
  try {
    switches = readSwitchDataForServer(start);
  } catch {
    switches = null;
  }
  const health = (await readHookHealthCore(start)).rows;
  return shapeOverview({
    nowMs,
    core,
    missing,
    rulesVersion: rulesVersionOf(root),
    machineId: machineIdOf(options.home),
    week,
    recent,
    health,
    switches,
    budget,
  });
}
