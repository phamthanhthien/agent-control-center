import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import type { ConfigDiffData, ConfigFileServices, ConfigFilesData, ConfigHistoryData } from './config-files.js';
import { createContainer } from './container.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const auth = { host: 'localhost', authorization: 'Bearer secret' };
const json = (body: unknown) => ({ method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const ID = '01M8RDAAMHZT0000000000000A';
const FILE = '/home/me/.cursor/mcp.json';

const files: ConfigFilesData = {
  backupsDir: '~/.acc/backups',
  files: [{ path: FILE, display: '~/.cursor/mcp.json', backups: 2, latestAt: '2026-12-18T04:21:00.000Z', lastWrite: null, exists: true }],
};
const history: ConfigHistoryData = {
  path: FILE,
  display: '~/.cursor/mcp.json',
  backups: [{ id: ID, at: '2026-12-18T04:21:00.000Z', by: 'acc init', reason: 'user-mcp', bytes: 812, legacy: false }],
  writes: [],
};
const diff: ConfigDiffData = { path: FILE, id: ID, diff: '@@ -1 +1 @@\n-a\n+b\n', same: false };

function services(calls: string[] = []): ConfigFileServices {
  return {
    files: async () => files,
    history: async (file) => (calls.push(`history ${file}`), file === FILE ? history : null),
    diff: async (file, id) => (calls.push(`diff ${file} ${id ?? ''}`), file === FILE ? diff : null),
    restore: async (file, id) => (
      calls.push(`restore ${file} ${id ?? ''}`),
      file === FILE ? { ok: true as const, message: `Restored ${file} from ${id ?? ''}` } : { ok: false as const, error: `No config backups for ${file}` }
    ),
  };
}

const url = (route: string, query: Record<string, string> = {}) => {
  const target = new URL(`http://localhost/api/v1/settings/config-files${route}`);
  for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value);
  return target.toString();
};

describe('config file routes', () => {
  it('answer 503 until the services are injected, and need the token', async () => {
    const app = createApp(container, 'secret');
    expect((await app.request(url(''), { headers: auth })).status).toBe(503);
    expect((await app.request(url('/history', { path: FILE }), { headers: auth })).status).toBe(503);
    expect((await app.request(url('/diff', { path: FILE }), { headers: auth })).status).toBe(503);
    expect((await app.request(url('/restore'), json({ path: FILE }))).status).toBe(503);
    expect((await app.request(url(''), { headers: { host: 'localhost' } })).status).toBe(401);
  });

  it('serve the files, the history and the diff', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { configFiles: services(calls) });
    expect(await (await app.request(url(''), { headers: auth })).json()).toEqual(files);
    expect(await (await app.request(url('/history', { path: FILE }), { headers: auth })).json()).toEqual(history);
    expect(await (await app.request(url('/diff', { path: FILE, id: ID }), { headers: auth })).json()).toEqual(diff);
    expect(await (await app.request(url('/diff', { path: FILE }), { headers: auth })).json()).toEqual(diff);
    expect(calls).toEqual([`history ${FILE}`, `diff ${FILE} ${ID}`, `diff ${FILE} `]);
  });

  it('answer 404 for a path ACC holds no copy of', async () => {
    const app = createApp(container, 'secret', { configFiles: services() });
    expect((await app.request(url('/history', { path: '/etc/passwd' }), { headers: auth })).status).toBe(404);
    expect((await app.request(url('/diff', { path: '/etc/passwd' }), { headers: auth })).status).toBe(404);
  });

  it('reject a path or id that is not well formed before any service runs', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { configFiles: services(calls) });
    for (const bad of [{}, { path: '' }, { path: 'relative/mcp.json' }, { path: `${FILE}\0` }, { path: 'x'.repeat(5000) }]) {
      expect((await app.request(url('/history', bad as Record<string, string>), { headers: auth })).status, JSON.stringify(bad).slice(0, 40)).toBe(400);
    }
    expect((await app.request(url('/diff', { path: FILE, id: '../../etc' }), { headers: auth })).status).toBe(400);
    expect((await app.request(url('/diff', { path: FILE, id: 'nope' }), { headers: auth })).status).toBe(400);
    for (const bad of [null, {}, { path: 'relative' }, { path: FILE, id: 7 }, { path: FILE, id: '../x' }, { path: ['a'] }]) {
      expect((await app.request(url('/restore'), json(bad))).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await app.request(url('/restore'), { method: 'POST', headers: auth, body: 'not json' })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('restore a copy, take a first-generation id, and map a refusal to 422', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { configFiles: services(calls) });
    const done = await app.request(url('/restore'), json({ path: FILE, id: ID }));
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true, message: `Restored ${FILE} from ${ID}` });
    expect((await app.request(url('/restore'), json({ path: FILE }))).status).toBe(200);
    expect((await app.request(url('/restore'), json({ path: FILE, id: 'abcdef1234-mcp.json.bak' }))).status).toBe(200);
    const refused = await app.request(url('/restore'), json({ path: '/etc/passwd', id: ID }));
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ status: 'rejected', error: 'No config backups for /etc/passwd' });
    expect(calls).toEqual([`restore ${FILE} ${ID}`, `restore ${FILE} `, `restore ${FILE} abcdef1234-mcp.json.bak`, `restore /etc/passwd ${ID}`]);
  });

  it('accept a Windows path', async () => {
    const app = createApp(container, 'secret', { configFiles: services() });
    expect((await app.request(url('/history', { path: 'C:\\Users\\me\\.cursor\\mcp.json' }), { headers: auth })).status).toBe(404);
  });
});
