import { describe, expect, it } from 'vitest';
import type { StreamRow, TimelineEvent, TimelineTurn } from '@/lib/server/sessions';
import { applyStream, groupSteps } from './timeline';

const ev = (seq: number, kind: TimelineEvent['kind'], name: string, at: string, extra: Partial<TimelineEvent> = {}): TimelineEvent => ({
  seq,
  kind,
  at,
  name,
  detail: '',
  ok: true,
  running: false,
  ms: null,
  path: null,
  op: null,
  added: null,
  removed: null,
  locked: false,
  managed: false,
  calls: null,
  files: null,
  pct: null,
  useId: null,
  turn: null,
  content: null,
  ...extra,
});

const turn = (key: string | null, events: TimelineEvent[] = []): TimelineTurn => ({
  start: '2026-11-27T04:00:00.000Z',
  end: null,
  key,
  events,
  prompt: null,
  reply: null,
  thoughts: [],
});

describe('groupSteps', () => {
  it('folds the shell rows of one call under its tool call', () => {
    const at = '2026-11-27T04:22:20.365Z';
    const steps = groupSteps([
      ev(585, 'tool', 'execute_bash', at),
      ev(586, 'shell', 'true', at),
      ev(587, 'shell', 'ls', at),
      ev(588, 'shell', 'head', at),
      ev(589, 'shell', 'for', at),
      ev(590, 'shell', 'head', at),
      ev(591, 'tool', 'fs_read', '2026-11-27T04:22:25.000Z'),
    ]);
    expect(steps).toHaveLength(2);
    expect(steps[0]!.shells).toHaveLength(5);
    expect(steps[0]!.programs).toEqual(['ls', 'head']);
    expect(steps[1]!.e.name).toBe('fs_read');
  });

  it('uses the tool use id when there is one, and keeps a lone shell row on its own', () => {
    const steps = groupSteps([
      ev(1, 'tool', 'Bash', '2026-11-27T04:00:00.000Z', { useId: 'a' }),
      ev(2, 'shell', 'git commit', '2026-11-27T04:00:00.000Z', { useId: 'b' }),
      ev(3, 'shell', 'git status', '2026-11-27T04:00:00.000Z', { useId: 'a' }),
    ]);
    // Row 3 shares the id of call 1 even though row 2 sits between them; row 2 has an id of its own and stays alone.
    expect(steps.map((s) => s.e.seq)).toEqual([1, 2]);
    expect(steps[0]!.programs).toEqual(['git status']);
  });

  it('does not attach a shell row to a call from another moment', () => {
    const steps = groupSteps([ev(1, 'tool', 'execute_bash', '2026-11-27T04:00:00.000Z'), ev(2, 'shell', 'ls', '2026-11-27T04:00:09.000Z')]);
    expect(steps).toHaveLength(2);
  });
});

describe('applyStream', () => {
  const row = (seq: number, e: TimelineEvent): StreamRow => ({ seq, row: e });

  it('appends rows to the last turn and keeps untouched turns identical', () => {
    const a = turn('t1', [ev(1, 'tool', 'x', '2026-11-27T04:00:01.000Z')]);
    const b = turn('t2');
    const out = applyStream([a, b], [row(2, ev(2, 'tool', 'y', '2026-11-27T04:00:02.000Z'))], 1);
    expect(out[0]).toBe(a);
    expect(out[1]!.events.map((e) => e.seq)).toEqual([2]);
    expect(b.events).toHaveLength(0);
  });

  it('skips rows the page already has and duplicates', () => {
    const a = turn('t1', [ev(1, 'tool', 'x', '2026-11-27T04:00:01.000Z')]);
    const r = row(2, ev(2, 'tool', 'y', '2026-11-27T04:00:02.000Z'));
    expect(applyStream([a], [row(1, a.events[0]!)], 1)).toEqual([a]);
    expect(applyStream([a], [r, r], 1)[0]!.events).toHaveLength(2);
  });

  it('opens a turn on turn.start, attaches the prompt, reply and end', () => {
    const rows: StreamRow[] = [
      { seq: 5, row: null, turn: { type: 'turn.start', at: '2026-11-27T05:00:00.000Z', key: 'k', text: 'Fix the bug' } },
      row(6, ev(6, 'tool', 'fs_read', '2026-11-27T05:00:01.000Z', { turn: 'k' })),
      { seq: 7, row: null, turn: { type: 'agent.reply', at: '2026-11-27T05:00:02.000Z', key: 'k', text: 'Done' } },
      { seq: 8, row: null, turn: { type: 'turn.stop', at: '2026-11-27T05:00:03.000Z', key: 'k', text: null } },
    ];
    const out = applyStream([turn('t0')], rows, 4);
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ key: 'k', prompt: 'Fix the bug', reply: 'Done', end: '2026-11-27T05:00:03.000Z' });
    expect(out[1]!.events).toHaveLength(1);
  });
});
