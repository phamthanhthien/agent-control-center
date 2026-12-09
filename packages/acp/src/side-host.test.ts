import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, getSideSession, listAcpPermissions, listSideSessions, openDatabase, readSideThread, readSessionContent } from '@acc/db';
import type { HostOptions } from './host.js';
import { AcpManager } from './manager.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'testing', 'fake-agent.mjs');
// One manager for the file: each manager installs process listeners.
const shared = new AcpManager();

function setup() {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-acp-side-')));
  const cwd = path.join(home, 'repo');
  mkdirSync(cwd);
  const dbFile = path.join(home, 'acc.db');
  const base: HostOptions = {
    agent: 'kiro',
    cwd,
    workspaceId: 'repo',
    machineId: 'm1',
    accHome: home,
    dbFile,
    pollMs: 30,
    env: { ACC_ACP_KIRO: `${process.execPath} ${FAKE}` },
  };
  return { home, cwd, dbFile, base, manager: shared };
}

function peek<T>(dbFile: string, fn: (db: ReturnType<typeof openDatabase>) => T): T {
  const db = openDatabase(dbFile);
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

async function waitFor<T>(read: () => T | undefined | false, what: string, ms = 8000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

afterEach(async () => {
  await shared.stopAll('test');
});

async function startSide(ctx: ReturnType<typeof setup>, parentSessionId: string, extra: Partial<HostOptions> = {}) {
  return ctx.manager.start({ ...ctx.base, kind: 'side', parentSessionId, policy: 'readonly', ...extra });
}

describe('side chat host', () => {
  it('answers while the main agent is in the middle of a turn, and leaves that turn alone', async () => {
    const ctx = setup();
    const main = await ctx.manager.start(ctx.base);
    const mainTurn = main.prompt('sleep');
    await waitFor(() => main.status === 'running', 'the main turn to run');

    const side = await startSide(ctx, main.sessionId);
    expect(side.sessionId).not.toBe(main.sessionId);
    expect(side.kind).toBe('side');
    expect(await side.prompt('what is up?')).toBe('end_turn');
    // The main turn is still going and has not been touched.
    expect(main.status).toBe('running');
    const thread = peek(ctx.dbFile, (db) => readSideThread(db, ctx.home, side.sessionId));
    expect(thread.map((m) => [m.role, m.text])).toEqual([
      ['user', 'what is up?'],
      ['agent', 'echo what is up?'],
    ]);
    expect(
      peek(ctx.dbFile, (db) => db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE session_id = ? AND type = 'turn.stop'").get(main.sessionId))
    ).toMatchObject({ n: 0 });

    await main.cancel();
    expect(await mainTurn).toBe('cancelled');
  });

  it('runs the side prompt without waiting for a busy main host, and can run the main prompt at the same time', async () => {
    const ctx = setup();
    const main = await ctx.manager.start(ctx.base);
    const side = await startSide(ctx, main.sessionId);
    const sideTurn = side.prompt('sleep');
    await waitFor(() => side.status === 'running', 'the side turn to run');
    // The main host accepts a prompt while the side one is busy.
    expect(await main.prompt('hello')).toBe('end_turn');
    expect(side.status).toBe('running');
    await side.cancel();
    expect(await sideTurn).toBe('cancelled');
  });

  it('is its own row: a side chat of the parent, not listed as a main session', async () => {
    const ctx = setup();
    const main = await ctx.manager.start(ctx.base);
    const side = await startSide(ctx, main.sessionId);
    await side.prompt('hi');
    peek(ctx.dbFile, (db) => {
      expect(getSideSession(db, side.sessionId)).toMatchObject({ parentId: main.sessionId, agent: 'kiro' });
      expect(listSideSessions(db, main.sessionId)).toHaveLength(1);
      const kinds = db.$sqlite.prepare('SELECT id, kind FROM agent_sessions ORDER BY started_at').all();
      expect(kinds).toEqual([
        { id: main.sessionId, kind: 'main' },
        { id: side.sessionId, kind: 'side' },
      ]);
    });
    expect(ctx.manager.list().find((h) => h.id === side.sessionId)?.kind).toBe('side');
  });

  it('denies a file write without a card, and the file is not created', async () => {
    const ctx = setup();
    const side = await startSide(ctx, 'parent-not-needed-here', {});
    await side.prompt('write hello.txt');
    expect(existsSync(path.join(ctx.cwd, 'hello.txt'))).toBe(false);
    peek(ctx.dbFile, (db) => {
      expect(listAcpPermissions(db, { status: 'pending' })).toHaveLength(0);
      const rows = listAcpPermissions(db);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'edit', status: 'rejected', decision: 'reject', decidedBy: 'policy' });
      expect(readSessionContent(db, ctx.home, side.sessionId).some((r) => r.text === 'Not allowed')).toBe(true);
    });
  });

  it('denies a command and a read outside the folder, and still allows a read inside', async () => {
    const ctx = setup();
    writeFileSync(path.join(ctx.cwd, 'src.txt'), 'source');
    writeFileSync(path.join(ctx.home, 'secret.txt'), 'secret');
    const side = await startSide(ctx, 'p');
    await side.prompt('run touch x.txt');
    await side.prompt('read ../secret.txt');
    await side.prompt('read src.txt');
    peek(ctx.dbFile, (db) => {
      expect(listAcpPermissions(db, { status: 'pending' })).toHaveLength(0);
      expect(listAcpPermissions(db).map((r) => [r.kind, r.status, r.decidedBy])).toEqual([
        ['execute', 'rejected', 'policy'],
        ['read', 'rejected', 'policy'],
        ['read', 'allowed', 'policy'],
      ]);
    });
    expect(existsSync(path.join(ctx.cwd, 'x.txt'))).toBe(false);
  });

  it('refuses a file write that comes straight through the client', async () => {
    const ctx = setup();
    const side = await startSide(ctx, 'p');
    await side.prompt('fswrite direct.txt');
    expect(existsSync(path.join(ctx.cwd, 'direct.txt'))).toBe(false);
    const text = peek(ctx.dbFile, (db) =>
      readSessionContent(db, ctx.home, side.sessionId)
        .map((r) => r.text ?? '')
        .join('|')
    );
    expect(text).toContain('fs refused');
    expect(text).toMatch(/read-only/i);
  });

  it('does not make the main host read-only', async () => {
    const ctx = setup();
    const main = await ctx.manager.start(ctx.base);
    await startSide(ctx, main.sessionId);
    const turn = main.prompt('write main.txt');
    const card = await waitFor(() => peek(ctx.dbFile, (db) => listAcpPermissions(db, { status: 'pending' })[0]), 'a card in the main session');
    expect(card.sessionId).toBe(main.sessionId);
    main.decide(card.id, 'allow_once');
    await turn;
    expect(existsSync(path.join(ctx.cwd, 'main.txt'))).toBe(true);
  });

  it('sends the context to the agent but records only what the person typed', async () => {
    const ctx = setup();
    const side = await startSide(ctx, 'p');
    await side.prompt('which file?', { context: 'SEED-BLOCK about the session' });
    const records = peek(ctx.dbFile, (db) => readSessionContent(db, ctx.home, side.sessionId));
    const prompt = records.find((r) => r.kind === 'prompt');
    const reply = records.find((r) => r.kind === 'reply');
    expect(prompt?.text).toBe('which file?');
    // The fake agent echoes what it was sent: the context reached it, in front of the question.
    expect(reply?.text).toContain('SEED-BLOCK about the session');
    expect(reply?.text).toContain('which file?');
    expect(reply?.text?.indexOf('SEED-BLOCK')).toBeLessThan(reply?.text?.indexOf('which file?') ?? 0);
  });

  it('stops by itself after the idle time and ends the row with the reason idle', async () => {
    const ctx = setup();
    const side = await startSide(ctx, 'p', { idleMs: 150 });
    await side.prompt('hi');
    await waitFor(() => side.status === 'stopped', 'the idle stop', 4000);
    peek(ctx.dbFile, (db) => {
      expect(db.$sqlite.prepare('SELECT status, end_reason AS reason FROM agent_sessions WHERE id = ?').get(side.sessionId)).toMatchObject({
        status: 'ended',
        reason: 'idle',
      });
    });
  });

  it('does not stop while a turn runs, even past the idle time', async () => {
    const ctx = setup();
    const side = await startSide(ctx, 'p', { idleMs: 120 });
    const turn = side.prompt('sleep');
    await new Promise((r) => setTimeout(r, 400));
    expect(side.status).toBe('running');
    await side.cancel();
    await turn;
    await waitFor(() => side.status === 'stopped', 'the idle stop after the turn', 4000);
  });

  it('reopens the same row with a fresh agent and keeps the thread', async () => {
    const ctx = setup();
    const first = await startSide(ctx, 'p', { idleMs: 100 });
    await first.prompt('first question');
    const id = first.sessionId;
    await waitFor(() => first.status === 'stopped', 'the idle stop', 4000);

    const again = await startSide(ctx, 'p', { reuse: { sessionId: id } });
    expect(again.sessionId).toBe(id);
    expect(again.agentSessionId).not.toBe(first.agentSessionId);
    await again.prompt('second question', { context: 'SEED + REPLAY' });
    peek(ctx.dbFile, (db) => {
      expect(readSideThread(db, ctx.home, id).map((m) => m.text)).toEqual([
        'first question',
        'echo first question',
        'second question',
        expect.stringContaining('second question'),
      ]);
      expect(listSideSessions(db, 'p')).toHaveLength(1);
    });
  });
});
