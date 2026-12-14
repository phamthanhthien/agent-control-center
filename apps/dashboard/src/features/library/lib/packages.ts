import type { InstalledRow, VersionsData } from '@acc/server-client/browser';

/** `2026-01-02T03:04:05Z` as `2026-01-02 03:04`. */
export const whenText = (iso: string): string => iso.slice(0, 16).replace('T', ' ');

/** `2026-01-02T03:04:05Z` as `2026-01-02`. */
export const dayText = (iso: string): string => iso.slice(0, 10);

/** What the Applies-to column says: the workspaces an item is limited to, or null for a global one (the page words it). */
export function scopeIds(row: Pick<InstalledRow, 'scope'>): string[] | null {
  return row.scope.type === 'global' ? null : row.scope.ids;
}

/** Next minor release for the CLI hint (`1.3.0` becomes `1.4.0`); `x.y.z` when the version is not numeric. */
export function nextMinor(version: string): string {
  const [major, minor] = version.split('.').map((part) => Number.parseInt(part, 10));
  return Number.isFinite(major) && Number.isFinite(minor) ? `${major}.${(minor as number) + 1}.0` : 'x.y.z';
}

/** Which badge a cell of the workspace x machine matrix shows. */
export type CellBadge = 'none' | 'error' | 'drift' | 'behind' | 'synced';

export function cellBadge(cell: VersionsData['matrix'][number]['cells'][number], latest: string): CellBadge {
  if (cell.state === 'none') return 'none';
  if (cell.state === 'error') return 'error';
  if (cell.state === 'drift') return 'drift';
  return cell.version !== latest ? 'behind' : 'synced';
}

/** The summary numbers of the Versions page. */
export function versionsSummary(data: VersionsData) {
  const total = data.workspaces.length;
  const onLatest = data.workspaces.filter((w) => w.version === data.latest).length;
  const machinesOn = data.distribution.find((d) => d.version === data.latest)?.machines ?? 0;
  return { total, onLatest, behindWs: total - onLatest, machinesOn, behindMachines: data.machines.length - machinesOn, maxWs: Math.max(1, total) };
}

/** Width in percent of a distribution bar. */
export function barPercent(workspaces: number, maxWs: number): number {
  return Math.round((workspaces / maxWs) * 100);
}

/** One line of an update diff, classed for colour. */
export function diffLineKind(line: string): 'add' | 'del' | 'hunk' | 'ctx' {
  return line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : 'ctx';
}
