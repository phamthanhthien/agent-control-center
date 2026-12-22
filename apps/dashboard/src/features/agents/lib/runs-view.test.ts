import { describe, expect, it } from 'vitest';
import { LINE_CAP, appendPage, durationOf, formatDuration, mainCommands, runBadge, tabsOf, type OutputState, type RunItem } from './runs-view';

const run = (patch: Partial<RunItem> = {}): RunItem => ({
  id: 'r1',
  commandId: 'test',
  cmd: 'npm test',
  status: 'running',
  exitCode: null,
  signal: null,
  startedAt: '2026-12-08T02:00:00.000Z',
  endedAt: null,
  port: null,
  url: null,
  requestedBy: 'user',
  ...patch,
});

const empty: OutputState = { lines: [], next: 0, partial: '' };

describe('appendPage', () => {
  it('appends the lines of an incremental page and moves the cursor', () => {
    const a = appendPage(empty, { lines: ['a', 'b'], next: 2, partial: 'c', reset: true });
    expect(a).toEqual({ lines: ['a', 'b'], next: 2, partial: 'c' });
    const b = appendPage(a, { lines: ['c', 'd'], next: 4, partial: '', reset: false });
    expect(b).toEqual({ lines: ['a', 'b', 'c', 'd'], next: 4, partial: '' });
  });

  it('replaces everything on a reset page', () => {
    const old: OutputState = { lines: ['x', 'y'], next: 2, partial: '' };
    expect(appendPage(old, { lines: ['z'], next: 9, partial: '', reset: true })).toEqual({ lines: ['z'], next: 9, partial: '' });
  });

  it('keeps only the newest 5000 lines', () => {
    const many = Array.from({ length: LINE_CAP + 10 }, (_, i) => String(i));
    const state = appendPage(empty, { lines: many, next: many.length, partial: '', reset: true });
    expect(state.lines).toHaveLength(LINE_CAP);
    expect(state.lines.at(-1)).toBe(String(LINE_CAP + 9));
  });

  it('leaves the state alone for an empty continuation with the same partial', () => {
    const old: OutputState = { lines: ['a'], next: 1, partial: 'p' };
    expect(appendPage(old, { lines: [], next: 1, partial: 'p', reset: false })).toBe(old);
  });
});

describe('formatDuration', () => {
  it('writes short and long spans', () => {
    expect(formatDuration(450)).toBe('0.4s');
    expect(formatDuration(12_300)).toBe('12s');
    expect(formatDuration(65_000)).toBe('1m 05s');
    expect(formatDuration(3_725_000)).toBe('1h 02m');
    expect(formatDuration(-5)).toBe('0.0s');
  });

  it('measures a running command up to now, and an ended one up to its end', () => {
    const now = Date.parse('2026-12-08T02:00:30.000Z');
    expect(durationOf(run(), now)).toBe(30_000);
    expect(durationOf(run({ status: 'passed', endedAt: '2026-12-08T02:00:05.000Z' }), now)).toBe(5000);
  });
});

describe('runBadge', () => {
  it('maps every status to a badge kind and a copy key', () => {
    expect(runBadge(run())).toEqual({ kind: 'running', key: 'run_st_running' });
    expect(runBadge(run({ status: 'passed', exitCode: 0 }))).toEqual({ kind: 'synced', key: 'run_st_passed' });
    expect(runBadge(run({ status: 'failed', exitCode: 1 }))).toEqual({ kind: 'error', key: 'run_st_failed' });
    expect(runBadge(run({ status: 'timeout' }))).toEqual({ kind: 'error', key: 'run_st_timeout' });
    expect(runBadge(run({ status: 'stopped' }))).toEqual({ kind: 'disabled', key: 'run_st_stopped' });
  });
});

describe('tabsOf', () => {
  it('keeps one tab per command, with its newest run, in the order the commands first ran', () => {
    const runs = [
      run({ id: 'r3', commandId: 'test', startedAt: '2026-12-08T02:03:00.000Z' }),
      run({ id: 'r2', commandId: 'dev', startedAt: '2026-12-08T02:02:00.000Z' }),
      run({ id: 'r1', commandId: 'test', startedAt: '2026-12-08T02:01:00.000Z' }),
    ];
    expect(tabsOf(runs, new Set()).map((r) => r.id)).toEqual(['r3', 'r2']);
  });

  it('drops a tab the person closed, until a newer run of that command starts', () => {
    const runs = [run({ id: 'r2', commandId: 'test' }), run({ id: 'r1', commandId: 'dev' })];
    expect(tabsOf(runs, new Set(['r2'])).map((r) => r.id)).toEqual(['r1']);
  });
});

describe('mainCommands', () => {
  const c = (id: string) => ({ id, label: id, cmd: id, port: false, source: 'package.json' as const, timeoutMs: null });
  it('puts the well-known commands first, in a fixed order, and the rest in the menu', () => {
    const split = mainCommands([c('web:dev'), c('build'), c('smoke'), c('test'), c('dev'), c('lint'), c('typecheck')]);
    expect(split.main.map((x) => x.id)).toEqual(['dev', 'test', 'lint', 'typecheck', 'build']);
    expect(split.more.map((x) => x.id)).toEqual(['web:dev', 'smoke']);
  });
});
