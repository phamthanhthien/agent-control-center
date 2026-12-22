import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addWorkspaceAction,
  browseFolders,
  deleteWorkspaceAction,
  mergeWorkspaceAction,
  planMergeAction,
  saveWorkspaceToolsAction,
  syncWorkspace,
} from './actions';

/** The workspace actions call the server routes and turn the answers into what the dialogs and buttons show. */

const calls: { url: string; method: string; body: unknown }[] = [];
let answers: { status: number; body: unknown }[] = [];

beforeEach(() => {
  calls.length = 0;
  answers = [];
  vi.stubGlobal('window', { location: { origin: 'http://127.0.0.1:4999' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      const text = request.method === 'GET' ? '' : await request.text();
      calls.push({ url: url.pathname + url.search, method: request.method, body: text ? JSON.parse(text) : null });
      const next = answers.shift() ?? { status: 200, body: { status: 'ok' } };
      return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('workspace actions', () => {
  it('sync and delete with the message apps/web shows', async () => {
    answers.push(
      { status: 200, body: { status: 'ok', workspaceId: 'app', files: 12, drifted: 1 } },
      { status: 200, body: { status: 'ok', removed: 3, kept: 1, purgeAfter: '2027-01-16T00:00:00.000Z' } }
    );
    expect(await syncWorkspace('app')).toEqual({ ok: true, message: 'Synced app: 12 managed files, 1 still drifting.' });
    expect(await deleteWorkspaceAction('app')).toEqual({
      ok: true,
      message: 'Deleted app: 3 files cleaned, 1 edited by hand kept. Data hidden until 2027-01-16.',
    });
    expect(calls).toEqual([
      { url: '/api/v1/workspaces/sync', method: 'POST', body: { id: 'app', restore: false } },
      { url: '/api/v1/workspaces/delete', method: 'POST', body: { id: 'app' } },
    ]);
  });

  it('pass the add result and the folder listing on unchanged, and turn errors into their failure shapes', async () => {
    const added = { ok: false, code: 'not-git', message: 'This folder is not in a git repository.' };
    answers.push(
      { status: 200, body: { status: 'ok', result: added } },
      { status: 200, body: { status: 'ok', result: { ok: true, path: '/home/u', entries: [] } } },
      { status: 503, body: { status: 'unavailable' } }
    );
    expect(await addWorkspaceAction({ path: '/home/u/x', delivery: 'local', profile: null })).toEqual(added);
    expect(await browseFolders(null, false)).toMatchObject({ ok: true, path: '/home/u' });
    expect(await browseFolders('/home/u', true)).toMatchObject({ ok: false, code: 'invalid' });
    expect(await addWorkspaceAction({ path: '', delivery: 'local', profile: null })).toMatchObject({ ok: false, code: 'invalid-path' });
    expect(calls).toHaveLength(3);
  });

  it('refuse bad ids, bad tool ids and an empty merge before sending anything', async () => {
    expect((await syncWorkspace('a b')).ok).toBe(false);
    expect((await saveWorkspaceToolsAction('app', { tools: ['Bad Tool'], purge: [] })).ok).toBe(false);
    expect(await mergeWorkspaceAction({ from: 'old', to: 'new', categories: [], useSource: [], disableSource: false, removeSource: false })).toEqual({
      ok: false,
      message: 'Pick at least one category',
    });
    expect(calls).toEqual([]);
  });

  it('read the merge plan and show a refusal', async () => {
    answers.push(
      { status: 200, body: { status: 'ok', plan: { from: 'old', to: 'new' }, backupFolder: '/b' } },
      { status: 200, body: { status: 'failed', message: 'Unknown workspace: old' } }
    );
    expect(await planMergeAction('old', 'new')).toEqual({ ok: true, plan: { from: 'old', to: 'new' }, backupFolder: '/b' });
    expect(await mergeWorkspaceAction({ from: 'old', to: 'new', categories: ['memories'], useSource: [], disableSource: true, removeSource: false })).toEqual({
      ok: false,
      message: 'Unknown workspace: old',
    });
  });
});
