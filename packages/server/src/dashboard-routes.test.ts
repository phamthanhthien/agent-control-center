import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import type { DashboardServices, OverviewReport } from './dashboard.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const auth = { host: 'localhost', authorization: 'Bearer secret' };

const overview: OverviewReport = {
  nowMs: 1,
  rulesVersion: '1.0.0',
  machineId: 'm1',
  repos: [{ id: 'repo-a', status: 'synced', drift: 0, rulesOn: 3, lastSyncAt: null, budget: null }],
  drift: { files: 0, repos: [] },
  silentHooks: [],
  week: { sessions: 2, withRules: 1, locked: 0 },
  rules: { total: 4, shared: 2 },
  feed: [],
};

const noLibrary = {
  ruleDetail: async () => null,
  skillDetail: async () => null,
  applySwitches: async () => ({ ok: true as const, applied: 0, syncs: [] }),
  privacy: async () => null,
  setContent: async () => ({ ok: true as const }),
  setTelemetry: async () => ({ ok: true as const }),
  system: async () => ({
    dbPath: '~/.acc/acc.db',
    dbInfo: null,
    registryPath: null,
    registryContents: [],
    counts: null,
    machine: null,
    version: '0.0.0',
    rulesVersion: null,
    spec: null,
  }),
};

describe('dashboard view routes', () => {
  it('answer 503 until the services are injected, and need the token', async () => {
    const app = createApp(container, 'secret');
    expect((await app.request('http://localhost/api/v1/overview', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/hooks/health', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/overview', { headers: { host: 'localhost' } })).status).toBe(401);
  });

  it('serve the injected overview and hook health', async () => {
    const dashboard: DashboardServices = {
      ...noLibrary,
      overview: async () => overview,
      hookHealth: async () => ({
        rows: [{ tool: 'kiro', repo: 'repo-a', surface: 'cli', scope: 'workspace', lastSeenAt: null, p95Ms: null, status: 'bad', todo: 't1', problem: null }],
      }),
    };
    const app = createApp(container, 'secret', { dashboard });
    const res = await app.request('http://localhost/api/v1/overview', { headers: auth });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(overview);
    const health = await app.request('http://localhost/api/v1/hooks/health', { headers: auth });
    expect(((await health.json()) as { rows: unknown[] }).rows).toHaveLength(1);
  });

  it('answer 503 when a reader has nothing', async () => {
    const app = createApp(container, 'secret', { dashboard: { ...noLibrary, overview: async () => null, hookHealth: async () => null } });
    expect((await app.request('http://localhost/api/v1/overview', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/hooks/health', { headers: auth })).status).toBe(503);
  });
});

describe('library detail and switch routes', () => {
  const rule = {
    id: 'security',
    title: 'Security',
    description: null,
    activation: 'always' as const,
    globs: [],
    tags: [],
    scope: 'workspace',
    critical: false,
    locked: false,
    priority: 50,
    owner: null,
    since: null,
    path: 'registry/rules/security.md',
    editorUrl: 'vscode://file/x',
    frontmatter: 'id: security',
    body: 'Do not leak secrets.',
    applied: ['kiro'],
  };
  const json = (body: unknown) => ({ method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('serve a rule and a skill, 404 for an unknown one, 400 for a bad id', async () => {
    const dashboard: DashboardServices = {
      ...noLibrary,
      overview: async () => null,
      hookHealth: async () => null,
      ruleDetail: async (id) => (id === 'security' ? rule : null),
    };
    const app = createApp(container, 'secret', { dashboard });
    const ok = await app.request('http://localhost/api/v1/library/rules/security', { headers: auth });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { body: string }).body).toBe('Do not leak secrets.');
    expect((await app.request('http://localhost/api/v1/library/rules/missing', { headers: auth })).status).toBe(404);
    expect((await app.request('http://localhost/api/v1/library/skills/missing', { headers: auth })).status).toBe(404);
    expect((await app.request('http://localhost/api/v1/library/rules/%2e%2e%2fx', { headers: auth })).status).toBe(400);
  });

  it('answer 503 for the library routes until the services are injected', async () => {
    const app = createApp(container, 'secret');
    expect((await app.request('http://localhost/api/v1/library/rules/security', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/library/switches', json([{ kind: 'rule', id: 'a', workspaceId: null, state: 'on' }]))).status).toBe(503);
  });

  it('validate the switch batch before it reaches the service', async () => {
    const seen: unknown[] = [];
    const dashboard: DashboardServices = {
      ...noLibrary,
      overview: async () => null,
      hookHealth: async () => null,
      applySwitches: async (changes) => {
        seen.push(changes);
        return changes[0]?.id === 'locked-rule' ? { ok: false, errors: ['locked'] } : { ok: true, applied: changes.length, syncs: [] };
      },
    };
    const app = createApp(container, 'secret', { dashboard });
    const url = 'http://localhost/api/v1/library/switches';
    for (const bad of [
      [],
      'x',
      [{ kind: 'nope', id: 'a', workspaceId: null, state: 'on' }],
      [{ kind: 'rule', id: '../a', workspaceId: null, state: 'on' }],
      [{ kind: 'rule', id: 'a', workspaceId: 5, state: 'on' }],
      [{ kind: 'rule', id: 'a', workspaceId: null, state: 'maybe' }],
    ]) {
      expect((await app.request(url, json(bad))).status).toBe(400);
    }
    expect(seen).toHaveLength(0);
    const good = await app.request(url, json([{ kind: 'rule', id: 'a', workspaceId: 'repo-a', state: 'off' }]));
    expect(good.status).toBe(200);
    expect(await good.json()).toMatchObject({ ok: true, applied: 1 });
    const rejected = await app.request(url, json([{ kind: 'rule', id: 'locked-rule', workspaceId: null, state: 'off' }]));
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toEqual({ status: 'rejected', errors: ['locked'] });
  });
});

describe('privacy routes', () => {
  const json = (body: unknown) => ({
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = {
    telemetry: true,
    content: [{ workspace: 'repo-a', on: false, sessions: 1, records: 2, bytes: 3, oldest: null }],
    contentDir: '~/.acc/content',
  };

  it('answer 503 until the services are injected', async () => {
    const app = createApp(container, 'secret');
    expect((await app.request('http://localhost/api/v1/settings/privacy', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/settings/privacy/telemetry', json({ on: true }))).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/settings/privacy/content', json({ workspaceId: 'a', on: true }))).status).toBe(503);
  });

  it('read the state and change the switches after validating the body', async () => {
    const calls: unknown[] = [];
    const dashboard: DashboardServices = {
      ...noLibrary,
      overview: async () => null,
      hookHealth: async () => null,
      privacy: async () => data,
      setContent: async (workspaceId, on) => {
        calls.push(['content', workspaceId, on]);
        return workspaceId === 'missing' ? { ok: false, error: 'Unknown workspace: missing' } : { ok: true };
      },
      setTelemetry: async (on) => {
        calls.push(['telemetry', on]);
        return { ok: true };
      },
    };
    const app = createApp(container, 'secret', { dashboard });
    const read = await app.request('http://localhost/api/v1/settings/privacy', { headers: auth });
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual(data);
    for (const bad of [null, {}, { workspaceId: '../x', on: true }, { workspaceId: 'a', on: 'yes' }, { on: true }]) {
      expect((await app.request('http://localhost/api/v1/settings/privacy/content', json(bad))).status).toBe(400);
    }
    for (const bad of [null, {}, { on: 1 }]) {
      expect((await app.request('http://localhost/api/v1/settings/privacy/telemetry', json(bad))).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
    expect((await app.request('http://localhost/api/v1/settings/privacy/content', json({ workspaceId: 'repo-a', on: true }))).status).toBe(200);
    expect((await app.request('http://localhost/api/v1/settings/privacy/telemetry', json({ on: false }))).status).toBe(200);
    const rejected = await app.request('http://localhost/api/v1/settings/privacy/content', json({ workspaceId: 'missing', on: true }));
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toEqual({ status: 'rejected', error: 'Unknown workspace: missing' });
    expect(calls).toEqual([
      ['content', 'repo-a', true],
      ['telemetry', false],
      ['content', 'missing', true],
    ]);
  });
});

describe('system route', () => {
  it('answers 503 until the services are injected and serves the injected facts', async () => {
    expect((await createApp(container, 'secret').request('http://localhost/api/v1/settings/system', { headers: auth })).status).toBe(503);
    const facts = {
      dbPath: '~/.acc/acc.db',
      dbInfo: 'SQLite · 12 KB · WAL on',
      registryPath: '~/acc/registry',
      registryContents: ['rules/', 'mcp/servers.yaml'],
      counts: '3 rules · 1 skills · 2 prompts',
      machine: { hostname: 'box', os: 'macOS · darwin · arm64', machineId: 'm1', node: '22.16.0', detectedOn: '2026-01-01 10:00' },
      version: '0.2.0',
      rulesVersion: '1.0.0',
      spec: 'docs/spec-phase0.md v0.3',
    };
    const app = createApp(container, 'secret', {
      dashboard: { ...noLibrary, overview: async () => null, hookHealth: async () => null, system: async () => facts },
    });
    const res = await app.request('http://localhost/api/v1/settings/system', { headers: auth });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(facts);
    expect((await app.request('http://localhost/api/v1/settings/system', { headers: { host: 'localhost' } })).status).toBe(401);
  });
});
