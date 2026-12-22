import { DEFAULT_THRESHOLDS, THRESHOLD_KEYS, type BudgetPart, type BudgetThresholds } from '@acc/core';
import type { AccDatabase } from '../client.js';

/*
 * Storage of the context budget: per-workspace load overrides, the thresholds, the daily snapshots, the cached result
 * and the use of rules and skills. The numbers themselves are computed in @acc/cli from the sync plan.
 */

export type LoadKind = 'rule' | 'skill' | 'mcp' | 'agent';
export type LoadChoice = 'on-demand' | 'pinned' | 'inherit';

export interface LoadOverride {
  kind: LoadKind;
  artifactId: string;
}

/** Rules and skills this workspace loads on demand (through the MCP server) instead of writing them as files. */
export function readLoadOverrides(db: AccDatabase, workspaceId: string): LoadOverride[] {
  const rows = db.$sqlite
    .prepare("SELECT kind, artifact_id FROM workspace_load_overrides WHERE workspace_id = ? AND mode = 'on-demand' ORDER BY kind, artifact_id")
    .all(workspaceId) as { kind: LoadKind; artifact_id: string }[];
  return rows.map((row) => ({ kind: row.kind, artifactId: row.artifact_id }));
}

/** Every override of every workspace, for lint and the dashboard. */
export function readAllLoadOverrides(db: AccDatabase): (LoadOverride & { workspaceId: string })[] {
  const rows = db.$sqlite
    .prepare("SELECT workspace_id, kind, artifact_id FROM workspace_load_overrides WHERE mode = 'on-demand' ORDER BY workspace_id, kind, artifact_id")
    .all() as { workspace_id: string; kind: LoadKind; artifact_id: string }[];
  return rows.map((row) => ({ workspaceId: row.workspace_id, kind: row.kind, artifactId: row.artifact_id }));
}

/** Returns true when the stored choice changed. */
export function setLoadOverride(db: AccDatabase, workspaceId: string, kind: LoadKind, artifactId: string, choice: LoadChoice, now = new Date()): boolean {
  const has = db.$sqlite
    .prepare('SELECT mode FROM workspace_load_overrides WHERE workspace_id = ? AND kind = ? AND artifact_id = ?')
    .get(workspaceId, kind, artifactId);
  if (choice === 'inherit') {
    if (!has) return false;
    db.$sqlite.prepare('DELETE FROM workspace_load_overrides WHERE workspace_id = ? AND kind = ? AND artifact_id = ?').run(workspaceId, kind, artifactId);
    return true;
  }
  if ((has as { mode: string } | undefined)?.mode === choice) return false;
  if (kind === 'rule' && artifactId === 'acc-bootstrap') throw new Error('Locked rule');
  db.$sqlite
    .prepare(
      'INSERT INTO workspace_load_overrides (workspace_id, kind, artifact_id, mode, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(workspace_id,kind,artifact_id) DO UPDATE SET mode=excluded.mode, updated_at=excluded.updated_at'
    )
    .run(workspaceId, kind, artifactId, choice, now.toISOString());
  return true;
}

export function readBudgetThresholds(db: AccDatabase): BudgetThresholds {
  const rows = db.$sqlite.prepare('SELECT key, value FROM context_budget_settings').all() as { key: string; value: string }[];
  const out: BudgetThresholds = { ...DEFAULT_THRESHOLDS };
  for (const row of rows) {
    const key = row.key as keyof BudgetThresholds;
    const value = Number(row.value);
    if ((THRESHOLD_KEYS as readonly string[]).includes(key) && Number.isFinite(value) && value >= 0) out[key] = Math.floor(value);
  }
  return out;
}

/** A limit of 0 switches that check off. */
export function setBudgetThreshold(db: AccDatabase, key: keyof BudgetThresholds, value: number, now = new Date()): void {
  if (!(THRESHOLD_KEYS as readonly string[]).includes(key)) throw new Error(`Unknown budget limit: ${String(key)}`);
  if (!Number.isFinite(value) || value < 0 || value > 10_000_000) throw new Error('A budget limit is a whole number from 0 to 10000000 (0 switches it off)');
  db.$sqlite
    .prepare(
      'INSERT INTO context_budget_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    )
    .run(key, String(Math.floor(value)), now.toISOString());
}

export function resetBudgetThresholds(db: AccDatabase): void {
  db.$sqlite.prepare('DELETE FROM context_budget_settings').run();
}

export interface BudgetSnapshotRow {
  day: string;
  workspaceId: string;
  agentId: string;
  part: BudgetPart;
  tokens: number;
}

/** One row per day, workspace, agent and part. A later call on the same day replaces the numbers. */
export function saveBudgetSnapshot(db: AccDatabase, workspaceId: string, agentId: string, parts: Record<BudgetPart, number>, now = new Date()): void {
  const day = now.toISOString().slice(0, 10);
  const upsert = db.$sqlite.prepare(
    `INSERT INTO context_budget_snapshots (day, workspace_id, agent_id, part, tokens) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (day, workspace_id, agent_id, part) DO UPDATE SET tokens = excluded.tokens`
  );
  for (const [part, tokens] of Object.entries(parts)) upsert.run(day, workspaceId, agentId, part, tokens);
}

export function listBudgetSnapshots(db: AccDatabase, workspaceId: string, options: { agentId?: string; sinceDay?: string } = {}): BudgetSnapshotRow[] {
  const where = ['workspace_id = ?'];
  const params: string[] = [workspaceId];
  if (options.agentId) {
    where.push('agent_id = ?');
    params.push(options.agentId);
  }
  if (options.sinceDay) {
    where.push('day >= ?');
    params.push(options.sinceDay);
  }
  const rows = db.$sqlite
    .prepare(`SELECT day, workspace_id, agent_id, part, tokens FROM context_budget_snapshots WHERE ${where.join(' AND ')} ORDER BY day, agent_id, part`)
    .all(...params) as { day: string; workspace_id: string; agent_id: string; part: BudgetPart; tokens: number }[];
  return rows.map((row) => ({ day: row.day, workspaceId: row.workspace_id, agentId: row.agent_id, part: row.part, tokens: row.tokens }));
}

/** The cached result of one workspace, only when it was stored for this fingerprint. */
export function readBudgetCache<T = unknown>(db: AccDatabase, workspaceId: string, fingerprint: string): { payload: T; computedAt: string } | null {
  const row = db.$sqlite.prepare('SELECT fingerprint, computed_at, payload_json FROM context_budget_cache WHERE workspace_id = ?').get(workspaceId) as
    { fingerprint: string; computed_at: string; payload_json: string } | undefined;
  if (!row || row.fingerprint !== fingerprint) return null;
  try {
    return { payload: JSON.parse(row.payload_json) as T, computedAt: row.computed_at };
  } catch {
    return null;
  }
}

/** The cached result whatever its fingerprint: for pages that must not compute (the overview). */
export function readBudgetCacheAny<T = unknown>(db: AccDatabase, workspaceId: string): { payload: T; computedAt: string } | null {
  const row = db.$sqlite.prepare('SELECT computed_at, payload_json FROM context_budget_cache WHERE workspace_id = ?').get(workspaceId) as
    { computed_at: string; payload_json: string } | undefined;
  if (!row) return null;
  try {
    return { payload: JSON.parse(row.payload_json) as T, computedAt: row.computed_at };
  } catch {
    return null;
  }
}

export function writeBudgetCache(db: AccDatabase, workspaceId: string, fingerprint: string, payload: unknown, now = new Date()): void {
  db.$sqlite
    .prepare(
      `INSERT INTO context_budget_cache (workspace_id, fingerprint, computed_at, payload_json) VALUES (?, ?, ?, ?)
       ON CONFLICT (workspace_id) DO UPDATE SET fingerprint = excluded.fingerprint, computed_at = excluded.computed_at, payload_json = excluded.payload_json`
    )
    .run(workspaceId, fingerprint, now.toISOString(), JSON.stringify(payload));
}

export interface ArtifactUse {
  /** ISO time of the latest call that named the artifact. */
  at: string;
  count: number;
}

const USE_KIND: Record<string, LoadKind> = { get_rules: 'rule', get_skill: 'skill', get_prompt: 'skill' };

/**
 * Last use of rules and skills in one workspace, from `mcp_calls` (keys are `rule:<id>` and `skill:<id>`). A `get_rules`
 * call names every rule it lists, bodies or not, so a rule counts as used whenever any `get_rules` ran; skills are exact.
 * Only calls recorded while telemetry was on are here.
 */
export function lastUsedArtifacts(db: AccDatabase, workspaceId: string): Map<string, ArtifactUse> {
  const rows = db.$sqlite
    .prepare(
      `SELECT c.tool AS tool, j.value AS id, MAX(c.ts) AS at, COUNT(*) AS n
         FROM mcp_calls c, json_each(c.artifact_ids_json) j
        WHERE c.workspace_id = ? AND c.tool IN ('get_rules', 'get_skill', 'get_prompt') AND c.artifact_ids_json IS NOT NULL
        GROUP BY c.tool, j.value`
    )
    .all(workspaceId) as { tool: string; id: string; at: string; n: number }[];
  const out = new Map<string, ArtifactUse>();
  for (const row of rows) {
    const kind = USE_KIND[row.tool];
    if (!kind || typeof row.id !== 'string') continue;
    const key = `${kind}:${row.id}`;
    const before = out.get(key);
    out.set(key, { at: before && before.at > row.at ? before.at : row.at, count: (before?.count ?? 0) + row.n });
  }
  return out;
}

/** When ACC first wrote files for the workspace. */
export function firstSyncAt(db: AccDatabase, workspaceId: string): string | null {
  const row = db.$sqlite.prepare('SELECT MIN(started_at) AS at FROM sync_runs WHERE workspace_id = ?').get(workspaceId) as { at: string | null } | undefined;
  return row?.at ?? null;
}

export const NEVER_USED_DAYS = 14;

/** Keys (`rule:<id>`) of items that were loaded for 14+ days (the workspace was first synced that long ago) and never recorded as used. */
export function neverUsedIds(db: AccDatabase, workspaceId: string, items: { kind: LoadKind; id: string }[], now = Date.now()): Set<string> {
  const since = firstSyncAt(db, workspaceId);
  if (!since || now - Date.parse(since) < NEVER_USED_DAYS * 86_400_000) return new Set();
  const used = lastUsedArtifacts(db, workspaceId);
  return new Set(items.map((item) => `${item.kind}:${item.id}`).filter((key) => !used.has(key)));
}

/** True when any call was recorded for the workspace: without telemetry "never used" proves nothing. */
export function hasRecordedCalls(db: AccDatabase, workspaceId: string): boolean {
  return db.$sqlite.prepare('SELECT 1 AS one FROM mcp_calls WHERE workspace_id = ? LIMIT 1').get(workspaceId) !== undefined;
}

export interface BudgetTrendPoint {
  day: string;
  total: number;
}

const TREND_DAYS = 30;

/** Per agent, one point per day with a snapshot over the last 30 days (tokens summed over the parts), oldest first. */
export function readBudgetTrend(db: AccDatabase, workspaceId: string, now: Date = new Date()): Record<string, BudgetTrendPoint[]> {
  const sinceDay = new Date(now.getTime() - TREND_DAYS * 86_400_000).toISOString().slice(0, 10);
  const byAgentDay = new Map<string, Map<string, number>>();
  for (const row of listBudgetSnapshots(db, workspaceId, { sinceDay })) {
    const days = byAgentDay.get(row.agentId) ?? new Map<string, number>();
    days.set(row.day, (days.get(row.day) ?? 0) + row.tokens);
    byAgentDay.set(row.agentId, days);
  }
  const trend: Record<string, BudgetTrendPoint[]> = {};
  for (const [agent, days] of byAgentDay) trend[agent] = [...days].sort((a, b) => a[0].localeCompare(b[0])).map(([day, total]) => ({ day, total }));
  return trend;
}
