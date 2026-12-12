import type { HookHealthRow } from '@acc/server-client/browser';

/** What the Sessions page shows: rows, or one of the empty states (same rules as apps/web readSessionsPage). */
export type SessionsState = 'data' | 'nohooks' | 'noevents' | 'silent';

/** `any` is the count of sessions in the last 180 days, any filter; null when the server had no database. */
export function sessionsState(any: number | null, health: readonly HookHealthRow[]): SessionsState {
  const installed = health.some((row) => row.status !== 'off');
  if (any === null) return installed ? 'noevents' : 'nohooks';
  if (any > 0) return 'data';
  if (!installed) return 'nohooks';
  return health.some((row) => row.status === 'bad' && (row.tool === 'codex' || row.problem)) ? 'silent' : 'noevents';
}

/** The repo filter lists the repos with hooks and the repos that have sessions. */
export function repoOptions(health: readonly HookHealthRow[], facetRepos: readonly string[]): string[] {
  return [...new Set([...health.map((row) => row.repo), ...facetRepos])].sort();
}
