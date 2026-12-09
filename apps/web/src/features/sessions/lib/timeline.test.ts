import { describe, expect, it } from 'vitest';
import type { StreamRow, TimelineEvent, TimelineTurn } from '@/lib/server/sessions';
import { applyStream, groupSteps, mergeFiles } from './timeline';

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

describe('applyStream with several agents', () => {
  it('puts the agent and model of a turn.start on its turn, one turn per agent', () => {
    const rows: StreamRow[] = [
      { seq: 1, row: null, turn: { type: 'turn.start', at: '2026-12-08T05:00:00.000Z', key: 'a1', text: 'add a toggle', agent: 'kiro', model: 'sonnet' } },
      { seq: 2, row: null, turn: { type: 'turn.stop', at: '2026-12-08T05:00:05.000Z', key: 'a1', text: null } },
      { seq: 3, row: null, turn: { type: 'turn.start', at: '2026-12-08T05:00:10.000Z', key: 'a2', text: 'review it', agent: 'cursor', model: null } },
    ];
    const out = applyStream([], rows);
    expect(out.map((t) => [t.key, t.agent, t.model ?? null, t.prompt])).toEqual([
      ['a1', 'kiro', 'sonnet', 'add a toggle'],
      ['a2', 'cursor', null, 'review it'],
    ]);
  });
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

describe('applyStream updates', () => {
  it('replaces a row that was shown as running, in the page and in the stream', () => {
    const running = ev(3, 'tool', 'bash', '2026-11-27T04:00:01.000Z', { ok: null, running: true, turn: 'a1' });
    const turns = [turn('a1', [running])];
    const ended: StreamRow = { seq: 3, row: ev(3, 'tool', 'bash', '2026-11-27T04:00:01.000Z', { ok: true, ms: 40, turn: 'a1' }) };
    const next = applyStream(turns, [], 3, [ended]);
    expect(next[0]!.events[0]).toMatchObject({ running: false, ok: true, ms: 40 });
    expect(turns[0]!.events[0]!.running).toBe(true);
    // A row that came over the stream and then ended.
    const streamedRunning: StreamRow = { seq: 4, row: ev(4, 'tool', 'ls', '2026-11-27T04:00:02.000Z', { ok: null, running: true, turn: 'a1' }) };
    const both = applyStream(turns, [streamedRunning], 3, [{ seq: 4, row: ev(4, 'tool', 'ls', '2026-11-27T04:00:02.000Z', { ok: true, turn: 'a1' }) }]);
    expect(both[0]!.events.map((e) => e.running)).toEqual([true, false]);
  });
});

describe('mergeFiles', () => {
  const file = (seq: number, path: string, added: number, at: string) =>
    ({
      seq,
      kind: 'file',
      at,
      name: 'edit',
      detail: '',
      ok: true,
      running: false,
      ms: null,
      path,
      op: 'edit',
      added,
      removed: 0,
      locked: false,
      managed: false,
      calls: null,
      files: null,
      pct: null,
      useId: null,
      turn: null,
      content: null,
    }) as TimelineEvent;
  const turn = (events: TimelineEvent[]) => ({ start: '', end: null, key: null, events, prompt: null, reply: null, thoughts: [] }) as TimelineTurn;
  const base = { path: 'a.ts', edits: 1, added: 1, removed: 0, managed: false, locked: false, lastAt: '2026-01-01T00:00:01Z' };

  it('adds files that arrived over the stream after the render and keeps the table untouched otherwise', () => {
    const files = [base];
    expect(mergeFiles(files, [turn([file(3, 'a.ts', 5, 'x')])], 5)).toBe(files);
    const merged = mergeFiles(files, [turn([file(7, 'a.ts', 2, '2026-01-01T00:00:09Z'), file(8, 'b.ts', 4, '2026-01-01T00:00:10Z')])], 5);
    expect(merged.map((f) => [f.path, f.edits, f.added])).toEqual([
      ['b.ts', 1, 4],
      ['a.ts', 2, 3],
    ]);
    expect(files[0]?.edits).toBe(1);
  });
});

describe('applyStream with a reply that streams', () => {
  const start: StreamRow = { seq: 1, row: null, turn: { type: 'turn.start', at: '2026-12-09T05:00:00.000Z', key: 'a1', text: 'hi' } };
  const reply = (seq: number, text: string, running: boolean): StreamRow => ({
    seq,
    row: null,
    turn: { type: 'agent.reply', at: '2026-12-09T05:00:01.000Z', key: 'a1', text, running },
  });

  it('shows the text so far and replaces it with each update', () => {
    const first = applyStream([], [start, reply(2, 'Hel', true)]);
    expect(first[0]!.reply).toBe('Hel');
    const grown = applyStream([], [start, reply(2, 'Hel', true)], 0, [reply(2, 'Hello wor', true)]);
    expect(grown[0]!.reply).toBe('Hello wor');
    expect(Object.keys(grown[0]!.live ?? {})).toEqual(['2']);
  });

  it('turns the running text into the final text without repeating it', () => {
    const done = applyStream([], [start, reply(2, 'Hel', true)], 0, [reply(2, 'Hello world', false)]);
    expect(done[0]!.reply).toBe('Hello world');
    expect(done[0]!.live).toEqual({});
  });
});

describe('applyStream after the page was rendered again mid-reply', () => {
  const base = (): TimelineTurn => ({ start: '2026-12-09T05:00:00.000Z', end: null, key: 'a1', events: [], prompt: 'hi', reply: null, thoughts: [] });
  const upd = (text: string, running: boolean): StreamRow => ({
    seq: 7,
    row: null,
    turn: { type: 'agent.reply', at: '2026-12-09T05:00:01.000Z', key: 'a1', text, running },
  });

  it('attaches a growing reply the render did not know about to its turn', () => {
    const out = applyStream([base()], [], 10, [upd('Hel', true)]);
    expect(out[0]!.reply).toBe('Hel');
  });

  it('replaces a running reply the render already shows', () => {
    const rendered = { ...base(), reply: 'Hel', finalReply: null, finalThoughts: [], live: { 7: { kind: 'reply' as const, text: 'Hel' } } };
    expect(applyStream([rendered], [], 10, [upd('Hello', true)])[0]!.reply).toBe('Hello');
    expect(applyStream([rendered], [], 10, [upd('Hello world', false)])[0]!.reply).toBe('Hello world');
  });

  it('does not add a finished reply twice when the render already has it', () => {
    const rendered = { ...base(), reply: 'Hello world' };
    expect(applyStream([rendered], [], 10, [upd('Hello world', false)])[0]!.reply).toBe('Hello world');
  });
});
