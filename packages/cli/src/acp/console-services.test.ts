import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWorktree, sharedAcpManager, stopSharedChildBroker } from '@acc/acp';
import {
  AcpRecorder,
  closeDatabase,
  createAcpPermission,
  createSessionRequest,
  ensureWorkspace,
  getSessionRequest,
  openDatabase,
  type AccDatabase,
} from '@acc/db';
import { initAcc, setAcpEnabled } from '../commands/engine.js';
import { createConsoleServices } from './console-services.js';
import { createDashboardAcp } from './dashboard-acp.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../acp/src/testing/fake-agent.mjs');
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
function request(parentId: string): string {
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
      payload: { agent: 'cursor', prompt: 'say hello', workspace: 'shared', readonly: false },
    });
  });
}

beforeEach(() => {
  home = process.env.ACC_HOME = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-console-svc-')));
  process.env.ACC_ACP_KIRO = `${process.execPath} ${FAKE}`;
  process.env.ACC_ACP_CURSOR = `${process.execPath} ${FAKE}`;
  initAcc(process.cwd());
  repo = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-console-svc-repo-'))), 'app');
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

describe('Console services: children', () => {
  it('lists a child under its parent and names the parent for the child, and counts descendants', async () => {
    const acp = createDashboardAcp({ enabledTargets: () => ['kiro', 'cursor'] });
    const services = createConsoleServices();
    const main = (await acp.start({ agent: 'kiro', workspaceId: 'app' })).sessionId!;
    expect(services.children(main)).toEqual({ children: [], parent: null });
    const asked = request(main);
    const answered = await until(() => {
      const found = peek((db) => getSessionRequest(db, asked));
      return found && found.status !== 'queued' && found.status !== 'handling' ? found : false;
    }, 'the broker to answer');
    expect(answered).toMatchObject({ status: 'done' });
    const childId = answered.targetId!;
    const parent = await until(() => {
      const found = services.children(main);
      return found.children[0]?.status === 'idle' ? found : false;
    }, 'the child to finish');
    expect(parent.parent).toBeNull();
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
    expect(services.children(childId)).toMatchObject({ children: [], parent: { id: main, label: 'Kiro' } });
    expect(services.countChildren([main])).toBe(1);
    expect(services.countChildren([childId])).toBe(0);
  });

  it('answers empty for an unknown session', () => {
    const services = createConsoleServices();
    expect(services.children('nope')).toEqual({ children: [], parent: null });
    expect(services.countChildren(['nope'])).toBe(0);
  });
});

describe('Console services: worktree and files', () => {
  const session = (cwd = repo): string =>
    peek((db) => AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId: `n-${Math.random()}`, cwd, now: Date.now() }).id);

  it('has no worktree info or actions for a session that does not have one', async () => {
    const services = createConsoleServices();
    const id = session();
    expect(await services.worktree(id)).toBeNull();
    expect(await services.worktree('missing')).toBeNull();
    for (const action of [services.keepWorktree, services.mergeWorktree])
      expect(await action(id)).toEqual({ ok: false, message: 'This session has no worktree' });
    expect(await services.discardWorktree({ sessionId: id })).toEqual({ ok: false, message: 'This session has no worktree' });
  });

  it('keeps, then discards the worktree of an ended session, and records the state', async () => {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    git('add', '.');
    git('commit', '-q', '-m', 'chore: Seed');
    const made = await createWorktree({ repo, sessionKey: 'abcd1234', branch: 'acc/console-test' });
    const id = peek(
      (db) =>
        AcpRecorder.start(db, home, {
          workspaceId: 'app',
          machineId: 'm1',
          target: 'kiro',
          nativeId: 'wt',
          cwd: made.path,
          worktree: { path: made.path, branch: made.branch, baseRef: made.baseRef, baseSha: made.baseSha },
          now: Date.now(),
        }).id
    );
    const services = createConsoleServices();
    expect(await services.worktree(id)).toMatchObject({ path: made.path, branch: made.branch, exists: true, dirty: false, ahead: 0, state: 'active' });
    expect(await services.keepWorktree(id)).toEqual({ ok: true, message: 'Kept the worktree and its branch' });
    expect(await services.worktree(id)).toMatchObject({ state: 'kept' });
    expect(await services.discardWorktree({ sessionId: id, deleteBranch: true })).toEqual({ ok: true, message: 'Removed the worktree and its branch' });
    expect(existsSync(made.path)).toBe(false);
    expect(await services.worktree(id)).toMatchObject({ state: 'discarded', exists: false });
  });

  it('refuses an orphan worktree of an unregistered workspace or a folder git does not list', async () => {
    const services = createConsoleServices();
    expect(await services.discardOrphanWorktree({ workspace: 'ghost', path: '/x' })).toEqual({ ok: false, message: 'The workspace is not registered' });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    const registered = peek((db) => db.$sqlite.prepare('SELECT id FROM workspaces LIMIT 1').get() as { id: string });
    expect(await services.discardOrphanWorktree({ workspace: registered.id, path: path.join(repo, '.worktrees', 'acc-nope') })).toMatchObject({ ok: false });
  });

  it('lists the file names of the session folder for the @ menu, filtered and never contents', async () => {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    writeFileSync(path.join(repo, 'alpha.ts'), 'secret contents\n');
    writeFileSync(path.join(repo, 'beta.md'), 'x\n');
    execFileSync('git', ['add', '.'], { cwd: repo });
    const services = createConsoleServices();
    const id = session();
    expect(await services.mentionFiles(id, '')).toMatchObject({ ok: true, files: expect.arrayContaining(['alpha.ts', 'beta.md']) });
    const filtered = await services.mentionFiles(id, 'ALP');
    expect(filtered.files).toEqual(['alpha.ts']);
    expect(JSON.stringify(filtered)).not.toContain('secret');
    expect(await services.mentionFiles('missing', '')).toEqual({ ok: true, message: '', files: [] });
  });
});
