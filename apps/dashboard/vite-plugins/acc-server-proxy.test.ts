import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkRequest, readServerTarget } from './acc-server-proxy';

const req = (patch: { method?: string; url?: string; headers?: Record<string, string> }) => ({
  method: patch.method ?? 'GET',
  url: patch.url ?? '/api/v1/overview',
  headers: { host: 'localhost:5173', ...((patch.method ?? 'GET') === 'GET' ? {} : { 'content-type': 'application/json' }), ...patch.headers },
});

describe('dashboard proxy checks', () => {
  it('lets same-origin reads through', () => {
    expect(checkRequest(req({}))).toEqual({ ok: true });
    expect(checkRequest(req({ headers: { origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' } }))).toEqual({ ok: true });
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
      ['POST', '/api/v1/homes/add'],
      ['POST', '/api/v1/homes/pull'],
      ['POST', '/api/v1/homes/remove'],
      ['POST', '/api/v1/homes/reset'],
    ])
      expect(checkRequest(req({ method, url })), `${method} ${url}`).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/budget/thresholds' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'DELETE', url: '/api/v1/memory/item' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'GET', url: '/api/v1/homes' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'PUT', url: '/api/v1/homes/remove' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'DELETE', url: '/api/v1/homes/add' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/cli/db-op' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/mcp/db-op' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'GET', url: '/api/v1/sessions/delete' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'PUT', url: '/api/v1/sessions/delete' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'DELETE', url: '/api/v1/sessions/archive' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'PUT', url: '/api/v1/memory/switch', headers: { origin: 'https://evil.example' } }))).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it('allows only the ingest, switch and Agents page POSTs', () => {
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/ingest/once' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/library/switches' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/library/team' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/acp/sessions' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/speckit/defaults' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/settings/config-files/restore' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'PUT', url: '/api/v1/settings/config-files/restore' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/settings/config-files' }))).toMatchObject({ ok: false, status: 405 });
    for (const url of [
      '/api/v1/library/installed/check',
      '/api/v1/library/installed/update/apply',
      '/api/v1/library/trash/purge',
      '/api/v1/onboarding/init',
      '/api/v1/install/prepare',
      '/api/v1/install/confirm',
    ]) {
      expect(checkRequest(req({ method: 'POST', url })), url).toEqual({ ok: true });
    }
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/speckit/specs/demo/001-login/switch' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/archify/build' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/acp/sessions/01ABC/prompt' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/acp/permissions/01ABC', headers: { origin: 'https://evil.example' } }))).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/server/shutdown' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/mcp/save-handoff' }))).toMatchObject({ ok: false, status: 405 });
    expect(checkRequest(req({ method: 'DELETE', url: '/api/v1/sessions' }))).toMatchObject({ ok: false, status: 405 });
  });

  it('refuses cross-site requests and foreign hosts', () => {
    expect(checkRequest(req({ headers: { origin: 'https://evil.example' } }))).toMatchObject({ ok: false, status: 403 });
    expect(checkRequest(req({ headers: { 'sec-fetch-site': 'cross-site' } }))).toMatchObject({ ok: false, status: 403 });
    expect(checkRequest(req({ headers: { host: 'evil.example:5173' } }))).toMatchObject({ ok: false, status: 403 });
    expect(checkRequest(req({ url: '/api/v2/x' }))).toMatchObject({ ok: false, status: 403 });
  });

  it('blocks cross-site browser requests: foreign, null and same-site Origin, Referer and Sec-Fetch-Site', () => {
    const blocked: Array<Record<string, string>> = [
      { origin: 'null' },
      { origin: 'http://localhost:9999' },
      { origin: 'http://127.0.0.1:5173' },
      { referer: 'https://evil.example/page' },
      { referer: 'not a url' },
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
    ];
    for (const headers of blocked) {
      expect(checkRequest(req({ headers })), JSON.stringify(headers)).toMatchObject({ ok: false, status: 403 });
      expect(checkRequest(req({ method: 'POST', url: '/api/v1/memory/item', headers })), JSON.stringify(headers)).toMatchObject({ ok: false, status: 403 });
    }
    expect(checkRequest(req({ headers: { referer: 'http://localhost:5173/memory', 'sec-fetch-site': 'same-origin' } }))).toEqual({ ok: true });
    expect(checkRequest(req({ headers: { 'sec-fetch-site': 'none' } }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/memory/item', headers: { 'sec-fetch-site': 'none' } }))).toMatchObject({ ok: false, status: 403 });
  });

  it('blocks simple form and beacon writes that carry no non-simple header', () => {
    const write = { method: 'POST', url: '/api/v1/memory/item' };
    for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain', 'text/plain;charset=UTF-8', '']) {
      const verdict = checkRequest({ ...write, headers: { host: 'localhost:5173', origin: 'http://localhost:5173', 'content-type': type } });
      expect(verdict, type).toMatchObject({ ok: false, status: 403 });
    }
    expect(checkRequest({ ...write, headers: { host: 'localhost:5173', 'content-type': 'text/plain', 'x-acc-request': '1' } })).toEqual({ ok: true });
    expect(checkRequest({ ...write, headers: { host: 'localhost:5173', 'content-type': 'application/json; charset=utf-8' } })).toEqual({ ok: true });
  });

  it('answers no CORS headers and rejects preflight', () => {
    expect(checkRequest(req({ method: 'OPTIONS' }))).toMatchObject({ ok: false, status: 405 });
  });

  it('reads the port and token from server.json', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-dash-proxy-'));
    expect(readServerTarget(home)).toBeNull();
    writeFileSync(path.join(home, 'server.json'), JSON.stringify({ port: 4321, token: 'tok', pid: 1 }));
    expect(readServerTarget(home)).toEqual({ origin: 'http://127.0.0.1:4321', token: 'tok' });
    writeFileSync(path.join(home, 'server.json'), '{"port":"x"}');
    expect(readServerTarget(home)).toBeNull();
  });
});
import { createServer } from 'node:http';
import { once } from 'node:events';
import { middleware } from './acc-server-proxy';

it('starts once for concurrent requests and retries an unreachable target', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-proxy-start-'));
  const upstream = createServer((_req, res) => res.end('ready'));
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const port = (upstream.address() as { port: number }).port;
  let starts = 0;
  const handler = middleware(home, async () => {
    starts++;
    await new Promise((resolve) => setTimeout(resolve, 50));
    writeFileSync(path.join(home, 'server.json'), JSON.stringify({ port, token: 'test' }));
  });
  const proxy = createServer((request, response) => handler(request, response, () => response.end()));
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const url = `http://127.0.0.1:${(proxy.address() as { port: number }).port}/api/v1/overview`;
  try {
    const responses = await Promise.all([fetch(url), fetch(url)]);
    expect(await Promise.all(responses.map((response) => response.text()))).toEqual(['ready', 'ready']);
    expect(starts).toBe(1);
    writeFileSync(path.join(home, 'server.json'), JSON.stringify({ port: 65534, token: 'stale' }));
    expect(await (await fetch(url)).text()).toBe('ready');
    expect(starts).toBe(2);
  } finally {
    proxy.closeAllConnections();
    upstream.closeAllConnections();
    proxy.close();
    upstream.close();
  }
});
