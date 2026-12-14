import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import { parseArchifyBuild, parseDefaultChange, parseNodeChange, type FlowServices, type SpecFlowPage } from './flow.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const auth = { host: 'localhost', authorization: 'Bearer secret' };
const json = { ...auth, 'content-type': 'application/json' };

const page: SpecFlowPage = {
  workspaceId: 'app',
  featureId: '001-login',
  flow: { feature: null, workflow: null, rows: [], nextRequired: null, skipClarify: false, observedFlow: [], flowAssignment: { agent: null, source: 'none' } },
  context: 'ctx',
  agents: ['kiro'],
  untestedAgents: [],
};

function services(): FlowServices & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  const done = async (...args: unknown[]) => {
    calls.push(args);
    return { ok: true, message: 'saved' };
  };
  return {
    calls,
    archify: async () => ({ overview: null, repos: [{ id: 'app', file: 'app.html', builtAt: null }], cacheDir: '~/.acc/archify/repos' }),
    buildArchify: async (workspaceId) => done('build', workspaceId),
    archifyFile: async (name) => (name === 'overview.html' ? '<html>ok</html>' : null),
    defaults: async () => ({ rows: [{ step: 'specify', enabled: true, stored: false }] }),
    setDefault: async (step, enabled) => done('default', step, enabled),
    specFlow: async (workspaceId, featureId) => (workspaceId === 'app' && featureId === '001-login' ? page : null),
    setNodeSwitch: async (input) => done('switch', input),
    resetNodeSwitch: async (input) => done('reset', input),
    assignAgent: async (input) => done('agent', input),
  };
}

const post = (app: ReturnType<typeof createApp>, url: string, body: unknown) =>
  app.request(`http://localhost${url}`, { method: 'POST', headers: json, body: JSON.stringify(body) });

describe('flow routes', () => {
  it('answer 503 until the services are injected, and need the token', async () => {
    const app = createApp(container, 'secret');
    for (const url of ['/api/v1/archify', '/api/v1/archify/files/overview.html', '/api/v1/speckit/defaults', '/api/v1/speckit/specs/app/001-login']) {
      expect((await app.request(`http://localhost${url}`, { headers: auth })).status).toBe(503);
    }
    expect((await post(app, '/api/v1/archify/build', {})).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/archify', { headers: { host: 'localhost' } })).status).toBe(401);
  });

  it('serve the Archify page and build one workspace or all', async () => {
    const flow = services();
    const app = createApp(container, 'secret', { flow });
    const res = await app.request('http://localhost/api/v1/archify', { headers: auth });
    expect(((await res.json()) as { repos: unknown[] }).repos).toHaveLength(1);
    expect(await (await post(app, '/api/v1/archify/build', { workspaceId: 'app' })).json()).toEqual({ ok: true, message: 'saved' });
    expect((await post(app, '/api/v1/archify/build', {})).status).toBe(200);
    expect(flow.calls).toEqual([
      ['build', 'app'],
      ['build', undefined],
    ]);
    expect((await post(app, '/api/v1/archify/build', { workspaceId: '../x' })).status).toBe(400);
  });

  it('serve a diagram with a CSP that allows no network, and refuse other names', async () => {
    const app = createApp(container, 'secret', { flow: services() });
    const res = await app.request('http://localhost/api/v1/archify/files/overview.html', { headers: auth });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'self'");
    expect(await res.text()).toBe('<html>ok</html>');
    expect((await app.request('http://localhost/api/v1/archify/files/other.html', { headers: auth })).status).toBe(404);
    expect((await app.request('http://localhost/api/v1/archify/files/..%2Facc.db', { headers: auth })).status).toBe(400);
    expect((await app.request('http://localhost/api/v1/archify/files/app.txt', { headers: auth })).status).toBe(400);
  });

  it('read and change the defaults of the core steps', async () => {
    const flow = services();
    const app = createApp(container, 'secret', { flow });
    const res = await app.request('http://localhost/api/v1/speckit/defaults', { headers: auth });
    expect(((await res.json()) as { rows: unknown[] }).rows).toHaveLength(1);
    expect(await (await post(app, '/api/v1/speckit/defaults', { step: 'plan', enabled: false })).json()).toEqual({ ok: true, message: 'saved' });
    expect(flow.calls).toEqual([['default', 'plan', false]]);
    expect((await post(app, '/api/v1/speckit/defaults', { step: 'deploy', enabled: false })).status).toBe(400);
    expect((await post(app, '/api/v1/speckit/defaults', { step: 'plan' })).status).toBe(400);
  });

  it('serve one spec flow, 404 for an unknown spec and 400 for a bad name', async () => {
    const app = createApp(container, 'secret', { flow: services() });
    const res = await app.request('http://localhost/api/v1/speckit/specs/app/001-login', { headers: auth });
    expect(await res.json()).toEqual(page);
    expect((await app.request('http://localhost/api/v1/speckit/specs/app/002-none', { headers: auth })).status).toBe(404);
    expect((await app.request('http://localhost/api/v1/speckit/specs/app/.hidden', { headers: auth })).status).toBe(400);
  });

  it('pass a switch, a reset and an agent to the services', async () => {
    const flow = services();
    const app = createApp(container, 'secret', { flow });
    const base = '/api/v1/speckit/specs/app/001-login';
    expect((await post(app, `${base}/switch`, { nodeKey: 'clarify', enabled: false })).status).toBe(200);
    expect((await post(app, `${base}/reset`, { nodeKey: 'clarify' })).status).toBe(200);
    expect((await post(app, `${base}/agent`, { nodeKey: '', agent: 'kiro' })).status).toBe(200);
    expect((await post(app, `${base}/agent`, { nodeKey: 'plan', agent: null })).status).toBe(200);
    const ids = { workspaceId: 'app', featureId: '001-login' };
    expect(flow.calls).toEqual([
      ['switch', { ...ids, nodeKey: 'clarify', enabled: false }],
      ['reset', { ...ids, nodeKey: 'clarify' }],
      ['agent', { ...ids, nodeKey: '', agent: 'kiro' }],
      ['agent', { ...ids, nodeKey: 'plan', agent: null }],
    ]);
    expect((await post(app, `${base}/switch`, { nodeKey: 'clarify' })).status).toBe(400);
    expect((await post(app, `${base}/agent`, { nodeKey: 'plan', agent: 'Bad Agent' })).status).toBe(400);
    expect((await post(app, '/api/v1/speckit/specs/app/.x/reset', { nodeKey: 'plan' })).status).toBe(400);
    expect(flow.calls).toHaveLength(4);
  });
});

describe('flow request parsers', () => {
  it('read the optional workspace of a build', () => {
    expect(parseArchifyBuild(null)).toEqual({});
    expect(parseArchifyBuild({})).toEqual({});
    expect(parseArchifyBuild({ workspaceId: 'app' })).toEqual({ workspaceId: 'app' });
    expect(parseArchifyBuild({ workspaceId: 7 })).toBeNull();
    expect(parseArchifyBuild([])).toBeNull();
  });

  it('accept only the six steps', () => {
    expect(parseDefaultChange({ step: 'converge', enabled: true })).toEqual({ step: 'converge', enabled: true });
    expect(parseDefaultChange({ step: 'constitution', enabled: true })).toBeNull();
    expect(parseDefaultChange({ step: 'plan', enabled: 'yes' })).toBeNull();
  });

  it('keep the node key as it is and cap its length', () => {
    expect(parseNodeChange({ nodeKey: 'hook:before:plan:git:speckit.git.commit', enabled: true }, 'switch')).toEqual({
      nodeKey: 'hook:before:plan:git:speckit.git.commit',
      enabled: true,
    });
    expect(parseNodeChange({ nodeKey: 'x'.repeat(401) }, 'reset')).toBeNull();
    expect(parseNodeChange({ nodeKey: '' }, 'reset')).toEqual({ nodeKey: '' });
    expect(parseNodeChange({ nodeKey: 'plan' }, 'agent')).toBeNull();
  });
});
