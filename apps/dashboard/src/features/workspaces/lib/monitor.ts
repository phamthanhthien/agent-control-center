import type { WorkspacesResponse } from '@acc/server-client/browser';

/*
 * The monitor read of apps/web (lib/server/monitor.ts) as far as the Workspaces pages use it, reduced from
 * GET /api/v1/workspaces (workspaces, runs, drift events, drifting files). What the browser cannot see stays out: whether
 * the folder exists and its git branch (`pathMissing` is false and `branch` null), and which rules are critical (a drift
 * event is `critical` only when the server flags it, else `generated`).
 */

export type RepoStatus = 'drift' | 'synced' | 'running' | 'error' | 'disabled';
export type DriftFlag = 'bootstrap' | 'critical' | 'mcp' | 'generated';

export type MDrift = WorkspacesResponse['drift'][number] & { flag: DriftFlag };
export type MRun = WorkspacesResponse['runs'][number];

export interface MRepo {
  id: string;
  path: string;
  displayPath: string;
  delivery: string;
  contentMode: string;
  status: RepoStatus;
  drift: number;
  managed: number;
  skipped: number;
  adapters: string[];
  rulesVersion: string | null;
  lastMachine: string | null;
  lastSyncAt: string | null;
  pathMissing: boolean;
  branch: string | null;
  /** The owner turned the workspace off: sync skips it. */
  disabled: boolean;
  /** Project-only mode is on: global rules, skills and memories stay out of this repo. */
  projectOnly: boolean;
}

export interface MTarget {
  id: string;
  enabled: boolean;
}

export interface MonitorData {
  nowMs: number;
  rulesVersion: string | null;
  /** Every workspace id, also when the read was narrowed to one workspace. */
  repoIds: string[];
  repos: MRepo[];
  runs: MRun[];
  driftFiles: { workspaceId: string; path: string }[];
  drift: MDrift[];
  targets: MTarget[];
}

function flagOf(path: string): DriftFlag {
  if (path.includes('bootstrap')) return 'bootstrap';
  if (/mcp\.json$/.test(path)) return 'mcp';
  return 'generated';
}

/** Drift events that are still open: not resolved, and the file on disk still differs from what ACC wrote. */
export function openDrift(data: Pick<MonitorData, 'drift' | 'driftFiles'>, workspaceId?: string): MDrift[] {
  const stillDrifting = new Set(data.driftFiles.map((file) => `${file.workspaceId}\0${file.path}`));
  return data.drift.filter((d) => !d.resolvedAt && (!workspaceId || d.workspaceId === workspaceId) && stillDrifting.has(`${d.workspaceId}\0${d.path}`));
}

/** The monitor of apps/web for one reading of GET /api/v1/workspaces. `targets` come from GET /api/v1/integrations/targets. */
export function toMonitor(core: WorkspacesResponse, nowMs: number, targets: MTarget[] = []): MonitorData {
  const runs = core.runs;
  const repos: MRepo[] = core.workspaces.map((ws) => {
    // Runs come newest first, so the first run of a workspace is its latest.
    const latest = runs.find((run) => run.workspaceId === ws.id);
    let status: RepoStatus = 'synced';
    if (ws.disabled) status = 'disabled';
    else if (ws.drift > 0) status = 'drift';
    else if (latest && latest.result !== 'ok' && latest.result !== 'running') status = 'error';
    else if (latest?.result === 'running') status = 'running';
    else if (!latest && ws.files === 0) status = 'disabled';
    return {
      id: ws.id,
      path: ws.path,
      displayPath: ws.path,
      delivery: ws.delivery,
      contentMode: ws.contentMode,
      status,
      drift: ws.drift,
      managed: ws.managed + ws.drift,
      skipped: ws.skipped,
      adapters: ws.adapters,
      rulesVersion: latest?.rulesVersion ?? null,
      lastMachine: latest?.machineId ?? null,
      lastSyncAt: latest?.startedAt ?? null,
      pathMissing: false,
      branch: null,
      disabled: ws.disabled,
      projectOnly: ws.projectOnly,
    };
  });
  return {
    nowMs,
    rulesVersion: runs[0]?.rulesVersion ?? null,
    repoIds: core.ids,
    repos,
    runs,
    driftFiles: core.driftFiles,
    drift: core.drift.map((row) => ({ ...row, flag: flagOf(row.path) })),
    targets,
  };
}
