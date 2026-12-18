import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { ConsoleServices } from './console.js';
import { createContainer } from './container.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const auth = { host: 'localhost', authorization: 'Bearer secret' };
const json = { ...auth, 'content-type': 'application/json' };

/** Fake services that record what the routes passed on. */
function fake() {
  const calls: unknown[][] = [];
  const ok = (message: string) => ({ ok: true, message });
  const services: ConsoleServices = {
    changes: async (id) => (calls.push(['changes', id]), id === 's1' ? { ok: true, data: { sessionId: id } as never } : { ok: false, message: 'No folder' }),
    diff: async (id, file, force) => (
      calls.push(['diff', id, file, force]),
      file === 'a.ts' ? { ok: true, data: { kind: 'diff', text: '+x' } } : { ok: false, message: 'No such file' }
    ),
    history: async (id) => (calls.push(['history', id]), id === 's1' ? { ok: true, data: [] } : { ok: false, message: 'No folder' }),
    revert: async (input) => (calls.push(['revert', input]), ok('Restored a.ts')),
    commit: async (input) => (calls.push(['commit', input]), { ...ok('Committed'), sha: 'abc' }),
    suggestCommit: async (input) => (calls.push(['suggest', input]), { subject: 'feat: Add a' }),
    runs: async (id, query) => (calls.push(['runs', id, query]), id === 's1' ? { ok: true, data: { runs: [] } } : { ok: false, message: 'No folder' }),
    startRun: async (input) => (calls.push(['startRun', input]), { ...ok('Started'), runId: 'r1' }),
    stopRun: async (input) => (calls.push(['stopRun', input]), ok('Stopping')),
    restartRun: async (input) => (calls.push(['restartRun', input]), ok('Restarted')),
    runFailure: async (input) => (calls.push(['runFailure', input]), { ...ok('Ready'), text: 'boom' }),
    children: (id) => (calls.push(['children', id]), { children: [], parent: null }),
    countChildren: (ids) => (calls.push(['countChildren', ids]), 3),
    sideChats: (id) => (calls.push(['sideChats', id]), { chats: [] }),
    sideChat: (id) => (id === 'side1' ? ({ id, parentId: 's1', agent: 'kiro', messages: [], hostState: null, working: false, failed: false } as never) : null),
    askSide: async (input) => (calls.push(['askSide', input]), { ...ok('Sent'), sideId: 'side1' }),
    closeSide: async (id) => (calls.push(['closeSide', id]), ok('Closed')),
    deleteSide: async (id) => (calls.push(['deleteSide', id]), ok('Deleted')),
    worktree: async (id) => (id === 's1' ? ({ path: '/w', branch: 'b' } as never) : null),
    keepWorktree: async (id) => (calls.push(['keep', id]), ok('Kept')),
    mergeWorktree: async (id) => (calls.push(['merge', id]), ok('Merged')),
    discardWorktree: async (input) => (calls.push(['discard', input]), ok('Removed')),
    discardOrphanWorktree: async (input) => (calls.push(['orphan', input]), ok('Removed')),
    mentionFiles: async (id, q) => (calls.push(['files', id, q]), { ok: true, message: '', files: ['a.ts'] }),
  };
  return { services, calls };
}

const get = (app: ReturnType<typeof createApp>, path: string, headers: Record<string, string> = auth) => app.request(`http://localhost${path}`, { headers });
const post = (app: ReturnType<typeof createApp>, path: string, body?: unknown, headers: Record<string, string> = json) =>
  app.request(`http://localhost${path}`, { method: 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

describe('Console routes', () => {
  it('answer 503 without the services and need the token, host and origin', async () => {
    const bare = createApp(container, 'secret');
    expect((await get(bare, '/api/v1/acp/sessions/s1/changes')).status).toBe(503);
    expect((await post(bare, '/api/v1/acp/sessions/s1/runs', { commandId: 'dev' })).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { console: services });
    expect((await get(app, '/api/v1/acp/sessions/s1/changes', { host: 'localhost' })).status).toBe(401);
    expect((await post(app, '/api/v1/acp/sessions/s1/changes/revert', { path: 'a.ts' }, { ...json, authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await post(app, '/api/v1/acp/sessions/s1/changes/revert', { path: 'a.ts' }, { ...json, origin: 'http://evil.example' })).status).toBe(403);
    expect((await post(app, '/api/v1/acp/sessions/s1/changes/revert', { path: 'a.ts' }, { ...json, host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('serve changes, a diff and the history, and 404 with the reason', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { console: services });
    expect(await (await get(app, '/api/v1/acp/sessions/s1/changes')).json()).toEqual({ sessionId: 's1' });
    const missing = await get(app, '/api/v1/acp/sessions/s2/changes');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ status: 'not-found', message: 'No folder' });
    expect((await get(app, '/api/v1/acp/sessions/a%2Fb/changes')).status).toBe(400);
    expect(await (await get(app, '/api/v1/acp/sessions/s1/changes/diff?path=a.ts&force=1')).json()).toEqual({ kind: 'diff', text: '+x' });
    expect((await get(app, '/api/v1/acp/sessions/s1/changes/diff?path=b.ts')).status).toBe(404);
    expect((await get(app, '/api/v1/acp/sessions/s1/changes/diff')).status).toBe(400);
    expect((await get(app, `/api/v1/acp/sessions/s1/changes/diff?path=${'x'.repeat(1025)}`)).status).toBe(400);
    expect(await (await get(app, '/api/v1/acp/sessions/s1/changes/history')).json()).toEqual({ commits: [] });
    expect((await get(app, '/api/v1/acp/sessions/s2/changes/history')).status).toBe(404);
    expect(calls).toContainEqual(['diff', 's1', 'a.ts', true]);
  });

  it('check change write bodies before they reach the services', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { console: services });
    expect((await post(app, '/api/v1/acp/sessions/s1/changes/revert', {})).status).toBe(400);
    expect((await post(app, '/api/v1/acp/sessions/s1/changes/commit', { paths: [], message: 'x' })).status).toBe(400);
    expect((await post(app, '/api/v1/acp/sessions/s1/changes/commit', { paths: ['a.ts'], message: '' })).status).toBe(400);
    expect((await post(app, '/api/v1/acp/sessions/s1/changes/suggest', { paths: 'a.ts' })).status).toBe(400);
    expect(calls).toEqual([]);
    expect(await (await post(app, '/api/v1/acp/sessions/s1/changes/revert', { path: 'a.ts' })).json()).toEqual({ ok: true, message: 'Restored a.ts' });
    expect((await post(app, '/api/v1/acp/sessions/s1/changes/commit', { paths: ['a.ts'], message: 'feat: Add a' })).status).toBe(200);
    expect(await (await post(app, '/api/v1/acp/sessions/s1/changes/suggest', { paths: [] })).json()).toEqual({ subject: 'feat: Add a' });
    expect(calls.map((c) => c[0])).toEqual(['revert', 'commit', 'suggest']);
    expect(calls[1]![1]).toEqual({ sessionId: 's1', paths: ['a.ts'], message: 'feat: Add a' });
  });

  it('serve runs with the commands and one output, and start, stop, restart and fail', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { console: services });
    expect((await get(app, '/api/v1/acp/sessions/s1/runs?commands=1&run=r1&after=4.7')).status).toBe(200);
    expect(calls[0]).toEqual(['runs', 's1', { commands: true, run: 'r1', after: 4 }]);
    expect((await get(app, '/api/v1/acp/sessions/s1/runs?run=../x')).status).toBe(400);
    expect((await get(app, '/api/v1/acp/sessions/s2/runs')).status).toBe(404);
    expect((await post(app, '/api/v1/acp/sessions/s1/runs', { commandId: 'a b' })).status).toBe(400);
    expect(await (await post(app, '/api/v1/acp/sessions/s1/runs', { commandId: 'dev' })).json()).toEqual({ ok: true, message: 'Started', runId: 'r1' });
    for (const action of ['stop', 'restart', 'failure']) expect((await post(app, `/api/v1/acp/sessions/s1/runs/r1/${action}`)).status).toBe(200);
    expect((await post(app, '/api/v1/acp/sessions/s1/runs/r1/nuke')).status).toBe(400);
    expect((await post(app, '/api/v1/acp/sessions/s1/runs/a%2Fb/stop')).status).toBe(400);
    expect(calls.map((c) => c[0])).toEqual(['runs', 'runs', 'startRun', 'stopRun', 'restartRun', 'runFailure']);
    expect(calls[3]![1]).toEqual({ sessionId: 's1', runId: 'r1' });
  });

  it('serve children, the delete confirm count and side chats', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { console: services });
    expect(await (await get(app, '/api/v1/acp/sessions/s1/children')).json()).toEqual({ children: [], parent: null });
    expect(await (await get(app, '/api/v1/acp/sessions/children-count?ids=a,b,a')).json()).toEqual({ count: 3 });
    expect(calls).toContainEqual(['countChildren', ['a', 'b']]);
    for (const url of ['?ids=', '?ids=../x', `?ids=${Array.from({ length: 201 }, (_, i) => `s${i}`).join(',')}`])
      expect((await get(app, `/api/v1/acp/sessions/children-count${url}`)).status).toBe(400);
    expect(await (await get(app, '/api/v1/acp/sessions/s1/side')).json()).toEqual({ chats: [] });
    expect((await get(app, '/api/v1/acp/side/side1')).status).toBe(200);
    expect((await get(app, '/api/v1/acp/side/other')).status).toBe(404);
    expect((await post(app, '/api/v1/acp/sessions/s1/side', { text: '  ' })).status).toBe(400);
    expect((await post(app, '/api/v1/acp/sessions/s1/side', { text: 'Hi', sideId: '../x' })).status).toBe(400);
    expect(await (await post(app, '/api/v1/acp/sessions/s1/side', { text: 'Hi', agent: 'kiro' })).json()).toEqual({
      ok: true,
      message: 'Sent',
      sideId: 'side1',
    });
    expect((await post(app, '/api/v1/acp/side/side1/close')).status).toBe(200);
    expect((await post(app, '/api/v1/acp/side/side1/delete')).status).toBe(200);
    expect(calls).toContainEqual(['askSide', { parentId: 's1', agent: 'kiro', text: 'Hi' }]);
  });

  it('serve the worktree and its actions, and the file names of the @ menu', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { console: services });
    expect((await get(app, '/api/v1/acp/sessions/s1/worktree')).status).toBe(200);
    expect((await get(app, '/api/v1/acp/sessions/s2/worktree')).status).toBe(404);
    expect((await post(app, '/api/v1/acp/sessions/s1/worktree/keep')).status).toBe(200);
    expect((await post(app, '/api/v1/acp/sessions/s1/worktree/merge')).status).toBe(200);
    expect((await post(app, '/api/v1/acp/sessions/s1/worktree/discard', { discardChanges: true, deleteBranch: false })).status).toBe(200);
    expect((await post(app, '/api/v1/acp/sessions/s1/worktree/discard', { discardChanges: 'yes' })).status).toBe(400);
    expect((await post(app, '/api/v1/acp/sessions/s1/worktree/explode')).status).toBe(400);
    expect((await post(app, '/api/v1/acp/worktrees/discard-orphan', { workspace: 'acc', path: '/x/.worktrees/acc-1' })).status).toBe(200);
    expect((await post(app, '/api/v1/acp/worktrees/discard-orphan', { workspace: 'acc' })).status).toBe(400);
    expect(await (await get(app, '/api/v1/acp/sessions/s1/files?q=a')).json()).toEqual({ ok: true, message: '', files: ['a.ts'] });
    expect((await get(app, `/api/v1/acp/sessions/s1/files?q=${'x'.repeat(201)}`)).status).toBe(400);
    expect(calls.map((c) => c[0])).toEqual(['keep', 'merge', 'discard', 'orphan', 'files']);
    expect(calls[2]![1]).toEqual({ sessionId: 's1', discardChanges: true, deleteBranch: false });
    expect(calls[3]![1]).toEqual({ workspace: 'acc', path: '/x/.worktrees/acc-1', discardChanges: false });
  });
});
