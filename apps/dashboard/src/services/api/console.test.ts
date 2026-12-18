import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { archiveAcpSessions, deleteAcpSessions } from './acp';
import { ApiError } from './client';
import { consoleApi, consoleData, consoleDataOrNull, consoleResult } from './console';

/** The Console and session-menu requests of the Agents page: route, method and body of each call, and how answers are read. */

const calls: { url: string; method: string; body: string | null }[] = [];
let answer: { status: number; body: unknown } = { status: 200, body: {} };

beforeEach(() => {
  calls.length = 0;
  answer = { status: 200, body: {} };
  vi.stubGlobal('window', { location: { origin: 'http://127.0.0.1:4999' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      const body = request.method === 'GET' ? null : await request.text();
      calls.push({ url: url.pathname + url.search, method: request.method, body: body || null });
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('console requests', () => {
  it('read the panels of a session from /api/v1/acp/sessions/:id', async () => {
    await consoleApi().changes('s1');
    await consoleApi().diff('s1', 'src/a b.ts', true);
    await consoleApi().history('s1');
    await consoleApi().runs('s1', { commands: true });
    await consoleApi().runs('s1', { run: 'r1', after: 12 });
    await consoleApi().children('s1');
    await consoleApi().worktree('s1');
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'GET /api/v1/acp/sessions/s1/changes',
      'GET /api/v1/acp/sessions/s1/changes/diff?path=src%2Fa+b.ts&force=1',
      'GET /api/v1/acp/sessions/s1/changes/history',
      'GET /api/v1/acp/sessions/s1/runs?commands=1',
      'GET /api/v1/acp/sessions/s1/runs?run=r1&after=12',
      'GET /api/v1/acp/sessions/s1/children',
      'GET /api/v1/acp/sessions/s1/worktree',
    ]);
  });

  it('send each action with its method and JSON body', async () => {
    answer = { status: 200, body: { ok: true, message: 'done' } };
    await consoleApi().revert('s1', 'a.ts');
    await consoleApi().commit('s1', ['a.ts', 'b.ts'], 'feat: Add a');
    await consoleApi().startRun('s1', 'test');
    await consoleApi().runAction('s1', 'r1', 'stop');
    await consoleApi().askSide('s1', { text: 'why?', agent: 'claude' });
    await consoleApi().worktreeAction('s1', 'merge');
    await consoleApi().discardWorktree('s1', { discardChanges: true });
    expect(calls).toEqual([
      { url: '/api/v1/acp/sessions/s1/changes/revert', method: 'POST', body: '{"path":"a.ts"}' },
      { url: '/api/v1/acp/sessions/s1/changes/commit', method: 'POST', body: '{"paths":["a.ts","b.ts"],"message":"feat: Add a"}' },
      { url: '/api/v1/acp/sessions/s1/runs', method: 'POST', body: '{"commandId":"test"}' },
      { url: '/api/v1/acp/sessions/s1/runs/r1/stop', method: 'POST', body: '{}' },
      { url: '/api/v1/acp/sessions/s1/side', method: 'POST', body: '{"text":"why?","agent":"claude"}' },
      { url: '/api/v1/acp/sessions/s1/worktree/merge', method: 'POST', body: '{}' },
      { url: '/api/v1/acp/sessions/s1/worktree/discard', method: 'POST', body: '{"discardChanges":true}' },
    ]);
  });
});

describe('console answers', () => {
  it('consoleData returns the body, and throws an ApiError with the server reason otherwise', async () => {
    answer = { status: 200, body: { files: [] } };
    await expect(consoleData(consoleApi().changes('s1'))).resolves.toEqual({ files: [] });
    answer = { status: 404, body: { status: 'not-found', message: 'No such session' } };
    await expect(consoleData(consoleApi().changes('s1'))).rejects.toMatchObject({ status: 404, message: 'No such session' });
    await expect(consoleData(consoleApi().changes('s1'))).rejects.toBeInstanceOf(ApiError);
  });

  it('consoleDataOrNull reads a 404 as null and still throws on a server failure', async () => {
    answer = { status: 404, body: { status: 'not-found', message: 'No worktree' } };
    await expect(consoleDataOrNull(consoleApi().worktree('s1'))).resolves.toBeNull();
    answer = { status: 503, body: { status: 'unavailable', message: 'Agents are off' } };
    await expect(consoleDataOrNull(consoleApi().worktree('s1'))).rejects.toMatchObject({ status: 503 });
  });

  it('consoleResult passes a refusal through and turns a failed request into ok:false', async () => {
    answer = { status: 200, body: { ok: false, message: 'Stop the agent first', errors: ['x'] } };
    await expect(consoleResult(consoleApi().commit('s1', ['a.ts'], 'm'))).resolves.toEqual({ ok: false, message: 'Stop the agent first', errors: ['x'] });
    answer = { status: 400, body: { message: 'Bad id' } };
    await expect(consoleResult(consoleApi().revert('s1', 'a.ts'))).resolves.toEqual({ ok: false, message: 'Bad id' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(consoleResult(consoleApi().revert('s1', 'a.ts'))).resolves.toEqual({ ok: false, message: 'offline' });
  });
});

describe('session menu requests', () => {
  it('archive and restore post the operation and the ids', async () => {
    answer = { status: 200, body: { status: 'ok', count: 2 } };
    await expect(archiveAcpSessions('archive', ['a', 'b'])).resolves.toEqual({ count: 2 });
    await archiveAcpSessions('unarchive', ['a']);
    expect(calls).toEqual([
      { url: '/api/v1/sessions/archive', method: 'POST', body: '{"op":"archive","ids":["a","b"]}' },
      { url: '/api/v1/sessions/archive', method: 'POST', body: '{"op":"unarchive","ids":["a"]}' },
    ]);
  });

  it('delete sends withChildren only when it is on, and returns what was refused', async () => {
    answer = { status: 200, body: { status: 'ok', deleted: ['a'], refused: [{ id: 'b', reason: 'live' }] } };
    await expect(deleteAcpSessions(['a', 'b'], false)).resolves.toEqual({ deleted: ['a'], refused: [{ id: 'b', reason: 'live' }] });
    await deleteAcpSessions(['a'], true);
    expect(calls.map((call) => call.body)).toEqual(['{"ids":["a","b"]}', '{"ids":["a"],"withChildren":true}']);
  });

  it('delete reports a rejected request', async () => {
    answer = { status: 400, body: { status: 'invalid' } };
    await expect(deleteAcpSessions(['a'], false)).rejects.toBeInstanceOf(ApiError);
  });
});
