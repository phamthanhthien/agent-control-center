import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedAcpManager } from '@acc/acp';
import { initAcc, setAcpEnabled } from '@acc/cli';
import { closeDatabase, createAcpPermission, ensureWorkspace, openDatabase } from '@acc/db';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { answerPermission, cancelAgentTurn, resumeAgentSession, sendAgentPrompt, startAgentSession, stopAgentSession } from './actions';
import { readAgentsPage, readApprovals, readSessionState } from './agents';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../../../packages/acp/src/testing/fake-agent.mjs');
const saved = { home: process.env.ACC_HOME, kiro: process.env.ACC_ACP_KIRO };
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
    expect(data.workspaces).toEqual([{ id: 'app', path: repo }]);
    expect(data.agents.map((a) => a.id)).toEqual(['kiro', 'cursor', 'claude', 'codex']);
    // Claude and Codex are marked untested: ACC has not run them on this machine.
    expect(data.agents.map((a) => a.untested)).toEqual([false, false, true, true]);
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
