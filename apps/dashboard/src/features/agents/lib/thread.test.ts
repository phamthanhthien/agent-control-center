import { describe, expect, it } from 'vitest';
import type { StreamRow, TimelineEvent } from '@acc/server-client/browser';
import { foldThread, groupSteps, mergeRows, splitFences, stepStatus } from './thread';

const event = (seq: number, over: Partial<TimelineEvent> = {}): TimelineEvent => ({
  seq,
  kind: 'tool',
  at: `2026-12-12T10:00:${String(seq).padStart(2, '0')}Z`,
  name: 'read_file',
  detail: '',
  ok: true,
  running: false,
  ms: 12,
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
  turn: 't1',
  content: null,
  ...over,
});

const turn = (seq: number, type: NonNullable<StreamRow['turn']>['type'], over: Partial<NonNullable<StreamRow['turn']>> = {}): StreamRow => ({
  seq,
  row: null,
  turn: { type, at: `2026-12-12T10:00:${String(seq).padStart(2, '0')}Z`, key: 't1', text: null, ...over },
});

describe('foldThread', () => {
  it('folds a turn: prompt, agent, steps, thoughts, reply and end', () => {
    const turns = foldThread([
      turn(1, 'turn.start', { text: 'Fix the bug', agent: 'claude', model: 'opus' }),
      turn(2, 'agent.thought', { text: 'Look at the file' }),
      { seq: 3, row: event(3) },
      turn(4, 'agent.reply', { text: 'Done.' }),
      turn(5, 'turn.stop'),
    ]);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({
      prompt: 'Fix the bug',
      agent: 'claude',
      model: 'opus',
      thoughts: ['Look at the file'],
      reply: 'Done.',
      failed: false,
      streaming: false,
    });
    expect(turns[0]!.end).not.toBeNull();
    expect(turns[0]!.events.map((e) => e.seq)).toEqual([3]);
  });

  it('keeps a growing reply as streaming until the turn stops, using the latest version of its seq', () => {
    let rows = mergeRows(new Map(), [turn(1, 'turn.start', { text: 'Hi' }), turn(2, 'agent.reply', { text: 'Hel', running: true })]);
    expect(foldThread(rows.values())[0]).toMatchObject({ reply: 'Hel', streaming: true, end: null });
    rows = mergeRows(rows, [turn(2, 'agent.reply', { text: 'Hello there', running: true })]);
    expect(foldThread(rows.values())[0]!.reply).toBe('Hello there');
    rows = mergeRows(rows, [turn(2, 'agent.reply', { text: 'Hello there.' }), turn(3, 'turn.error')]);
    expect(foldThread(rows.values())[0]).toMatchObject({ reply: 'Hello there.', streaming: false, failed: true });
  });

  it('opens a new turn for each new key and sorts rows by seq', () => {
    const turns = foldThread([
      turn(4, 'turn.start', { key: 't2', text: 'Second' }),
      turn(1, 'turn.start', { text: 'First' }),
      { seq: 5, row: event(5, { turn: 't2' }) },
    ]);
    expect(turns.map((t) => t.prompt)).toEqual(['First', 'Second']);
    expect(turns[1]!.events).toHaveLength(1);
  });

  it('puts a row with an unknown key in a turn of its own, and a reply without a turn nowhere', () => {
    expect(foldThread([turn(1, 'agent.reply', { text: 'orphan' })])).toEqual([]);
    expect(foldThread([{ seq: 1, row: event(1, { turn: null }) }])).toHaveLength(1);
  });
});

describe('splitFences', () => {
  it('splits text and fenced code, keeping an unclosed fence to the end', () => {
    expect(splitFences('Run this:\n```bash\npnpm test\n```\nThen look.')).toEqual([
      { kind: 'text', text: 'Run this:' },
      { kind: 'code', lang: 'bash', text: 'pnpm test' },
      { kind: 'text', text: 'Then look.' },
    ]);
    expect(splitFences('```ts\nconst a = 1;')).toEqual([{ kind: 'code', lang: 'ts', text: 'const a = 1;' }]);
    expect(splitFences('plain')).toEqual([{ kind: 'text', text: 'plain' }]);
  });
});

describe('groupSteps', () => {
  it('folds the shell rows of a call into it and reports the worst status', () => {
    const steps = groupSteps([
      event(1, { useId: 'u1', name: 'Bash' }),
      event(2, { kind: 'shell', useId: 'u1', name: 'git status', ok: false }),
      event(3, { kind: 'file', path: 'a.ts' }),
    ]);
    expect(steps).toHaveLength(2);
    expect(steps[0]!.shells).toHaveLength(1);
    expect(stepStatus(steps[0]!)).toBe('failed');
    expect(stepStatus({ e: event(4, { running: true }), shells: [], command: null })).toBe('running');
  });
});
