import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedAcpManager } from '@acc/acp';
import { initAcc, setAcpEnabled } from '@acc/cli';
import { closeDatabase, ensureWorkspace, openDatabase } from '@acc/db';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { sendAgentPrompt, startAgentSession, stopAgentSession } from './actions';
import { readAgentsPage, readSessionState } from './agents';
import { buildContextFor } from './side';
import { askSideChat, closeSideChat, deleteSideChat, loadSideChat, loadSideChats } from './side-actions';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../../../packages/acp/src/testing/fake-agent.mjs');
const saved = { home: process.env.ACC_HOME, kiro: process.env.ACC_ACP_KIRO };
let repo = '';

async function until<T>(read: () => T | undefined | false | Promise<T | undefined | false>, what: string, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

beforeEach(() => {
  hostHeader.value = '127.0.0.1:3456';
  process.env.ACC_HOME = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-side-')));
  process.env.ACC_ACP_KIRO = `${process.execPath} ${FAKE}`;
  initAcc(process.cwd());
  repo = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-side-repo-'))), 'app');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const db = openDatabase(path.join(process.env.ACC_HOME, 'acc.db'));
  ensureWorkspace(db, repo);
  closeDatabase(db);
  setAcpEnabled(true);
});

afterEach(async () => {
  await sharedAcpManager().stopAll('test');
  if (saved.home === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.home;
  if (saved.kiro === undefined) delete process.env.ACC_ACP_KIRO;
  else process.env.ACC_ACP_KIRO = saved.kiro;
});

describe('side chat actions', () => {
  it('rejects a request from another host', async () => {
    hostHeader.value = 'evil.example.com';
    expect(await askSideChat({ parentId: 'x', text: 'y' })).toMatchObject({ ok: false, message: expect.stringContaining('127.0.0.1') });
    expect(await closeSideChat('x')).toMatchObject({ ok: false, message: expect.stringContaining('127.0.0.1') });
    expect(await deleteSideChat('x')).toMatchObject({ ok: false, message: expect.stringContaining('127.0.0.1') });
    await expect(loadSideChats('x')).rejects.toThrow(/127\.0\.0\.1/);
    await expect(loadSideChat('x')).rejects.toThrow(/127\.0\.0\.1/);
  });

  it('refuses a session that is not an ACP session, an unknown agent and bad input', async () => {
    expect((await askSideChat({ parentId: 'nope', text: 'hi' })).message).toBe('This session cannot have a side chat');
    expect((await askSideChat({ parentId: '', text: 'hi' })).message).toBe('The request is not valid');
    const main = (await startAgentSession({ agent: 'kiro', workspaceId: 'app' })).sessionId!;
    expect((await askSideChat({ parentId: main, text: 'hi', agent: 'gemini' })).message).toMatch(/Unknown agent/);
    expect((await askSideChat({ parentId: main, text: 'hi', sideId: 'someone-elses' })).message).toMatch(/does not belong/);
  });

  it('answers a side question while the main turn is running, and the main turn goes on', async () => {
    const main = (await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'sleep' })).sessionId!;
    await until(() => readSessionState(main)?.hostState === 'running', 'the main turn');

    const asked = await askSideChat({ parentId: main, text: 'what is this repo?' });
    expect(asked.ok).toBe(true);
    const sideId = asked.sideId!;
    const thread = await until(async () => {
      const t = await loadSideChat(sideId);
      return t && t.messages.length === 2 && !t.working ? t : false;
    }, 'the side answer');
    expect(thread).toMatchObject({ parentId: main, agent: 'kiro' });
    expect(thread.messages[0]).toMatchObject({ role: 'user', text: 'what is this repo?' });
    // The side agent was handed ACC's context in front of the question.
    expect(thread.messages[1]!.text).toContain('ACC side chat');
    expect(thread.messages[1]!.text).toContain('Question: what is this repo?');

    // The main turn was not interrupted, no event of it moved, and it still accepts the cancel.
    expect(readSessionState(main)).toMatchObject({ hostState: 'running', turnOpen: true });
    expect((await sendAgentPrompt({ sessionId: main, text: 'x' })).message).toMatch(/still working/);

    // The side chat is not in the session list, and not counted as another session in the repo.
    const page = await readAgentsPage(main);
    expect(page.sessions.map((s) => s.id)).toEqual([main]);
    expect(page.liveByWorkspace).toEqual({ app: 1 });
    expect((await loadSideChats(main)).chats.map((c) => [c.id, c.open])).toEqual([[sideId, true]]);
  });

  it('keeps the context out of the recorded thread of the next question, and goes on in the same chat', async () => {
    const main = (await startAgentSession({ agent: 'kiro', workspaceId: 'app' })).sessionId!;
    const first = await askSideChat({ parentId: main, text: 'one' });
    await until(async () => (await loadSideChat(first.sideId!))?.messages.length === 2, 'the first answer');
    const second = await askSideChat({ parentId: main, sideId: first.sideId, text: 'two' });
    expect(second.sideId).toBe(first.sideId);
    const thread = await until(async () => {
      const t = await loadSideChat(first.sideId!);
      return t && t.messages.length === 4 && !t.working ? t : false;
    }, 'the second answer');
    expect(thread.messages.map((m) => m.role)).toEqual(['user', 'agent', 'user', 'agent']);
    // The running host already has the context: the second question is sent as it was typed.
    expect(thread.messages[3]!.text).toBe('echo two');
    expect((await loadSideChats(main)).chats).toHaveLength(1);
  });

  it('reopens a closed chat with a fresh host that gets the context and the earlier thread', async () => {
    const main = (await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'hello main' })).sessionId!;
    await until(() => readSessionState(main)?.hostState === 'idle', 'the main turn to end');
    const first = await askSideChat({ parentId: main, text: 'first question' });
    const sideId = first.sideId!;
    await until(async () => (await loadSideChat(sideId))?.messages.length === 2, 'the first answer');
    expect(await closeSideChat(sideId)).toMatchObject({ ok: true });
    expect(sharedAcpManager().get(sideId)).toBeUndefined();
    expect((await loadSideChats(main)).chats[0]).toMatchObject({ id: sideId, open: false, status: 'ended' });

    expect((await askSideChat({ parentId: main, sideId, text: 'second question' })).sideId).toBe(sideId);
    const thread = await until(async () => {
      const t = await loadSideChat(sideId);
      return t && t.messages.length === 4 && !t.working ? t : false;
    }, 'the answer after reopening');
    const answer = thread.messages[3]!.text;
    expect(answer).toContain('hello main');
    expect(answer).toContain('Earlier in this side chat');
    expect(answer).toContain('first question');
    expect(thread.messages[2]!.text).toBe('second question');
    expect((await loadSideChats(main)).chats).toHaveLength(1);
  });

  it('denies a write from the side agent: no card, no file', async () => {
    const main = (await startAgentSession({ agent: 'kiro', workspaceId: 'app' })).sessionId!;
    const asked = await askSideChat({ parentId: main, text: 'write side.txt' });
    const thread = await until(async () => {
      const t = await loadSideChat(asked.sideId!);
      return t && t.messages.length === 2 && !t.working ? t : false;
    }, 'the denied answer');
    expect(thread.messages[1]!.text).toBe('Not allowed');
    expect(existsSync(path.join(repo, 'side.txt'))).toBe(false);
    expect(readSessionState(asked.sideId!)?.permissions).toEqual([]);
    expect(readSessionState(main)?.permissions).toEqual([]);
  });

  it('deletes a side chat and refuses to delete a main session', async () => {
    const main = (await startAgentSession({ agent: 'kiro', workspaceId: 'app' })).sessionId!;
    const asked = await askSideChat({ parentId: main, text: 'hi' });
    await until(async () => (await loadSideChat(asked.sideId!))?.messages.length === 2, 'the answer');
    expect(await deleteSideChat(main)).toMatchObject({ ok: false });
    expect(sharedAcpManager().get(main)).toBeDefined();
    expect(await deleteSideChat(asked.sideId!)).toEqual({ ok: true, message: 'Deleted' });
    expect((await loadSideChats(main)).chats).toEqual([]);
    expect(await loadSideChat(asked.sideId!)).toBeNull();
    expect(readSessionState(main)?.status).not.toBe('ended');
    await stopAgentSession(main);
  });

  it('builds the context from the session title and last turns, under 3 KB', async () => {
    const main = (await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'hello main' })).sessionId!;
    await until(() => readSessionState(main)?.hostState === 'idle', 'idle');
    const context = await buildContextFor(main, null);
    expect(context).toContain('Session: hello main');
    expect(context).toContain('asked "hello main"');
    expect(context).toContain('echo hello main');
    expect(Buffer.byteLength(context, 'utf8')).toBeLessThanOrEqual(3072);
  });
});
