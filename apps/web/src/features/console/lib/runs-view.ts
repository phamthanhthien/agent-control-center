import type { StatusKind } from '@/components/common/status-badge';
import type { V4Key } from '@/lib/i18n/v4';

/* Pure helpers of the Run dock: merging output pages, durations, which tab shows which run. Kept apart from the components so they
 * can be tested without a browser. */

/** Mirrors `RunView` and `OutputPage` of the server, which a client file cannot import (server-only). */
export interface RunItem {
  id: string;
  commandId: string;
  cmd: string;
  status: 'running' | 'passed' | 'failed' | 'stopped' | 'timeout';
  exitCode: number | null;
  signal: string | null;
  startedAt: string;
  endedAt: string | null;
  port: number | null;
  url: string | null;
  requestedBy: 'user' | 'agent';
}

export interface CommandItem {
  id: string;
  label: string;
  cmd: string;
  port: boolean;
  source: 'package.json' | 'run.json';
  timeoutMs: number | null;
}

export interface OutputPageItem {
  lines: string[];
  next: number;
  partial: string;
  reset: boolean;
}

export interface OutputState {
  lines: string[];
  next: number;
  partial: string;
}

/** Lines kept in the browser per tab, as many as the server keeps in memory. */
export const LINE_CAP = 5000;

export function appendPage(old: OutputState, page: OutputPageItem): OutputState {
  if (!page.reset && page.lines.length === 0 && page.partial === old.partial && page.next === old.next) return old;
  const lines = page.reset ? page.lines : [...old.lines, ...page.lines];
  return { lines: lines.length > LINE_CAP ? lines.slice(lines.length - LINE_CAP) : lines, next: page.next, partial: page.partial };
}

export function formatDuration(ms: number): string {
  const value = Math.max(0, ms);
  if (value < 10_000) return `${(Math.floor(value / 100) / 10).toFixed(1)}s`;
  const seconds = Math.floor(value / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

export function durationOf(run: RunItem, now: number): number {
  const end = run.endedAt ? Date.parse(run.endedAt) : now;
  return end - Date.parse(run.startedAt);
}

export function runBadge(run: RunItem): { kind: StatusKind; key: V4Key } {
  switch (run.status) {
    case 'running':
      return { kind: 'running', key: 'run_st_running' };
    case 'passed':
      return { kind: 'synced', key: 'run_st_passed' };
    case 'failed':
      return { kind: 'error', key: 'run_st_failed' };
    case 'timeout':
      return { kind: 'error', key: 'run_st_timeout' };
    case 'stopped':
      return { kind: 'disabled', key: 'run_st_stopped' };
  }
}

/** One tab per command, showing the newest run of it. Tabs the person closed stay closed until a newer run of that command starts. */
export function tabsOf(runs: RunItem[], closed: ReadonlySet<string>): RunItem[] {
  const newest = new Map<string, RunItem>();
  const firstSeen = new Map<string, string>();
  for (const run of runs) {
    const best = newest.get(run.commandId);
    if (!best || Date.parse(run.startedAt) > Date.parse(best.startedAt)) newest.set(run.commandId, run);
    const first = firstSeen.get(run.commandId);
    if (!first || run.startedAt < first) firstSeen.set(run.commandId, run.startedAt);
  }
  return [...newest.values()]
    .filter((run) => !closed.has(run.id))
    .sort((a, b) => (firstSeen.get(a.commandId) as string).localeCompare(firstSeen.get(b.commandId) as string));
}

const MAIN_ORDER = ['dev', 'test', 'lint', 'typecheck', 'build'];

/** The well-known commands as buttons, and everything else (workspace packages, custom ones) in a menu. */
export function mainCommands(commands: CommandItem[]): { main: CommandItem[]; more: CommandItem[] } {
  const main = MAIN_ORDER.map((id) => commands.find((c) => c.id === id)).filter((c): c is CommandItem => Boolean(c));
  return { main, more: commands.filter((c) => !MAIN_ORDER.includes(c.id)) };
}
