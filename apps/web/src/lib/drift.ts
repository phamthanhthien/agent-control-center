import type { MDrift, MonitorData } from '@/lib/server/monitor';

/** Drift events that are still open: not resolved, and the file on disk still differs from what ACC wrote. */
export function openDrift(data: Pick<MonitorData, 'drift' | 'files'>, workspaceId?: string): MDrift[] {
  const stillDrifting = new Set(data.files.filter((file) => file.status === 'drift').map((file) => `${file.workspaceId}\0${file.path}`));
  return data.drift.filter((d) => !d.resolvedAt && (!workspaceId || d.workspaceId === workspaceId) && stillDrifting.has(`${d.workspaceId}\0${d.path}`));
}
