import { describe, expect, it } from 'vitest';
import type { AcpPage, AcpServices, AcpSessionState } from './acp.js';
import { createApp } from './app.js';
import { createContainer } from './container.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const auth = { host: 'localhost', authorization: 'Bearer secret' };
const json = { ...auth, 'content-type': 'application/json' };

const page: AcpPage = { enabled: true, agents: [], offAgents: [], workspaces: [], sessions: [], liveByWorkspace: {}, recentModels: {} };
const state = { id: 's1', status: 'running', hostState: 'idle' } as AcpSessionState;

/** Fake services that record what the routes passed on. */
function fakeAcp() {
  const calls: unknown[][] = [];
  const ok = (message: string) => ({ ok: true, message });
  const services: AcpServices = {
    enabled: () => true,
    page: async () => page,
    state: (id) => (id === 's1' ? state : null),
    approvals: () => ({ enabled: true, count: 0, items: [] }),
    repo: async (id) => (id === 'acc' ? ({ id } as never) : null),
    models: async (agent, refresh) => (calls.push(['models', agent, refresh]), { models: ['a'], at: 1, failed: false }),
    start: async (input) => (calls.push(['start', input]), { ...ok('Started'), sessionId: 's2' }),
    prompt: async (input) => (calls.push(['prompt', input]), ok('Sent')),
    cancel: async (id) => (calls.push(['cancel', id]), ok('Cancelled')),
    stop: async (id) => (calls.push(['stop', id]), ok('Stopped')),
    resume: async (id) => (calls.push(['resume', id]), ok('Resumed')),
    answer: async (id, decision) => (calls.push(['answer', id, decision]), ok('Allowed once')),
    liveHosts: () => 0,
    shutdown: async () => undefined,
  };
  return { services, calls };
}

describe('ACP routes', () => {
  it('answer 503 without the services and need the token', async () => {
    const app = createApp(container, 'secret');
    expect((await app.request('http://localhost/api/v1/acp/page', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/acp/sessions', { method: 'POST', headers: json, body: '{}' })).status).toBe(503);
    const acp = fakeAcp().services;
    const guarded = createApp(container, 'secret', { acp });
    expect((await guarded.request('http://localhost/api/v1/acp/page', { headers: { host: 'localhost' } })).status).toBe(401);
  });

  it('serve the page, a state, a repo and the models', async () => {
    const { services, calls } = fakeAcp();
    const app = createApp(container, 'secret', { acp: services });
    expect(await (await app.request('http://localhost/api/v1/acp/page', { headers: auth })).json()).toEqual(page);
    expect((await app.request('http://localhost/api/v1/acp/sessions/s1/state', { headers: auth })).status).toBe(200);
    expect((await app.request('http://localhost/api/v1/acp/sessions/nope/state', { headers: auth })).status).toBe(404);
    expect((await app.request('http://localhost/api/v1/acp/sessions/a%2Fb/state', { headers: auth })).status).toBe(400);
    expect((await app.request('http://localhost/api/v1/acp/repos/acc', { headers: auth })).status).toBe(200);
    expect((await app.request('http://localhost/api/v1/acp/repos/other', { headers: auth })).status).toBe(404);
    expect((await app.request('http://localhost/api/v1/acp/agents/claude/models?refresh=1', { headers: auth })).status).toBe(200);
    expect(calls).toContainEqual(['models', 'claude', true]);
  });

  it('check write bodies before they reach the host', async () => {
    const { services, calls } = fakeAcp();
    const app = createApp(container, 'secret', { acp: services });
    const post = (path: string, body?: unknown) =>
      app.request(`http://localhost${path}`, { method: 'POST', headers: json, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    expect((await post('/api/v1/acp/sessions', { agent: 'claude' })).status).toBe(400);
    const started = await post('/api/v1/acp/sessions', { agent: 'claude', workspaceId: 'acc:global', prompt: 'Hi' });
    expect(await started.json()).toEqual({ ok: true, message: 'Started', sessionId: 's2' });
    expect((await post('/api/v1/acp/sessions/s1/prompt', { text: '' })).status).toBe(400);
    expect((await post('/api/v1/acp/sessions/s1/prompt', { text: 'Go', agent: 'kiro' })).status).toBe(200);
    for (const action of ['cancel', 'stop', 'resume']) expect((await post(`/api/v1/acp/sessions/s1/${action}`)).status).toBe(200);
    expect((await post('/api/v1/acp/permissions/p1', { decision: 'maybe' })).status).toBe(400);
    expect((await post('/api/v1/acp/permissions/p1', { decision: 'allow_once' })).status).toBe(200);
    expect(calls.map((c) => c[0])).toEqual(['start', 'prompt', 'cancel', 'stop', 'resume', 'answer']);
    expect(calls[0]![1]).toEqual({ agent: 'claude', workspaceId: 'acc:global', prompt: 'Hi' });
  });

  it('open the stream for valid session ids only', async () => {
    const { services } = fakeAcp();
    const app = createApp(container, 'secret', { acp: services, acpStreamMs: 60_000 });
    expect((await app.request('http://localhost/api/v1/acp/stream?session=a,../b', { headers: auth })).status).toBe(400);
    const abort = new AbortController();
    const res = await app.request('http://localhost/api/v1/acp/stream?session=s1', { headers: auth, signal: abort.signal });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain('retry: 2000');
    abort.abort();
    await reader.cancel();
  });
});
