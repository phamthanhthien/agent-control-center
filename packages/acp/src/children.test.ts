import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeDatabase,
  createAcpPermission,
  createSessionRequest,
  getChildSession,
  getSessionRequest,
  getSessionTeam,
  listChildSessions,
  openDatabase,
  readBrokerBeat,
  type AccDatabase,
  type SessionRequest,
  type StartPayload,
} from '@acc/db';
import { ChildBroker, CwdLock, type ChildOpenInput } from './children.js';
import type { HostOptions } from './host.js';
import { AcpManager } from './manager.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'testing', 'fake-agent.mjs');
const managers: AcpManager[] = [];
const brokers: ChildBroker[] = [];
const homes: string[] = [];

function setup(env: Record<string, string> = {}, pollMs = 20, beforeOpen?: () => Promise<void>) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-acp-children-')));
  homes.push(home);
  const cwd = path.join(home, 'repo');
  mkdirSync(cwd);
  const dbFile = path.join(home, 'acc.db');
  const opened: ChildOpenInput[] = [];
  const base = (agent: string, folder = cwd): HostOptions => ({
    agent,
    cwd: folder,
    workspaceId: 'repo',
    machineId: 'm1',
    accHome: home,
    dbFile,
    pollMs: 30,
    env: {
      ACC_ACP_KIRO: `${process.execPath} ${FAKE}`,
      ACC_ACP_CURSOR: `${process.execPath} ${FAKE}`,
      ACC_ACP_CLAUDE: `${process.execPath} ${FAKE}`,
      ...env,
    },
  });
  const manager = new AcpManager();
  managers.push(manager);
  const broker = new ChildBroker({
    manager,
    dbFile,
    pollMs,
    limits: () => limits,
    open: async (input) => {
      opened.push(input);
      await beforeOpen?.();
      const extras = {
        ...(input.model ? { model: input.model } : {}),
        ...(input.teamRole ? { teamRole: input.teamRole } : {}),
        ...(input.teamPosition ? { teamPosition: input.teamPosition } : {}),
      };
      // A worktree child gets its own folder, so it needs no turn in the line of the others.
      if (input.workspace === 'worktree') {
        const folder = path.join(home, `wt-${input.id.slice(-6)}`);
        mkdirSync(folder);
        return {
          ...base(input.agent, folder),
          ...extras,
          worktree: { path: folder, branch: `acc/${input.id.slice(-6)}`, baseRef: 'main', baseSha: 'abc' },
        };
      }
      return { ...base(input.agent), ...extras };
    },
  });
  brokers.push(broker);
  broker.start();
  const limits: { maxHosts?: number; maxChildren?: number; maxDepth?: number } = {};
  return { home, cwd, dbFile, base, manager, broker, opened, limits };
}

type Setup = ReturnType<typeof setup>;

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

async function parent(s: Setup, agent = 'kiro') {
  const host = await s.manager.start({ ...s.base(agent), decidedBy: 'web' });
  return host;
}

/** What the MCP server does on `start_session`: an approved card, then a request row. Returns the request id. */
function ask(s: Setup, parentId: string, payload: Partial<StartPayload> = {}, approved = true): string {
  return peek(s.dbFile, (db) => {
    const card = createAcpPermission(db, {
      sessionId: parentId,
      toolCallId: `start:${Date.now()}`,
      title: 'Start a child session',
      kind: 'execute',
      options: [{ optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' }],
      ...(approved ? { decided: { decision: 'allow_once' as const, by: 'web' } } : {}),
    });
    return createSessionRequest(db, {
      kind: 'start',
      parentId,
      permissionId: card,
      payload: { agent: 'cursor', prompt: 'say hello', workspace: 'shared', readonly: false, ...payload },
    });
  });
}

const answer = async (s: Setup, id: string): Promise<SessionRequest> => {
  return waitFor(() => {
    const request = peek(s.dbFile, (db) => getSessionRequest(db, id));
    return request && request.status !== 'queued' && request.status !== 'handling' ? request : false;
  }, `an answer to ${id}`);
};

afterEach(async () => {
  for (const broker of brokers.splice(0)) broker.stop();
  await Promise.all(managers.splice(0).map((manager) => manager.stopAll('test')));
  for (const home of homes.splice(0)) {
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
      // Windows can keep a handle open briefly after the agent process exits.
    }
  }
});

describe('starting a child', () => {
  it('starts the child with the prompt, records the parent and the depth, and answers with its id', async () => {
    const s = setup();
    const main = await parent(s);
    const request = await answer(s, ask(s, main.sessionId, { prompt: 'say hello', agent: 'cursor' }));
    expect(request).toMatchObject({ status: 'done', result: { agent: 'cursor', depth: 1, workspace: 'shared', readonly: false } });
    const childId = request.targetId!;
    expect(request.result?.id).toBe(childId);

    const row = peek(s.dbFile, (db) => getChildSession(db, childId));
    expect(row).toMatchObject({ parentId: main.sessionId, depth: 1, agent: 'cursor' });
    // The child took its first message and finished it.
    await waitFor(() => peek(s.dbFile, (db) => getChildSession(db, childId))?.status === 'idle', 'the child to finish');
    expect(s.manager.list().find((host) => host.id === childId)).toMatchObject({ kind: 'child', parentId: main.sessionId, depth: 1 });
    expect(s.opened[0]).toMatchObject({ agent: 'cursor', depth: 1, workspace: 'shared', readonly: false, parent: { id: main.sessionId } });
  });

  it('opens the child under the id it was promised', async () => {
    const s = setup();
    const main = await parent(s);
    const request = await answer(s, ask(s, main.sessionId));
    expect(request.targetId).toBe(s.opened[0]?.id);
  });

  it('refuses a request whose card the person did not allow', async () => {
    const s = setup();
    const main = await parent(s);
    const request = await answer(s, ask(s, main.sessionId, {}, false));
    expect(request).toMatchObject({ status: 'error', result: { error: expect.stringContaining('did not approve') } });
    expect(s.manager.list()).toHaveLength(1);
  });

  it('refuses a card that belongs to another session', async () => {
    const s = setup();
    const main = await parent(s);
    const other = await s.manager.start({ ...s.base('kiro'), decidedBy: 'web' });
    const stolen = peek(s.dbFile, (db) =>
      createAcpPermission(db, {
        sessionId: other.sessionId,
        toolCallId: 't',
        title: 'x',
        options: [],
        decided: { decision: 'allow_once', by: 'web' },
      })
    );
    const id = peek(s.dbFile, (db) =>
      createSessionRequest(db, {
        kind: 'start',
        parentId: main.sessionId,
        permissionId: stolen,
        payload: { agent: 'cursor', prompt: 'go', workspace: 'shared', readonly: false },
      })
    );
    expect((await answer(s, id)).status).toBe('error');
  });

  it('refuses an unknown agent and an empty prompt', async () => {
    const s = setup();
    const main = await parent(s);
    expect((await answer(s, ask(s, main.sessionId, { agent: 'nope' }))).result).toMatchObject({ error: 'Unknown agent "nope"' });
    expect((await answer(s, ask(s, main.sessionId, { prompt: '   ' }))).result).toMatchObject({ error: 'Give the child a prompt' });
  });

  it('answers a request of a session that was stopped before the broker took it', async () => {
    const s = setup();
    const main = await parent(s);
    const id = ask(s, main.sessionId);
    await s.manager.stop(main.sessionId);
    // Stopping the session closes its open requests, so the caller gets the answer at once.
    expect((await answer(s, id)).result).toMatchObject({ error: 'The session that asked was stopped' });
  });
});

describe('limits', () => {
  it('refuses a third level: a child of a child is depth 2, and its own child would be depth 3', async () => {
    const s = setup();
    const main = await parent(s);
    const first = await answer(s, ask(s, main.sessionId, { agent: 'cursor', workspace: 'worktree', prompt: 'go' }));
    expect(first.status).toBe('done');
    const second = await answer(s, ask(s, first.targetId!, { agent: 'kiro', workspace: 'worktree', prompt: 'go deeper' }));
    expect(second).toMatchObject({ status: 'done', result: { depth: 2 } });
    const third = await answer(s, ask(s, second.targetId!, { agent: 'kiro', workspace: 'worktree', prompt: 'too deep' }));
    expect(third).toMatchObject({ status: 'error', result: { error: expect.stringContaining('Too deep') } });
    expect(peek(s.dbFile, (db) => listChildSessions(db, second.targetId!))).toHaveLength(0);
  });

  it('refuses the fourth live child of one session, and allows one again when a child stops', async () => {
    const s = setup();
    const main = await parent(s);
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const request = await answer(s, ask(s, main.sessionId, { workspace: 'worktree', prompt: `task ${i}` }));
      expect(request.status).toBe('done');
      ids.push(request.targetId!);
    }
    const fourth = await answer(s, ask(s, main.sessionId, { workspace: 'worktree', prompt: 'task 4' }));
    expect(fourth).toMatchObject({ status: 'error', result: { error: expect.stringContaining('3 live children') } });
    expect(peek(s.dbFile, (db) => listChildSessions(db, main.sessionId))).toHaveLength(3);

    await s.manager.stop(ids[0]!, 'user');
    const again = await answer(s, ask(s, main.sessionId, { workspace: 'worktree', prompt: 'task 5' }));
    expect(again.status).toBe('done');
  });

  it('counts the children of one session apart from those of another', async () => {
    const s = setup();
    const one = await parent(s);
    const two = await parent(s);
    for (let i = 0; i < 3; i += 1) expect((await answer(s, ask(s, one.sessionId, { workspace: 'worktree' }))).status).toBe('done');
    expect((await answer(s, ask(s, two.sessionId, { workspace: 'worktree' }))).status).toBe('done');
  });

  it('refuses a child when the agents in all sessions reach the limit', async () => {
    const s = setup();
    s.limits.maxHosts = 3;
    const main = await parent(s);
    expect((await answer(s, ask(s, main.sessionId, { workspace: 'worktree' }))).status).toBe('done');
    expect((await answer(s, ask(s, main.sessionId, { workspace: 'worktree' }))).status).toBe('done');
    const third = await answer(s, ask(s, main.sessionId, { workspace: 'worktree' }));
    expect(third).toMatchObject({ status: 'error', result: { error: expect.stringContaining('most is 3') } });
    expect(s.manager.liveHostCount()).toBe(3);
  });

  it('reads the limits again on every request', async () => {
    const s = setup();
    const main = await parent(s);
    s.limits.maxChildren = 1;
    expect((await answer(s, ask(s, main.sessionId, { workspace: 'worktree' }))).status).toBe('done');
    expect((await answer(s, ask(s, main.sessionId, { workspace: 'worktree' }))).status).toBe('error');
    s.limits.maxChildren = 2;
    expect((await answer(s, ask(s, main.sessionId, { workspace: 'worktree' }))).status).toBe('done');
  });
});

describe('stopping the parent', () => {
  it('stops every child and grandchild, and leaves no agent process of theirs behind', async () => {
    const s = setup();
    const main = await parent(s);
    const a = await answer(s, ask(s, main.sessionId, { workspace: 'worktree', prompt: 'sleep' }));
    const b = await answer(s, ask(s, main.sessionId, { workspace: 'worktree', prompt: 'sleep' }));
    const deep = await answer(s, ask(s, a.targetId!, { workspace: 'worktree', prompt: 'sleep' }));
    expect([a.status, b.status, deep.status]).toEqual(['done', 'done', 'done']);
    expect(s.manager.liveHostCount()).toBe(4);

    await s.manager.stop(main.sessionId, 'user');

    expect(s.manager.liveHostCount()).toBe(0);
    expect(s.manager.list().filter((host) => host.state !== 'stopped')).toEqual([]);
    for (const id of [a.targetId!, b.targetId!, deep.targetId!]) {
      const row = peek(s.dbFile, (db) => getChildSession(db, id));
      expect(row).toMatchObject({ live: false, status: expect.stringMatching(/ended|failed/) });
    }
  });

  it('stops the children when the parent agent dies by itself', async () => {
    const s = setup();
    const main = await parent(s);
    const child = await answer(s, ask(s, main.sessionId, { workspace: 'worktree', prompt: 'sleep' }));
    // Ask the parent's fake agent to exit.
    void s.manager
      .conversation(main.sessionId)
      ?.send({ text: 'crash' })
      .catch(() => undefined);
    await waitFor(() => s.manager.liveHostCount() === 0, 'the children to stop with the parent');
    expect(peek(s.dbFile, (db) => getChildSession(db, child.targetId!))?.live).toBe(false);
  });

  it('closes the requests the parent left open', async () => {
    // The broker polls once a minute here: after its first round nothing takes the request before the parent stops.
    const s = setup({}, 60_000);
    const main = await parent(s);
    await waitFor(() => peek(s.dbFile, (db) => readBrokerBeat(db)), 'the first round');
    const id = peek(s.dbFile, (db) => createSessionRequest(db, { kind: 'send', parentId: main.sessionId, targetId: 'x', payload: { text: 'hi' } }));
    await s.manager.stop(main.sessionId, 'user');
    expect(peek(s.dbFile, (db) => getSessionRequest(db, id))).toMatchObject({ status: 'cancelled', result: { error: expect.stringContaining('was stopped') } });
  });
});

describe('messages to a child', () => {
  it('delivers a message to a live child of the caller', async () => {
    const s = setup();
    const main = await parent(s);
    const started = await answer(s, ask(s, main.sessionId, { workspace: 'worktree', prompt: 'first' }));
    const childId = started.targetId!;
    await waitFor(() => peek(s.dbFile, (db) => getChildSession(db, childId))?.status === 'idle', 'the first turn');
    const id = peek(s.dbFile, (db) => createSessionRequest(db, { kind: 'send', parentId: main.sessionId, targetId: childId, payload: { text: 'second' } }));
    expect(await answer(s, id)).toMatchObject({ status: 'done', result: { id: childId } });
    await waitFor(
      () => peek(s.dbFile, (db) => getChildSession(db, childId))?.status === 'idle' && s.manager.get(childId)?.working === false,
      'the second turn'
    );
    const turns = peek(s.dbFile, (db) =>
      db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE session_id = ? AND type = 'turn.start'").get(childId)
    ) as { n: number };
    expect(turns.n).toBe(2);
  });

  it('refuses a session that is not a child of the caller, and a child that has ended', async () => {
    const s = setup();
    const main = await parent(s);
    const other = await parent(s);
    const started = await answer(s, ask(s, other.sessionId, { workspace: 'worktree' }));
    const send = (parentId: string, targetId: string) =>
      peek(s.dbFile, (db) => createSessionRequest(db, { kind: 'send', parentId, targetId, payload: { text: 'hi' } }));
    expect((await answer(s, send(main.sessionId, started.targetId!))).result).toMatchObject({ error: 'That is not a child of this session' });
    expect((await answer(s, send(main.sessionId, other.sessionId))).status).toBe('error');
    await s.manager.stop(started.targetId!, 'user');
    expect((await answer(s, send(other.sessionId, started.targetId!))).result).toMatchObject({ error: expect.stringContaining('has ended') });
  });
});

describe('the heartbeat', () => {
  it('keeps beating while opening a child is pending', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const s = setup({}, 20, () => pending);
    try {
      const main = await parent(s);
      ask(s, main.sessionId);
      await waitFor(() => s.opened.length > 0, 'child opening');
      const first = peek(s.dbFile, (db) => readBrokerBeat(db))!;
      await waitFor(
        () => {
          const beat = peek(s.dbFile, (db) => readBrokerBeat(db));
          return beat && beat.beatAt > first.beatAt;
        },
        'heartbeat during child opening',
        1000
      );
    } finally {
      release();
    }
  });

  it('beats with the limits and the live agents while it runs', async () => {
    const s = setup();
    s.limits.maxHosts = 4;
    await parent(s);
    const beat = await waitFor(() => peek(s.dbFile, (db) => readBrokerBeat(db)), 'a heartbeat');
    expect(beat).toMatchObject({ maxHosts: 4, pid: process.pid });
  });
});

describe('writing in a shared folder', () => {
  it('lets one writing child at a time work in a folder, in the order they asked', async () => {
    const release = path.join(mkdtempSync(path.join(tmpdir(), 'acc-release-')), 'release');
    const s = setup({ FAKE_RELEASE_FILE: release });
    const main = await parent(s);
    const first = await answer(s, ask(s, main.sessionId, { prompt: 'hold' }));
    const second = await answer(s, ask(s, main.sessionId, { prompt: 'slow 100' }));
    const status = (id: string) => peek(s.dbFile, (db) => getChildSession(db, id))?.status;
    // The second child has started its agent but waits: no turn of its own yet.
    expect(status(second.targetId!)).toBe('queued');
    expect(status(first.targetId!)).toBe('working');
    writeFileSync(release, '');
    await waitFor(() => status(first.targetId!) === 'idle', 'the first child to finish');
    await waitFor(() => status(second.targetId!) === 'idle', 'the second child to finish');
    const turnStart = (id: string) =>
      (peek(s.dbFile, (db) => db.$sqlite.prepare("SELECT ts FROM agent_events WHERE session_id = ? AND type = 'turn.start'").get(id)) as { ts: string }).ts;
    const turnEnd = (id: string) =>
      (peek(s.dbFile, (db) => db.$sqlite.prepare("SELECT ts FROM agent_events WHERE session_id = ? AND type = 'turn.stop'").get(id)) as { ts: string }).ts;
    expect(turnStart(second.targetId!) >= turnEnd(first.targetId!)).toBe(true);
  });

  it('does not make a read-only child or a child in its own worktree wait', async () => {
    const release = path.join(mkdtempSync(path.join(tmpdir(), 'acc-release-')), 'release');
    const s = setup({ FAKE_RELEASE_FILE: release });
    const main = await parent(s);
    const writer = await answer(s, ask(s, main.sessionId, { prompt: 'hold' }));
    const reader = await answer(s, ask(s, main.sessionId, { prompt: 'slow 50', readonly: true }));
    const own = await answer(s, ask(s, main.sessionId, { prompt: 'slow 50', workspace: 'worktree' }));
    const status = (id: string) => peek(s.dbFile, (db) => getChildSession(db, id))?.status;
    await waitFor(() => status(reader.targetId!) === 'idle' && status(own.targetId!) === 'idle', 'the free children to finish');
    expect(status(writer.targetId!)).toBe('working');
    expect(peek(s.dbFile, (db) => getChildSession(db, reader.targetId!))?.readonly).toBe(true);
    writeFileSync(release, '');
  });

  it('a read-only child runs on the read-only policy: a write is refused without a card', async () => {
    const s = setup();
    const main = await parent(s);
    const request = await answer(s, ask(s, main.sessionId, { prompt: 'write nope.txt', readonly: true }));
    await waitFor(() => peek(s.dbFile, (db) => getChildSession(db, request.targetId!))?.status === 'idle', 'the read-only child to finish');
    const cards = peek(s.dbFile, (db) =>
      db.$sqlite.prepare('SELECT status, decided_by AS by FROM acp_permissions WHERE session_id = ?').all(request.targetId!)
    ) as { status: string; by: string }[];
    expect(cards.every((card) => card.status === 'rejected')).toBe(true);
    expect(cards[0]?.by).toBe('read-only');
  });
});

describe('starting a child with a team role', () => {
  it('sets the model through ACP when the agent offers it, and records team_role and team_position', async () => {
    const s = setup({ FAKE_MODELS: 'haiku,sonnet,opus' });
    const main = await parent(s);
    const request = await answer(
      s,
      ask(s, main.sessionId, {
        agent: 'cursor',
        prompt: 'say hello',
        model: 'opus',
        teamRole: 'specialist',
        teamPosition: 'specialist',
      })
    );
    expect(request).toMatchObject({
      status: 'done',
      result: { role: 'specialist', position: 'specialist', model: 'opus' },
    });
    expect(peek(s.dbFile, (db) => getSessionTeam(db, request.targetId!))).toEqual({
      teamRole: 'specialist',
      teamPosition: 'specialist',
    });
    expect(s.manager.get(request.targetId!)?.model).toBe('opus');
    expect(s.opened[0]).toMatchObject({ model: 'opus', teamRole: 'specialist', teamPosition: 'specialist' });
  });

  it('reports when the requested model is missing and the child runs on the default', async () => {
    const s = setup({ FAKE_MODELS: 'haiku,sonnet' });
    const main = await parent(s);
    const request = await answer(
      s,
      ask(s, main.sessionId, {
        agent: 'cursor',
        prompt: 'say hello',
        model: 'opus',
        teamRole: 'specialist',
        teamPosition: 'specialist',
      })
    );
    expect(request.status).toBe('done');
    expect(request.result?.model).toBe('requested opus, running haiku');
    expect(s.manager.get(request.targetId!)?.model).toBe('haiku');
  });
});

describe('CwdLock', () => {
  it('hands the folder to one holder at a time, in order, and tells folders apart', async () => {
    const lock = new CwdLock();
    const order: string[] = [];
    const a = await lock.acquire('/work/a');
    const second = lock.acquire('/work/a').then((release) => {
      order.push('second');
      release();
    });
    const other = await lock.acquire('/work/b');
    order.push('other folder is free');
    other();
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual(['other folder is free']);
    a();
    await second;
    expect(order).toEqual(['other folder is free', 'second']);
    await new Promise((r) => setTimeout(r, 5));
    expect(lock.busy).toBe(0);
  });
});
