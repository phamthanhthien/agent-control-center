import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './client';
import { getHomes } from './homes';
import {
  deleteBudgetLimits,
  failureMessage,
  getBrowse,
  getMergePlan,
  getWorkspaceHome,
  getWorkspaceTools,
  postHomeAdd,
  postHomeAddPreview,
  postHomePull,
  postHomePullPreview,
  postHomeRemove,
  postHomeReset,
  postMemoryBulk,
  postMemoryItem,
  postProjectOnlyPreview,
  postSetting,
  putBudgetLimits,
  putMemorySwitch,
  putWorkspaceEnabled,
  WriteRefused,
} from './writes';

/** The Memory, Workspaces and Settings writes. The tests pin the URL, method and body of each call and how answers are read. */

const calls: { url: string; method: string; body: string | null }[] = [];
let answer: { status: number; body: unknown } = { status: 200, body: { status: 'ok' } };

beforeEach(() => {
  calls.length = 0;
  answer = { status: 200, body: { status: 'ok' } };
  vi.stubGlobal('window', { location: { origin: 'http://127.0.0.1:4999' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      const body = request.method === 'GET' || request.method === 'DELETE' ? null : await request.text();
      calls.push({ url: url.pathname + url.search, method: request.method, body: body || null });
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('home repo requests', () => {
  it('read the list, and the home of a workspace with its id encoded', async () => {
    answer = { status: 200, body: { homes: [] } };
    expect(await getHomes()).toEqual({ homes: [] });
    answer = { status: 200, body: { status: 'ok', home: { workspace: 'my repo', home: null } } };
    expect(await getWorkspaceHome('my repo')).toEqual({ workspace: 'my repo', home: null });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(['GET /api/v1/homes', 'GET /api/v1/homes/workspaces/my%20repo']);
  });

  it('send a preview before a commit, and the commit names what the preview showed', async () => {
    answer = { status: 200, body: { status: 'ok', preview: { id: 'acme', sha: 'abc1234' }, pull: { state: 'ready' } } };
    expect(await postHomeAddPreview({ source: 'git@github.com:acme/home.git', ref: 'main' })).toEqual({ id: 'acme', sha: 'abc1234' });
    await postHomeAdd({ source: 'git@github.com:acme/home.git', ref: 'main', sha: 'abc1234' });
    expect(await postHomePullPreview('acme')).toEqual({ state: 'ready' });
    await postHomePull('acme', 'abc1234');
    await postHomePull('acme');
    await postHomeRemove('acme', false);
    await postHomeRemove('acme', true);
    await postHomeReset('shop-web');
    expect(calls).toEqual([
      { url: '/api/v1/homes/add', method: 'POST', body: '{"mode":"preview","source":"git@github.com:acme/home.git","ref":"main"}' },
      { url: '/api/v1/homes/add', method: 'POST', body: '{"mode":"commit","source":"git@github.com:acme/home.git","ref":"main","sha":"abc1234"}' },
      { url: '/api/v1/homes/pull', method: 'POST', body: '{"mode":"preview","id":"acme"}' },
      { url: '/api/v1/homes/pull', method: 'POST', body: '{"mode":"commit","id":"acme","to":"abc1234"}' },
      { url: '/api/v1/homes/pull', method: 'POST', body: '{"mode":"commit","id":"acme"}' },
      { url: '/api/v1/homes/remove', method: 'POST', body: '{"id":"acme"}' },
      { url: '/api/v1/homes/remove', method: 'POST', body: '{"id":"acme","delete":true}' },
      { url: '/api/v1/homes/reset', method: 'POST', body: '{"workspace":"shop-web"}' },
    ]);
  });

  it('turn a refusal into the server reason', async () => {
    answer = { status: 200, body: { status: 'failed', message: 'The remote moved since you reviewed the pull. Review it again.' } };
    const refused = await postHomePull('acme', 'abc1234').catch((caught: unknown) => caught);
    expect(refused).toBeInstanceOf(WriteRefused);
    expect(failureMessage(refused, 'fallback')).toBe('The remote moved since you reviewed the pull. Review it again.');
  });
});

describe('write requests', () => {
  it('send each write with its method, route and JSON body', async () => {
    await putBudgetLimits({ rules: 1, skills: 2, total: 3, bundleSkills: 4 });
    await deleteBudgetLimits();
    await putMemorySwitch('*', 'vectors', true);
    await postSetting({ op: 'handoff-switch', workspaceId: 'app', key: 'inject', value: 'off' });
    await putWorkspaceEnabled('app', false);
    expect(calls).toEqual([
      { url: '/api/v1/budget/thresholds', method: 'PUT', body: '{"rules":1,"skills":2,"total":3,"bundleSkills":4}' },
      { url: '/api/v1/budget/thresholds', method: 'DELETE', body: null },
      { url: '/api/v1/memory/switch', method: 'PUT', body: '{"workspace":"*","key":"vectors","on":true}' },
      { url: '/api/v1/settings', method: 'POST', body: '{"op":"handoff-switch","workspaceId":"app","key":"inject","value":"off"}' },
      { url: '/api/v1/workspaces/enabled', method: 'PUT', body: '{"id":"app","enabled":false}' },
    ]);
  });

  it('read the payload next to status ok', async () => {
    answer = { status: 200, body: { status: 'ok', count: 3 } };
    expect(await postMemoryBulk('pin', ['ABCDEF12'])).toMatchObject({ count: 3 });
    answer = { status: 200, body: { status: 'ok', result: { op: 'edit', version: 4 } } };
    expect(await postMemoryItem({ op: 'edit', id: 'ABCDEF12', text: 'x' })).toEqual({ op: 'edit', version: 4 });
    answer = { status: 200, body: { status: 'ok', tools: [{ id: 'codegraph' }] } };
    expect(await getWorkspaceTools('my repo')).toEqual([{ id: 'codegraph' }]);
    answer = { status: 200, body: { status: 'ok', preview: { workspaceId: 'app' } } };
    expect(await postProjectOnlyPreview('app', { on: true, keep: [] })).toEqual({ workspaceId: 'app' });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'POST /api/v1/memory/bulk',
      'POST /api/v1/memory/item',
      'GET /api/v1/workspaces/my%20repo/tools',
      'POST /api/v1/workspaces/project-only/preview',
    ]);
  });

  it('put the query of the folder browser and the merge plan in the URL', async () => {
    answer = { status: 200, body: { status: 'ok', result: { ok: true }, plan: {}, backupFolder: '/b' } };
    await getBrowse(null, false);
    await getBrowse('/home/u/code', true);
    await getMergePlan('old', 'new');
    expect(calls.map((call) => call.url)).toEqual([
      '/api/v1/workspaces/add/browse',
      '/api/v1/workspaces/add/browse?path=%2Fhome%2Fu%2Fcode&hidden=1',
      '/api/v1/workspaces/old/merge/plan?to=new',
    ]);
  });

  it('turn a refusal into WriteRefused with the reason, and a 503 into a server hint', async () => {
    answer = { status: 200, body: { status: 'failed', message: 'No memory MISSING1' } };
    const refused = await postMemoryBulk('pin', ['MISSING1']).catch((caught: unknown) => caught);
    expect(refused).toBeInstanceOf(WriteRefused);
    expect(failureMessage(refused, 'fallback')).toBe('No memory MISSING1');
    answer = { status: 503, body: { status: 'unavailable' } };
    const unavailable = await putMemorySwitch('*', 'vectors', true).catch((caught: unknown) => caught);
    expect(unavailable).toBeInstanceOf(ApiError);
    expect(failureMessage(unavailable, 'fallback')).toContain('acc server start');
    answer = { status: 400, body: { status: 'invalid' } };
    expect(failureMessage(await putWorkspaceEnabled('app', true).catch((caught: unknown) => caught), 'fallback')).toBe('The request is not valid.');
  });
});
