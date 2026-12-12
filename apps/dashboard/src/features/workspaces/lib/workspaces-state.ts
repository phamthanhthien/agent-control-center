import type { WorkspacesResponse } from '@acc/server-client/browser';

/*
 * What the Workspaces pages show, reduced from GET /api/v1/workspaces (the same rules as the monitor read of apps/web):
 * a status per workspace, the open drift events, and the filter and sort of the list.
 */

export type RepoStatus = 'drift' | 'synced' | 'running' | 'error' | 'disabled';
export type Drift = WorkspacesResponse['drift'][number];

export interface Repo {
  id: string;
  path: string;
  delivery: string;
  contentMode: string;
  disabled: boolean;
  projectOnly: boolean;
  files: number;
  drift: number;
  adapters: string[];
  status: RepoStatus;
  rulesVersion: string | null;
  lastMachine: string | null;
  lastSyncAt: string | null;
}

/** Status of a workspace: switched off, drifting, last sync failed or running, or synced. */
export function statusOf(row: { disabled: boolean; drift: number; files: number }, latest: { result: string } | undefined): RepoStatus {
  if (row.disabled) return 'disabled';
  if (row.drift > 0) return 'drift';
  if (latest && latest.result !== 'ok' && latest.result !== 'running') return 'error';
  if (latest?.result === 'running') return 'running';
  if (!latest && row.files === 0) return 'disabled';
  return 'synced';
}

export function toRepos(core: Pick<WorkspacesResponse, 'workspaces' | 'runs'>): Repo[] {
  // Runs come newest first, so the first run of a workspace is its latest.
  const latest = new Map<string, WorkspacesResponse['runs'][number]>();
  for (const run of core.runs) if (!latest.has(run.workspaceId)) latest.set(run.workspaceId, run);
  return core.workspaces.map((row) => {
    const run = latest.get(row.id);
    return {
      id: row.id,
      path: row.path,
      delivery: row.delivery,
      contentMode: row.contentMode,
      disabled: row.disabled,
      projectOnly: row.projectOnly,
      files: row.files,
      drift: row.drift,
      adapters: row.adapters,
      status: statusOf(row, run),
      rulesVersion: run?.rulesVersion ?? null,
      lastMachine: run?.machineId ?? null,
      lastSyncAt: run?.startedAt ?? null,
    };
  });
}

/** Drift events that are still open: not resolved, and the file still differs from what ACC wrote. */
export function openDrift(core: Pick<WorkspacesResponse, 'drift' | 'driftFiles'>, workspaceId?: string): Drift[] {
  const stillDrifting = new Set(core.driftFiles.map((file) => `${file.workspaceId}\0${file.path}`));
  return core.drift.filter((d) => !d.resolvedAt && (!workspaceId || d.workspaceId === workspaceId) && stillDrifting.has(`${d.workspaceId}\0${d.path}`));
}

export const modeLabel = (contentMode: string) => (contentMode === 'files' ? 'full' : contentMode);
export const deliveryLabel = (delivery: string) => (delivery === 'commit' ? 'committed' : delivery);

export const STATUS_FILTERS = ['all', 'drift', 'synced', 'disabled'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];
export const SORTS = ['drift', 'name', 'sync'] as const;
export type Sort = (typeof SORTS)[number];

const RANK: Record<RepoStatus, number> = { drift: 0, error: 1, running: 2, synced: 3, disabled: 4 };

export interface RepoFilter {
  q?: string;
  status?: StatusFilter;
  adapter?: string;
  sort?: Sort;
}

/** The repos that match the filter, in the sort order (drift first by default; `sync` is the most recent sync first). */
export function filterRepos(repos: Repo[], filter: RepoFilter, nowMs: number): Repo[] {
  const q = (filter.q ?? '').trim().toLowerCase();
  const status = filter.status ?? 'all';
  const adapter = filter.adapter ?? '';
  const age = (repo: Repo) => (repo.lastSyncAt ? nowMs - new Date(repo.lastSyncAt).getTime() : 1e15);
  const byId = (a: Repo, b: Repo) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return repos
    .filter((repo) => {
      if (status !== 'all' && repo.status !== status) return false;
      if (adapter && !repo.adapters.includes(adapter)) return false;
      return !q || `${repo.id} ${repo.path} ${repo.lastMachine ?? ''}`.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      if (filter.sort === 'name') return byId(a, b);
      if (filter.sort === 'sync') return age(a) - age(b) || byId(a, b);
      return RANK[a.status] - RANK[b.status] || b.drift - a.drift || byId(a, b);
    });
}

/** How many repos each status chip counts. */
export function statusCounts(repos: Repo[]): Record<StatusFilter, number> {
  return {
    all: repos.length,
    drift: repos.filter((repo) => repo.status === 'drift').length,
    synced: repos.filter((repo) => repo.status === 'synced').length,
    disabled: repos.filter((repo) => repo.status === 'disabled').length,
  };
}
