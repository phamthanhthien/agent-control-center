import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@acc/core';
import {
  AcpRecorder,
  HANDOFF_BLOCK_CAP,
  buildHandoffBlock,
  closeDatabase,
  collectHandoff,
  createAcpPermission,
  decideAcpPermission,
  ingestSpool,
  listParticipants,
  listSessionEvents,
  openDatabase,
  type HandoffInput,
  type HandoffTurn,
} from '../index.js';

const NOW = Date.parse('2026-12-08T05:00:00.000Z');

function setup() {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-multi-db-'));
  const db = openDatabase(path.join(home, 'acc.db'));
  return { home, db };
}

function pair(db: ReturnType<typeof openDatabase>, home: string) {
  const kiro = AcpRecorder.start(db, home, {
    workspaceId: 'app',
    machineId: 'm1',
    target: 'kiro',
    nativeId: 'kiro-native',
    cwd: '/work/app',
    model: 'sonnet',
    now: NOW,
  });
  const cursor = AcpRecorder.join(db, home, {
    sessionId: kiro.id,
    target: 'cursor',
    nativeId: 'cursor-native',
    cwd: '/work/app',
    model: 'gpt-5',
    now: NOW + 500,
  });
  return { kiro, cursor };
}

describe('session_participants', () => {
  it('lists the first agent when a session starts, and every agent that joins', () => {
    const { home, db } = setup();
    const { kiro } = pair(db, home);
    const rows = listParticipants(db, kiro.id);
    expect(rows.map((r) => [r.agentId, r.model, r.nativeId, r.lastTurnSeq])).toEqual([
      ['kiro', 'sonnet', 'kiro-native', 0],
      ['cursor', 'gpt-5', 'cursor-native', 0],
    ]);
    expect(rows.every((r) => r.hostSessionId === kiro.id)).toBe(true);
    closeDatabase(db);
  });

  it('joining twice keeps one row and the turns the agent has seen', () => {
    const { home, db } = setup();
    const { kiro, cursor } = pair(db, home);
    cursor.prompt('look', NOW + 1000);
    cursor.stop('end_turn', NOW + 2000);
    const seen = listParticipants(db, kiro.id).find((r) => r.agentId === 'cursor')!.lastTurnSeq;
    expect(seen).toBeGreaterThan(0);
    const again = AcpRecorder.join(db, home, { sessionId: kiro.id, target: 'cursor', nativeId: 'cursor-native-2', cwd: '/work/app', now: NOW + 3000 });
    expect(again.id).toBe(kiro.id);
    const row = listParticipants(db, kiro.id).find((r) => r.agentId === 'cursor')!;
    // A new agent process has not seen anything, even though the agent took part before.
    expect(row).toMatchObject({ nativeId: 'cursor-native-2', lastTurnSeq: 0 });
    expect(listParticipants(db, kiro.id)).toHaveLength(2);
    closeDatabase(db);
  });

  it('refuses to join a session that does not exist', () => {
    const { home, db } = setup();
    expect(() => AcpRecorder.join(db, home, { sessionId: 'nope', target: 'cursor', nativeId: 'x', cwd: '/work/app' })).toThrow(/does not exist/);
    closeDatabase(db);
  });
});

describe('two recorders on one session', () => {
  it('give every event one seq, number the turns together and stamp the agent', async () => {
    const { home, db } = setup();
    const { kiro, cursor } = pair(db, home);
    kiro.prompt('add a header', NOW + 1000);
    kiro.reply('Added.', NOW + 1500);
    kiro.stop('end_turn', NOW + 2000);
    cursor.prompt('review it', NOW + 3000);
    cursor.reply('Looks fine.', NOW + 3500);
    cursor.stop('end_turn', NOW + 4000);
    kiro.prompt('thanks', NOW + 5000);
    kiro.stop('end_turn', NOW + 6000);

    const events = await listSessionEvents(db, kiro.id);
    const seqs = events.map((e) => e.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    const starts = events.filter((e) => e.type === 'turn.start');
    expect(starts.map((e) => [JSON.parse(e.metaJson ?? '{}').turn, e.agentId])).toEqual([
      ['a1', 'kiro'],
      ['a2', 'cursor'],
      ['a3', 'kiro'],
    ]);
    expect(JSON.parse(starts[1]!.metaJson ?? '{}')).toMatchObject({ agent: 'cursor', model: 'gpt-5' });
    expect(events.find((e) => e.type === 'agent.reply' && e.agentId === 'cursor')).toBeTruthy();
    const session = db.$sqlite.prepare('SELECT turns, status FROM agent_sessions WHERE id = ?').get(kiro.id) as { turns: number; status: string };
    expect(session).toEqual({ turns: 3, status: 'idle' });
    closeDatabase(db);
  });

  it('keeps the session running while another agent still has a turn open', () => {
    const { home, db } = setup();
    const { kiro, cursor } = pair(db, home);
    kiro.prompt('long job', NOW + 1000);
    cursor.prompt('quick look', NOW + 1100);
    cursor.stop('end_turn', NOW + 1200);
    const status = () => (db.$sqlite.prepare('SELECT status FROM agent_sessions WHERE id = ?').get(kiro.id) as { status: string }).status;
    expect(status()).toBe('running');
    kiro.stop('end_turn', NOW + 2000);
    expect(status()).toBe('idle');
    closeDatabase(db);
  });

  it('remembers the event an agent had reached when its latest turn began, so only later turns are missed', () => {
    const { home, db } = setup();
    const { kiro, cursor } = pair(db, home);
    kiro.prompt('one', NOW + 1000);
    kiro.stop('end_turn', NOW + 2000);
    cursor.prompt('two', NOW + 3000);
    cursor.stop('end_turn', NOW + 4000);
    kiro.prompt('three', NOW + 5000);
    kiro.stop('end_turn', NOW + 6000);
    const starts = (db.$sqlite.prepare("SELECT seq FROM agent_events WHERE type = 'turn.start' ORDER BY seq").all() as { seq: number }[]).map((r) => r.seq);
    const seen = Object.fromEntries(listParticipants(db, kiro.id).map((r) => [r.agentId, r.lastTurnSeq]));
    expect(seen).toEqual({ kiro: starts[2], cursor: starts[1] });
    closeDatabase(db);
  });
});

describe('hook events of a joined agent', () => {
  it('are dropped, so a prompt of a joined agent is one turn and no extra session appears', async () => {
    const { home, db } = setup();
    const repo = path.join(home, 'repo');
    mkdirSync(path.join(repo, '.git'), { recursive: true });
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run(repo);
    const { kiro, cursor } = pair(db, home);
    cursor.prompt('review', NOW + 1000);
    const spool = path.join(home, 'spool');
    mkdirSync(spool, { recursive: true });
    const hook = (type: string, ts: number): AgentEvent =>
      ({ v: 1, target: 'cursor', surface: 'cli', native: 'beforeSubmitPrompt', sessionKey: 'cursor-native', root: repo, type, ts }) as AgentEvent;
    writeFileSync(
      path.join(spool, '20261208-cursor.ndjson'),
      `${[hook('turn.start', NOW + 1010), hook('turn.stop', NOW + 1900)].map((e) => JSON.stringify(e)).join('\n')}\n`
    );
    ingestSpool(db, { machineId: 'm1', now: NOW + 60_000, autoPrune: false, spoolDir: spool });
    expect((db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get() as { n: number }).n).toBe(1);
    const events = await listSessionEvents(db, kiro.id);
    expect(events.filter((e) => e.type === 'turn.start')).toHaveLength(1);
    closeDatabase(db);
  });
});

const turn = (n: number, agent: string, prompt: string, reply: string, extra: Partial<HandoffTurn> = {}): HandoffTurn => ({
  n,
  seq: n * 10,
  agent,
  model: null,
  prompt,
  reply,
  reason: 'end_turn',
  files: [],
  ...extra,
});

const input = (over: Partial<HandoffInput> = {}): HandoffInput => ({
  toAgent: 'cursor',
  goal: 'Add a dark mode toggle',
  turns: [turn(1, 'kiro', 'add a toggle', 'Added the toggle in header.tsx', { model: 'sonnet', files: ['src/header.tsx'] })],
  files: ['src/header.tsx', 'src/theme.ts'],
  notes: [],
  ...over,
});

describe('buildHandoffBlock', () => {
  it('names the goal, the turn summary with its agent and the changed files', () => {
    const block = buildHandoffBlock(input());
    expect(block).toContain('Add a dark mode toggle');
    expect(block).toContain('Kiro');
    expect(block).toContain('Added the toggle in header.tsx');
    expect(block).toContain('src/header.tsx');
    expect(block).toContain('src/theme.ts');
  });

  it('gives the last two turns in full and the older ones as one-line summaries', () => {
    const long = 'x'.repeat(600);
    const turns = [1, 2, 3, 4].map((n) => turn(n, 'kiro', `prompt-${n} ${long}`, `reply-${n} ${long}`));
    const block = buildHandoffBlock(input({ turns }));
    expect(block).toContain(`reply-4 ${long}`);
    expect(block).toContain(`reply-3 ${long}`);
    expect(block).not.toContain(`reply-2 ${long}`);
    expect(block).not.toContain(`reply-1 ${long}`);
    expect(block).toContain('reply-2');
    expect(block).toContain('reply-1');
  });

  it('keeps the full turns within 4 KB', () => {
    const huge = 'y'.repeat(20_000);
    const turns = [turn(1, 'kiro', 'a', huge), turn(2, 'kiro', 'b', huge)];
    const block = buildHandoffBlock(input({ turns }));
    expect(Buffer.byteLength(block)).toBeLessThanOrEqual(HANDOFF_BLOCK_CAP);
    expect(block).toContain('truncated');
  });

  it('never goes over the cap, and drops the oldest summaries first when there are many turns', () => {
    const turns = Array.from({ length: 200 }, (_, i) =>
      turn(i + 1, i % 2 ? 'kiro' : 'claude', `prompt number ${i + 1} ${'p'.repeat(200)}`, `reply number ${i + 1} ${'r'.repeat(300)}`)
    );
    const block = buildHandoffBlock(input({ turns }));
    expect(Buffer.byteLength(block)).toBeLessThanOrEqual(HANDOFF_BLOCK_CAP);
    expect(block).toContain('reply number 200');
    expect(block).not.toContain('reply number 1 ');
    expect(block).toMatch(/older turn/);
  });

  it('lists the open permission notes and the instruction', () => {
    const block = buildHandoffBlock(input({ notes: ['Kiro was refused: rm -rf dist'], instruction: 'Review the toggle' }));
    expect(block).toContain('Kiro was refused: rm -rf dist');
  });

  it('is empty when the agent has missed nothing', () => {
    expect(buildHandoffBlock(input({ turns: [] }))).toBe('');
  });
});

describe('collectHandoff', () => {
  it('collects only the turns the receiving agent has not seen, with the files and the open notes', () => {
    const { home, db } = setup();
    const { kiro, cursor } = pair(db, home);
    kiro.prompt('add a toggle', NOW + 1000);
    kiro.tool({ id: 't1', name: 'write', kind: 'edit', ok: true, diffs: [{ path: '/work/app/src/header.tsx', oldText: null, newText: 'x' }] }, NOW + 1500);
    kiro.reply('Added the toggle.', NOW + 2000);
    kiro.stop('end_turn', NOW + 2500);
    const id = createAcpPermission(db, {
      sessionId: kiro.id,
      toolCallId: 'p1',
      title: 'rm -rf dist',
      kind: 'execute',
      options: [],
      agentId: 'kiro',
      now: NOW + 2600,
    });
    decideAcpPermission(db, id, 'reject', 'web', NOW + 2700);

    const first = collectHandoff(db, home, kiro.id, 'cursor')!;
    expect(first.goal).toBe('add a toggle');
    expect(first.turns.map((t) => [t.n, t.agent, t.reply, t.files])).toEqual([[1, 'kiro', 'Added the toggle.', ['src/header.tsx']]]);
    expect(first.files).toEqual(['src/header.tsx']);
    expect(first.notes.join(' ')).toContain('rm -rf dist');

    cursor.prompt('review', NOW + 3000);
    cursor.reply('Fine.', NOW + 3100);
    cursor.stop('end_turn', NOW + 3200);
    kiro.prompt('fix nit', NOW + 4000);
    kiro.reply('Fixed.', NOW + 4100);
    kiro.stop('end_turn', NOW + 4200);

    const second = collectHandoff(db, home, kiro.id, 'cursor')!;
    expect(second.turns.map((t) => [t.n, t.agent])).toEqual([[3, 'kiro']]);
    expect(collectHandoff(db, home, kiro.id, 'kiro')).toBeNull();
    closeDatabase(db);
  });

  it('gives a new agent every turn so far, and nothing to an agent that is up to date', () => {
    const { home, db } = setup();
    const { kiro } = pair(db, home);
    kiro.prompt('one', NOW + 1000);
    kiro.stop('end_turn', NOW + 2000);
    kiro.prompt('two', NOW + 3000);
    kiro.stop('end_turn', NOW + 4000);
    expect(collectHandoff(db, home, kiro.id, 'cursor')!.turns.map((t) => t.n)).toEqual([1, 2]);
    expect(collectHandoff(db, home, kiro.id, 'kiro')).toBeNull();
    closeDatabase(db);
  });
});
