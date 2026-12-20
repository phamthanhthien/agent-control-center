import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  evaluateBudget,
  heuristicEstimator,
  stamp,
  type AgentSummary,
  type BudgetEvaluation,
  type BudgetItem,
  type BudgetPart,
  type BudgetThresholds,
  type ProjectOnlySetting,
  type TokenEstimator,
  withEstimator,
} from '@acc/core';
import {
  NEVER_USED_DAYS,
  closeDatabase,
  handoffSettings,
  hasRecordedCalls,
  lastUsedArtifacts,
  memorySettings,
  openDatabase,
  previewInject,
  readBudgetCache,
  readBudgetThresholds,
  readGatewayServerTokens,
  gatewayState,
  type GatewayState,
  readProjectOnly,
  readSwitches,
  saveBudgetSnapshot,
  setLoadOverride,
  writeBudgetCache,
  type AccDatabase,
} from '@acc/db';
import { accToolDescriptors } from '@acc/mcp';
import { applySwitchChanges } from '../commands/switches.js';
import { accHome, resolveAccRoot, syncRepo, type SyncResult } from '../commands/engine.js';
import { planAgentBudgets } from './plan.js';

export interface BudgetItemReport extends BudgetItem {
  /** ISO time of the last recorded use (rules and skills only), or null. */
  lastUsedAt: string | null;
  uses: number;
  /** Loaded for 14+ days with no recorded use. */
  neverUsed: boolean;
}

export interface AgentReport {
  agentId: string;
  parts: Record<BudgetPart, number>;
  total: number;
  levels: BudgetEvaluation['levels'];
  warnings: BudgetEvaluation['warnings'];
  items: BudgetItemReport[];
}

export interface BudgetReport {
  workspaceId: string;
  computedAt: string;
  estimator: string;
  contentMode: string;
  thresholds: BudgetThresholds;
  agents: AgentReport[];
  gateway?: {
    mode: 'on' | 'off';
    agents: { agentId: string; plannedTokens: number; nativeTokens: number; savedTokens: number }[];
    items: { kind: string; id: string; nativeTokens: number }[];
    runtime: { sessions: number; medianFetchTokens: number } | null;
  };
  onDemand: { kind: 'rule' | 'skill'; id: string }[];
  /** Project-only mode as the numbers were measured. */
  projectOnly: ProjectOnlySetting;
  inject: { memory: boolean; handoff: boolean };
  /** At least one MCP call was recorded for this workspace: without it "never used" proves nothing. */
  hasCalls: boolean;
  neverUsedDays: number;
}

export interface BudgetOptions {
  accRoot?: string;
  now?: number;
  estimator?: TokenEstimator;
  /** Skip the cache and recompute. */
  fresh?: boolean;
}

export interface Measured {
  report: BudgetReport;
  plan: SyncResult;
}

function dbFile(): string {
  return path.join(accHome(), 'acc.db');
}

function withDb<T>(fn: (db: AccDatabase) => T): T {
  const db = openDatabase(dbFile());
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

function workspacePath(db: AccDatabase, workspaceId: string): string {
  const row = db.$sqlite.prepare('SELECT path FROM workspaces WHERE id = ?').get(workspaceId) as { path: string } | undefined;
  if (!row) throw new Error(`Unknown workspace: ${workspaceId}`);
  return row.path;
}

/** Everything that changes a budget, hashed. A new sync, switch, override, limit, memory or registry edit gives a new one. */
export function fingerprintOf(db: AccDatabase, workspaceId: string, accRoot: string, estimator: TokenEstimator, now: number): string {
  const one = <T>(sql: string, ...params: string[]): T => db.$sqlite.prepare(sql).get(...params) as T;
  const parts = {
    estimator: estimator.id,
    day: new Date(now).toISOString().slice(0, 10),
    sync: one('SELECT COUNT(*) AS n, MAX(started_at) AS at FROM sync_runs WHERE workspace_id = ?', workspaceId),
    switches: readSwitches(db),
    overrides: gatewayState(db, workspaceId),
    catalog: readGatewayServerTokens(db),
    listed: one('SELECT MAX(listed_at) AS at FROM gateway_servers'),
    library: stamp([path.join(accHome(), 'library')]),
    projectOnly: readProjectOnly(db, workspaceId),
    thresholds: readBudgetThresholds(db),
    memories: one('SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM memories'),
    handoffs: one('SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM handoffs WHERE workspace_id = ?', workspaceId),
    inject: { memory: memorySettings(db, workspaceId).inject, handoff: handoffSettings(db, workspaceId).inject },
    calls: one('SELECT COUNT(*) AS n, MAX(ts) AS at FROM mcp_calls WHERE workspace_id = ?', workspaceId),
    registry: stamp([path.join(accRoot, 'registry'), path.join(accRoot, 'acc.config.yaml'), path.join(accHome(), 'project', workspaceId)]),
  };
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
}

function readSkillDir(dir: string): string | null {
  try {
    return readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
  } catch {
    return null;
  }
}

/** Plan and measure. Hypothetical sets (`loadOverrides`, `assumeOff`) give a preview: nothing is cached or stored. */
export async function measureBudget(
  workspaceId: string,
  options: BudgetOptions & {
    gateway?: GatewayState;
    assumeDelivery?: 'native';
    loadOverrides?: { kind: 'rule' | 'skill'; id: string }[];
    assumeOff?: { kind: 'rule' | 'skill'; id: string }[];
    /** Plan with this project-only setting instead of the stored one. */
    projectOnly?: ProjectOnlySetting;
  } = {}
): Promise<Measured> {
  const estimator = withEstimator(options.estimator ?? heuristicEstimator);
  const now = options.now ?? Date.now();
  const stored = withDb((db) => ({
    repo: workspacePath(db, workspaceId),
    thresholds: readBudgetThresholds(db),
    injectMemory: memorySettings(db, workspaceId).inject,
    injectHandoff: handoffSettings(db, workspaceId).inject,
  }));
  const accRoot = options.accRoot ?? resolveAccRoot(stored.repo);
  const plan = await syncRepo(stored.repo, {
    dryRun: true,
    detail: true,
    accRoot,
    installTools: false,
    ...(options.gateway ? { gateway: options.gateway } : {}),
    ...(options.assumeDelivery ? { assumeDelivery: options.assumeDelivery } : {}),
    ...(options.loadOverrides ? { loadOverrides: options.loadOverrides } : {}),
    ...(options.assumeOff ? { assumeOff: options.assumeOff } : {}),
    ...(options.projectOnly ? { projectOnly: options.projectOnly } : {}),
  });
  const facts = plan.facts;
  if (!facts) throw new Error('The sync plan carried no facts');
  const tools = await accToolDescriptors(accRoot);
  const accTools = { count: tools.length, tokens: tools.reduce((sum, tool) => sum + estimator.estimate(JSON.stringify(tool)), 0) };
  const block = withDb((db) => previewInject(db, workspaceId, { now, ...(options.projectOnly ? { projectOnly: options.projectOnly } : {}) }));
  const inject = {
    profile: stored.injectMemory ? block.profile : '',
    memory: stored.injectMemory ? block.memory : '',
    handoff: stored.injectHandoff ? block.handoff : '',
  };
  // What each listed gateway server costs natively, from the catalog; a server never listed keeps the flat estimate.
  const serverTokens = withDb((db) => readGatewayServerTokens(db));
  const summaries: AgentSummary[] = planAgentBudgets({ files: plan.files, facts, estimator, accTools, inject, readSkill: readSkillDir, serverTokens });
  const ruleSkillItems = summaries.flatMap((summary) => summary.items.filter((item) => item.kind === 'rule' || item.kind === 'skill'));
  const loaded = [...new Map(ruleSkillItems.map((item) => [`${item.kind}:${item.id}`, { kind: item.kind as 'rule' | 'skill', id: item.id }])).values()];
  const { used, calls, since } = withDb((db) => ({
    used: lastUsedArtifacts(db, workspaceId),
    calls: hasRecordedCalls(db, workspaceId),
    since: db.$sqlite.prepare('SELECT MIN(started_at) AS at FROM sync_runs WHERE workspace_id = ?').get(workspaceId) as { at: string | null } | undefined,
  }));
  const old = since?.at ? now - Date.parse(since.at) >= NEVER_USED_DAYS * 86_400_000 : false;
  const agents: AgentReport[] = summaries.map((summary) => {
    const evaluation = evaluateBudget(summary, stored.thresholds);
    return {
      agentId: summary.agentId,
      parts: summary.parts,
      total: summary.total,
      levels: evaluation.levels,
      warnings: evaluation.warnings,
      items: summary.items.map((item) => {
        const use = item.kind === 'rule' || item.kind === 'skill' ? used.get(`${item.kind}:${item.id}`) : undefined;
        const tracked = item.kind === 'rule' || item.kind === 'skill';
        return {
          ...item,
          lastUsedAt: use?.at ?? null,
          uses: use?.count ?? 0,
          neverUsed: tracked && old && !use && loaded.some((entry) => entry.id === item.id),
        };
      }),
    };
  });
  const report: BudgetReport = {
    workspaceId,
    computedAt: new Date(now).toISOString(),
    estimator: estimator.id,
    contentMode: facts.contentMode,
    thresholds: stored.thresholds,
    agents,
    onDemand: facts.onDemand,
    projectOnly: facts.projectOnly,
    inject: { memory: stored.injectMemory, handoff: stored.injectHandoff },
    hasCalls: calls,
    neverUsedDays: NEVER_USED_DAYS,
  };
  if (!options.assumeDelivery) {
    const native = await measureBudget(workspaceId, { ...options, assumeDelivery: 'native' });
    const totals = withDb(
      (db) =>
        db.$sqlite
          .prepare(
            `SELECT SUM(result_tokens) AS tokens FROM mcp_calls WHERE workspace_id=? AND ts>=? AND session_id IS NOT NULL AND result_tokens IS NOT NULL AND (tool GLOB 'find_*' OR tool GLOB 'get_*' OR tool='call_tool') GROUP BY session_id ORDER BY tokens`
          )
          .all(workspaceId, new Date(now - 14 * 86400000).toISOString()) as { tokens: number }[]
    );
    const n = totals.length;
    report.gateway = {
      mode: facts.gateway?.mode ?? 'off',
      agents: agents.map((a) => {
        const nativeTokens = native.report.agents.find((b) => b.agentId === a.agentId)?.total ?? 0;
        return { agentId: a.agentId, plannedTokens: a.total, nativeTokens, savedTokens: nativeTokens - a.total };
      }),
      items: (facts.inventory ?? [])
        .filter((i) => i.delivery === 'gateway')
        .map(({ kind, id }) => ({
          kind,
          id,
          nativeTokens: Math.max(
            0,
            ...native.report.agents.flatMap((a) => a.items.filter((t) => t.id === id && t.kind === (kind === 'mcp' ? 'mcp-server' : kind)).map((t) => t.tokens))
          ),
        }))
        .sort((a, b) => b.nativeTokens - a.nativeTokens),
      runtime: n ? { sessions: n, medianFetchTokens: ((totals[Math.floor(n / 2)]?.tokens ?? 0) + (totals[Math.floor((n - 1) / 2)]?.tokens ?? 0)) / 2 } : null,
    };
    const runtime = report.gateway.runtime;
    if (report.gateway.mode === 'on' && runtime) {
      for (const savings of report.gateway.agents) {
        if (runtime.medianFetchTokens > savings.savedTokens)
          agents
            .find((a) => a.agentId === savings.agentId)
            ?.warnings.push({ code: 'gateway', level: 'warn', tokens: runtime.medianFetchTokens, limit: savings.savedTokens });
      }
    }
  }
  return { report, plan };
}

/** The budget of a workspace: from the cache when nothing changed, else computed, cached and snapshotted for today. */
export async function budgetReport(workspaceId: string, options: BudgetOptions = {}): Promise<BudgetReport> {
  const estimator = withEstimator(options.estimator ?? heuristicEstimator);
  const now = options.now ?? Date.now();
  const repo = withDb((db) => workspacePath(db, workspaceId));
  const accRoot = options.accRoot ?? resolveAccRoot(repo);
  const fingerprint = withDb((db) => fingerprintOf(db, workspaceId, accRoot, estimator, now));
  if (!options.fresh) {
    const hit = withDb((db) => readBudgetCache<BudgetReport>(db, workspaceId, fingerprint));
    if (hit) return hit.payload;
  }
  const { report } = await measureBudget(workspaceId, { ...options, accRoot, now });
  withDb((db) => {
    writeBudgetCache(db, workspaceId, fingerprint, report, new Date(now));
    for (const agent of report.agents) saveBudgetSnapshot(db, workspaceId, agent.agentId, agent.parts, new Date(now));
  });
  return report;
}

export type BudgetAction = 'on-demand' | 'restore' | 'disable';

export interface BudgetChange {
  action: BudgetAction;
  kind: 'rule' | 'skill';
  id: string;
}

export interface BudgetPreview {
  change: BudgetChange;
  /** Per agent: total tokens now and after the change. */
  agents: { agentId: string; before: number; after: number; parts: { before: Record<BudgetPart, number>; after: Record<BudgetPart, number> } }[];
  /** Files the next sync would delete or take ACC's part out of. */
  files: { path: string; status: string; targetId: string }[];
}

/** Why a change cannot be made, or null. */
export function changeProblem(report: BudgetReport, change: BudgetChange): string | null {
  const item = report.agents.flatMap((agent) => agent.items).find((entry) => entry.kind === change.kind && entry.id === change.id);
  if (change.action === 'restore')
    return report.onDemand.some((entry) => entry.kind === change.kind && entry.id === change.id)
      ? null
      : `${change.kind} ${change.id} is not loaded on demand here`;
  if (!item) return `${change.kind} ${change.id} is not in this workspace's context`;
  if (!item.movable) return `${change.kind} ${change.id} cannot be changed here (locked, or owned by another tool)`;
  return null;
}

function hypothetical(
  current: BudgetReport,
  change: BudgetChange
): { loadOverrides?: { kind: 'rule' | 'skill'; id: string }[]; assumeOff?: { kind: 'rule' | 'skill'; id: string }[] } {
  const same = (entry: { kind: string; id: string }): boolean => entry.kind === change.kind && entry.id === change.id;
  if (change.action === 'on-demand') return { loadOverrides: [...current.onDemand.filter((entry) => !same(entry)), { kind: change.kind, id: change.id }] };
  if (change.action === 'restore') return { loadOverrides: current.onDemand.filter((entry) => !same(entry)) };
  return { assumeOff: [{ kind: change.kind, id: change.id }] };
}

/** What a change would do to the numbers and the files, without storing or writing anything. */
export async function previewBudgetChange(workspaceId: string, change: BudgetChange, options: BudgetOptions = {}): Promise<BudgetPreview> {
  const before = await budgetReport(workspaceId, options);
  const problem = changeProblem(before, change);
  if (problem) throw new Error(problem);
  const { report: after, plan } = await measureBudget(workspaceId, { ...options, ...hypothetical(before, change) });
  return {
    change,
    agents: before.agents.map((agent) => {
      const next = after.agents.find((entry) => entry.agentId === agent.agentId);
      return {
        agentId: agent.agentId,
        before: agent.total,
        after: next?.total ?? agent.total,
        parts: { before: agent.parts, after: next?.parts ?? agent.parts },
      };
    }),
    files: plan.files
      .filter((file) => file.status === 'remove' || file.status === 'clean')
      .map((file) => ({ path: file.path, status: file.status, targetId: file.targetId })),
  };
}

export interface BudgetApplied {
  report: BudgetReport;
  message: string;
}

/** Store the change and run the sync that makes it real. Disable goes through the ordinary workspace switch. */
export async function applyBudgetChange(workspaceId: string, change: BudgetChange, options: BudgetOptions = {}): Promise<BudgetApplied> {
  const before = await budgetReport(workspaceId, options);
  const problem = changeProblem(before, change);
  if (problem) throw new Error(problem);
  if (change.action === 'disable') {
    await applySwitchChanges([{ kind: change.kind, id: change.id, workspaceId, state: 'off' }], { source: 'api' });
  } else {
    const repo = withDb((db) => {
      setLoadOverride(
        db,
        workspaceId,
        change.kind,
        change.id,
        change.action === 'on-demand' ? 'on-demand' : before.gateway?.mode === 'on' ? 'pinned' : 'inherit'
      );
      return workspacePath(db, workspaceId);
    });
    await syncRepo(repo, { ...(options.accRoot ? { accRoot: options.accRoot } : {}) });
  }
  const report = await budgetReport(workspaceId, { ...options, fresh: true });
  const verb =
    change.action === 'on-demand' ? 'now loads on demand' : change.action === 'restore' ? 'is written as a file again' : 'is switched off for this workspace';
  return { report, message: `${change.kind} ${change.id} ${verb}.` };
}
