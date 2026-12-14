import type { WorkspacesResponse } from '@acc/server-client/browser';

/*
 * The data of Settings > Machines, derived from GET /api/v1/workspaces (runs, drift, workspaces) and GET /api/v1/machines
 * (this machine, rules version, missing folders). Mirrors readMonitor and MachinesView of apps/web.
 */

export type RepoStatus = 'drift' | 'synced' | 'running' | 'error' | 'disabled';
export type RowStatus = RepoStatus | 'behind';

export interface MachineCard {
  id: string;
  current: boolean;
  /** Only known for the machine the server runs on. */
  os: string | null;
  acc: string | null;
  node: string | null;
  firstSeen: string | null;
  lastSeen: string | null;
  /** Rules version of the machine's newest run. */
  rulesVersion: string | null;
  /** Unresolved drift events of the machine. */
  openDrift: number;
  behind: boolean;
}

export interface MachineRow {
  machineId: string;
  current: boolean;
  workspaceId: string;
  path: string;
  pathMissing: boolean;
  rulesVersion: string;
  startedAt: string;
  drift: number;
  status: RowStatus;
}

export interface MachinesView {
  cards: MachineCard[];
  rows: MachineRow[];
}

export interface LocalFacts {
  machineId: string;
  os: string;
  acc: string | null;
  node: string;
}

const parts = (v: string | null) => (v ?? '').split('.').map((x) => Number.parseInt(x, 10) || 0);

/** True when version `v` is older than `latest` (major, minor, patch). Unknown versions are never behind. */
export function isBehind(v: string | null, latest: string | null): boolean {
  if (!v || !latest) return false;
  const a = parts(v);
  const b = parts(latest);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  return false;
}

/** Status of a workspace on the machine that runs the server (same rules as apps/web monitor.ts). */
export function repoStatus(
  ws: WorkspacesResponse['workspaces'][number],
  latest: WorkspacesResponse['runs'][number] | undefined,
  pathMissing: boolean
): RepoStatus {
  if (ws.disabled) return 'disabled';
  if (ws.drift > 0) return 'drift';
  if (pathMissing || (latest && latest.result !== 'ok' && latest.result !== 'running')) return 'error';
  if (latest?.result === 'running') return 'running';
  if (!latest && ws.files === 0) return 'disabled';
  return 'synced';
}

/** One card per machine that ran a sync (plus this one) and one row per machine and workspace it synced. */
export function buildMachines(
  core: WorkspacesResponse,
  local: LocalFacts | null,
  rulesVersion: string | null,
  missing: ReadonlySet<string> = new Set()
): MachinesView {
  const ids = new Set(core.runs.map((run) => run.machineId));
  if (local) ids.add(local.machineId);
  // Runs come newest first.
  const cards: MachineCard[] = [...ids].map((id) => {
    const mine = core.runs.filter((run) => run.machineId === id);
    const current = local?.machineId === id;
    const version = mine[0]?.rulesVersion ?? null;
    return {
      id,
      current,
      os: current ? local.os : null,
      acc: current ? local.acc : null,
      node: current ? local.node : null,
      firstSeen: mine.length ? (mine[mine.length - 1]?.startedAt ?? null) : null,
      lastSeen: mine[0]?.startedAt ?? null,
      rulesVersion: version,
      openDrift: core.drift.filter((d) => d.machineId === id && !d.resolvedAt).length,
      behind: isBehind(version, rulesVersion),
    };
  });
  cards.sort((a, b) => Number(b.current) - Number(a.current) || a.id.localeCompare(b.id));
  const rows = cards.flatMap((card) =>
    core.workspaces.flatMap((ws): MachineRow[] => {
      const run = core.runs.find((r) => r.machineId === card.id && r.workspaceId === ws.id);
      if (!run) return [];
      const drift = core.drift.filter((d) => d.machineId === card.id && d.workspaceId === ws.id && !d.resolvedAt).length;
      const pathMissing = missing.has(ws.id);
      const latest = core.runs.find((r) => r.workspaceId === ws.id);
      let status: RowStatus = card.current
        ? repoStatus(ws, latest, pathMissing)
        : run.result === 'running'
          ? 'running'
          : run.result === 'ok'
            ? 'synced'
            : 'error';
      if (!card.current && drift > 0) status = 'drift';
      if (isBehind(run.rulesVersion, rulesVersion)) status = 'behind';
      return [
        {
          machineId: card.id,
          current: card.current,
          workspaceId: ws.id,
          path: ws.path,
          pathMissing,
          rulesVersion: run.rulesVersion,
          startedAt: run.startedAt,
          drift,
          status,
        },
      ];
    })
  );
  return { cards, rows };
}
