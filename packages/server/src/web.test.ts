import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkApiRequest, resolveStaticFile, startWebHost } from './web.js';

let dir = '';
let dist = '';
const closers: Array<() => Promise<void>> = [];

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-web-'));
  dist = path.join(dir, 'dist');
  mkdirSync(path.join(dist, 'assets'), { recursive: true });
  writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>acc</title>');
  writeFileSync(path.join(dist, 'assets', 'app-abc.js'), 'console.log(1)');
  writeFileSync(path.join(dir, 'secret.txt'), 'secret');
});

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  rmSync(dir, { recursive: true, force: true });
});

async function host(): Promise<string> {
  const server = await startWebHost({ dist, home: dir, port: 0 });
  closers.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(() => resolve()))));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('resolveStaticFile', () => {
  it('finds files inside the root and nothing outside it', () => {
    expect(resolveStaticFile(dist, '/assets/app-abc.js')).toBe(path.join(dist, 'assets', 'app-abc.js'));
    expect(resolveStaticFile(dist, '/nope.js')).toBeNull();
    expect(resolveStaticFile(dist, '/assets')).toBeNull();
    expect(resolveStaticFile(dist, '/../secret.txt')).toBeNull();
    expect(resolveStaticFile(dist, '/%2e%2e/secret.txt')).toBeNull();
    expect(resolveStaticFile(dist, '/..%5Csecret.txt')).toBeNull();
    expect(resolveStaticFile(dist, '/%00')).toBeNull();
    expect(resolveStaticFile(dist, '/%E0%A4%A')).toBeNull();
  });
});

describe('checkApiRequest', () => {
  const req = (over: { method?: string; url?: string; headers?: Record<string, string> }) => ({
    method: 'GET',
    url: '/api/v1/summary',
    ...over,
    headers: { host: '127.0.0.1:3456', ...over.headers },
  });

  it('lets same-origin reads and the known writes through', () => {
    expect(checkApiRequest(req({}))).toEqual({ ok: true });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/ingest/once' }))).toEqual({ ok: true });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/library/switches' }))).toEqual({ ok: true });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/settings/privacy/content' }))).toEqual({ ok: true });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/settings/privacy/telemetry' }))).toEqual({ ok: true });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/acp/sessions' }))).toEqual({ ok: true });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/speckit/defaults' }))).toEqual({ ok: true });
    for (const url of [
      '/api/v1/library/installed/check',
      '/api/v1/library/installed/update/apply',
      '/api/v1/library/trash/purge',
      '/api/v1/onboarding/init',
      '/api/v1/install/prepare',
      '/api/v1/install/confirm',
    ]) {
      expect(checkApiRequest(req({ method: 'POST', url })), url).toEqual({ ok: true });
    }
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/speckit/specs/demo/001-login/agent' }))).toEqual({ ok: true });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/archify/build' }))).toEqual({ ok: true });
  });

  it('allows the Memory, Workspaces and Settings writes only with their own methods', () => {
    for (const [method, url] of [
      ['PUT', '/api/v1/budget/thresholds'],
      ['DELETE', '/api/v1/budget/thresholds'],
      ['PUT', '/api/v1/memory/switch'],
      ['POST', '/api/v1/memory/item'],
      ['POST', '/api/v1/memory/import'],
      ['POST', '/api/v1/settings'],
      ['PUT', '/api/v1/workspaces/enabled'],
      ['POST', '/api/v1/workspaces/add'],
      ['POST', '/api/v1/sessions/archive'],
      ['POST', '/api/v1/sessions/delete'],
      ['POST', '/api/v1/workspaces/project-only/preview'],
    ])
      expect(checkApiRequest(req({ method, url })), `${method} ${url}`).toEqual({ ok: true });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/budget/thresholds' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkApiRequest(req({ method: 'DELETE', url: '/api/v1/memory/item' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/cli/db-op' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/mcp/db-op' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkApiRequest(req({ method: 'GET', url: '/api/v1/sessions/delete' }))).toEqual({ ok: true });
    expect(checkApiRequest(req({ method: 'PUT', url: '/api/v1/sessions/delete' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkApiRequest(req({ method: 'DELETE', url: '/api/v1/sessions/archive' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkApiRequest(req({ method: 'PUT', url: '/api/v1/memory/switch', headers: { origin: 'https://evil.example' } }))).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it('drops other hosts, other origins, cross-site requests and other writes', () => {
    expect(checkApiRequest(req({ headers: { host: 'evil.example' } }))).toMatchObject({ ok: false, status: 403 });
    expect(checkApiRequest(req({ headers: { origin: 'https://evil.example' } }))).toMatchObject({ ok: false, status: 403 });
    expect(checkApiRequest(req({ headers: { 'sec-fetch-site': 'cross-site' } }))).toMatchObject({ ok: false, status: 403 });
    expect(checkApiRequest(req({ method: 'POST', url: '/api/v1/server/shutdown' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkApiRequest(req({ method: 'DELETE' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkApiRequest(req({ url: '/other' }))).toMatchObject({ ok: false, status: 403 });
  });
});

describe('web host', () => {
  it('serves index.html at / and for client routes, and assets with long caching', async () => {
    const base = await host();
    for (const route of ['/', '/sessions', '/library/rules/abc']) {
      const res = await fetch(base + route);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(await res.text()).toContain('<title>acc</title>');
    }
    const asset = await fetch(`${base}/assets/app-abc.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toContain('text/javascript');
    expect(asset.headers.get('cache-control')).toContain('immutable');
  });

  it('answers 404 for a missing asset and refuses path traversal and writes', async () => {
    const base = await host();
    expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
    const traversal = await fetch(`${base}/..%2fsecret.txt`);
    expect(await traversal.text()).not.toContain('secret');
    expect((await fetch(base, { method: 'POST' })).status).toBe(405);
  });

  it('answers 503 on /api when no server runs, and refuses other Host headers', async () => {
    const base = await host();
    const res = await fetch(`${base}/api/v1/summary`);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: 'not-running' });
    const spoof = await new Promise<number>((resolve, reject) => {
      import('node:http')
        .then(({ request }) => {
          const r = request(base, { headers: { host: 'evil.example' } }, (response) => resolve(response.statusCode ?? 0));
          r.on('error', reject);
          r.end();
        })
        .catch(reject);
    });
    expect(spoof).toBe(403);
  });

  it('adds the server token to proxied requests', async () => {
    const seen: string[] = [];
    const { createServer } = await import('node:http');
    const upstream = createServer((req, res) => {
      seen.push(String(req.headers.authorization));
      res.setHeader('content-type', 'application/json');
      res.end('{"status":"ok"}');
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise((resolve) => upstream.close(() => resolve())));
    writeFileSync(path.join(dir, 'server.json'), JSON.stringify({ port: (upstream.address() as AddressInfo).port, token: 'tok123' }));
    const base = await host();
    const res = await fetch(`${base}/api/v1/summary`);
    expect(await res.json()).toEqual({ status: 'ok' });
    expect(seen).toEqual(['Bearer tok123']);
  });
});
