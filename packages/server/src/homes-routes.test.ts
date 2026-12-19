import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import type { HomeServices } from './homes.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });

const COUNTS = { rules: 1, skills: 0, prompts: 0, agents: 0, teams: 0, workspaces: 1, project: 0, memory: 0 };

function fake(): { services: HomeServices; calls: unknown[] } {
  const calls: unknown[] = [];
  const services: HomeServices = {
    list: async () => (
      calls.push(['list']),
      {
        homes: [
          {
            id: 'acme-web',
            title: 'Acme web',
            dir: '/h/acme-web',
            url: 'git@github.com:acme/home.git',
            ref: 'main',
            sha: '4f1c2e9',
            status: 'ok' as const,
            message: null,
            counts: COUNTS,
            managed: true,
            workspaces: [{ id: 'shop-web', manifest: 'shop-web', matchedBy: 'remote', differences: 2 }],
          },
        ],
      }
    ),
    previewAdd: async (input) => (
      calls.push(['preview-add', input]),
      input.source === '/nope'
        ? { ok: false as const, message: 'Not a folder: /nope' }
        : {
            ok: true as const,
            preview: {
              id: 'acme-web',
              title: null,
              source: 'folder' as const,
              dir: input.source,
              url: null,
              ref: null,
              sha: null,
              counts: COUNTS,
              alwaysApply: ['be-kind'],
              warnings: [],
            },
          }
    ),
    add: async (input) => (calls.push(['add', input]), { ok: true as const, id: 'acme-web', notes: ['memories of acme-web: 2 added'] }),
    previewPull: async (id) => (
      calls.push(['preview-pull', id]),
      id === 'gone'
        ? { ok: false as const, message: 'Unknown home: gone.' }
        : {
            ok: true as const,
            pull: { id, state: 'ready' as const, from: 'aaaaaaa', to: 'bbbbbbb', commits: ['bbbbbbb fix'], stat: [' a.md | 1 +'], reason: null },
          }
    ),
    pull: async (input) => (calls.push(['pull', input]), { ok: true as const, sha: 'bbbbbbb', warnings: [], notes: [] }),
    remove: async (input) => (calls.push(['remove', input]), { ok: true as const, id: input.id, deleted: input.deleteClone }),
    workspace: async (id) => (
      calls.push(['workspace', id]),
      id === 'missing'
        ? { ok: false as const, message: 'Unknown workspace: missing.' }
        : {
            ok: true as const,
            home: {
              workspace: id,
              home: { homeId: 'acme-web', manifestId: id, matchedBy: 'remote', file: 'workspaces/shop-web.yaml', recorded: true },
              team: null,
              group: 'eshop',
              differences: [{ field: 'profile', manifest: 'web-ts', here: 'none' }],
              warnings: [],
            },
          }
    ),
    reset: async (workspace) => (calls.push(['reset', workspace]), { ok: true as const, message: `reset ${workspace}` }),
  };
  return { services, calls };
}

type App = ReturnType<typeof createApp>;
const headers = (extra: Record<string, string> = {}) => ({ host: 'localhost', authorization: 'Bearer secret', 'content-type': 'application/json', ...extra });
const getJson = (app: App, url: string, extra: Record<string, string> = {}) => app.request(`http://localhost${url}`, { headers: headers(extra) });
const postJson = (app: App, url: string, body: unknown, extra: Record<string, string> = {}) =>
  app.request(`http://localhost${url}`, { method: 'POST', headers: headers(extra), body: JSON.stringify(body) });

describe('home routes', () => {
  it('answer 503 without services, 401 without the token and 403 for a foreign Origin, before they touch a service', async () => {
    const bare = createApp(container, 'secret', {});
    expect((await getJson(bare, '/api/v1/homes')).status).toBe(503);
    expect((await getJson(bare, '/api/v1/homes/workspaces/shop-web')).status).toBe(503);
    for (const [url, body] of [
      ['/api/v1/homes/add', { mode: 'preview', source: '/h' }],
      ['/api/v1/homes/pull', { mode: 'preview', id: 'acme-web' }],
      ['/api/v1/homes/remove', { id: 'acme-web' }],
      ['/api/v1/homes/reset', { workspace: 'shop-web' }],
    ] as const)
      expect((await postJson(bare, url, body)).status, url).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { homes: services });
    expect((await getJson(app, '/api/v1/homes', { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await postJson(app, '/api/v1/homes/remove', { id: 'acme-web' }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await postJson(app, '/api/v1/homes/add', { mode: 'commit', source: '/h' }, { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('list the homes and read the home of a workspace', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { homes: services });
    const list = (await (await getJson(app, '/api/v1/homes')).json()) as { homes: { id: string; workspaces: unknown[] }[] };
    expect(list.homes.map((home) => home.id)).toEqual(['acme-web']);
    expect(list.homes[0]?.workspaces).toHaveLength(1);
    expect(await (await getJson(app, '/api/v1/homes/workspaces/shop-web')).json()).toMatchObject({
      status: 'ok',
      home: { workspace: 'shop-web', home: { homeId: 'acme-web' }, group: 'eshop' },
    });
    expect(await (await getJson(app, '/api/v1/homes/workspaces/missing')).json()).toEqual({ status: 'failed', message: 'Unknown workspace: missing.' });
    expect((await getJson(app, '/api/v1/homes/workspaces/bad%20id')).status).toBe(400);
    expect(calls).toEqual([['list'], ['workspace', 'shop-web'], ['workspace', 'missing']]);
  });

  it('preview an add without registering and add only on commit', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { homes: services });
    expect(await (await postJson(app, '/api/v1/homes/add', { mode: 'preview', source: '/h/acme-web' })).json()).toMatchObject({
      status: 'ok',
      preview: { id: 'acme-web', alwaysApply: ['be-kind'] },
    });
    expect(await (await postJson(app, '/api/v1/homes/add', { mode: 'preview', source: '/nope' })).json()).toEqual({
      status: 'failed',
      message: 'Not a folder: /nope',
    });
    expect(
      await (await postJson(app, '/api/v1/homes/add', { mode: 'commit', source: 'git@github.com:acme/home.git', ref: 'main', sha: '4f1c2e9' })).json()
    ).toEqual({
      status: 'ok',
      id: 'acme-web',
      notes: ['memories of acme-web: 2 added'],
    });
    expect(calls).toEqual([
      ['preview-add', { source: '/h/acme-web' }],
      ['preview-add', { source: '/nope' }],
      ['add', { source: 'git@github.com:acme/home.git', ref: 'main', sha: '4f1c2e9' }],
    ]);
  });

  it('refuse a source or ref that is not allowed before any service runs', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { homes: services });
    const bad: unknown[] = [
      null,
      [],
      { source: '/h' },
      { mode: 'apply', source: '/h' },
      { mode: 'commit', source: '' },
      { mode: 'commit', source: ' /h' },
      { mode: 'commit', source: '-oProxyCommand=x' },
      { mode: 'commit', source: '/h\nx' },
      { mode: 'commit', source: 'x'.repeat(4097) },
      { mode: 'commit', source: '/h', ref: '--upload-pack=x' },
      { mode: 'commit', source: '/h', ref: 'a b' },
      { mode: 'commit', source: '/h', ref: 7 },
      { mode: 'commit', source: '/h', sha: 'not-a-sha' },
    ];
    for (const body of bad) expect((await postJson(app, '/api/v1/homes/add', body)).status, JSON.stringify(body)).toBe(400);
    expect((await app.request('http://localhost/api/v1/homes/add', { method: 'POST', headers: headers(), body: '{' })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('preview a pull and apply it only on commit, naming the commit that was reviewed', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { homes: services });
    expect(await (await postJson(app, '/api/v1/homes/pull', { mode: 'preview', id: 'acme-web' })).json()).toMatchObject({
      status: 'ok',
      pull: { state: 'ready', commits: ['bbbbbbb fix'] },
    });
    expect(await (await postJson(app, '/api/v1/homes/pull', { mode: 'preview', id: 'gone' })).json()).toEqual({
      status: 'failed',
      message: 'Unknown home: gone.',
    });
    expect(await (await postJson(app, '/api/v1/homes/pull', { mode: 'commit', id: 'acme-web', to: 'bbbbbbb' })).json()).toEqual({
      status: 'ok',
      sha: 'bbbbbbb',
      warnings: [],
      notes: [],
    });
    for (const body of [
      null,
      { mode: 'commit' },
      { mode: 'commit', id: 'Acme Web' },
      { mode: 'go', id: 'acme-web' },
      { mode: 'commit', id: 'acme-web', to: 'HEAD' },
    ])
      expect((await postJson(app, '/api/v1/homes/pull', body)).status, JSON.stringify(body)).toBe(400);
    expect(calls).toEqual([
      ['preview-pull', 'acme-web'],
      ['preview-pull', 'gone'],
      ['pull', { id: 'acme-web', to: 'bbbbbbb' }],
    ]);
  });

  it('remove a home, deleting the clone only when asked, and reset a workspace', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { homes: services });
    expect(await (await postJson(app, '/api/v1/homes/remove', { id: 'acme-web' })).json()).toEqual({ status: 'ok', id: 'acme-web', deleted: false });
    expect(await (await postJson(app, '/api/v1/homes/remove', { id: 'acme-web', delete: true })).json()).toEqual({
      status: 'ok',
      id: 'acme-web',
      deleted: true,
    });
    expect(await (await postJson(app, '/api/v1/homes/reset', { workspace: 'shop-web' })).json()).toEqual({ status: 'ok', message: 'reset shop-web' });
    for (const [url, body] of [
      ['/api/v1/homes/remove', { id: '../x' }],
      ['/api/v1/homes/remove', { id: 'acme-web', delete: 'yes' }],
      ['/api/v1/homes/remove', null],
      ['/api/v1/homes/reset', { workspace: '' }],
      ['/api/v1/homes/reset', { workspace: '../x' }],
      ['/api/v1/homes/reset', {}],
    ] as const)
      expect((await postJson(app, url, body)).status, `${url} ${JSON.stringify(body)}`).toBe(400);
    expect(calls).toEqual([
      ['remove', { id: 'acme-web', deleteClone: false }],
      ['remove', { id: 'acme-web', deleteClone: true }],
      ['reset', 'shop-web'],
    ]);
  });
});
