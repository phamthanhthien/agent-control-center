import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AcpManager, ChildBroker, type HostOptions } from '@acc/acp';
import {
  AcpRecorder,
  claimSessionRequests,
  closeDatabase,
  decideAcpPermission,
  finishSessionRequest,
  getChildSession,
  getSessionRequest,
  listAcpPermissions,
  openDatabase,
  readBrokerBeat,
  setWorkspaceTeamMode,
  writeBrokerBeat,
  type AccDatabase,
} from '@acc/db';
import { getSessionResultTool, listChildSessionsTool, listTeamRolesTool, sendToSessionTool, startSessionTool, type ChildToolEnv } from './children.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'acp', 'src', 'testing', 'fake-agent.mjs');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

let home = '';
let cwd = '';
let env: ChildToolEnv;
const open: AccDatabase[] = [];
const managers: AcpManager[] = [];
const brokers: ChildBroker[] = [];
const dbFile = () => path.join(home, 'acc.db');

function peek<T>(fn: (db: AccDatabase) => T): T {
  const db = openDatabase(dbFile());
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

async function waitFor<T>(read: () => T | undefined | false | null, what: string, ms = 8000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** The person: answers the first open card of a session. */
async function answerNext(decision: 'allow_once' | 'allow_session' | 'reject', sessionId?: string): Promise<string> {
  const card = await waitFor(() => peek((db) => listAcpPermissions(db, { status: 'pending', ...(sessionId ? { sessionId } : {}) })[0]), 'a card');
  peek((db) => decideAcpPermission(db, card.id, decision, 'web'));
  return card.id;
}

beforeEach(() => {
  home = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-mcp-child-home-')));
  cwd = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-mcp-child-cwd-')));
  openDatabase(dbFile()).$sqlite.close();
  // pickupMs is the real 10 s window: on a loaded Windows runner a fake or real dashboard can miss 400 ms.
  env = {
    accHome: home,
    accRoot: ROOT,
    sessionId: undefined,
    sessionCwd: undefined,
    remembered: { cardId: null },
    approvalMs: 3000,
    pollMs: 20,
    pickupMs: 10_000,
    openMs: 8000,
  };
});

/** A recorder keeps its own database handle for as long as the test uses it. */
function recorder(init: Parameters<typeof AcpRecorder.start>[2]): AcpRecorder {
  const db = openDatabase(dbFile());
  open.push(db);
  return AcpRecorder.start(db, home, init);
}

afterEach(async () => {
  for (const db of open.splice(0)) closeDatabase(db);
  for (const broker of brokers.splice(0)) broker.stop();
  await Promise.all(managers.splice(0).map((manager) => manager.stopAll('test')));
  for (const dir of [home, cwd]) {
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows can keep a handle open briefly after the agent process exits.
    }
  }
  home = '';
  cwd = '';
});

function ensureWorkspace(teamMode: 'off' | 'on' = 'off') {
  peek((db) => {
    db.$sqlite
      .prepare(
        "INSERT OR IGNORE INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-12-01T00:00:00Z')"
      )
      .run(cwd);
    setWorkspaceTeamMode(db, 'app', teamMode);
  });
}

/** A main session row, as the dashboard records it, without an agent process behind it. */
function seed(nativeId = 'native-parent', depth = 0, parentId?: string, team?: { role?: string; position?: string }) {
  return recorder({
    workspaceId: 'app',
    machineId: 'm1',
    target: 'kiro',
    nativeId,
    cwd,
    ...(parentId ? { kind: 'child' as const, parentSessionId: parentId, depth } : {}),
    ...(team?.role ? { teamRole: team.role } : {}),
    ...(team?.position ? { teamPosition: team.position } : {}),
    now: Date.parse('2026-12-01T05:00:00Z') + Math.floor(Math.random() * 1000),
  }).id;
}

const beat = (patch: { maxHosts?: number; liveHosts?: number } = {}) =>
  peek((db) => writeBrokerBeat(db, { beatAt: Date.now(), maxHosts: 6, liveHosts: 1, pid: 1, ...patch }));

const cards = (sessionId: string) => peek((db) => listAcpPermissions(db, { sessionId }));
const requests = () => peek((db) => db.$sqlite.prepare('SELECT id FROM session_requests').all() as { id: string }[]);

/** The dashboard: takes every request and answers it with a fixed child id. */
function fakeDashboard(childId = 'CHILD1') {
  const timer = setInterval(() => {
    const db = openDatabase(dbFile());
    try {
      for (const request of claimSessionRequests(db)) {
        if (request.kind === 'start') finishSessionRequest(db, request.id, { ok: true, result: { id: childId, agent: 'cursor', depth: 1 }, targetId: childId });
        else finishSessionRequest(db, request.id, { ok: true, result: { id: request.targetId, queued: false } });
      }
    } finally {
      closeDatabase(db);
    }
  }, 20);
  return () => clearInterval(timer);
}

describe('start_session: what it checks before it asks the person', () => {
  it('needs a session of the Agents page', async () => {
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({ error: expect.stringContaining('Agents page') });
    env.sessionId = 'missing';
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({ error: expect.stringContaining('no open session') });
  });

  it('rejects an unknown agent, an empty prompt and a wrong workspace without a card', async () => {
    env.sessionId = seed();
    beat();
    expect(await startSessionTool({ agent: 'nope', prompt: 'x' }, env)).toMatchObject({ error: expect.stringContaining('Unknown agent "nope"') });
    expect(await startSessionTool({ agent: 'cursor', prompt: '  ' }, env)).toMatchObject({ error: expect.stringContaining('Give the child a prompt') });
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x', workspace: 'elsewhere' }, env)).toMatchObject({
      error: expect.stringContaining('workspace is'),
    });
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x'.repeat(9000) }, env)).toMatchObject({ error: expect.stringContaining('too long') });
    expect(cards(env.sessionId)).toHaveLength(0);
  });

  it('refuses at depth 3 before any card', async () => {
    const main = seed('n0');
    const one = seed('n1', 1, main);
    const two = seed('n2', 2, one);
    beat();
    env.sessionId = two;
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({ error: expect.stringContaining('Too deep') });
    expect(cards(two)).toHaveLength(0);
    expect(requests()).toHaveLength(0);
    // The level below is still allowed to ask.
    env.sessionId = one;
    const stop = fakeDashboard();
    const answered = answerNext('allow_once', one);
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({ id: 'CHILD1' });
    await answered;
    stop();
  });

  it('refuses the fourth live child before any card, and counts only the live ones', async () => {
    const main = seed();
    const kids = [1, 2, 3].map((n) => seed(`k${n}`, 1, main));
    beat();
    env.sessionId = main;
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({ error: expect.stringContaining('3 live children') });
    expect(cards(main)).toHaveLength(0);
    peek((db) => db.$sqlite.prepare("UPDATE agent_sessions SET ended_at = '2026-12-01T06:00:00Z', end_reason = 'user' WHERE id = ?").run(kids[0]!));
    const stop = fakeDashboard();
    const answered = answerNext('allow_once', main);
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({ id: 'CHILD1' });
    await answered;
    stop();
  });

  it('says so when no dashboard beats, and when all agents are in use', async () => {
    env.sessionId = seed();
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({ error: expect.stringContaining('No ACC dashboard is running') });
    beat({ maxHosts: 6, liveHosts: 6 });
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({ error: expect.stringContaining('already runs 6 agents') });
    expect(cards(env.sessionId)).toHaveLength(0);
  });
});

describe('start_session: the approval card', () => {
  it('opens a card that names the agent, the folder mode and the prompt, and starts after Allow once', async () => {
    const parent = seed();
    env.sessionId = parent;
    beat();
    const stop = fakeDashboard();
    const answered = answerNext('allow_once', parent);
    const result = await startSessionTool({ agent: 'Cursor', prompt: 'review the diff', workspace: 'worktree', readonly: true }, env);
    await answered;
    stop();
    expect(result).toMatchObject({ id: 'CHILD1', agent: 'cursor' });
    const [card] = cards(parent);
    expect(card).toMatchObject({ title: 'Start a child session', kind: 'delegate', status: 'allowed', decision: 'allow_once' });
    expect(card?.detail).toBe('cursor · own worktree · read-only: review the diff');
    const [row] = peek((db) =>
      db.$sqlite.prepare('SELECT kind, parent_session_id AS parent, payload_json AS payload, permission_id AS card FROM session_requests').all()
    ) as {
      kind: string;
      parent: string;
      payload: string;
      card: string;
    }[];
    expect(row).toMatchObject({ kind: 'start', parent, card: card?.id });
    expect(JSON.parse(row!.payload)).toEqual({ agent: 'cursor', prompt: 'review the diff', workspace: 'worktree', readonly: true });
  });

  it('starts nothing when the person rejects', async () => {
    const parent = seed();
    env.sessionId = parent;
    beat();
    const answered = answerNext('reject', parent);
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({ status: 'rejected' });
    await answered;
    expect(requests()).toHaveLength(0);
  });

  it('closes the card and starts nothing when nobody answers in time', async () => {
    const parent = seed();
    env.sessionId = parent;
    env.approvalMs = 150;
    beat();
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({ status: 'not-answered' });
    expect(cards(parent)[0]).toMatchObject({ status: 'cancelled' });
    expect(requests()).toHaveLength(0);
  });

  it('remembers Always allow for this connection, so the next start opens no card', async () => {
    const parent = seed();
    env.sessionId = parent;
    beat();
    const stop = fakeDashboard();
    const answered = answerNext('allow_session', parent);
    expect(await startSessionTool({ agent: 'cursor', prompt: 'one' }, env)).toMatchObject({ id: 'CHILD1' });
    await answered;
    expect(await startSessionTool({ agent: 'cursor', prompt: 'two' }, env)).toMatchObject({ id: 'CHILD1' });
    stop();
    expect(cards(parent)).toHaveLength(1);
    expect(requests()).toHaveLength(2);
    // Another connection has to ask again. Refresh the broker beat: on a slow Windows
    // runner the opening beat can go stale (BROKER_FRESH_MS) before this call, which
    // would return "No ACC dashboard" instead of waiting out approvalMs for not-answered.
    beat();
    const other: ChildToolEnv = { ...env, remembered: { cardId: null }, approvalMs: 150 };
    expect(await startSessionTool({ agent: 'cursor', prompt: 'three' }, other)).toMatchObject({ status: 'not-answered' });
  });

  it('gives up with a clear message when no dashboard takes the request, and withdraws it', async () => {
    const parent = seed();
    env.sessionId = parent;
    env.pickupMs = 400;
    // Allow the approval responder enough time on a loaded Windows runner; this test exercises pickup, not approval expiry.
    env.approvalMs = 30_000;
    beat();
    const answered = answerNext('allow_once', parent);
    const result = await startSessionTool({ agent: 'cursor', prompt: 'x' }, env);
    await answered;
    expect(result).toMatchObject({ error: expect.stringContaining('No ACC dashboard is running') });
    const [row] = requests();
    expect(peek((db) => getSessionRequest(db, row!.id))?.status).toBe('cancelled');
  });

  it('hands the dashboard error to the agent', async () => {
    const parent = seed();
    env.sessionId = parent;
    beat();
    const timer = setInterval(() => {
      const db = openDatabase(dbFile());
      try {
        for (const request of claimSessionRequests(db))
          finishSessionRequest(db, request.id, { ok: false, error: 'ACC already runs 6 agents (the most is 6).' });
      } finally {
        closeDatabase(db);
      }
    }, 20);
    const answered = answerNext('allow_once', parent);
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toEqual({ error: 'ACC already runs 6 agents (the most is 6).' });
    await answered;
    clearInterval(timer);
  });
});

describe('reading and messaging children', () => {
  it('lists only the children of the caller', async () => {
    const main = seed();
    const other = seed('other');
    const mine = seed('mine', 1, main);
    seed('theirs', 1, other);
    env.sessionId = main;
    const listed = (await listChildSessionsTool(env)) as { children: { id: string; agent: string; status: string; workspace: string; readonly: boolean }[] };
    expect(listed.children.map((child) => child.id)).toEqual([mine]);
    expect(listed.children[0]).toMatchObject({ agent: 'kiro', status: 'queued', workspace: 'shared', readonly: false });
  });

  it('will not read or message a session that is not its own child', async () => {
    const main = seed();
    const other = seed('other');
    const foreign = seed('theirs', 1, other);
    env.sessionId = main;
    expect(await getSessionResultTool({ id: foreign }, env)).toMatchObject({ error: expect.stringContaining('not a child of this session') });
    expect(await sendToSessionTool({ id: foreign, text: 'hi' }, env)).toMatchObject({ error: expect.stringContaining('not a child of this session') });
    expect(await getSessionResultTool({ id: other }, env)).toMatchObject({ error: expect.stringContaining('not a child') });
    // A grandchild is not reachable from the top either.
    const mine = seed('mine', 1, main);
    const grandchild = seed('grand', 2, mine);
    expect(await getSessionResultTool({ id: grandchild }, env)).toMatchObject({ error: expect.stringContaining('not a child') });
  });

  it('returns the last message and the changed files, and says whether the child is done', async () => {
    const main = seed();
    const kid = recorder({ workspaceId: 'app', machineId: 'm1', target: 'cursor', nativeId: 'kid', cwd, kind: 'child', parentSessionId: main, depth: 1 });
    env.sessionId = main;
    const working = await getSessionResultTool({ id: kid.id }, env);
    expect(working).toMatchObject({ status: 'queued', done: false });
    kid.prompt('do the thing');
    kid.reply('I did the thing.');
    peek((db) =>
      db.$sqlite
        .prepare("INSERT INTO agent_session_files (session_id, path, edits, added, removed, first_at, last_at) VALUES (?, 'src/x.ts', 1, 4, 1, 'a', 'b')")
        .run(kid.id)
    );
    expect(await getSessionResultTool({ id: kid.id }, env)).toMatchObject({ status: 'working', done: false });
    kid.stop('end_turn');
    const done = (await getSessionResultTool({ id: kid.id }, env)) as { done: boolean; result: string; files: string[]; status: string };
    expect(done).toMatchObject({ status: 'idle', done: true, files: ['src/x.ts'] });
    expect(done.result).toBe('I did the thing.\n\nChanges: 1 file.\n- src/x.ts (+4 -1)');
  });

  it('waits for the turn to end up to wait_seconds', async () => {
    const main = seed();
    const kid = recorder({ workspaceId: 'app', machineId: 'm1', target: 'cursor', nativeId: 'kid', cwd, kind: 'child', parentSessionId: main, depth: 1 });
    env.sessionId = main;
    kid.prompt('work');
    const finish = setTimeout(() => {
      kid.reply('late answer');
      kid.stop('end_turn');
    }, 250);
    const started = Date.now();
    const result = await getSessionResultTool({ id: kid.id, wait_seconds: 5 }, env);
    clearTimeout(finish);
    expect(result).toMatchObject({ done: true, status: 'idle' });
    expect((result as { result: string }).result).toContain('late answer');
    // Under the 5 s cap, with room for a loaded runner.
    expect(Date.now() - started).toBeLessThan(4500);
    // With no wait it answers at once, still working.
    kid.prompt('more work');
    const t = Date.now();
    expect(await getSessionResultTool({ id: kid.id }, env)).toMatchObject({ done: false, status: 'working' });
    expect(Date.now() - t).toBeLessThan(2000);
    const slow = await getSessionResultTool({ id: kid.id, wait_seconds: 0.2 }, env);
    expect(slow).toMatchObject({ done: false });
  });

  it('caps the result at 4 KB', async () => {
    const main = seed();
    const kid = recorder({ workspaceId: 'app', machineId: 'm1', target: 'cursor', nativeId: 'kid', cwd, kind: 'child', parentSessionId: main, depth: 1 });
    kid.prompt('go');
    kid.reply('x'.repeat(20_000));
    kid.stop('end_turn');
    env.sessionId = main;
    const result = (await getSessionResultTool({ id: kid.id }, env)) as { result: string; truncated: boolean };
    expect(Buffer.byteLength(result.result)).toBeLessThanOrEqual(4096);
    expect(result.truncated).toBe(true);
  });

  it('suggests a merge for a worktree child that is done and changed files', async () => {
    const main = seed();
    const kid = recorder({
      workspaceId: 'app',
      machineId: 'm1',
      target: 'cursor',
      nativeId: 'kid',
      cwd: '/tmp/wt',
      kind: 'child',
      parentSessionId: main,
      depth: 1,
      worktree: { path: '/tmp/wt', branch: 'acc/kid', baseRef: 'main', baseSha: 'abc' },
    });
    kid.prompt('go');
    kid.reply('done');
    peek((db) =>
      db.$sqlite
        .prepare("INSERT INTO agent_session_files (session_id, path, edits, added, removed, first_at, last_at) VALUES (?, 'a.ts', 1, 1, 0, 'a', 'b')")
        .run(kid.id)
    );
    env.sessionId = main;
    expect(await getSessionResultTool({ id: kid.id }, env)).toMatchObject({
      worktree: { branch: 'acc/kid', baseRef: 'main' },
      workspace: 'worktree',
      done: false,
    });
    kid.stop('end_turn');
    const finished = (await getSessionResultTool({ id: kid.id }, env)) as { worktree: { mergeSuggestion?: string } };
    expect(finished.worktree.mergeSuggestion).toContain('git merge acc/kid');
    expect(finished.worktree.mergeSuggestion).toContain('Do not merge it without asking');
  });

  it('send_to_session refuses an ended child and needs a message', async () => {
    const main = seed();
    const kid = seed('kid', 1, main);
    env.sessionId = main;
    beat();
    expect(await sendToSessionTool({ id: kid, text: '  ' }, env)).toMatchObject({ error: 'Write the message to send.' });
    peek((db) => db.$sqlite.prepare("UPDATE agent_sessions SET ended_at = '2026-12-01T06:00:00Z', end_reason = 'idle' WHERE id = ?").run(kid));
    expect(await sendToSessionTool({ id: kid, text: 'hello' }, env)).toMatchObject({ error: expect.stringContaining('has ended') });
  });

  it('send_to_session leaves a request for the dashboard and returns when it is answered', async () => {
    const main = seed();
    const kid = seed('kid', 1, main);
    env.sessionId = main;
    beat();
    const stop = fakeDashboard();
    expect(await sendToSessionTool({ id: kid, text: 'one more thing' }, env)).toEqual({ id: kid, status: 'sent' });
    stop();
    const [row] = peek((db) => db.$sqlite.prepare('SELECT kind, target_session_id AS target, payload_json AS payload FROM session_requests').all()) as {
      kind: string;
      target: string;
      payload: string;
    }[];
    expect(row).toMatchObject({ kind: 'send', target: kid });
    expect(JSON.parse(row!.payload)).toEqual({ text: 'one more thing' });
  });
});

/* ---------------------------------------------------------------------------------------------- the whole way, with real agents */

/** A parent session run by a fake agent, the broker behind it, and the MCP env of that parent. */
async function world() {
  const manager = new AcpManager();
  managers.push(manager);
  const base = (agent: string, folder = cwd): HostOptions => ({
    agent,
    cwd: folder,
    workspaceId: 'app',
    machineId: 'm1',
    accHome: home,
    dbFile: dbFile(),
    pollMs: 30,
    env: { ACC_ACP_KIRO: `${process.execPath} ${FAKE}`, ACC_ACP_CURSOR: `${process.execPath} ${FAKE}`, ACC_ACP_CLAUDE: `${process.execPath} ${FAKE}` },
  });
  const broker = new ChildBroker({
    manager,
    dbFile: dbFile(),
    pollMs: 20,
    open: async (input) => {
      const extras = {
        ...(input.model ? { model: input.model } : {}),
        ...(input.teamRole ? { teamRole: input.teamRole } : {}),
        ...(input.teamPosition ? { teamPosition: input.teamPosition } : {}),
      };
      if (input.workspace === 'worktree') {
        const folder = path.join(home, `wt-${input.id.slice(-6)}`);
        mkdirSync(folder, { recursive: true });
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
  const parent = await manager.start({ ...base('kiro'), decidedBy: 'web' });
  // A real broker spawns real agent processes here, which on a loaded Windows runner takes seconds: wider windows.
  const as = (sessionId: string): ChildToolEnv => ({ ...env, sessionId, remembered: { cardId: null }, approvalMs: 15_000, openMs: 30_000 });
  return { manager, parent, as, base };
}

describe('a parent agent and its children, end to end', () => {
  it('start_session raises a card, the child runs on approval, and get_session_result returns its summary', async () => {
    const w = await world();
    await waitFor(() => peek((db) => db.$sqlite.prepare('SELECT 1 AS x FROM child_broker').get()), 'the dashboard heartbeat');
    const parentEnv = w.as(w.parent.sessionId);

    const answered = answerNext('allow_once', w.parent.sessionId);
    const started = (await startSessionTool({ agent: 'cursor', prompt: 'write summary.txt', workspace: 'shared' }, parentEnv)) as {
      id: string;
      depth: number;
      agent: string;
    };
    const cardId = await answered;
    expect(started).toMatchObject({ agent: 'cursor', depth: 1 });
    // The card was the parent's, and the person answered it.
    expect(cards(w.parent.sessionId).find((card) => card.id === cardId)).toMatchObject({ title: 'Start a child session', status: 'allowed' });

    // The child asks before it writes; the person allows it from the child's own view.
    const writeCard = await answerNext('allow_once', started.id);
    expect(writeCard).toBeTruthy();
    const result = (await getSessionResultTool({ id: started.id, wait_seconds: 20 }, parentEnv)) as {
      done: boolean;
      result: string;
      files: string[];
      status: string;
    };
    expect(result).toMatchObject({ done: true, status: 'idle' });
    expect(result.result).toContain('Created summary.txt');
    expect(result.result).toContain('Changes: 1 file.');
    expect(result.files).toEqual(['summary.txt']);
    expect(peek((db) => getChildSession(db, started.id))).toMatchObject({ parentId: w.parent.sessionId, depth: 1, live: true });

    // The parent can follow up with the same child.
    // The test runs broker and MCP in one event loop, unlike separate dashboard and MCP processes.
    // Synchronous database reads above can delay its heartbeat on a loaded Windows runner.
    await new Promise((resolve) => setTimeout(resolve, 25));
    await waitFor(() => peek((db) => readBrokerBeat(db)), 'a fresh dashboard heartbeat');
    const sent = await sendToSessionTool({ id: started.id, text: 'thanks' }, parentEnv);
    expect(sent).toMatchObject({ id: started.id, status: 'sent' });
    const again = (await getSessionResultTool({ id: started.id, wait_seconds: 20 }, parentEnv)) as { result: string };
    expect(again.result).toContain('echo thanks');
  });

  it('refuses depth 3 and the 4th child, and stopping the parent leaves no live child', async () => {
    const w = await world();
    await waitFor(() => peek((db) => db.$sqlite.prepare('SELECT 1 AS x FROM child_broker').get()), 'the dashboard heartbeat');
    const start = async (caller: string, prompt: string) => {
      const answered = answerNext('allow_session', caller);
      const result = await startSessionTool({ agent: 'cursor', prompt, workspace: 'worktree' }, w.as(caller));
      await answered.catch(() => undefined);
      return result as { id?: string; error?: string };
    };
    // One card is enough per connection: reuse one env for the parent.
    const parentEnv = w.as(w.parent.sessionId);
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const answered = i === 0 ? answerNext('allow_session', w.parent.sessionId) : null;
      const result = (await startSessionTool({ agent: 'cursor', prompt: 'sleep', workspace: 'worktree' }, parentEnv)) as { id: string };
      await answered;
      expect(result).toMatchObject({ id: expect.any(String) });
      ids.push(result.id);
    }
    expect(ids).toHaveLength(3);
    // The fourth is refused at once, with no card.
    const before = cards(w.parent.sessionId).length;
    expect(await startSessionTool({ agent: 'cursor', prompt: 'sleep', workspace: 'worktree' }, parentEnv)).toMatchObject({
      error: expect.stringContaining('3 live children'),
    });
    expect(cards(w.parent.sessionId)).toHaveLength(before);

    // A child may start one more level, and that one may not start another.
    const level2 = await start(ids[0]!, 'sleep');
    expect(level2).toMatchObject({ id: expect.any(String) });
    expect(peek((db) => getChildSession(db, level2.id!))).toMatchObject({ depth: 2, parentId: ids[0] });
    const level3 = await startSessionTool({ agent: 'cursor', prompt: 'x', workspace: 'worktree' }, w.as(level2.id!));
    expect(level3).toMatchObject({ error: expect.stringContaining('Too deep') });

    expect(w.manager.liveHostCount()).toBe(5);
    await w.manager.stop(w.parent.sessionId, 'user');
    expect(w.manager.liveHostCount()).toBe(0);
    const live = peek((db) => db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_sessions WHERE kind = 'child' AND ended_at IS NULL").get()) as { n: number };
    expect(live.n).toBe(0);
  });
});

describe('start_session: team roles', () => {
  it('requires role when team mode is on', async () => {
    ensureWorkspace('on');
    env.sessionId = seed();
    beat();
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x' }, env)).toMatchObject({
      error: expect.stringContaining('pass role'),
    });
    expect(cards(env.sessionId)).toHaveLength(0);
  });

  it('refuses a director starting a director, and lists the roles it may start', async () => {
    ensureWorkspace('on');
    const parent = seed('native-director', 0, undefined, { role: 'director', position: 'director' });
    env.sessionId = parent;
    beat();
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x', role: 'director' }, env)).toMatchObject({
      error: expect.stringMatching(/director may start specialist/i),
    });
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x', role: 'director' }, env)).toMatchObject({
      error: expect.stringContaining('Roles you can start:'),
    });
    expect(cards(parent)).toHaveLength(0);
    const listed = (await listTeamRolesTool({}, env)) as { position: string; roles: { id: string; position: string }[] };
    expect(listed.position).toBe('director');
    expect(listed.roles.every((role) => role.position === 'specialist')).toBe(true);
    expect(listed.roles.some((role) => role.id === 'specialist')).toBe(true);
  });

  it('refuses a specialist starting anyone', async () => {
    ensureWorkspace('on');
    env.sessionId = seed('native-spec', 0, undefined, { role: 'specialist', position: 'specialist' });
    beat();
    expect(await startSessionTool({ agent: 'cursor', prompt: 'x', role: 'specialist' }, env)).toMatchObject({
      error: expect.stringMatching(/specialist may start nobody/i),
    });
    expect(cards(env.sessionId)).toHaveLength(0);
  });

  it('forces readonly when the role is read-only, even if the caller passes false', async () => {
    ensureWorkspace('off');
    const parent = seed();
    env.sessionId = parent;
    beat();
    const stop = fakeDashboard();
    const answered = answerNext('allow_once', parent);
    const result = await startSessionTool({ agent: 'kiro', prompt: 'review', role: 'chief', readonly: false }, env);
    await answered;
    stop();
    expect(result).toMatchObject({ id: 'CHILD1' });
    const [row] = peek((db) => db.$sqlite.prepare('SELECT payload_json AS payload FROM session_requests').all()) as { payload: string }[];
    const payload = JSON.parse(row!.payload) as { readonly: boolean; teamRole: string; teamPosition: string; model?: string };
    expect(payload).toMatchObject({ readonly: true, teamRole: 'chief', teamPosition: 'chief' });
    expect(payload.model).toBeTruthy();
  });

  it('passes the verifier allowlist to the child broker', async () => {
    ensureWorkspace('on');
    const parent = seed();
    env.sessionId = parent;
    beat();
    const stop = fakeDashboard();
    try {
      const answered = answerNext('allow_once', parent);
      expect(await startSessionTool({ agent: 'kiro', prompt: 'check the result', role: 'verifier', readonly: false }, env)).toMatchObject({ id: 'CHILD1' });
      await answered;
      const [row] = peek((db) => db.$sqlite.prepare('SELECT payload_json AS payload FROM session_requests').all()) as { payload: string }[];
      expect(JSON.parse(row!.payload)).toMatchObject({
        readonly: true,
        teamRole: 'verifier',
        teamPosition: 'specialist',
        commands: ['pnpm', 'npm', 'npx', 'node'],
      });
    } finally {
      stop();
    }
  });

  it('prefixes the role body onto the child prompt', async () => {
    ensureWorkspace('off');
    const parent = seed();
    env.sessionId = parent;
    beat();
    const stop = fakeDashboard();
    const answered = answerNext('allow_once', parent);
    await startSessionTool({ agent: 'cursor', prompt: 'do the step', role: 'specialist' }, env);
    await answered;
    stop();
    const [row] = peek((db) => db.$sqlite.prepare('SELECT payload_json AS payload FROM session_requests').all()) as { payload: string }[];
    const payload = JSON.parse(row!.payload) as { prompt: string };
    expect(payload.prompt).toContain('do the step');
    expect(payload.prompt.length).toBeGreaterThan('do the step'.length);
  });
});
