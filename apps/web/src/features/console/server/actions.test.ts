import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GLOBAL_WORKSPACE_ID, createWorktree, sharedAcpManager } from '@acc/acp';
import { initAcc, setAcpEnabled } from '@acc/cli';
import { closeDatabase, createAcpPermission, ensureWorkspace, getSessionWorktree, openDatabase } from '@acc/db';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import {
  discardOrphanWorktree,
  answerPermission,
  cancelAgentTurn,
  discardSessionWorktree,
  handoffAgentSession,
  keepSessionWorktree,
  mergeSessionWorktree,
  readWorktreeInfo,
  resumeAgentSession,
  sendAgentPrompt,
  startAgentSession,
  stopAgentSession,
} from './actions';
import { readAgentsPage, readApprovals, readSessionState } from './agents';
import { readRunList } from './runs';
import { startRun } from './runs-actions';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../../../packages/acp/src/testing/fake-agent.mjs');
const saved = { home: process.env.ACC_HOME, kiro: process.env.ACC_ACP_KIRO, cursor: process.env.ACC_ACP_CURSOR, log: process.env.FAKE_PROMPT_LOG };
let repo = '';

async function until<T>(read: () => T | undefined | false, what: string, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

beforeEach(() => {
  hostHeader.value = '127.0.0.1:3456';
  process.env.ACC_HOME = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-acp-')));
  process.env.ACC_ACP_KIRO = `${process.execPath} ${FAKE}`;
  process.env.ACC_ACP_CURSOR = `${process.execPath} ${FAKE}`;
  initAcc(process.cwd());
  repo = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-acp-repo-'))), 'app');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const db = openDatabase(path.join(process.env.ACC_HOME, 'acc.db'));
  ensureWorkspace(db, repo);
  closeDatabase(db);
});

afterEach(async () => {
  await sharedAcpManager().stopAll('test');
  if (saved.home === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.home;
  if (saved.kiro === undefined) delete process.env.ACC_ACP_KIRO;
  else process.env.ACC_ACP_KIRO = saved.kiro;
  if (saved.cursor === undefined) delete process.env.ACC_ACP_CURSOR;
  else process.env.ACC_ACP_CURSOR = saved.cursor;
  if (saved.log === undefined) delete process.env.FAKE_PROMPT_LOG;
  else process.env.FAKE_PROMPT_LOG = saved.log;
});

describe('Agents page data', () => {
  it('is empty and says disabled while the setting is off', async () => {
    expect(await readAgentsPage()).toMatchObject({ enabled: false, agents: [], workspaces: [], sessions: [] });
    expect(readApprovals()).toEqual({ enabled: false, count: 0, items: [] });
  });

  it('lists the workspaces and which agents can start once it is on', async () => {
    setAcpEnabled(true);
    const data = await readAgentsPage();
    expect(data.enabled).toBe(true);
    expect(data.workspaces).toEqual([{ id: 'app', path: repo, shortPath: expect.any(String), branch: null, dirty: 0 }]);
    // Only the tools switched on in acc.config.yaml (Cursor and Kiro by default) are offered.
    expect(data.agents.map((a) => a.id)).toEqual(['kiro', 'cursor']);
    expect(data.agents.map((a) => a.untested)).toEqual([false, false]);
    expect(data.agents.find((a) => a.id === 'kiro')?.problem).toBeNull();
  });
});

describe('agent actions', () => {
  it('refuses to start while the setting is off', async () => {
    const result = await startAgentSession({ agent: 'kiro', workspaceId: 'app' });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/experimental\.acp/);
  });

  it('rejects a request from another host before it does anything', async () => {
    setAcpEnabled(true);
    hostHeader.value = 'evil.example.com';
    for (const result of [
      await startAgentSession({ agent: 'kiro', workspaceId: 'app' }),
      await sendAgentPrompt({ sessionId: 'x', text: 'y' }),
      await cancelAgentTurn('x'),
      await stopAgentSession('x'),
      await answerPermission('x', 'allow_once'),
      await resumeAgentSession('x'),
    ])
      expect(result).toMatchObject({ ok: false, message: expect.stringContaining('127.0.0.1') });
  });

  it('validates its input', async () => {
    setAcpEnabled(true);
    expect((await startAgentSession({ agent: '', workspaceId: 'app' })).ok).toBe(false);
    expect((await startAgentSession({ agent: 'gemini', workspaceId: 'app' })).message).toMatch(/Unknown agent/);
    expect((await startAgentSession({ agent: 'kiro', workspaceId: 'nope' })).message).toBe('Unknown workspace');
    expect((await answerPermission('x', 'always' as never)).message).toBe('The request is not valid');
  });

  it('starts a Global session in the scratch folder, with no repository and no worktree', async () => {
    setAcpEnabled(true);
    const home = process.env.ACC_HOME!;
    const scratch = path.join(home, 'scratch');
    expect(existsSync(scratch)).toBe(false);
    // The workspace choice does not apply to a Global session, even when the form sends one.
    const started = await startAgentSession({ agent: 'kiro', workspaceId: GLOBAL_WORKSPACE_ID, workspaceMode: 'worktree', branch: 'x' });
    expect(started).toMatchObject({ ok: true, sessionId: expect.any(String) });
    expect(existsSync(scratch)).toBe(true);
    const host = sharedAcpManager().get(started.sessionId!)!;
    expect(path.resolve(host.cwd)).toBe(path.resolve(scratch));
    expect(host.workspaceId).toBe(GLOBAL_WORKSPACE_ID);
    const page = (await readAgentsPage()).sessions.find((s) => s.id === started.sessionId);
    expect(page).toMatchObject({ workspace: GLOBAL_WORKSPACE_ID, repo: GLOBAL_WORKSPACE_ID, worktree: null, branch: null, hosted: true });
    // The Global session is not a registered workspace.
    expect((await readAgentsPage()).workspaces.map((w) => w.id)).toEqual(['app']);
  });

  it('starts a session, asks before a write, writes it after Allow, and stops', async () => {
    setAcpEnabled(true);
    const started = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'write hello.txt' });
    expect(started.ok).toBe(true);
    const id = started.sessionId!;

    // The card shows up for the badge and for the session page, and nothing is written yet.
    const card = await until(() => readApprovals().items[0], 'a waiting card');
    expect(readApprovals().count).toBe(1);
    expect(card).toMatchObject({ sessionId: id, title: 'Creating hello.txt' });
    const waiting = readSessionState(id)!;
    expect(waiting).toMatchObject({ hosted: true, hostState: 'waiting_permission', turnOpen: true });
    expect(waiting.permissions[0]).toMatchObject({ status: 'pending', kind: 'edit' });
    expect(existsSync(path.join(repo, 'hello.txt'))).toBe(false);
    const sending = await sendAgentPrompt({ sessionId: id, text: 'more' });
    expect(sending).toMatchObject({ ok: false, message: expect.stringContaining('still working') });

    const answered = await answerPermission(card.id, 'allow_once');
    expect(answered).toEqual({ ok: true, message: 'Allowed once' });
    // A second tab answering the same card is told it was answered.
    expect(await answerPermission(card.id, 'reject')).toEqual({ ok: false, message: 'That request was already answered' });
    await until(() => existsSync(path.join(repo, 'hello.txt')) && readSessionState(id)?.hostState === 'idle', 'the file and the idle state');
    expect(readApprovals().count).toBe(0);

    const page = await readAgentsPage(id);
    expect(page.sessions[0]).toMatchObject({ id, agent: 'kiro', workspace: 'app', hosted: true, title: 'write hello.txt' });
    expect(page.state?.permissions[0]).toMatchObject({ status: 'allowed', decision: 'allow_once', decidedBy: 'web' });

    expect(await stopAgentSession(id)).toEqual({ ok: true, message: 'Session stopped' });
    expect(readSessionState(id)).toMatchObject({ status: 'ended', hosted: false });
    expect(await stopAgentSession(id)).toMatchObject({ ok: false });
  });

  it('rejects, and "always" answers the second write without a card', async () => {
    setAcpEnabled(true);
    const { sessionId } = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'write no.txt' });
    const first = await until(() => readApprovals().items[0], 'the first card');
    expect((await answerPermission(first.id, 'reject')).message).toBe('Rejected');
    await until(() => readSessionState(sessionId!)?.hostState === 'idle', 'idle');
    expect(existsSync(path.join(repo, 'no.txt'))).toBe(false);

    expect((await sendAgentPrompt({ sessionId: sessionId!, text: 'write yes.txt' })).ok).toBe(true);
    const second = await until(() => readApprovals().items[0], 'the second card');
    expect((await answerPermission(second.id, 'allow_session')).message).toBe('Allowed for this session');
    await until(() => readSessionState(sessionId!)?.hostState === 'idle' && existsSync(path.join(repo, 'yes.txt')), 'yes.txt');

    expect((await sendAgentPrompt({ sessionId: sessionId!, text: 'write again.txt' })).ok).toBe(true);
    await until(() => existsSync(path.join(repo, 'again.txt')), 'again.txt without a card');
    expect(readApprovals().count).toBe(0);
  });

  it('cancels a turn and keeps the session', async () => {
    setAcpEnabled(true);
    const { sessionId } = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'sleep' });
    await until(() => readSessionState(sessionId!)?.hostState === 'running', 'running');
    expect((await cancelAgentTurn(sessionId!)).ok).toBe(true);
    await until(() => readSessionState(sessionId!)?.hostState === 'idle', 'idle after cancel');
    expect((await sendAgentPrompt({ sessionId: sessionId!, text: 'hello' })).ok).toBe(true);
  });

  it('cannot send to a session this server does not run', async () => {
    setAcpEnabled(true);
    expect(await sendAgentPrompt({ sessionId: 'someone-elses', text: 'hi' })).toMatchObject({
      ok: false,
      message: expect.stringContaining('does not run that session'),
    });
  });

  it('resumes a session that ended with the server, and not one the user stopped', async () => {
    setAcpEnabled(true);
    const { sessionId } = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'hello one' });
    await until(() => readSessionState(sessionId!)?.hostState === 'idle', 'idle');
    expect(readSessionState(sessionId!)?.resumable).toBe(false);
    expect(await resumeAgentSession(sessionId!)).toMatchObject({ ok: false, message: 'This session is already running' });

    // A user stop cannot be resumed.
    await stopAgentSession(sessionId!);
    expect(readSessionState(sessionId!)?.resumable).toBe(false);
    expect((await resumeAgentSession(sessionId!)).message).toMatch(/cannot be resumed/);

    // The server stopping can.
    const second = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'hello two' });
    expect(second.ok).toBe(true);
    const id = second.sessionId!;
    await until(() => readSessionState(id)?.hostState === 'idle', 'idle again');
    await sharedAcpManager().stopAll('server-stop');
    const ended = readSessionState(id)!;
    expect(ended).toMatchObject({ status: 'ended', hosted: false, resumable: true });
    expect((await readAgentsPage(id)).sessions.find((s) => s.id === id)).toMatchObject({ resumable: true });

    expect(await resumeAgentSession(id)).toEqual({ ok: true, message: 'Session resumed', sessionId: id });
    expect(readSessionState(id)).toMatchObject({ hosted: true, hostState: 'idle', resumable: false });
    expect((await sendAgentPrompt({ sessionId: id, text: 'hello three' })).ok).toBe(true);
    await until(() => readSessionState(id)?.hostState === 'idle' && readSessionState(id)?.turnOpen === false, 'the third turn');
  });

  it('answers a card of a session that another process hosts, through the database', async () => {
    setAcpEnabled(true);
    const db = openDatabase(path.join(process.env.ACC_HOME!, 'acc.db'));
    const id = createAcpPermission(db, {
      sessionId: 's1',
      toolCallId: 't',
      title: 'Creating x',
      options: [{ optionId: 'allow_once', name: 'Yes', kind: 'allow_once' }],
    });
    closeDatabase(db);
    expect(await answerPermission(id, 'allow_once')).toEqual({ ok: true, message: 'Allowed once' });
  });
});

/** process.env without the git identity and config vars of the calling shell, so only the repo's own config counts. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key))
  ) as NodeJS.ProcessEnv;

describe('sessions in a worktree', () => {
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: { ...gitEnv(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
    }).trim();
  const row = (id: string) => {
    const db = openDatabase(path.join(process.env.ACC_HOME!, 'acc.db'));
    try {
      return getSessionWorktree(db, id);
    } finally {
      closeDatabase(db);
    }
  };

  beforeEach(() => {
    // A real repository: the fake .git of the other tests cannot hold a worktree.
    repo = path.join(realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-web-wt-'))), 'real');
    mkdirSync(repo, { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    // A local identity: a CI machine has no global one, and a merge commit made by the code under test needs it.
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'config', 'core.autocrlf', 'false');
    writeFileSync(path.join(repo, 'seed.txt'), 'seed\n');
    git(repo, 'add', 'seed.txt');
    git(repo, 'commit', '-q', '-m', 'seed');
    const db = openDatabase(path.join(process.env.ACC_HOME!, 'acc.db'));
    ensureWorkspace(db, repo);
    closeDatabase(db);
    setAcpEnabled(true);
  });

  it('starts in a new worktree: the agent works there, the base sha is recorded, the checkout is untouched', async () => {
    const head = git(repo, 'rev-parse', 'HEAD');
    const started = await startAgentSession({
      agent: 'kiro',
      workspaceId: path.basename(repo),
      prompt: 'write hello.txt',
      workspaceMode: 'worktree',
      branch: 'acc/hello-1234',
    });
    expect(started).toMatchObject({ ok: true, message: expect.stringContaining('acc/hello-1234') });
    const id = started.sessionId!;
    const host = sharedAcpManager().get(id)!;
    const saved = row(id)!;
    expect(host.cwd).toBe(saved.path);
    expect(saved).toMatchObject({ baseRef: 'main', baseSha: head, branch: 'acc/hello-1234', state: 'active' });
    expect(saved.path).toMatch(/[\\/]\.worktrees[\\/]acc-[a-z0-9]{8}$/);
    expect(git(saved.path, 'branch', '--show-current')).toBe('acc/hello-1234');

    const card = await until(() => readApprovals().items[0], 'a waiting card');
    await answerPermission(card.id, 'allow_once');
    await until(() => existsSync(path.join(saved.path, 'hello.txt')), 'hello.txt in the worktree');
    expect(existsSync(path.join(repo, 'hello.txt'))).toBe(false);
    expect(readSessionState(id)?.worktree).toMatchObject({ path: saved.path, branch: 'acc/hello-1234', baseSha: head });
    expect((await readAgentsPage(id)).sessions[0]?.worktree?.path).toBe(saved.path);
    expect((await readAgentsPage()).cleanup.map((item) => item.sessionId)).toEqual([id]);

    // The agent still runs there, so the worktree cannot be merged or removed yet.
    expect(await mergeSessionWorktree(id)).toMatchObject({ ok: false, message: expect.stringContaining('Stop the session') });
    await until(() => readSessionState(id)?.hostState === 'idle', 'idle');
    await stopAgentSession(id);

    // The agent left the file uncommitted: merge refuses until it is committed, and Discard refuses without the tick.
    expect(await readWorktreeInfo(id)).toMatchObject({ exists: true, dirty: true, changed: ['hello.txt'], ahead: 0 });
    expect(await mergeSessionWorktree(id)).toMatchObject({ ok: false, message: expect.stringContaining('uncommitted') });
    expect(await discardSessionWorktree({ sessionId: id })).toMatchObject({ ok: false, message: expect.stringContaining('uncommitted') });
    expect(existsSync(saved.path)).toBe(true);

    git(saved.path, 'add', 'hello.txt');
    git(saved.path, 'commit', '-q', '-m', 'hello');
    expect(await mergeSessionWorktree(id)).toEqual({ ok: true, message: 'Fast-forwarded acc/hello-1234 into main' });
    expect(readFileSync(path.join(repo, 'hello.txt'), 'utf8')).toBe('hi');
    expect(row(id)?.state).toBe('merged');
    expect(existsSync(saved.path)).toBe(true);
    expect((await readAgentsPage()).cleanup).toEqual([]);
  });

  it('keeps two sessions that write the same file apart, and discards one after the tick', async () => {
    const one = await startAgentSession({
      agent: 'kiro',
      workspaceId: path.basename(repo),
      prompt: 'write same.txt',
      workspaceMode: 'worktree',
      branch: 'acc/one-1111',
    });
    const two = await startAgentSession({
      agent: 'kiro',
      workspaceId: path.basename(repo),
      prompt: 'write same.txt',
      workspaceMode: 'worktree',
      branch: 'acc/two-2222',
    });
    expect(one.ok && two.ok).toBe(true);
    expect((await readAgentsPage()).liveByWorkspace).toEqual({ [path.basename(repo)]: 2 });
    for (const sessionId of [one.sessionId!, two.sessionId!]) {
      const card = await until(() => readApprovals().items.find((item) => item.sessionId === sessionId), `a card of ${sessionId}`);
      await answerPermission(card.id, 'allow_once');
    }
    const a = row(one.sessionId!)!;
    const b = row(two.sessionId!)!;
    expect(a.path).not.toBe(b.path);
    await until(() => existsSync(path.join(a.path, 'same.txt')) && existsSync(path.join(b.path, 'same.txt')), 'the file in both worktrees');
    expect(existsSync(path.join(repo, 'same.txt'))).toBe(false);

    await until(() => readSessionState(one.sessionId!)?.hostState === 'idle', 'idle');
    await stopAgentSession(one.sessionId!);
    expect(await keepSessionWorktree(one.sessionId!)).toMatchObject({ ok: true });
    expect(row(one.sessionId!)?.state).toBe('kept');
    expect(await discardSessionWorktree({ sessionId: one.sessionId!, discardChanges: true })).toMatchObject({ ok: true });
    expect(existsSync(a.path)).toBe(false);
    expect(git(repo, 'branch', '--list', 'acc/one-1111')).toContain('acc/one-1111');
    expect(row(one.sessionId!)?.state).toBe('discarded');
  });

  it('reports a merge conflict with its files and changes nothing', async () => {
    const started = await startAgentSession({ agent: 'kiro', workspaceId: path.basename(repo), workspaceMode: 'worktree', branch: 'acc/conflict-1111' });
    const id = started.sessionId!;
    const saved = row(id)!;
    await stopAgentSession(id);
    writeFileSync(path.join(saved.path, 'seed.txt'), 'worktree\n');
    git(saved.path, 'commit', '-q', '-am', 'worktree edit');
    writeFileSync(path.join(repo, 'seed.txt'), 'main\n');
    git(repo, 'commit', '-q', '-am', 'main edit');
    const result = await mergeSessionWorktree(id);
    expect(result).toMatchObject({ ok: false, conflicts: ['seed.txt'] });
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(row(id)?.state).toBe('active');
  });

  it('refuses a worktree without a branch name or on a taken one, and a session without a worktree', async () => {
    const ws = path.basename(repo);
    expect((await startAgentSession({ agent: 'kiro', workspaceId: ws, workspaceMode: 'worktree' })).message).toMatch(/branch name/);
    expect((await startAgentSession({ agent: 'kiro', workspaceId: ws, workspaceMode: 'worktree', branch: 'main' })).message).toMatch(/already exists/);
    const plain = await startAgentSession({ agent: 'kiro', workspaceId: ws });
    await stopAgentSession(plain.sessionId!);
    expect(await mergeSessionWorktree(plain.sessionId!)).toMatchObject({ ok: false, message: 'This session has no worktree' });
  });

  it('lists a worktree with no session and removes it, and refuses a folder that is not one of ACC', async () => {
    const ws = path.basename(repo);
    const made = await createWorktree({ repo, sessionKey: 'orph1234', branch: 'acc/orphan' });
    expect((await readAgentsPage()).orphans).toEqual([{ workspace: ws, path: made.path, branch: 'acc/orphan' }]);
    expect(await discardOrphanWorktree({ workspace: ws, path: repo })).toMatchObject({ ok: false });
    expect(existsSync(repo)).toBe(true);
    writeFileSync(path.join(made.path, 'dirty.txt'), 'x');
    expect((await discardOrphanWorktree({ workspace: ws, path: made.path })).message).toMatch(/uncommitted/);
    expect(await discardOrphanWorktree({ workspace: ws, path: made.path, discardChanges: true })).toMatchObject({ ok: true });
    expect(existsSync(made.path)).toBe(false);
    expect((await readAgentsPage()).orphans).toEqual([]);
    expect(git(repo, 'branch', '--list', 'acc/orphan')).toContain('acc/orphan');
  });
});

describe('commands of a session', () => {
  it('ends the commands a session started when the session is stopped', async () => {
    setAcpEnabled(true);
    mkdirSync(path.join(repo, '.acc'), { recursive: true });
    writeFileSync(path.join(repo, '.acc/run.json'), JSON.stringify({ commands: [{ id: 'sleepy', cmd: 'sleep 30' }] }));
    const started = await startAgentSession({ agent: 'kiro', workspaceId: 'app' });
    const id = started.sessionId!;
    const run = await startRun({ sessionId: id, commandId: 'sleepy' });
    expect(run.ok).toBe(true);
    expect(readRunList(id)[0]).toMatchObject({ status: 'running' });
    await stopAgentSession(id);
    await until(() => readRunList(id)[0]?.status === 'stopped', 'the command to stop');
  });
});

describe('a session with more than one agent', () => {
  const promptsOf = (file: string): string[] =>
    existsSync(file)
      ? readFileSync(file, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => (JSON.parse(line) as { text: string }).text)
      : [];

  it('sends `@cursor ...` to Cursor with the handoff block, and shows both agents in the state', async () => {
    setAcpEnabled(true);
    process.env.FAKE_PROMPT_LOG = path.join(process.env.ACC_HOME!, 'prompts.jsonl');
    const { sessionId } = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'hello there' });
    const id = sessionId!;
    await until(() => readSessionState(id)?.hostState === 'idle', 'kiro idle');

    const sent = await sendAgentPrompt({ sessionId: id, text: '@cursor review what Kiro changed' });
    expect(sent).toMatchObject({ ok: true, agent: 'cursor', queued: false });
    await until(() => readSessionState(id)?.participants.length === 2 && readSessionState(id)?.hostState === 'idle', 'cursor idle');

    const state = readSessionState(id)!;
    expect(state.participants.map((p) => [p.agent, p.live, p.joined])).toEqual([
      ['kiro', true, false],
      ['cursor', true, true],
    ]);
    expect(state.lastAgent).toBe('cursor');
    const [first, second] = promptsOf(process.env.FAKE_PROMPT_LOG);
    expect(first).toBe('hello there');
    expect(second).toContain('[ACC handoff]');
    expect(second).toContain('hello there');
    expect(second).toMatch(/review what Kiro changed$/);
    expect(second).not.toContain('@cursor');

    // The next message without a mention goes to the agent that answered last.
    expect(await sendAgentPrompt({ sessionId: id, text: 'and the tests?' })).toMatchObject({ ok: true, agent: 'cursor' });
    const page = await readAgentsPage(id);
    expect(page.sessions[0]?.participants.map((p) => p.agent)).toEqual(['kiro', 'cursor']);
    expect(await stopAgentSession(id)).toMatchObject({ ok: true });
    expect(readSessionState(id)).toMatchObject({ status: 'ended', hosted: false });
  });

  it('queues a second write turn and says whom it waits for, and sends nothing twice', async () => {
    setAcpEnabled(true);
    process.env.FAKE_PROMPT_LOG = path.join(process.env.ACC_HOME!, 'prompts.jsonl');
    const { sessionId } = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'slow 1500' });
    const id = sessionId!;
    await until(() => readSessionState(id)?.hostState === 'running', 'kiro running');
    const queued = await sendAgentPrompt({ sessionId: id, text: 'slow 20', agent: 'cursor' });
    expect(queued).toMatchObject({ ok: true, queued: true, waitingFor: 'kiro', message: expect.stringContaining('Waiting for Kiro') });
    expect(readSessionState(id)?.queue).toEqual([{ agent: 'cursor', label: 'Cursor', waitingFor: 'kiro', waitingLabel: 'Kiro' }]);
    // Kiro is busy, so a message for Kiro is refused instead of being sent twice.
    expect(await sendAgentPrompt({ sessionId: id, text: 'again', agent: 'kiro' })).toMatchObject({
      ok: false,
      message: expect.stringContaining('still working'),
    });
    await until(
      () =>
        readSessionState(id)?.hostState === 'idle' && (readSessionState(id)?.queue.length ?? 1) === 0 && promptsOf(process.env.FAKE_PROMPT_LOG!).length === 2,
      'both turns'
    );
    expect(promptsOf(process.env.FAKE_PROMPT_LOG!).filter((text) => text === 'slow 1500')).toHaveLength(1);
  });

  it('hands the session to another agent with the default instruction or the one given', async () => {
    setAcpEnabled(true);
    process.env.FAKE_PROMPT_LOG = path.join(process.env.ACC_HOME!, 'prompts.jsonl');
    const { sessionId } = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'hello there' });
    const id = sessionId!;
    await until(() => readSessionState(id)?.hostState === 'idle', 'kiro idle');
    expect(await handoffAgentSession({ sessionId: id, agent: 'cursor', instruction: '@kiro is wrong, review it' })).toMatchObject({
      ok: true,
      agent: 'cursor',
    });
    await until(() => promptsOf(process.env.FAKE_PROMPT_LOG!).length === 2, 'the handoff prompt');
    const sent = promptsOf(process.env.FAKE_PROMPT_LOG!)[1]!;
    expect(sent).toContain('[ACC handoff]');
    expect(sent).toMatch(/@kiro is wrong, review it$/);
    expect(await handoffAgentSession({ sessionId: 'x', agent: 'cursor' })).toMatchObject({ ok: false });
    expect(await handoffAgentSession({ sessionId: id, agent: '' })).toMatchObject({ ok: false, message: 'The request is not valid' });
  });

  it('does not start an agent that is switched off, and says a mention needs a message', async () => {
    setAcpEnabled(true);
    const { sessionId } = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'hello there' });
    const id = sessionId!;
    await until(() => readSessionState(id)?.hostState === 'idle', 'kiro idle');
    // Codex is not switched on in the default config.
    expect(await sendAgentPrompt({ sessionId: id, text: 'hi', agent: 'codex' })).toMatchObject({ ok: false, message: expect.stringContaining('switched off') });
    expect(await sendAgentPrompt({ sessionId: id, text: '@cursor' })).toMatchObject({ ok: false, message: 'Write a message after @cursor' });
    // `@types/node` is text, so it goes to Kiro as it is.
    expect(await sendAgentPrompt({ sessionId: id, text: '@types/node is old' })).toMatchObject({ ok: true, agent: 'kiro' });
  });
});
