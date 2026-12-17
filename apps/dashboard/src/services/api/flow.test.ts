import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './client';
import { archifyFileUrl, buildArchify, getArchify, getFlowDefaults, getSpecFlow, postFlowDefault, postSpecAgent, postSpecReset, postSpecSwitch } from './flow';

/** The Architecture and Spec Kit flow pages read and write these routes. The tests pin the URL, method and body of each call. */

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
      calls.push({ url: url.pathname + url.search, method: request.method, body: request.method === 'POST' ? await request.text() : null });
      return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('flow reads', () => {
  it('ask each route with GET and put the names in the path, encoded', async () => {
    await getArchify();
    await getFlowDefaults();
    await getSpecFlow('my repo', '001-login');
    expect(calls).toEqual([
      { url: '/api/v1/archify', method: 'GET', body: null },
      { url: '/api/v1/speckit/defaults', method: 'GET', body: null },
      { url: '/api/v1/speckit/specs/my%20repo/001-login', method: 'GET', body: null },
    ]);
  });

  it('turn a 404 into an ApiError the page can tell from a failure', async () => {
    answer = { status: 404, body: { status: 'not-found' } };
    const error = await getSpecFlow('app', '002-none').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, code: 'not-found' });
  });
});

describe('flow writes', () => {
  it('post the build with or without a workspace', async () => {
    answer = { status: 200, body: { ok: true, message: 'Built 1 diagram and the overview' } };
    expect(await buildArchify()).toEqual({ ok: true, message: 'Built 1 diagram and the overview' });
    await buildArchify('app');
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ['POST', '/api/v1/archify/build', '{}'],
      ['POST', '/api/v1/archify/build', '{"workspaceId":"app"}'],
    ]);
  });

  it('post a default, and the three per-spec writes with the node key in the body', async () => {
    await postFlowDefault('plan', false);
    await postSpecSwitch('app', '001-login', 'hook:before:plan:git:speckit.git.commit', true);
    await postSpecReset('app', '001-login', 'clarify');
    await postSpecAgent('app', '001-login', '', null);
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ['POST', '/api/v1/speckit/defaults', '{"step":"plan","enabled":false}'],
      ['POST', '/api/v1/speckit/specs/app/001-login/switch', '{"nodeKey":"hook:before:plan:git:speckit.git.commit","enabled":true}'],
      ['POST', '/api/v1/speckit/specs/app/001-login/reset', '{"nodeKey":"clarify"}'],
      ['POST', '/api/v1/speckit/specs/app/001-login/agent', '{"nodeKey":"","agent":null}'],
    ]);
  });

  it('keeps a refused write as its one-line answer', async () => {
    answer = { status: 200, body: { ok: false, message: 'Unknown step' } };
    expect(await postSpecSwitch('app', '001-login', 'bogus', true)).toEqual({ ok: false, message: 'Unknown step' });
  });
});

describe('archifyFileUrl', () => {
  it('points the diagram frame at the server route for the cache file', () => {
    expect(archifyFileUrl('overview.html')).toBe('/api/v1/archify/files/overview.html');
    expect(archifyFileUrl('my repo.html')).toBe('/api/v1/archify/files/my%20repo.html');
  });
});
