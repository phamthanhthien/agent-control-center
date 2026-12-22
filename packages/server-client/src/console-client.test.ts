import { describe, expect, it } from 'vitest';
import { createApp } from '@acc/server';
import type { ConsoleServices } from '@acc/server/console';
import { createContainer } from '@acc/server/container';
import { createConsoleClient } from './browser.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const ok = (message: string) => ({ ok: true, message });

/** A client wired to an app with recording services, the way the page reaches the server through the proxy. */
function setup() {
  const calls: unknown[][] = [];
  const services: ConsoleServices = {
    changes: async (id) => (id === 's1' ? { ok: true, data: { sessionId: id, files: [] } as never } : { ok: false, message: 'No folder' }),
    diff: async (id, file, force) => (calls.push(['diff', id, file, force]), { ok: true, data: { kind: 'diff', text: '+x' } }),
    history: async () => ({ ok: true, data: [] }),
    revert: async (input) => (calls.push(['revert', input]), ok('Restored')),
    commit: async (input) => (calls.push(['commit', input]), ok('Committed')),
    suggestCommit: async (input) => (calls.push(['suggest', input]), { subject: 'feat: Add a' }),
    runs: async (id, query) => (calls.push(['runs', id, query]), { ok: true, data: { runs: [] } }),
    startRun: async (input) => (calls.push(['startRun', input]), { ...ok('Started'), runId: 'r1' }),
    stopRun: async (input) => (calls.push(['stopRun', input]), ok('Stopping')),
    restartRun: async (input) => (calls.push(['restartRun', input]), ok('Restarted')),
    runFailure: async (input) => (calls.push(['runFailure', input]), { ...ok('Ready'), text: 'boom' }),
    children: () => ({ children: [], parent: null }),
    countChildren: (ids) => ids.length,
    sideChats: () => ({ chats: [] }),
    sideChat: () => null,
    askSide: async (input) => (calls.push(['askSide', input]), { ...ok('Sent'), sideId: 'side1' }),
    closeSide: async (id) => (calls.push(['closeSide', id]), ok('Closed')),
    deleteSide: async (id) => (calls.push(['deleteSide', id]), ok('Deleted')),
    worktree: async () => null,
    keepWorktree: async () => ok('Kept'),
    mergeWorktree: async () => ok('Merged'),
    discardWorktree: async (input) => (calls.push(['discard', input]), ok('Removed')),
    discardOrphanWorktree: async (input) => (calls.push(['orphan', input]), ok('Removed')),
    mentionFiles: async (id, q) => (calls.push(['files', id, q]), { ok: true, message: '', files: ['a.ts'] }),
  };
  const app = createApp(container, 'secret', { console: services });
  const client = createConsoleClient('http://localhost', {
    fetch: (input, init) =>
      app.request(String(input), { ...init, headers: { ...(init?.headers as Record<string, string>), host: 'localhost', authorization: 'Bearer secret' } }),
  });
  return { client, calls };
}

describe('console client', () => {
  it('reads changes, a diff and the history, and reports a refused read with its reason', async () => {
    const { client, calls } = setup();
    expect(await client.changes('s1')).toEqual({ ok: true, data: { sessionId: 's1', files: [] } });
    expect(await client.changes('s2')).toEqual({ ok: false, status: 404, message: 'No folder' });
    expect(await client.diff('s1', 'src/a b.ts', true)).toEqual({ ok: true, data: { kind: 'diff', text: '+x' } });
    expect(calls).toContainEqual(['diff', 's1', 'src/a b.ts', true]);
    expect(await client.history('s1')).toEqual({ ok: true, data: { commits: [] } });
    expect(await client.changes('a/b')).toMatchObject({ ok: false, status: 400 });
  });

  it('posts the change actions with their bodies', async () => {
    const { client, calls } = setup();
    expect(await client.revert('s1', 'a.ts')).toEqual({ ok: true, data: { ok: true, message: 'Restored' } });
    expect(await client.commit('s1', ['a.ts'], 'feat: Add a')).toMatchObject({ ok: true });
    expect(await client.suggestCommit('s1', ['a.ts'])).toEqual({ ok: true, data: { subject: 'feat: Add a' } });
    expect(await client.commit('s1', [], 'x')).toMatchObject({ ok: false, status: 400 });
    expect(calls).toEqual([
      ['revert', { sessionId: 's1', path: 'a.ts' }],
      ['commit', { sessionId: 's1', paths: ['a.ts'], message: 'feat: Add a' }],
      ['suggest', { sessionId: 's1', paths: ['a.ts'] }],
    ]);
  });

  it('reads the runs with the query and starts, stops, restarts and fails a run', async () => {
    const { client, calls } = setup();
    expect(await client.runs('s1')).toEqual({ ok: true, data: { runs: [] } });
    await client.runs('s1', { commands: true, run: 'r1', after: 5 });
    expect(calls).toContainEqual(['runs', 's1', { commands: true, run: 'r1', after: 5 }]);
    expect(await client.startRun('s1', 'dev')).toEqual({ ok: true, data: { ok: true, message: 'Started', runId: 'r1' } });
    for (const action of ['stop', 'restart', 'failure'] as const) expect((await client.runAction('s1', 'r1', action)).ok).toBe(true);
    expect(calls.slice(-3).map((c) => c[0])).toEqual(['stopRun', 'restartRun', 'runFailure']);
  });

  it('reads children and side chats and asks, closes and deletes a side chat', async () => {
    const { client, calls } = setup();
    expect(await client.children('s1')).toEqual({ ok: true, data: { children: [], parent: null } });
    expect(await client.childrenCount(['a', 'b'])).toEqual({ ok: true, data: { count: 2 } });
    expect(await client.sideChats('s1')).toEqual({ ok: true, data: { chats: [] } });
    expect(await client.sideChat('side1')).toMatchObject({ ok: false, status: 404 });
    expect(await client.askSide('s1', { text: 'Hi', agent: 'kiro' })).toEqual({ ok: true, data: { ok: true, message: 'Sent', sideId: 'side1' } });
    expect((await client.closeSide('side1')).ok).toBe(true);
    expect((await client.deleteSide('side1')).ok).toBe(true);
    expect(calls).toContainEqual(['askSide', { parentId: 's1', text: 'Hi', agent: 'kiro' }]);
  });

  it('drives the worktree actions and the @ menu files', async () => {
    const { client, calls } = setup();
    expect(await client.worktree('s1')).toMatchObject({ ok: false, status: 404 });
    expect((await client.worktreeAction('s1', 'keep')).ok).toBe(true);
    expect((await client.worktreeAction('s1', 'merge')).ok).toBe(true);
    expect((await client.discardWorktree('s1', { deleteBranch: true })).ok).toBe(true);
    expect((await client.discardOrphanWorktree({ workspace: 'acc', path: '/x/.worktrees/acc-1' })).ok).toBe(true);
    expect(await client.mentionFiles('s1', 'a')).toEqual({ ok: true, data: { ok: true, message: '', files: ['a.ts'] } });
    expect(calls).toContainEqual(['discard', { sessionId: 's1', discardChanges: false, deleteBranch: true }]);
    expect(calls).toContainEqual(['orphan', { workspace: 'acc', path: '/x/.worktrees/acc-1', discardChanges: false }]);
  });
});
