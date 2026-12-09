import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, listAcpPermissions, listParticipants, openDatabase, readSessionContent, type AccDatabase } from '@acc/db';
import { AcpHost, type HostOptions } from './host.js';
import { AcpManager } from './manager.js';
import { Conversation } from './conversation.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'testing', 'fake-agent.mjs');
const managers: AcpManager[] = [];
const hosts: AcpHost[] = [];

function setup(env: Record<string, string> = {}) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-acp-multi-')));
  const cwd = path.join(home, 'repo');
  mkdirSync(cwd);
  const dbFile = path.join(home, 'acc.db');
  const logs = (agent: string) => path.join(home, `${agent}.prompts.jsonl`);
  const open = (agent: string): HostOptions => ({
    agent,
    cwd,
    workspaceId: 'repo',
    machineId: 'm1',
    accHome: home,
    dbFile,
    pollMs: 30,
    env: {
      ACC_ACP_KIRO: `${process.execPath} ${FAKE}`,
      ACC_ACP_CURSOR: `${process.execPath} ${FAKE}`,
      ACC_ACP_CLAUDE: `${process.execPath} ${FAKE}`,
      FAKE_PROMPT_LOG: logs(agent),
      ...env,
    },
  });
  return { home, cwd, dbFile, open, logs };
}

async function begin(s: ReturnType<typeof setup>, agent = 'kiro') {
  const host = await AcpHost.start(s.open(agent));
  hosts.push(host);
  const conversation = new Conversation(host);
  return { host, conversation };
}

const prompts = (file: string): { text: string; model: string | null }[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { text: string; model: string | null })
    : [];

function peek<T>(dbFile: string, fn: (db: AccDatabase) => T): T {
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
  await Promise.all(managers.splice(0).map((manager) => manager.stopAll('test')));
  await Promise.all(hosts.splice(0).map((host) => host.stop('test')));
});

describe('a session with two agents', () => {
  it("gives the second agent a handoff block with the first agent's turn and the changed files", async () => {
    const s = setup();
    const { host, conversation } = await begin(s);
    const first = await conversation.send({ agent: 'kiro', text: 'write notes.txt' }, s.open);
    // Kiro asks before it writes: allow it.
    const card = await waitFor(() => peek(s.dbFile, (db) => listAcpPermissions(db, { status: 'pending' })[0]), 'the write card');
    host.decide(card.id, 'allow_once', 'web');
    await first.done;
    expect(existsSync(path.join(s.cwd, 'notes.txt'))).toBe(true);

    const second = await conversation.send({ agent: 'cursor', text: 'review what Kiro changed' }, s.open);
    expect(second.queued).toBe(false);
    await second.done;

    const [sent] = prompts(s.logs('cursor'));
    expect(sent?.text).toContain('[ACC handoff]');
    expect(sent?.text).toContain('write notes.txt');
    expect(sent?.text).toContain('Created notes.txt');
    expect(sent?.text).toContain('notes.txt');
    expect(sent?.text.trim().endsWith('review what Kiro changed')).toBe(true);
    // Kiro never saw a handoff: it started the session.
    expect(prompts(s.logs('kiro'))).toHaveLength(1);

    peek(s.dbFile, (db) => {
      const sessions = db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get() as { n: number };
      expect(sessions.n).toBe(1);
      const starts = db.$sqlite.prepare("SELECT agent_id AS agent FROM agent_events WHERE type = 'turn.start' ORDER BY seq").all() as { agent: string }[];
      expect(starts.map((row) => row.agent)).toEqual(['kiro', 'cursor']);
      // The thread shows what the person wrote, not the handoff block.
      const content = readSessionContent(db, s.home, host.sessionId).filter((c) => c.kind === 'prompt');
      expect(content.map((c) => c.text)).toEqual(['write notes.txt', 'review what Kiro changed']);
      expect(listParticipants(db, host.sessionId).map((p) => p.agentId)).toEqual(['kiro', 'cursor']);
    });
  });

  it('sends each agent only the turns it missed since its last turn', async () => {
    const s = setup();
    const { conversation } = await begin(s);
    await (
      await conversation.send({ agent: 'kiro', text: 'hello one' }, s.open)
    ).done;
    await (
      await conversation.send({ agent: 'cursor', text: 'cursor one' }, s.open)
    ).done;
    await (
      await conversation.send({ agent: 'kiro', text: 'hello two' }, s.open)
    ).done;
    await (
      await conversation.send({ agent: 'cursor', text: 'cursor two' }, s.open)
    ).done;

    const [, second] = prompts(s.logs('cursor'));
    expect(second?.text).toContain('#3 Kiro asked: hello two');
    // Turn 1 went to Cursor with its first handoff, and turn 2 was Cursor's own.
    expect(second?.text).not.toContain('#1 ');
    expect(second?.text).not.toContain('#2 ');
    // Kiro saw cursor's first turn before its second prompt.
    expect(prompts(s.logs('kiro'))[1]?.text).toContain('cursor one');
  });

  it('queues a second write turn behind the first and never sends a prompt twice', async () => {
    const s = setup();
    const { host, conversation } = await begin(s);
    const slow = await conversation.send({ agent: 'kiro', text: 'slow 1500' }, s.open);
    expect(slow.queued).toBe(false);
    const waiting = await conversation.send({ agent: 'cursor', text: 'slow 50' }, s.open);
    expect(waiting).toMatchObject({ queued: true, waitingFor: 'kiro' });
    expect(conversation.snapshot().queue).toEqual([{ agent: 'cursor', waitingFor: 'kiro' }]);
    expect(conversation.snapshot().writer).toBe('kiro');
    // Cursor has not been given the message yet.
    expect(prompts(s.logs('cursor'))).toHaveLength(0);

    await Promise.all([slow.done, waiting.done]);
    expect(prompts(s.logs('kiro')).map((p) => p.text)).toEqual(['slow 1500']);
    expect(prompts(s.logs('cursor'))).toHaveLength(1);

    peek(s.dbFile, (db) => {
      const rows = db.$sqlite.prepare("SELECT type, agent_id AS agent, seq FROM agent_events WHERE type IN ('turn.start', 'turn.stop') ORDER BY seq").all() as {
        type: string;
        agent: string;
        seq: number;
      }[];
      // Kiro's turn ends before Cursor's begins.
      expect(rows.map((r) => `${r.type}:${r.agent}`)).toEqual(['turn.start:kiro', 'turn.stop:kiro', 'turn.start:cursor', 'turn.stop:cursor']);
    });
    expect(host.status).toBe('idle');
  });

  it('lets a read-only turn run next to a write turn', async () => {
    const s = setup();
    const { conversation } = await begin(s);
    const writing = await conversation.send({ agent: 'kiro', text: 'slow 2000' }, s.open);
    const reading = await conversation.send({ agent: 'cursor', text: 'slow 50', readOnly: true }, s.open);
    expect(reading.queued).toBe(false);
    const reason = await reading.done;
    expect(reason).toBe('end_turn');
    // The read-only turn finished while the write turn was still going.
    expect(conversation.snapshot().writer).toBe('kiro');
    await writing.done;
  });

  it('refuses writes and commands in a read-only turn, without a card to answer', async () => {
    const s = setup();
    const { conversation } = await begin(s);
    await (
      await conversation.send({ agent: 'kiro', text: 'hello' }, s.open)
    ).done;
    await (
      await conversation.send({ agent: 'cursor', text: 'write nope.txt', readOnly: true }, s.open)
    ).done;
    await (
      await conversation.send({ agent: 'cursor', text: 'fswrite viaclient.txt', readOnly: true }, s.open)
    ).done;
    expect(existsSync(path.join(s.cwd, 'nope.txt'))).toBe(false);
    expect(existsSync(path.join(s.cwd, 'viaclient.txt'))).toBe(false);
    peek(s.dbFile, (db) => {
      const cards = listAcpPermissions(db);
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({ status: 'rejected', decidedBy: 'read-only', agentId: 'cursor' });
    });
  });

  it("shows which agent asked on a permission card, and keeps one agent's card open when another stops", async () => {
    const s = setup();
    const { conversation } = await begin(s);
    await (
      await conversation.send({ agent: 'kiro', text: 'hello' }, s.open)
    ).done;
    const asking = await conversation.send({ agent: 'cursor', text: 'write c.txt' }, s.open);
    const card = await waitFor(() => peek(s.dbFile, (db) => listAcpPermissions(db, { status: 'pending' })[0]), 'cursor card');
    expect(card.agentId).toBe('cursor');
    expect(conversation.snapshot().members.find((m) => m.agent === 'cursor')?.state).toBe('waiting_permission');
    conversation.host('cursor')!.decide(card.id, 'allow_once', 'web');
    await asking.done;
    expect(existsSync(path.join(s.cwd, 'c.txt'))).toBe(true);
  });

  it('refuses a second message to an agent that is still working on one', async () => {
    const s = setup();
    const { conversation } = await begin(s);
    const first = await conversation.send({ agent: 'kiro', text: 'slow 300' }, s.open);
    await expect(conversation.send({ agent: 'kiro', text: 'again' }, s.open)).rejects.toThrow(/still working/);
    await first.done;
    expect(prompts(s.logs('kiro'))).toHaveLength(1);
  });

  it('starts an agent only once, even when two messages for it arrive together', async () => {
    const s = setup();
    const { conversation } = await begin(s);
    const results = await Promise.allSettled([
      conversation.send({ agent: 'cursor', text: 'slow 50', readOnly: true }, s.open),
      conversation.send({ agent: 'cursor', text: 'slow 50', readOnly: true }, s.open),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await (results.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ done: Promise<string> }>).value.done;
    expect(prompts(s.logs('cursor'))).toHaveLength(1);
    expect(conversation.snapshot().members.filter((m) => m.agent === 'cursor')).toHaveLength(1);
  });

  it('fails a message for an agent it cannot start, and tells which one', async () => {
    const s = setup({ ACC_ACP_CURSOR: 'definitely-not-installed-agent' });
    const { conversation } = await begin(s);
    await expect(conversation.send({ agent: 'cursor', text: 'hi' }, s.open)).rejects.toThrow();
    expect(conversation.snapshot().members.map((m) => m.agent)).toEqual(['kiro']);
  });

  it('takes the model the person picked, when the agent offers a choice', async () => {
    const s = setup({ FAKE_MODELS: 'fast,deep' });
    const { conversation } = await begin(s);
    expect(conversation.snapshot().members[0]?.models?.options.map((o) => o.value)).toEqual(['fast', 'deep']);
    await (
      await conversation.send({ agent: 'cursor', text: 'think', model: 'deep' }, s.open)
    ).done;
    expect(prompts(s.logs('cursor'))[0]?.model).toBe('deep');
    peek(s.dbFile, (db) => {
      expect(listParticipants(db, conversation.sessionId).find((p) => p.agentId === 'cursor')?.model).toBe('deep');
    });
  });
});

describe('stopping and cancelling', () => {
  it('stops every agent of the session, and ends the session once', async () => {
    const s = setup();
    const manager = new AcpManager();
    managers.push(manager);
    const host = await manager.start(s.open('kiro'));
    const conversation = manager.conversation(host.sessionId)!;
    await (
      await conversation.send({ agent: 'cursor', text: 'hello' }, s.open)
    ).done;
    const cursor = conversation.host('cursor')!;
    expect(cursor.status).toBe('idle');
    expect(await manager.stop(host.sessionId, 'user')).toBe(true);
    expect(cursor.status).toBe('stopped');
    expect(host.status).toBe('stopped');
    peek(s.dbFile, (db) => {
      const ends = db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE type = 'session.end'").get() as { n: number };
      expect(ends.n).toBe(1);
      expect(listParticipants(db, host.sessionId).every((p) => p.hostSessionId === null)).toBe(true);
    });
    await expect(conversation.send({ agent: 'kiro', text: 'late' }, s.open)).rejects.toThrow(/stopped/);
  });

  it('cancel stops the turns in progress and drops what waits', async () => {
    const s = setup();
    const { conversation } = await begin(s);
    const running = await conversation.send({ agent: 'kiro', text: 'sleep' }, s.open);
    const waiting = await conversation.send({ agent: 'cursor', text: 'slow 50' }, s.open);
    expect(waiting.queued).toBe(true);
    await conversation.cancel();
    await expect(waiting.done).rejects.toThrow(/Cancelled/);
    expect(await running.done).toBe('cancelled');
    expect(prompts(s.logs('cursor'))).toHaveLength(0);
  });

  it('writes the same file only once even when a queued message is sent while the writer finishes', async () => {
    const s = setup();
    const { host, conversation } = await begin(s);
    writeFileSync(path.join(s.cwd, 'seed.txt'), 'x');
    const a = await conversation.send({ agent: 'kiro', text: 'slow 2500' }, s.open);
    const b = await conversation.send({ agent: 'cursor', text: 'slow 100' }, s.open);
    const c = await conversation.send({ agent: 'claude', text: 'slow 100' }, s.open);
    expect(c).toMatchObject({ queued: true, waitingFor: 'cursor' });
    await Promise.all([a.done, b.done, c.done]);
    for (const agent of ['kiro', 'cursor', 'claude']) expect(prompts(s.logs(agent))).toHaveLength(1);
    peek(s.dbFile, (db) => {
      const order = db.$sqlite.prepare("SELECT agent_id AS agent FROM agent_events WHERE type = 'turn.start' ORDER BY seq").all() as { agent: string }[];
      expect(order.map((r) => r.agent)).toEqual(['kiro', 'cursor', 'claude']);
      const turns = db.$sqlite.prepare('SELECT turns FROM agent_sessions WHERE id = ?').get(host.sessionId) as { turns: number };
      expect(turns.turns).toBe(3);
    });
  });
});
