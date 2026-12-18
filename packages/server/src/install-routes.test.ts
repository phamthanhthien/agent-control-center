import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import type { InstallPreview, InstallServices } from './install.js';
import { INSTALL_MAX_BODY_BYTES, parseConfirmRequest } from './install.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const auth = { host: 'localhost', authorization: 'Bearer secret' };

const preview: InstallPreview = {
  token: '0123456789abcdef',
  source: { type: 'github', label: 'acme/skills' },
  items: [
    {
      key: 'skill:demo',
      kind: 'skill',
      id: 'demo',
      title: 'Demo',
      description: 'A demo',
      files: [{ path: 'SKILL.md', bytes: 10 }],
      tokens: 12,
      tokensExtra: 0,
      dropped: [],
      warnings: [],
      adapters: ['cursor'],
      clash: null,
      scopable: true,
    },
  ],
  safety: { commands: [], scripts: [], urls: [], envNames: [] },
  notes: [],
  workspaces: [{ id: 'app', path: '/tmp/app' }],
};

function services(calls: string[] = []): InstallServices {
  return {
    prepare: async (input) => {
      calls.push('files' in input ? `prepare:files:${input.files.length}` : `prepare:text:${input.text}`);
      return { ok: true, preview };
    },
    confirm: async (token, request) => {
      calls.push(`confirm:${token}:${request.select.join(',')}`);
      return {
        ok: true,
        result: {
          installed: [{ key: 'skill:demo', kind: 'skill', id: 'demo', replaced: false }],
          scope: { type: 'global' },
          loadMode: 'always',
          messages: [],
        },
      };
    },
  };
}

describe('parseConfirmRequest', () => {
  it('accepts a valid body and rejects a bad token or key', () => {
    expect(
      parseConfirmRequest({
        token: '0123456789abcdef',
        select: ['skill:demo'],
        scope: 'global',
        loadMode: 'always',
      })
    ).toMatchObject({ token: '0123456789abcdef', select: ['skill:demo'], scope: 'global', loadMode: 'always' });
    expect(parseConfirmRequest({ token: 'nothex', select: [], scope: 'global', loadMode: 'always' })).toBeNull();
    expect(parseConfirmRequest({ token: '0123456789abcdef', select: ['skill:Bad'], scope: 'global', loadMode: 'always' })).toBeNull();
    expect(parseConfirmRequest({ token: '0123456789abcdef', select: [], scope: [], loadMode: 'always' })).toBeNull();
  });
});

describe('install routes', () => {
  it('answer 503 until the services are injected, and need the token', async () => {
    const app = createApp(container, 'secret');
    const form = new FormData();
    form.set('text', 'https://github.com/acme/skills');
    expect((await app.request('http://localhost/api/v1/install/prepare', { method: 'POST', headers: auth, body: form })).status).toBe(503);
    expect(
      (
        await app.request('http://localhost/api/v1/install/confirm', {
          method: 'POST',
          headers: { ...auth, 'content-type': 'application/json' },
          body: JSON.stringify({ token: '0123456789abcdef', select: [], scope: 'global', loadMode: 'always' }),
        })
      ).status
    ).toBe(503);
    expect((await app.request('http://localhost/api/v1/install/prepare', { method: 'POST', headers: { host: 'localhost' }, body: form })).status).toBe(401);
  });

  it('prepare a pasted link and confirm the staged token', async () => {
    const calls: string[] = [];
    const app = createApp(container, 'secret', { install: services(calls) });
    const form = new FormData();
    form.set('text', 'https://github.com/acme/skills');
    const prepared = await app.request('http://localhost/api/v1/install/prepare', { method: 'POST', headers: auth, body: form });
    expect(prepared.status).toBe(200);
    expect(await prepared.json()).toEqual({ ok: true, preview });
    const confirmed = await app.request('http://localhost/api/v1/install/confirm', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ token: '0123456789abcdef', select: ['skill:demo'], scope: 'global', loadMode: 'always' }),
    });
    expect(await confirmed.json()).toMatchObject({ ok: true, result: { installed: [{ key: 'skill:demo' }] } });
    expect(calls).toEqual(['prepare:text:https://github.com/acme/skills', 'confirm:0123456789abcdef:skill:demo']);
  });

  it('reject an oversized prepare and a malformed confirm without calling the service', async () => {
    const calls: string[] = [];
    // Body cap above the prepare limit so the route's Content-Length check (not the generic middleware) answers.
    const app = createApp(container, 'secret', { install: services(calls), maxBodyBytes: INSTALL_MAX_BODY_BYTES + 1024 });
    const form = new FormData();
    form.set('text', 'x');
    const huge = await app.request('http://localhost/api/v1/install/prepare', {
      method: 'POST',
      headers: { ...auth, 'content-length': String(INSTALL_MAX_BODY_BYTES + 1) },
      body: form,
    });
    expect(huge.status).toBe(413);
    expect(await huge.json()).toEqual({ status: 'rejected', error: 'That is larger than 64 MB.' });
    const bad = await app.request('http://localhost/api/v1/install/confirm', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'bad', select: [], scope: 'global', loadMode: 'always' }),
    });
    expect(bad.status).toBe(400);
    expect(calls).toEqual([]);
  });
});
