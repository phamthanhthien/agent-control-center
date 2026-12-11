import { describe, expect, it } from 'vitest';
import { createApp, type McpServices } from './app.js';
import { createContainer } from './container.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });

function fake(): { services: McpServices; calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    services: {
      resumeContext: async (input) => (calls.push(['resume', input]), { found: false, reason: 'fake' }),
      saveHandoff: async (input) => (calls.push(['save', input]), { saved: true }),
      findRepos: async (query) => (calls.push(['repos', query]), { repos: [] }),
      memorySearch: async (input) => (calls.push(['search', input]), { memories: [] }),
      memorySave: async (input) => (calls.push(['mem-save', input]), { saved: true, id: 'mem-1' }),
      memoryForget: async (input) => (calls.push(['forget', input]), { forgotten: true }),
      recordTelemetry: async (row) => (calls.push(['telemetry', row]), undefined),
      dbOp: async (op, args) => (calls.push(['db-op', op, args]), op === 'known' ? { result: { ok: args } } : null),
    },
  };
}

function post(app: ReturnType<typeof createApp>, route: string, body: unknown) {
  return app.request(`http://localhost${route}`, {
    method: 'POST',
    headers: { host: 'localhost', authorization: 'Bearer secret', 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('MCP routes', () => {
  it('answers 503 until the MCP services are injected, and needs the token', async () => {
    const app = createApp(container, 'secret');
    expect((await post(app, '/api/v1/mcp/resume-context', { cwd: '/repo' })).status).toBe(503);
    expect((await post(app, '/api/v1/mcp/save-handoff', { cwd: '/repo', args: {} })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/mcp/repos', { headers: { host: 'localhost', authorization: 'Bearer secret' } })).status).toBe(503);
    const anonymous = await app.request('http://localhost/api/v1/mcp/repos', { headers: { host: 'localhost' } });
    expect(anonymous.status).toBe(401);
  });

  it('passes a validated resume_context request to the service', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { mcp: services });
    const response = await post(app, '/api/v1/mcp/resume-context', {
      cwd: '/repo',
      scope: { workspaceId: 'repo', junk: 1 },
      branch: 'main',
      client: 'kiro-cli',
    });
    expect(await response.json()).toEqual({ found: false, reason: 'fake' });
    expect(calls).toEqual([['resume', { cwd: '/repo', scope: { workspaceId: 'repo' }, branch: 'main', spec: undefined, client: 'kiro-cli' }]]);
  });

  it('keeps only the handoff fields on save_handoff', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { mcp: services });
    const response = await post(app, '/api/v1/mcp/save-handoff', { cwd: '/repo', scope: { off: false }, args: { goal: 'g', next: 'n', extra: 'x' } });
    expect(await response.json()).toEqual({ saved: true });
    expect(calls).toEqual([['save', { cwd: '/repo', scope: {}, args: { goal: 'g', next: 'n' }, client: undefined }]]);
  });

  it('rejects malformed bodies with 400 and never calls the service', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { mcp: services });
    for (const body of ['not json', {}, { cwd: '' }, { cwd: '/r', scope: 'x' }, { cwd: '/r', scope: { off: 'yes' } }, { cwd: '/r', branch: 5 }]) {
      expect((await post(app, '/api/v1/mcp/resume-context', body)).status).toBe(400);
    }
    for (const body of [{ cwd: '/r' }, { cwd: '/r', args: [] }, { cwd: '/r', args: { goal: 5 } }]) {
      expect((await post(app, '/api/v1/mcp/save-handoff', body)).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('forwards the find_repo query', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { mcp: services });
    const response = await app.request('http://localhost/api/v1/mcp/repos?query=web', { headers: { host: 'localhost', authorization: 'Bearer secret' } });
    expect(await response.json()).toEqual({ repos: [] });
    expect(calls).toEqual([['repos', 'web']]);
  });

  it('validates and forwards memory_search, memory_save and memory_forget', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { mcp: services });
    expect(
      await (
        await post(app, '/api/v1/mcp/memory/search', {
          scope: { workspaceId: 'r' },
          args: { query: 'q', limit: 3, includePending: true, junk: 1 },
          client: 'c',
        })
      ).json()
    ).toEqual({ memories: [] });
    expect(await (await post(app, '/api/v1/mcp/memory/save', { scope: {}, args: { text: 't', type: 'fix', entities: ['a'], junk: 1 } })).json()).toEqual({
      saved: true,
      id: 'mem-1',
    });
    expect(await (await post(app, '/api/v1/mcp/memory/forget', { scope: {}, args: { id: 'mem-1' }, created: ['mem-1'] })).json()).toEqual({ forgotten: true });
    expect(calls).toEqual([
      ['search', { scope: { workspaceId: 'r' }, args: { query: 'q', limit: 3, includePending: true }, client: 'c' }],
      ['mem-save', { scope: {}, args: { text: 't', type: 'fix', entities: ['a'] }, client: undefined }],
      ['forget', { scope: {}, args: { id: 'mem-1' }, created: ['mem-1'] }],
    ]);
  });

  it('rejects malformed memory and telemetry bodies with 400', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { mcp: services });
    for (const body of ['x', { args: { query: 5 } }, { args: { limit: 'a' } }, { args: { includePending: 'yes' } }]) {
      expect((await post(app, '/api/v1/mcp/memory/search', body)).status).toBe(400);
    }
    for (const body of ['x', { args: { text: 5 } }, { args: { entities: 'a' } }, { args: [] }]) {
      expect((await post(app, '/api/v1/mcp/memory/save', body)).status).toBe(400);
    }
    for (const body of ['x', { args: { id: 5 } }, { created: 'a' }, { created: [1] }]) {
      expect((await post(app, '/api/v1/mcp/memory/forget', body)).status).toBe(400);
    }
    const row = { tool: 'get_rules', argKeys: ['path'], artifactIds: [], cwd: '/r', durationMs: 4, ts: 1 };
    for (const body of ['x', {}, { ...row, tool: '' }, { ...row, argKeys: 'path' }, { ...row, durationMs: 'a' }, { ...row, ts: null }]) {
      expect((await post(app, '/api/v1/mcp/telemetry', body)).status).toBe(400);
    }
    expect(calls).toEqual([]);
    expect(await (await post(app, '/api/v1/mcp/telemetry', row)).json()).toEqual({ recorded: true });
    expect(calls).toEqual([['telemetry', row]]);
  });

  it('runs a named database operation and refuses bad bodies and unknown names', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { mcp: services });
    expect((await post(createApp(container, 'secret'), '/api/v1/mcp/db-op', { op: 'known' })).status).toBe(503);
    for (const body of ['x', {}, { op: 5 }, { op: 'known', args: [] }, { op: 'known', args: 'a' }, { op: 'unknown' }]) {
      expect((await post(app, '/api/v1/mcp/db-op', body)).status).toBe(400);
    }
    expect(await (await post(app, '/api/v1/mcp/db-op', { op: 'known', args: { id: 'a' } })).json()).toEqual({ result: { ok: { id: 'a' } } });
    expect(await (await post(app, '/api/v1/mcp/db-op', { op: 'known' })).json()).toEqual({ result: { ok: {} } });
    expect(calls.at(-1)).toEqual(['db-op', 'known', {}]);
  });
});
