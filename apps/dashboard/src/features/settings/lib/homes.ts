import type { HomeCountsView, HomePullPreview, HomeView } from '@acc/server-client/browser';
import type { MessageKey } from '@/configs/i18n';

/*
 * Pure helpers of Settings > Homes: what a home holds, how a pull check reads, and the command a dialog stands for.
 */

/** What the card says a home holds: the kinds with at least one file, in a fixed order. */
const HOLDS: { key: keyof HomeCountsView; label: MessageKey }[] = [
  { key: 'rules', label: 'v.hm_k_rules' },
  { key: 'skills', label: 'v.hm_k_skills' },
  { key: 'prompts', label: 'v.hm_k_prompts' },
  { key: 'agents', label: 'v.hm_k_agents' },
  { key: 'project', label: 'v.hm_k_project' },
  { key: 'workspaces', label: 'v.hm_k_workspaces' },
  { key: 'teams', label: 'v.hm_k_teams' },
  { key: 'memory', label: 'v.hm_k_memory' },
];

export function holdsOf(counts: HomeCountsView): { key: keyof HomeCountsView; label: MessageKey; count: number }[] {
  return HOLDS.flatMap((item) => (counts[item.key] > 0 ? [{ ...item, count: counts[item.key] }] : []));
}

/** The result of "Check for updates" for one home, or the reason the check failed. */
export type PullCheck = { kind: 'result'; pull: HomePullPreview } | { kind: 'error'; message: string };

export type PullBadge = { tone: 'ok' | 'wait' | 'blocked' | 'error'; label: MessageKey; n?: number };

/** The badge a home card shows after a check. Null before the first check. */
export function pullBadge(check: PullCheck | undefined): PullBadge | null {
  if (!check) return null;
  if (check.kind === 'error') return { tone: 'error', label: 'v.hm_pull_failed' };
  const { state, commits } = check.pull;
  if (state === 'current') return { tone: 'ok', label: 'v.hm_up_to_date' };
  if (state === 'blocked') return { tone: 'blocked', label: 'v.hm_pull_blocked' };
  return commits.length === 1 ? { tone: 'wait', label: 'v.hm_pull_waiting_one' } : { tone: 'wait', label: 'v.hm_pull_waiting_n', n: commits.length };
}

/** A home can be pulled when it is a clone whose folder is still there. */
export function canPull(home: Pick<HomeView, 'url' | 'status'>): boolean {
  return home.url !== null && home.status !== 'missing';
}

/** The first `max` lines of a list and how many were left out. */
export function clip<T>(items: readonly T[], max: number): { shown: T[]; more: number } {
  return { shown: items.slice(0, max), more: Math.max(0, items.length - max) };
}

/** The command that does what a dialog is about to do, for the "same as" line. */
export function homeCommand(action: 'add' | 'pull' | 'remove', input: { id?: string; source?: string; ref?: string; deleteClone?: boolean }): string {
  const quote = (value: string): string => (/^[\w./:@+-]+$/.test(value) ? value : `"${value.replace(/"/g, '')}"`);
  if (action === 'add') return `acc home add ${input.source ? quote(input.source) : '<path|git-url>'}${input.ref ? ` --ref ${quote(input.ref)}` : ''}`;
  if (action === 'pull') return `acc home pull ${input.id ?? ''}`.trim();
  return `acc home remove ${input.id ?? ''}${input.deleteClone ? ' --delete' : ''}`.trim();
}
