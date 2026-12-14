import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import type { InstalledRow, PackageServices, TrashRow, VersionsData } from './packages.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const auth = { host: 'localhost', authorization: 'Bearer secret' };
const post = (path: string, body: unknown) =>
  ({ method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) }) satisfies RequestInit;

const row: InstalledRow = {
  key: 'skill:demo',
  kind: 'skill',
  id: 'demo',
  title: 'Demo',
  description: 'A demo skill',
  scope: { type: 'global' },
  loadMode: 'always',
  source: { type: 'github', label: 'acme/skills', commit: 'abcdef123456' },
  installedAt: '2026-01-01T00:00:00.000Z',
  modified: false,
  missing: false,
};
const trashRow: TrashRow = {
  id: 'skill-demo-1',
  key: 'skill:demo',
  kind: 'skill',
  itemId: 'demo',
  title: 'Demo',
  deletedAt: '2026-01-02T00:00:00.000Z',
  purgeAfter: '2026-02-01T00:00:00.000Z',
  reason: 'removed',
  source: { type: 'github', label: 'acme/skills' },
};
const versions: VersionsData = {
  latest: '1.2.0',
  releasedAt: 1,
  workspaces: [{ id: 'repo-a', version: '1.2.0' }],
  machines: ['m1'],
  matrix: [{ id: 'repo-a', cells: [{ version: '1.2.0', state: 'synced', drift: 0 }] }],
  counts: { rules: 1, skills: 2, prompts: 3 },
  distribution: [{ version: '1.2.0', workspaces: 1, machines: 1 }],
  releases: [],
};

function services(calls: string[] = []): PackageServices {
  return {
    installed: async () => [row],
    checkUpdates: async (force) => (calls.push(`check:${force}`), { ok: true, updates: 2 }),
    planUpdate: async (key) => ({
      ok: true,
      update: { token: '0123456789abcdef', key, from: 'a', to: 'b', modified: false, files: [] },
    }),
    applyUpdate: async (token) => (calls.push(`apply:${token}`), { ok: true, key: 'skill:demo' }),
    uninstall: async (key) => (calls.push(`remove:${key}`), key === 'skill:gone' ? { ok: false, error: 'not installed' } : { ok: true, key }),
    trash: async () => [trashRow],
    restore: async (id) => (calls.push(`restore:${id}`), { ok: true, key: 'skill:demo' }),
    purgeTrash: async () => (calls.push('purge'), { ok: true }),
    versions: async () => versions,
  };
}

describe('library packages routes', () => {
  it('answer 503 until the services are injected, and need the token', async () => {
    const app = createApp(container, 'secret');
    for (const path of ['installed', 'trash', 'versions']) {
      expect((await app.request(`http://localhost/api/v1/library/${path}`, { headers: auth })).status).toBe(503);
    }
    expect((await app.request('http://localhost/api/v1/library/installed/check', post('', { force: true }))).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/library/installed', { headers: { host: 'localhost' } })).status).toBe(401);
  });

  it('serve the injected reads', async () => {
    const app = createApp(container, 'secret', { packages: services() });
    expect(await (await app.request('http://localhost/api/v1/library/installed', { headers: auth })).json()).toEqual({ rows: [row] });
    expect(await (await app.request('http://localhost/api/v1/library/trash', { headers: auth })).json()).toEqual({ items: [trashRow] });
    expect(await (await app.request('http://localhost/api/v1/library/versions', { headers: auth })).json()).toEqual(versions);
  });

  it('answer 503 when a reader has nothing', async () => {
    const app = createApp(container, 'secret', {
      packages: { ...services(), installed: async () => null, trash: async () => null, versions: async () => null },
    });
    for (const path of ['installed', 'trash', 'versions']) {
      expect((await app.request(`http://localhost/api/v1/library/${path}`, { headers: auth })).status).toBe(503);
    }
  });

  it('run the writes with a validated body and return the payload', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { packages: services(calls) });
    const check = await app.request('http://localhost/api/v1/library/installed/check', post('', { force: true }));
    expect(await check.json()).toEqual({ ok: true, updates: 2 });
    const plan = await app.request('http://localhost/api/v1/library/installed/update/plan', post('', { key: 'skill:demo' }));
    expect(((await plan.json()) as { update: { token: string } }).update.token).toBe('0123456789abcdef');
    const apply = await app.request('http://localhost/api/v1/library/installed/update/apply', post('', { token: '0123456789abcdef' }));
    expect(await apply.json()).toEqual({ ok: true, key: 'skill:demo' });
    await app.request('http://localhost/api/v1/library/installed/remove', post('', { key: 'skill:demo' }));
    await app.request('http://localhost/api/v1/library/trash/restore', post('', { id: 'skill-demo-1' }));
    const purge = await app.request('http://localhost/api/v1/library/trash/purge', post('', {}));
    expect(await purge.json()).toEqual({ ok: true });
    expect(calls).toEqual(['check:true', 'apply:0123456789abcdef', 'remove:skill:demo', 'restore:skill-demo-1', 'purge']);
  });

  it('reject a malformed body with 400 and call nothing', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { packages: services(calls) });
    const bad: [string, unknown][] = [
      ['installed/check', { force: 'yes' }],
      ['installed/check', null],
      ['installed/update/plan', { key: '../etc' }],
      ['installed/update/apply', { token: 'nothex' }],
      ['installed/remove', { key: 'skill:Bad Id' }],
      ['trash/restore', { id: 'A/B' }],
    ];
    for (const [path, body] of bad) {
      const res = await app.request(`http://localhost/api/v1/library/${path}`, post('', body));
      expect(res.status, path).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('answer 422 with the reason when the service refuses', async () => {
    const app = createApp(container, 'secret', { packages: services() });
    const res = await app.request('http://localhost/api/v1/library/installed/remove', post('', { key: 'skill:gone' }));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ status: 'rejected', error: 'not installed' });
  });
});
