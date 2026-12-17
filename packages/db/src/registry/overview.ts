import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import { driftEvents, managedFiles, syncRuns, workspaces } from '../schema.js';
import { listSessions } from '../sessions/sessions.js';
import { readUsageSummary, type UsageGroup, type UsageRange, type UsageTotals } from '../sessions/usage.js';
import { existsSync } from 'node:fs';

/* Shared reads behind the dashboard summary, the shell, the health facts and the palette. The web app (direct mode) and the
 * local server use the same functions, so both modes return the same values. */

export interface OverviewRepoRow {
  id: string;
  path: string;
  delivery: string;
  contentMode: string;
  updatedAt: string;
  drift: number;
  managed: number;
  adapters: string[];
  rulesVersion: string | null;
  lastMachine: string | null;
  lastSyncAt: string | null;
}

export interface OverviewRunRow {
  id: string;
  workspaceId: string;
  machineId: string;
  rulesVersion: string;
  result: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface OverviewDriftEventRow {
  id: string;
  workspaceId: string;
  path: string;
  detectedBy: string;
  resolvedAt: string | null;
}

export interface DashboardSnapshot {
  repos: OverviewRepoRow[];
  runs: OverviewRunRow[];
  events: OverviewDriftEventRow[];
}

type WorkspaceRow = typeof workspaces.$inferSelect;
type FileRow = typeof managedFiles.$inferSelect;
type RunRow = typeof syncRuns.$inferSelect;
type EventRow = typeof driftEvents.$inferSelect;

/** Shape the four table reads into the dashboard snapshot. */
export function toDashboardSnapshot(repoRows: WorkspaceRow[], files: FileRow[], runs: RunRow[], events: EventRow[]): DashboardSnapshot {
  const repos = repoRows.map((repo) => {
    const owned = files.filter((item) => item.workspaceId === repo.id);
    const latest = runs.filter((run) => run.workspaceId === repo.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    return {
      adapters: [...new Set(owned.map((item) => item.targetId))].sort(),
      rulesVersion: latest?.rulesVersion ?? null,
      lastMachine: latest?.machineId ?? null,
      lastSyncAt: latest?.startedAt ?? null,
      id: repo.id,
      path: repo.path,
      delivery: repo.delivery,
      contentMode: repo.contentMode,
      updatedAt: repo.updatedAt,
      drift: owned.filter((item) => item.status === 'drift').length,
      managed: owned.filter((item) => item.status === 'managed').length,
    };
  });
  return {
    repos,
    runs: runs.map((run) => ({
      id: run.id,
      workspaceId: run.workspaceId,
      machineId: run.machineId,
      rulesVersion: run.rulesVersion,
      result: run.result,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
    })),
    events: events.map((event) => ({
      id: event.id,
      workspaceId: event.workspaceId,
      path: event.path,
      detectedBy: event.detectedBy,
      resolvedAt: event.resolvedAt,
    })),
  };
}

/** Read the dashboard snapshot from an open database. */
export async function readDashboardSnapshot(db: AccDatabase): Promise<DashboardSnapshot> {
  const repoRows = await db.select().from(workspaces);
  const files = await db.select().from(managedFiles);
  const runs = await db.select().from(syncRuns);
  const events = await db.select().from(driftEvents);
  return toDashboardSnapshot(repoRows, files, runs, events);
}

/** Open the database file read for one snapshot. An absent file is an empty snapshot. */
export async function readDashboardSnapshotFile(file: string): Promise<DashboardSnapshot> {
  if (!existsSync(file)) return { repos: [], runs: [], events: [] };
  const db = openDatabase(file);
  try {
    return await readDashboardSnapshot(db);
  } finally {
    closeDatabase(db);
  }
}

export interface SidebarUsageData {
  agents: {
    id: string;
    sessions: number;
    turns: number;
    tokens: number | null;
    toolCalls: number;
    failureRate: number | null;
    peakContextPct: number | null;
  }[];
  turns: number;
  tokens: number | null;
}

const pick = (row: UsageGroup | UsageTotals) => ({
  sessions: row.sessions,
  turns: row.turns,
  tokens: row.tokens,
  toolCalls: row.toolCalls,
  failureRate: row.failureRate,
  peakContextPct: row.peakContextPct,
});

/** Today's turns and tokens per adapter (local calendar day). */
export function readSidebarUsageToday(db: AccDatabase, now = new Date()): SidebarUsageData {
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const range: UsageRange = { from: today, to: today };
  const summary = readUsageSummary(db, range);
  return {
    agents: summary.byAgent.map((row) => ({ id: row.key, ...pick(row) })),
    turns: summary.totals.turns,
    tokens: summary.totals.tokens,
  };
}

/** Sessions and MCP calls since local midnight. `onQuery` lets a caller count the statements. */
export function readTelemetryToday(db: AccDatabase, now = new Date(), onQuery?: () => void): { sessionsToday: number; mcpCallsToday: number } {
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const one = (sql: string) => {
    onQuery?.();
    return Number((db.$sqlite.prepare(sql).get(since) as { n: number }).n);
  };
  return {
    sessionsToday: one('SELECT count(*) AS n FROM agent_sessions WHERE started_at >= ?'),
    mcpCallsToday: one('SELECT count(*) AS n FROM mcp_calls WHERE ts >= ?'),
  };
}

/** Newest sessions for the palette. */
export async function readRecentSessionEntries(db: AccDatabase, limit = 5): Promise<{ id: string; tool: string }[]> {
  return (await listSessions(db, { limit })).map((s) => ({ id: s.id, tool: s.targetId }));
}
