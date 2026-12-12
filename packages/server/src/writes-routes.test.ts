import { describe, expect, it } from 'vitest';
import { createApp, type WriteServices } from './app.js';
import { createContainer } from './container.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const LIMITS = { rules: 100, skills: 200, total: 300, bundleSkills: 400 };

function fake(): { services: WriteServices; calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    services: {
      saveBudgetLimits: async (limits) => void calls.push(['save', limits]),
      resetBudgetLimits: async () => void calls.push(['reset']),
      setMemorySwitch: async (workspace, key, on) => void calls.push(['switch', workspace, key, on]),
      setWorkspaceEnabled: async (id, enabled) => (calls.push(['enabled', id, enabled]), id !== 'missing'),
      setMemorySetting: async (workspace, key, value) => void calls.push(['setting', workspace, key, value]),
      memoryItem: async (change) => (
        calls.push(['item', change]),
        change.op === 'merge' && change.keep === 'MISSING1'
          ? { ok: false as const, message: 'No memory MISSING1' }
          : { ok: true as const, result: { op: 'merge' as const } }
      ),
      specFlow: async (change) => void calls.push(['flow', change]),
      archiveSessions: async (op, ids) => (calls.push(['archive', op, ids]), ids.length),
      saveSetting: async (change) => void calls.push(['setting-change', change]),
      deleteSessions: async (ids) => (
        calls.push(['delete', ids]),
        { deleted: ids.filter((id) => id !== 'live1'), refused: ids.includes('live1') ? [{ id: 'live1', reason: 'live' as const }] : [] }
      ),
      mergeWorkspace: async (input) => (
        calls.push(['merge', input]),
        input.from === 'missing'
          ? { ok: false as const, message: 'Unknown workspace: missing' }
          : {
              ok: true as const,
              summary: {
                moved: { memories: 2 },
                folded: 1,
                rewritten: 4,
                backup: null,
                disabledSource: input.disableSource,
                removed: input.removeSource,
                purgeAfter: null,
              },
            }
      ),
      deleteWorkspace: async (id) => (
        calls.push(['delete-workspace', id]),
        id === 'missing'
          ? { ok: false as const, message: 'Unknown workspace: missing' }
          : { ok: true as const, removed: 3, kept: 1, purgeAfter: '2027-01-11T00:00:00.000Z' }
      ),
      saveWorkspaceTools: async (id, tools, purge) => (
        calls.push(['workspace-tools', id, tools, purge]),
        id === 'missing' ? { ok: false as const, message: 'Unknown workspace: missing' } : { ok: true as const, messages: ['Installed cursor'] }
      ),
      addWorkspace: async (input) => (
        calls.push(['add-workspace', input]),
        input.path === '/home/u/nope'
          ? { ok: false, code: 'not-git', message: 'This folder is not in a git repository.' }
          : { ok: true, id: 'repo-1', path: input.path, written: 2 }
      ),
      libraryAction: async (change) => (
        calls.push(['library', change]),
        change.op === 'uninstall' && change.key === 'skill:gone'
          ? { ok: false as const, message: 'skill:gone is not installed' }
          : change.op === 'check-updates'
            ? { ok: true as const, updates: 3 }
            : change.op === 'purge-trash'
              ? { ok: true as const }
              : { ok: true as const, key: change.op === 'uninstall' ? change.key : 'skill:restored' }
      ),
      applyProjectOnly: async (id, next) => (
        calls.push(['project-only', id, next]),
        id === 'missing' ? { ok: false as const, message: 'Unknown workspace: missing' } : { ok: true as const, message: 'Project-only is on' }
      ),
      memoryMaintenance: async (change) => (
        calls.push(['maintenance', change]),
        'id' in change && change.id === 'MISSING1'
          ? { ok: false as const, message: 'No memory MISSING1' }
          : { ok: true as const, result: { op: 'dismiss-promotion' as const } }
      ),
      memoryBulk: async (op, ids) => (
        calls.push(['bulk', op, ids]),
        ids.includes('MISSING1') ? { ok: false as const, message: 'No memory MISSING1' } : { ok: true as const, count: ids.length }
      ),
    },
  };
}

function send(app: ReturnType<typeof createApp>, method: 'PUT' | 'DELETE', body?: unknown, headers: Record<string, string> = {}) {
  return app.request('http://localhost/api/v1/budget/thresholds', {
    method,
    headers: { host: 'localhost', authorization: 'Bearer secret', 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('budget limit mutation routes', () => {
  it('answer 503 until the services are injected and need the token', async () => {
    expect((await send(createApp(container, 'secret'), 'PUT', LIMITS)).status).toBe(503);
    expect((await send(createApp(container, 'secret'), 'DELETE')).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await send(app, 'PUT', LIMITS, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await send(app, 'DELETE', undefined, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('refuse a foreign Origin and a forged Host before writing anything', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await send(app, 'PUT', LIMITS, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await send(app, 'DELETE', undefined, { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('save four whole-number limits and refuse anything else', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      'x',
      [],
      {},
      { ...LIMITS, rules: -1 },
      { ...LIMITS, skills: 1.5 },
      { ...LIMITS, total: 10_000_001 },
      { ...LIMITS, bundleSkills: '4' },
      { rules: 1, skills: 2, total: 3 },
    ];
    for (const body of bad) expect((await send(app, 'PUT', body)).status).toBe(400);
    expect(calls).toEqual([]);
    const ok = await send(app, 'PUT', { ...LIMITS, extra: 'ignored', total: 0 });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok' });
    expect(calls).toEqual([['save', { ...LIMITS, total: 0 }]]);
  });

  it('reset the limits', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const response = await send(app, 'DELETE');
    expect(response.status).toBe(200);
    expect(calls).toEqual([['reset']]);
  });
});

function postJson(app: ReturnType<typeof createApp>, url: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request('http://localhost' + url, {
    method: 'POST',
    headers: { host: 'localhost', authorization: 'Bearer secret', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function putJson(app: ReturnType<typeof createApp>, url: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request('http://localhost' + url, {
    method: 'PUT',
    headers: { host: 'localhost', authorization: 'Bearer secret', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('memory switch and workspace enabled routes', () => {
  it('answer 503 without services, 401 without the token and 403 for foreign Origin or Host', async () => {
    const body = { workspace: '*', key: 'vectors', on: true };
    expect((await putJson(createApp(container, 'secret'), '/api/v1/memory/switch', body)).status).toBe(503);
    expect((await putJson(createApp(container, 'secret'), '/api/v1/workspaces/enabled', { id: 'a', enabled: true })).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await putJson(app, '/api/v1/memory/switch', body, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await putJson(app, '/api/v1/memory/switch', body, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await putJson(app, '/api/v1/workspaces/enabled', { id: 'a', enabled: true }, { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('set a memory switch and refuse unknown keys, ids and values', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      null,
      [],
      { workspace: '*', key: 'llm_provider', on: true },
      { workspace: '*', key: 'inject', on: 'yes' },
      { workspace: '../x', key: 'inject', on: true },
      { key: 'inject', on: true },
    ];
    for (const body of bad) expect((await putJson(app, '/api/v1/memory/switch', body)).status).toBe(400);
    expect(calls).toEqual([]);
    expect((await putJson(app, '/api/v1/memory/switch', { workspace: 'repo-1', key: 'inject', on: false })).status).toBe(200);
    expect((await putJson(app, '/api/v1/memory/switch', { workspace: '*', key: 'confirmed_only', on: true })).status).toBe(200);
    expect(calls).toEqual([
      ['switch', 'repo-1', 'inject', false],
      ['switch', '*', 'confirmed_only', true],
    ]);
  });

  it('turn a workspace off or on, 404 for an unknown one and 400 for a bad body', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await putJson(app, '/api/v1/workspaces/enabled', { id: 'repo-1', enabled: false })).status).toBe(200);
    expect((await putJson(app, '/api/v1/workspaces/enabled', { id: 'missing', enabled: true })).status).toBe(404);
    expect((await putJson(app, '/api/v1/workspaces/enabled', { id: 'repo-1', enabled: 'no' })).status).toBe(400);
    expect((await putJson(app, '/api/v1/workspaces/enabled', null)).status).toBe(400);
    expect(calls).toEqual([
      ['enabled', 'repo-1', false],
      ['enabled', 'missing', true],
    ]);
  });
});

describe('memory setting and bulk routes', () => {
  it('answer 503 without services and 403 for a foreign Origin', async () => {
    expect((await putJson(createApp(container, 'secret'), '/api/v1/memory/setting', { workspace: '*', key: 'auto_review', value: 'tag' })).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const body = { workspace: '*', key: 'auto_review', value: 'tag' };
    expect((await putJson(app, '/api/v1/memory/setting', body, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await postJson(app, '/api/v1/memory/bulk', { op: 'approve', ids: ['ABCDEF1'] }, { host: 'evil.example' })).status).toBe(403);
    expect((await postJson(createApp(container, 'secret'), '/api/v1/memory/bulk', { op: 'approve', ids: ['ABCDEF1'] })).status).toBe(503);
    expect(calls).toEqual([]);
  });

  it('set or clear a setting and refuse unknown keys and out-of-range values', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      null,
      { workspace: '*', key: 'vectors', value: 'on' },
      { workspace: '*', key: 'auto_review', value: 'always' },
      { workspace: '*', key: 'llm_provider', value: 'auto' },
      { workspace: '*', key: 'daily_llm_limit', value: 501 },
      { workspace: '*', key: 'daily_llm_limit', value: 1.5 },
      { workspace: '*', key: 'review_daily_limit', value: '5' },
      { workspace: '../x', key: 'review_daily_limit', value: 5 },
    ];
    for (const body of bad) expect((await putJson(app, '/api/v1/memory/setting', body)).status).toBe(400);
    expect(calls).toEqual([]);
    for (const body of [
      { workspace: 'repo-1', key: 'llm_provider', value: 'kiro' },
      { workspace: '*', key: 'auto_review', value: null },
      { workspace: '*', key: 'daily_llm_limit', value: 0 },
    ])
      expect((await putJson(app, '/api/v1/memory/setting', body)).status).toBe(200);
    expect(calls).toEqual([
      ['setting', 'repo-1', 'llm_provider', 'kiro'],
      ['setting', '*', 'auto_review', null],
      ['setting', '*', 'daily_llm_limit', 0],
    ]);
  });

  it('run a bulk action, answer 200 with status failed and the message on a failure and 400 for a bad body', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    for (const body of [
      null,
      { op: 'wipe', ids: ['ABCDEF1'] },
      { op: 'approve', ids: [] },
      { op: 'approve', ids: ['../x'] },
      { op: 'approve', ids: Array(201).fill('ABCDEF1') },
    ]) {
      expect((await postJson(app, '/api/v1/memory/bulk', body)).status).toBe(400);
    }
    expect(calls).toEqual([]);
    const ok = await postJson(app, '/api/v1/memory/bulk', { op: 'archive', ids: ['ABCDEF1', 'ABCDEF2'] });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok', count: 2 });
    const failed = await postJson(app, '/api/v1/memory/bulk', { op: 'delete', ids: ['MISSING1'] });
    expect(failed.status).toBe(200);
    expect(await failed.json()).toEqual({ status: 'failed', message: 'No memory MISSING1' });
  });
});

describe('memory item route', () => {
  const GOOD: unknown[] = [
    { op: 'add', text: 'Use pnpm', type: 'fact', scope: 'global', workspace: null },
    { op: 'add', text: 'Use pnpm', type: 'fact', scope: 'repo', workspace: 'repo-1', pending: true },
    { op: 'edit', id: 'ABCDEF1', text: 'New text', reason: 'typo' },
    { op: 'merge', keep: 'ABCDEF1', fold: 'ABCDEF2' },
    { op: 'restore-version', id: 'ABCDEF1', version: 2 },
    { op: 'resolve-conflict', conflictId: 3, resolution: 'keep-both' },
    { op: 'profile', workspace: 'repo-1', text: null },
  ];

  it('answer 503 without services, 401 without the token and 403 for a foreign Origin or Host', async () => {
    const url = '/api/v1/memory/item';
    expect((await postJson(createApp(container, 'secret'), url, GOOD[3])).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await postJson(app, url, GOOD[3], { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await postJson(app, url, GOOD[3], { origin: 'http://evil.example' })).status).toBe(403);
    expect((await postJson(app, url, GOOD[3], { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuse unknown actions, bad ids and out-of-range fields before writing', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      null,
      [],
      { op: 'wipe' },
      { op: 'add', text: '', type: 'fact', scope: 'global' },
      { op: 'add', text: 'x'.repeat(2001), type: 'fact', scope: 'global' },
      { op: 'add', text: 'x', type: 'joke', scope: 'global' },
      { op: 'add', text: 'x', type: 'fact', scope: 'team' },
      { op: 'add', text: 'x', type: 'fact', scope: 'repo', workspace: '../x' },
      { op: 'add', text: 'x', type: 'fact', scope: 'global', pending: 'yes' },
      { op: 'edit', id: '../x', text: 'x' },
      { op: 'edit', id: 'ABCDEF1', type: 'joke' },
      { op: 'edit', id: 'ABCDEF1', reason: 'x'.repeat(201) },
      { op: 'merge', keep: 'ABCDEF1' },
      { op: 'restore-version', id: 'ABCDEF1', version: 0 },
      { op: 'restore-version', id: 'ABCDEF1', version: 1.5 },
      { op: 'resolve-conflict', conflictId: -1, resolution: 'replace' },
      { op: 'resolve-conflict', conflictId: 1, resolution: 'drop' },
      { op: 'profile', workspace: '../x', text: 'x' },
      { op: 'profile', workspace: 'repo-1', text: 5 },
    ];
    for (const body of bad) expect((await postJson(app, '/api/v1/memory/item', body)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('hand each valid write to the services and report a refusal as status failed', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    for (const body of GOOD) {
      const response = await postJson(app, '/api/v1/memory/item', body);
      expect(response.status).toBe(200);
      expect((await response.json()).status).toBe('ok');
    }
    expect(calls.map((call) => (call as [string, { op: string }])[1].op)).toEqual(GOOD.map((body) => (body as { op: string }).op));
    expect(calls[0]).toEqual(['item', { op: 'add', text: 'Use pnpm', type: 'fact', scope: 'global', workspace: null, pending: false }]);
    const failed = await postJson(app, '/api/v1/memory/item', { op: 'merge', keep: 'MISSING1', fold: 'ABCDEF2' });
    expect(failed.status).toBe(200);
    expect(await failed.json()).toEqual({ status: 'failed', message: 'No memory MISSING1' });
  });
});

describe('memory maintenance route', () => {
  const url = '/api/v1/memory/maintenance';

  it('answer 503 without services, 401 without the token and 403 for a foreign Origin or Host', async () => {
    const body = { op: 'purge' };
    expect((await postJson(createApp(container, 'secret'), url, body)).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await postJson(app, url, body, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await postJson(app, url, body, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await postJson(app, url, body, { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuse unknown actions and bad ids before writing', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [null, [], { op: 'wipe' }, { op: 'dismiss-promotion' }, { op: 'apply-review', id: '../x' }, { op: 'dismiss-promotion', id: 'abc' }];
    for (const body of bad) expect((await postJson(app, url, body)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('hand each valid write to the services and report a refusal as status failed', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const good = [{ op: 'purge' }, { op: 'scan-graph' }, { op: 'dismiss-promotion', id: 'ABCDEF1' }, { op: 'apply-review', id: 'ABCDEF1' }];
    for (const body of good) {
      const response = await postJson(app, url, body);
      expect(response.status).toBe(200);
      expect((await response.json()).status).toBe('ok');
    }
    expect(calls).toEqual(good.map((body) => ['maintenance', body]));
    const failed = await postJson(app, url, { op: 'apply-review', id: 'MISSING1' });
    expect(await failed.json()).toEqual({ status: 'failed', message: 'No memory MISSING1' });
  });
});

describe('spec flow and session archive routes', () => {
  const flow = '/api/v1/spec-flow';
  const archive = '/api/v1/sessions/archive';
  const node = { workspaceId: 'shop', featureId: '001-cart', nodeKey: 'plan' };

  it('answer 503 without services, 401 without the token and 403 for a foreign Origin or Host', async () => {
    expect((await postJson(createApp(container, 'secret'), flow, { op: 'switch', ...node, value: 'on' })).status).toBe(503);
    expect((await postJson(createApp(container, 'secret'), archive, { op: 'archive', ids: ['abc'] })).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    for (const [url, body] of [
      [flow, { op: 'switch', ...node, value: 'on' }],
      [archive, { op: 'archive', ids: ['abc'] }],
    ] as const) {
      expect((await postJson(app, url, body, { authorization: 'Bearer wrong' })).status).toBe(401);
      expect((await postJson(app, url, body, { origin: 'http://evil.example' })).status).toBe(403);
      expect((await postJson(app, url, body, { host: 'evil.example' })).status).toBe(403);
    }
    expect(calls).toEqual([]);
  });

  it('refuse unknown actions, bad ids and bad values before writing', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const badFlow: unknown[] = [
      null,
      [],
      { op: 'wipe', ...node },
      { op: 'switch', ...node, value: 'maybe' },
      { op: 'switch', ...node, nodeKey: '', value: 'on' },
      { op: 'switch', ...node, featureId: '../x', value: 'on' },
      { op: 'switch', ...node, workspaceId: 'a b', value: 'on' },
      { op: 'assign', ...node, agent: 'Bad Agent' },
      { op: 'assign', ...node, agent: 7 },
    ];
    for (const body of badFlow) expect((await postJson(app, flow, body)).status).toBe(400);
    const badArchive: unknown[] = [
      null,
      { op: 'delete', ids: ['abc'] },
      { op: 'archive', ids: [] },
      { op: 'archive', ids: ['a/b'] },
      { op: 'archive', ids: Array.from({ length: 201 }, (_, i) => 's' + i) },
    ];
    for (const body of badArchive) expect((await postJson(app, archive, body)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('hand valid writes to the services', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const goodFlow = [
      { op: 'switch', ...node, value: 'off' },
      { op: 'switch', ...node, value: null },
      { op: 'assign', ...node, nodeKey: '', agent: 'codex' },
      { op: 'assign', ...node, agent: null },
    ];
    for (const body of goodFlow) {
      const response = await postJson(app, flow, body);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok' });
    }
    const archived = await postJson(app, archive, { op: 'archive', ids: ['s1', 's2'] });
    expect(await archived.json()).toEqual({ status: 'ok', count: 2 });
    expect(calls).toEqual([...goodFlow.map((body) => ['flow', body]), ['archive', 'archive', ['s1', 's2']]]);
  });
});

describe('settings route', () => {
  const url = '/api/v1/settings';

  it('answers 503 without services, 401 without the token and 403 for a foreign Origin or Host', async () => {
    const body = { op: 'flow-default', step: 'plan', value: 'off' };
    expect((await postJson(createApp(container, 'secret'), url, body)).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await postJson(app, url, body, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await postJson(app, url, body, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await postJson(app, url, body, { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuses unknown actions, steps, keys and values before writing', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      null,
      [],
      { op: 'wipe' },
      { op: 'flow-default', step: 'deploy', value: 'on' },
      { op: 'flow-default', step: 'plan', value: 'inherit' },
      { op: 'handoff-summarizer', value: 'kiro' },
      { op: 'handoff-switch', workspaceId: 'a b', key: 'enabled', value: 'on' },
      { op: 'handoff-switch', workspaceId: 'shop', key: 'other', value: 'on' },
      { op: 'handoff-switch', workspaceId: 'shop', key: 'enabled', value: 'inherit' },
    ];
    for (const body of bad) expect((await postJson(app, url, body)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('hands valid settings to the services', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const good = [
      { op: 'handoff-switch', workspaceId: 'shop', key: 'enabled', value: 'off' },
      { op: 'handoff-switch', workspaceId: '*', key: 'inject', value: 'inherit' },
      { op: 'handoff-summarizer', value: 'inherit' },
      { op: 'handoff-summarizer', value: 'cursor' },
      { op: 'flow-default', step: 'tasks', value: 'on' },
    ];
    for (const body of good) {
      const response = await postJson(app, url, body);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok' });
    }
    expect(calls).toEqual(good.map((body) => ['setting-change', body]));
  });
});

describe('session delete route', () => {
  const url = '/api/v1/sessions/delete';

  it('answers 503 without services, 401 without the token and 403 for a foreign Origin or Host', async () => {
    const body = { ids: ['s1'] };
    expect((await postJson(createApp(container, 'secret'), url, body)).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await postJson(app, url, body, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await postJson(app, url, body, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await postJson(app, url, body, { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuses malformed bodies before deleting', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [null, {}, { ids: [] }, { ids: 's1' }, { ids: [1] }, { ids: ['a b'] }, { ids: Array.from({ length: 201 }, (_, i) => 's' + i) }];
    for (const body of bad) expect((await postJson(app, url, body)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('hands unique ids to the services and reports what was kept', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const response = await postJson(app, url, { ids: ['s1', 'live1', 's1'] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', deleted: ['s1'], refused: [{ id: 'live1', reason: 'live' }] });
    expect(calls).toEqual([['delete', ['s1', 'live1']]]);
  });
});

describe('workspace delete and tools routes', () => {
  const del = '/api/v1/workspaces/delete';
  const tools = '/api/v1/workspaces/tools';

  it('answer 503 without services, 401 without the token and 403 for a foreign Origin or Host', async () => {
    expect((await postJson(createApp(container, 'secret'), del, { id: 'a' })).status).toBe(503);
    expect((await postJson(createApp(container, 'secret'), tools, { id: 'a', tools: [], purge: [] })).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    for (const [url, body] of [
      [del, { id: 'a' }],
      [tools, { id: 'a', tools: ['cursor'], purge: [] }],
    ] as const) {
      expect((await postJson(app, url, body, { authorization: 'Bearer wrong' })).status).toBe(401);
      expect((await postJson(app, url, body, { origin: 'http://evil.example' })).status).toBe(403);
      expect((await postJson(app, url, body, { host: 'evil.example' })).status).toBe(403);
    }
    expect(calls).toEqual([]);
  });

  it('refuse malformed bodies before touching any repo', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    for (const body of [null, {}, { id: 1 }, { id: '../x' }, { id: '' }]) expect((await postJson(app, del, body)).status).toBe(400);
    const bad: unknown[] = [
      null,
      { id: 'a' },
      { id: 'a', tools: 'cursor', purge: [] },
      { id: 'a', tools: ['Cursor'], purge: [] },
      { id: 'a', tools: [], purge: ['a b'] },
      { id: 'a', tools: Array.from({ length: 51 }, () => 'x'), purge: [] },
      { id: '../x', tools: [], purge: [] },
    ];
    for (const body of bad) expect((await postJson(app, tools, body)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('delete a workspace and report the counts or the failure', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const ok = await postJson(app, del, { id: 'repo-1' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok', removed: 3, kept: 1, purgeAfter: '2027-01-11T00:00:00.000Z' });
    const missing = await postJson(app, del, { id: 'missing' });
    expect(missing.status).toBe(200);
    expect(await missing.json()).toEqual({ status: 'failed', message: 'Unknown workspace: missing' });
    expect(calls).toEqual([
      ['delete-workspace', 'repo-1'],
      ['delete-workspace', 'missing'],
    ]);
  });

  it('save tools and purge lists and report the messages or the failure', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const ok = await postJson(app, tools, { id: 'repo-1', tools: ['cursor', 'kiro'], purge: ['codex'] });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok', messages: ['Installed cursor'] });
    const missing = await postJson(app, tools, { id: 'missing', tools: [], purge: [] });
    expect(await missing.json()).toEqual({ status: 'failed', message: 'Unknown workspace: missing' });
    expect(calls).toEqual([
      ['workspace-tools', 'repo-1', ['cursor', 'kiro'], ['codex']],
      ['workspace-tools', 'missing', [], []],
    ]);
  });
});

describe('project-only route', () => {
  const url = '/api/v1/workspaces/project-only';

  it('answers 503 without services, 401 without the token and 403 for a foreign Origin or Host', async () => {
    expect((await postJson(createApp(container, 'secret'), url, { id: 'a', on: true, keep: [] })).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const body = { id: 'a', on: true, keep: [] };
    expect((await postJson(app, url, body, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await postJson(app, url, body, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await postJson(app, url, body, { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuses malformed bodies before touching any repo', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      null,
      { id: 'a' },
      { id: '../x', on: true, keep: [] },
      { id: 'a', on: 'yes', keep: [] },
      { id: 'a', on: true, keep: 'rule' },
      { id: 'a', on: true, keep: [{ kind: 'tool', id: 'x' }] },
      { id: 'a', on: true, keep: [{ kind: 'rule', id: 'a b' }] },
      { id: 'a', on: true, keep: [null] },
      { id: 'a', on: true, keep: Array.from({ length: 501 }, () => ({ kind: 'rule', id: 'x' })) },
    ];
    for (const body of bad) expect((await postJson(app, url, body)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('applies the mode and reports the message or the failure', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const keep = [{ kind: 'skill', id: 'review:v1' }];
    const ok = await postJson(app, url, { id: 'repo-1', on: true, keep });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok', message: 'Project-only is on' });
    const missing = await postJson(app, url, { id: 'missing', on: false, keep: [] });
    expect(await missing.json()).toEqual({ status: 'failed', message: 'Unknown workspace: missing' });
    expect(calls).toEqual([
      ['project-only', 'repo-1', { on: true, keep }],
      ['project-only', 'missing', { on: false, keep: [] }],
    ]);
  });
});

describe('workspace add route', () => {
  const url = '/api/v1/workspaces/add';

  it('refuses malformed bodies before touching any repo', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      null,
      { delivery: 'local', profile: null },
      { path: '', delivery: 'local', profile: null },
      { path: '/x', delivery: 'push', profile: null },
      { path: '/x', delivery: 'local' },
      { path: '/x', delivery: 'local', profile: '' },
      { path: '/x', delivery: 'local', profile: null, tools: 'cursor' },
      { path: '/x', delivery: 'local', profile: null, tools: ['Bad Tool'] },
      { path: '/x', delivery: 'local', profile: null, tools: Array.from({ length: 51 }, () => 'a') },
      { path: 'x'.repeat(4097), delivery: 'local', profile: null },
    ];
    for (const body of bad) expect((await postJson(app, url, body)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('passes the outcome through, success or typed failure', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const ok = await postJson(app, url, { path: '/home/u/repo', delivery: 'commit', profile: 'work', tools: ['cursor'] });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok', result: { ok: true, id: 'repo-1', path: '/home/u/repo', written: 2 } });
    const failed = await postJson(app, url, { path: '/home/u/nope', delivery: 'local', profile: null });
    expect(await failed.json()).toEqual({ status: 'ok', result: { ok: false, code: 'not-git', message: 'This folder is not in a git repository.' } });
    expect(calls).toEqual([
      ['add-workspace', { path: '/home/u/repo', delivery: 'commit', profile: 'work', tools: ['cursor'] }],
      ['add-workspace', { path: '/home/u/nope', delivery: 'local', profile: null }],
    ]);
  });

  it('answers 503 when no write services are wired', async () => {
    const app = createApp(container, 'secret', {});
    expect((await postJson(app, url, { path: '/x', delivery: 'local', profile: null })).status).toBe(503);
  });
});

describe('library route', () => {
  const url = '/api/v1/library';

  it('refuses malformed bodies before touching the library', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      null,
      [],
      { op: 'install' },
      { op: 'check-updates' },
      { op: 'check-updates', force: 'yes' },
      { op: 'uninstall', key: '../etc' },
      { op: 'uninstall', key: 'tool:abc' },
      { op: 'uninstall' },
      { op: 'restore', id: 'UPPER' },
      { op: 'restore', id: 'x'.repeat(201) },
    ];
    for (const body of bad) expect((await postJson(app, url, body)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('runs each op and reports success or failure', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect(await (await postJson(app, url, { op: 'check-updates', force: true })).json()).toEqual({ status: 'ok', updates: 3, key: null });
    expect(await (await postJson(app, url, { op: 'uninstall', key: 'skill:demo' })).json()).toEqual({ status: 'ok', updates: null, key: 'skill:demo' });
    expect(await (await postJson(app, url, { op: 'restore', id: '2026-12-12-abc' })).json()).toEqual({ status: 'ok', updates: null, key: 'skill:restored' });
    expect(await (await postJson(app, url, { op: 'purge-trash' })).json()).toEqual({ status: 'ok', updates: null, key: null });
    expect(await (await postJson(app, url, { op: 'uninstall', key: 'skill:gone' })).json()).toEqual({
      status: 'failed',
      message: 'skill:gone is not installed',
    });
    expect(calls).toHaveLength(5);
  });

  it('refuses a forged Host and answers 503 without write services', async () => {
    const { services, calls } = fake();
    const guarded = await createApp(container, 'secret', { writes: services }).request('http://localhost' + url, {
      method: 'POST',
      headers: { host: 'evil.example', authorization: 'Bearer secret', 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'purge-trash' }),
    });
    expect(guarded.status).toBe(403);
    expect(calls).toEqual([]);
    expect((await postJson(createApp(container, 'secret', {}), url, { op: 'purge-trash' })).status).toBe(503);
  });
});

describe('workspace merge route', () => {
  const url = '/api/v1/workspaces/merge';
  const body = { from: 'old-1', to: 'new-1', categories: ['memories', 'sessions'], useSource: ['profile'], disableSource: true, removeSource: false };

  it('refuses malformed bodies before touching any data', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      null,
      [],
      { ...body, from: 'a b' },
      { ...body, to: undefined },
      { ...body, categories: ['everything'] },
      { ...body, categories: 'memories' },
      { ...body, categories: Array.from({ length: 9 }, () => 'memories') },
      { ...body, useSource: ['nope'] },
      { ...body, disableSource: 'yes' },
      { ...body, removeSource: undefined },
    ];
    for (const next of bad) expect((await postJson(app, url, next)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('merges and reports the summary or the failure', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const ok = await postJson(app, url, body);
    expect(await ok.json()).toEqual({
      status: 'ok',
      summary: { moved: { memories: 2 }, folded: 1, rewritten: 4, backup: null, disabledSource: true, removed: false, purgeAfter: null },
    });
    expect(await (await postJson(app, url, { ...body, from: 'missing' })).json()).toEqual({ status: 'failed', message: 'Unknown workspace: missing' });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(['merge', body]);
  });

  it('refuses a forged Host and answers 503 without write services', async () => {
    const { services, calls } = fake();
    const guarded = await createApp(container, 'secret', { writes: services }).request('http://localhost' + url, {
      method: 'POST',
      headers: { host: 'evil.example', authorization: 'Bearer secret', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(guarded.status).toBe(403);
    expect(calls).toEqual([]);
    expect((await postJson(createApp(container, 'secret', {}), url, body)).status).toBe(503);
  });
});
