/*
 * Payloads of the dashboard view routes (GET /api/v1/overview and GET /api/v1/hooks/health).
 * This file holds types only, so browser code (apps/dashboard) can import it without pulling in Node modules.
 * The shaping lives in the CLI package, which this one cannot import; the host injects it as DashboardServices.
 */

export type OverviewRepoStatus = 'drift' | 'synced' | 'running' | 'error' | 'disabled';
export type BudgetLevel = 'ok' | 'warn' | 'over';

/** Cached context-budget total of one workspace: the adapter with the largest estimate. */
export interface OverviewBudget {
  agentId: string;
  total: number;
  level: BudgetLevel;
  computedAt: string;
}

export interface OverviewRepo {
  id: string;
  status: OverviewRepoStatus;
  drift: number;
  /** Rules that resolve to on for this workspace. */
  rulesOn: number;
  lastSyncAt: string | null;
  /** Null until the workspace has been measured once. */
  budget: OverviewBudget | null;
}

export type OverviewFeedItem =
  | { kind: 'run'; id: string; at: string; ok: boolean; workspaceId: string; files: number; rulesVersion: string }
  | { kind: 'session'; id: string; at: string; tool: string; repo: string; gotRules: boolean; calls: number }
  | { kind: 'switch'; id: string; at: string; workspaceId: string | null; to: 'on' | 'off' | 'inherit' };

/** Everything the Overview page renders, already reduced on the server. */
export interface OverviewReport {
  nowMs: number;
  rulesVersion: string | null;
  machineId: string | null;
  repos: OverviewRepo[];
  /** Open drift: files still differing from what ACC wrote, and the workspaces they are in. */
  drift: { files: number; repos: string[] };
  /** Tools whose hooks are installed but never fired, with the workspaces affected. */
  silentHooks: { tool: string; repos: string[] }[];
  /** Sessions whose last activity is in the last 7 local days. */
  week: { sessions: number; withRules: number; locked: number };
  rules: { total: number; shared: number };
  /** Newest first, at most 8: sync runs, sessions and switch changes. */
  feed: OverviewFeedItem[];
}

export type HookRowStatus = 'ok' | 'bad' | 'off';

/** One row of the hook health table (`acc hooks status`), for the tools switched on. */
export interface HookHealthRow {
  tool: string;
  repo: string;
  /** Kiro only: IDE and kiro-cli are reported as separate rows. */
  surface: 'ide' | 'cli' | null;
  scope: 'workspace' | 'user' | null;
  lastSeenAt: string | null;
  p95Ms: number | null;
  status: HookRowStatus;
  /** Dictionary key suffix for the "what to do" cell. */
  todo: 'none' | 't1' | 't2' | 't3' | 't4' | 't5' | 't6';
  problem: string | null;
}

export interface HookHealthReport {
  rows: HookHealthRow[];
}

/** View readers the host injects. Each resolves null when it cannot answer; the route then says 503. */
export interface DashboardServices {
  overview(): Promise<OverviewReport | null>;
  hookHealth(): Promise<HookHealthReport | null>;
}
