import type { WorkspacesResponse } from '@acc/server-client/browser';

export type Run = WorkspacesResponse['runs'][number];

/** How long a run took, as `1.2s`, `45s` or `3m 05s`; null while it has not finished. */
export function runDuration(run: Pick<Run, 'startedAt' | 'finishedAt'>): string | null {
  if (!run.finishedAt) return null;
  const ms = new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s`;
}

/** Status kind of a run result: `ok` is synced, `running` is running, anything else failed. */
export function runKind(result: string): 'synced' | 'running' | 'error' {
  return result === 'ok' ? 'synced' : result === 'running' ? 'running' : 'error';
}
