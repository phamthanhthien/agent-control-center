import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkRequest, readServerTarget } from './acc-server-proxy';

const req = (patch: { method?: string; url?: string; headers?: Record<string, string> }) => ({
  method: patch.method ?? 'GET',
  url: patch.url ?? '/api/v1/overview',
  headers: { host: 'localhost:5173', ...patch.headers },
});

describe('dashboard proxy checks', () => {
  it('lets same-origin reads through', () => {
    expect(checkRequest(req({}))).toEqual({ ok: true });
    expect(checkRequest(req({ headers: { origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' } }))).toEqual({ ok: true });
  });

  it('allows only the ingest, switch and Agents page POSTs', () => {
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/ingest/once' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/library/switches' }))).toEqual({ ok: true });
    expect(checkRequest(req({ method: 'POST', url: '/api/v1/acp/sessions' }))).toEqual({ ok: true });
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

  it('reads the port and token from server.json', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-dash-proxy-'));
    expect(readServerTarget(home)).toBeNull();
    writeFileSync(path.join(home, 'server.json'), JSON.stringify({ port: 4321, token: 'tok', pid: 1 }));
    expect(readServerTarget(home)).toEqual({ origin: 'http://127.0.0.1:4321', token: 'tok' });
    writeFileSync(path.join(home, 'server.json'), '{"port":"x"}');
    expect(readServerTarget(home)).toBeNull();
  });
});
