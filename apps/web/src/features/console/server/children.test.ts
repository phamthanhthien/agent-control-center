import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedAcpManager, stopSharedChildBroker } from '@acc/acp';
import { initAcc, setAcpEnabled } from '@acc/cli';
import { closeDatabase, createAcpPermission, createSessionRequest, ensureWorkspace, getSessionRequest, openDatabase, type AccDatabase } from '@acc/db';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { startAgentSession, stopAgentSession } from './actions';
import { nestSessions, readAgentsPage, readSessionState, type AcpSessionItem } from './agents';
import { ensureChildBroker, openChild } from './children';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../../../packages/acp/src/testing/fake-agent.mjs');
const saved = { home: process.env.ACC_HOME, kiro: process.env.ACC_ACP_KIRO, cursor: process.env.ACC_ACP_CURSOR };
let repo = '';
let home = '';

async function until<T>(read: () => T | undefined | false | Promise<T | undefined | false>, what: string, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

function peek<T>(fn: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

/** What an agent's MCP server does for `start_session`: the person's allowed card, then a request row. */
function request(parentId: string, payload: { agent?: string; prompt?: string; workspace?: 'shared' | 'worktree'; readonly?: boolean } = {}): string {
  return peek((db) => {
    const card = createAcpPermission(db, {
      sessionId: parentId,
      toolCallId: `child:${Date.now()}`,
      title: 'Start a child session',
      kind: 'execute',
      options: [],
      decided: { decision: 'allow_once', by: 'web' },
    });
    return createSessionRequest(db, {
      kind: 'start',
      parentId,
      permissionId: card,
      payload: { agent: 'cursor', prompt: 'say hello', workspace: 'shared', readonly: false, ...payload },
    });
  });
}

beforeEach(() => {
  hostHeader.value = '127.0.0.1:3456';
  home = process.env.ACC_HOME = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-child-')));
  process.env.ACC_ACP_KIRO = `${process.execPath} ${FAKE}`;
  process.env.ACC_ACP_CURSOR = `${process.execPath} ${FAKE}`;
  initAcc(process.cwd());
  repo = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-child-repo-'))), 'app');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const db = openDatabase(path.join(home, 'acc.db'));
  ensureWorkspace(db, repo);
  closeDatabase(db);
  setAcpEnabled(true);
});

afterEach(async () => {
  stopSharedChildBroker();
  await sharedAcpManager().stopAll('test');
  for (const [key, value] of Object.entries({ ACC_HOME: saved.home, ACC_ACP_KIRO: saved.kiro, ACC_ACP_CURSOR: saved.cursor })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const row = (id: string, patch: Partial<AcpSessionItem>): AcpSessionItem => ({
  id,
  agent: 'kiro',
  workspace: 'app',
  title: id,
  status: 'idle',
  startedAt: `2026-12-01T05:00:0${id.length}Z`,
  lastEventAt: '2026-12-01T05:00:00Z',
  hosted: false,
  resumable: false,
  worktree: null,
  participants: [],
  kind: 'main',
  parentId: null,
  depth: 0,
  repo: 'app',
  branch: null,
  archivedAt: null,
  ...patch,
});

describe('nestSessions', () => {
  it('puts each child after its parent, oldest child first, and keeps the order of the parents', () => {
    const list = nestSessions([
      row('newest', {}),
      row('kid-b', { kind: 'child', parentId: 'older', depth: 1, startedAt: '2026-12-01T05:00:09Z' }),
      row('older', {}),
      row('kid-a', { kind: 'child', parentId: 'older', depth: 1, startedAt: '2026-12-01T05:00:01Z' }),
      row('grandkid', { kind: 'child', parentId: 'kid-a', depth: 2 }),
    ]);
    expect(list.map((item) => item.id)).toEqual(['newest', 'older', 'kid-a', 'grandkid', 'kid-b']);
  });

  it('keeps a child whose parent is not in the list, at the top level', () => {
    const list = nestSessions([row('main', {}), row('lost', { kind: 'child', parentId: 'gone', depth: 1 })]);
    expect(list.map((item) => item.id)).toEqual(['main', 'lost']);
  });
});

describe('a child session on the Agents page', () => {
  it('is started by a request, runs in the folder of its parent, and shows under it', async () => {
    const main = (await startAgentSession({ agent: 'kiro', workspaceId: 'app' })).sessionId!;
    const asked = request(main, { prompt: 'say hello' });
    const answered = await until(() => {
      const found = peek((db) => getSessionRequest(db, asked));
      return found && found.status !== 'queued' && found.status !== 'handling' ? found : false;
    }, 'the broker to answer');
    expect(answered).toMatchObject({ status: 'done', result: { agent: 'cursor', depth: 1, workspace: 'shared' } });
    const childId = answered.targetId!;

    const page = await readAgentsPage(childId);
    expect(page.sessions.map((s) => [s.id, s.kind, s.depth, s.parentId])).toEqual([
      [main, 'main', 0, null],
      [childId, 'child', 1, main],
    ]);
    // The parent's state lists the child with its live status; the child's state names the parent.
    const parent = await until(() => {
      const state = readSessionState(main);
      return state && state.children[0]?.status === 'idle' ? state : false;
    }, 'the child to finish');
    expect(parent.children).toHaveLength(1);
    expect(parent.children[0]).toMatchObject({
      id: childId,
      agent: 'cursor',
      label: 'Cursor',
      workspace: 'shared',
      readonly: false,
      live: true,
      hosted: true,
      depth: 1,
    });
    expect(parent.children[0]?.summary).toContain('echo say hello');
    expect(page.state).toMatchObject({ kind: 'child', depth: 1, readonly: false, parent: { id: main, label: 'Kiro' }, children: [] });
    // A child is not counted as another session in the repo, so the new-session dialog does not insist on a worktree.
    expect(page.liveByWorkspace).toEqual({ app: 1 });
  });

  it('stopping the parent from the page stops the child', async () => {
    const main = (await startAgentSession({ agent: 'kiro', workspaceId: 'app' })).sessionId!;
    const asked = request(main, { prompt: 'sleep' });
    const childId = (await until(() => peek((db) => getSessionRequest(db, asked))?.targetId ?? false, 'the child to start')) as string;
    expect(sharedAcpManager().get(childId)).toBeDefined();

    expect(await stopAgentSession(main)).toMatchObject({ ok: true });

    expect(sharedAcpManager().liveHostCount()).toBe(0);
    expect(readSessionState(childId)).toMatchObject({ hosted: false, kind: 'child' });
    const page = await readAgentsPage();
    expect(page.sessions.find((s) => s.id === childId)?.status).toBe('ended');
  });

  it('refuses a request when the limit set in machine.yaml is reached', async () => {
    const { setAcpMaxHosts } = await import('@acc/cli');
    setAcpMaxHosts(1);
    const main = (await startAgentSession({ agent: 'kiro', workspaceId: 'app' })).sessionId!;
    const asked = request(main);
    const answered = await until(() => {
      const found = peek((db) => getSessionRequest(db, asked));
      return found && found.status !== 'queued' && found.status !== 'handling' ? found : false;
    }, 'the broker to answer');
    expect(answered).toMatchObject({ status: 'error', result: { error: expect.stringContaining('most is 1') } });
    expect(sharedAcpManager().liveHostCount()).toBe(1);
  });
});

describe('openChild', () => {
  it('opens a child in the folder of the parent and tells its MCP server which session it is', async () => {
    const options = await openChild({
      id: 'CHILDID0000000000000000001',
      parent: { id: 'PARENT', cwd: repo, workspaceId: 'app', agent: 'kiro' },
      agent: 'cursor',
      depth: 1,
      workspace: 'shared',
      readonly: false,
    });
    expect(options).toMatchObject({ agent: 'cursor', cwd: repo, workspaceId: 'app', sessionId: 'CHILDID0000000000000000001', decidedBy: 'web' });
    expect(options.worktree).toBeUndefined();
    expect(options.mcpServers?.[0]?.env).toContainEqual({ name: 'ACC_SESSION_ID', value: 'CHILDID0000000000000000001' });
  });

  it('refuses an agent that does not exist', async () => {
    await expect(
      openChild({ id: 'X', parent: { id: 'P', cwd: repo, workspaceId: 'app', agent: 'kiro' }, agent: 'gemini', depth: 1, workspace: 'shared', readonly: false })
    ).rejects.toThrow(/Unknown agent/);
  });

  it('refuses a worktree child when the workspace is not registered', async () => {
    await expect(
      openChild({
        id: 'X',
        parent: { id: 'P', cwd: repo, workspaceId: 'ghost', agent: 'kiro' },
        agent: 'cursor',
        depth: 1,
        workspace: 'worktree',
        readonly: false,
      })
    ).rejects.toThrow(/no longer registered/);
  });
});

describe('the broker of this server', () => {
  it('starts once per database and beats', async () => {
    ensureChildBroker();
    ensureChildBroker();
    const db = path.join(home, 'acc.db');
    await until(() => existsSync(db) && peek((d) => d.$sqlite.prepare('SELECT beat_at FROM child_broker').get()), 'a heartbeat');
  });
});
