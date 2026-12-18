import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import { startServer } from './lifecycle.js';
import { allowedHostValues, constantTimeEqual, isAllowedHost, isAllowedOrigin, redactForLog } from './security.js';

const options = { home: 'security-home', schemaVersion: 'test-schema', appVersion: 'test-app' };
const TOKEN = 'secret-token-value';

function build(extra: Parameters<typeof createApp>[2] = {}) {
  return createApp(createContainer(options), TOKEN, extra);
}

function get(app: ReturnType<typeof build>, headers: Record<string, string>) {
  return app.request('http://localhost/api/v1/health', { headers });
}

describe('exact Host allow-list', () => {
  it('accepts only loopback names with the exact bound port', () => {
    expect([...allowedHostValues(4321)].sort()).toEqual(['127.0.0.1:4321', 'localhost:4321']);
    expect(isAllowedHost('127.0.0.1:4321', 4321)).toBe(true);
    expect(isAllowedHost('LOCALHOST:4321', 4321)).toBe(true);
    expect(isAllowedHost('127.0.0.1:4322', 4321)).toBe(false);
    expect(isAllowedHost('127.0.0.1', 4321)).toBe(false);
    expect(isAllowedHost(undefined, 4321)).toBe(false);
  });

  it('rejects DNS rebinding names, lookalikes and malformed hosts, even with a valid token', async () => {
    const app = build({ port: () => 4321 });
    const hosts = [
      'rebind.attacker.example:4321',
      'localhost.attacker.example:4321',
      'localhost:4321.attacker.example',
      '127.0.0.1.nip.io:4321',
      '0.0.0.0:4321',
      '[::1]:4321',
      'localhost:9999',
      'localhost@evil.test:4321',
      'localhost:4321, evil.test',
      '',
    ];
    for (const host of hosts) {
      const response = await get(app, { host, authorization: `Bearer ${TOKEN}` });
      expect(response.status, `host "${host}"`).toBe(403);
    }
    expect((await get(app, { host: 'localhost:4321', authorization: `Bearer ${TOKEN}` })).status).toBe(200);
    expect((await get(app, { host: '127.0.0.1:4321', authorization: `Bearer ${TOKEN}` })).status).toBe(200);
  });

  it('rejects a forged Host before checking the token', async () => {
    const app = build({ port: () => 4321 });
    expect((await get(app, { host: 'evil.test:4321' })).status).toBe(403);
    expect((await get(app, { host: 'localhost:4321' })).status).toBe(401);
  });
});

describe('Origin check', () => {
  it('allows a missing or same-origin Origin only', async () => {
    expect(isAllowedOrigin(undefined, 'localhost:1')).toBe(true);
    expect(isAllowedOrigin('http://localhost:1', 'localhost:1')).toBe(true);
    expect(isAllowedOrigin('https://localhost:1', 'localhost:1')).toBe(false);
    expect(isAllowedOrigin('null', 'localhost:1')).toBe(false);
    const app = build({ port: () => 4321 });
    const base = { host: 'localhost:4321', authorization: `Bearer ${TOKEN}` };
    for (const origin of ['http://evil.test', 'null', 'http://localhost:4322', 'http://127.0.0.1:4321']) {
      expect((await get(app, { ...base, origin })).status, origin).toBe(403);
    }
    expect((await get(app, { ...base, origin: 'http://localhost:4321' })).status).toBe(200);
  });
});

describe('bearer token', () => {
  it('compares in constant time and rejects near misses and wrong schemes', async () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
    expect(constantTimeEqual('', 'abc')).toBe(false);
    const app = build();
    const host = { host: 'localhost' };
    for (const authorization of ['', TOKEN, `bearer ${TOKEN}`, `Bearer ${TOKEN.slice(0, -1)}`, `Bearer ${TOKEN}x`]) {
      expect((await get(app, { ...host, authorization })).status, authorization).toBe(401);
    }
    expect((await get(app, { ...host, authorization: `Bearer ${TOKEN}` })).status).toBe(200);
  });
});

describe('payload cap', () => {
  const headers = { host: 'localhost', authorization: `Bearer ${TOKEN}` };

  it('answers 413 for a declared oversized body and for a streamed body without Content-Length', async () => {
    const app = build({ maxBodyBytes: 16 });
    const declared = await app.request('http://localhost/api/v1/server/shutdown', {
      method: 'POST',
      headers: { ...headers, 'content-length': '17' },
      body: 'x'.repeat(17),
    });
    expect(declared.status).toBe(413);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('x'.repeat(10)));
        controller.enqueue(new TextEncoder().encode('x'.repeat(10)));
        controller.close();
      },
    });
    const chunked = await app.request('http://localhost/api/v1/server/shutdown', {
      method: 'POST',
      headers,
      body: stream,
      duplex: 'half',
    } as RequestInit);
    expect(chunked.status).toBe(413);
  });

  it('lets a body within the cap through and defaults to a cap above 16 bytes', async () => {
    let stopped = 0;
    const app = build({ maxBodyBytes: 16, onShutdown: () => (stopped += 1) });
    const ok = await app.request('http://localhost/api/v1/server/shutdown', { method: 'POST', headers, body: 'x'.repeat(16) });
    expect(ok.status).toBe(202);
    await new Promise((resolve) => setImmediate(resolve));
    expect(stopped).toBe(1);
    const defaults = await build().request('http://localhost/api/v1/server/shutdown', { method: 'POST', headers, body: 'x'.repeat(1000) });
    expect(defaults.status).toBe(202);
  });
});

describe('log redaction', () => {
  it('never writes the token, headers or query strings', async () => {
    const lines: string[] = [];
    const app = build({ log: (line) => lines.push(line) });
    await app.request(`http://localhost/api/v1/health?token=${TOKEN}&x=1`, { headers: { host: 'localhost', authorization: `Bearer ${TOKEN}` } });
    await app.request(`http://localhost/api/v1/${TOKEN}`, { headers: { host: 'localhost', authorization: 'Bearer wrong' } });
    await app.request('http://localhost/api/v1/health', { headers: { host: 'evil.test', authorization: `Bearer ${TOKEN}` } });
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line).not.toContain(TOKEN);
      expect(line).not.toContain('Bearer');
      expect(line).not.toContain('x=1');
    }
    expect(lines[0]).toBe('GET /api/v1/health 200');
    expect(lines[1]).toBe('GET /api/v1/[redacted] 401');
    expect(lines[2]).toBe('GET /api/v1/health 403');
    expect(redactForLog(`/a?token=${TOKEN}`, TOKEN)).toBe('/a?[redacted]');
  });
});

describe('over a real socket', () => {
  it('rejects a forged Host on the actual bound port and accepts the exact one', async () => {
    const lines: string[] = [];
    const server = await startServer(createContainer(options), { log: (line) => lines.push(line) });
    const url = `http://127.0.0.1:${server.port}/api/v1/health`;
    const authorization = `Bearer ${server.token}`;
    try {
      expect((await fetch(url, { headers: { authorization } })).status).toBe(200);
      const wrongPort = await rawGet(server.port, `localhost:${server.port + 1}`, authorization);
      expect(wrongPort).toBe(403);
      const rebinding = await rawGet(server.port, `rebind.attacker.example:${server.port}`, authorization);
      expect(rebinding).toBe(403);
      expect(lines.join('\n')).not.toContain(server.token);
    } finally {
      await server.close();
    }
  });
});

/** fetch() forbids overriding Host, so send the request with node:http. */
async function rawGet(port: number, host: string, authorization: string): Promise<number> {
  const http = await import('node:http');
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: '/api/v1/health', headers: { host, authorization } }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    request.on('error', reject);
    request.end();
  });
}

describe('cross-site request guard', () => {
  const auth = { host: 'localhost:4321', authorization: `Bearer ${TOKEN}` };
  const post = (app: ReturnType<typeof build>, headers: Record<string, string>) =>
    app.request('http://localhost/api/v1/workspaces/sync', { method: 'POST', headers: { ...auth, ...headers }, body: '{}' });

  it('lets same-origin browser requests and Bearer-only CLI calls through the guard', async () => {
    const app = build({ port: () => 4321 });
    const same = { origin: 'http://localhost:4321', 'sec-fetch-site': 'same-origin' };
    expect((await get(app, { ...auth, ...same })).status).toBe(200);
    expect((await get(app, { ...auth, referer: 'http://localhost:4321/sessions' })).status).toBe(200);
    expect((await get(app, auth)).status).toBe(200);
    expect((await post(app, { 'content-type': 'application/json' })).status).not.toBe(403);
    expect((await post(app, {})).status).not.toBe(403);
  });

  it('blocks foreign and null Origin and a foreign Referer, even with a valid token', async () => {
    const app = build({ port: () => 4321 });
    for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { referer: 'https://evil.example/x' }, { referer: '%%%' }]) {
      expect((await get(app, { ...auth, ...headers })).status, JSON.stringify(headers)).toBe(403);
    }
  });

  it('blocks Sec-Fetch-Site other than same-origin', async () => {
    const app = build({ port: () => 4321 });
    for (const site of ['cross-site', 'same-site', 'none']) {
      expect((await post(app, { 'sec-fetch-site': site, 'content-type': 'application/json' })).status, site).toBe(403);
    }
    expect((await get(app, { ...auth, 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await get(app, { ...auth, 'sec-fetch-site': 'none' })).status).toBe(200);
  });

  it('blocks simple form posts from a browser and accepts the custom header', async () => {
    const app = build({ port: () => 4321 });
    const browser = { origin: 'http://localhost:4321', 'sec-fetch-site': 'same-origin' };
    for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain']) {
      expect((await post(app, { ...browser, 'content-type': type })).status, type).toBe(403);
    }
    expect((await post(app, { ...browser, 'content-type': 'text/plain', 'x-acc-request': '1' })).status).not.toBe(403);
  });

  it('never sends CORS headers, also on preflight', async () => {
    const app = build({ port: () => 4321 });
    const preflight = await app.request('http://localhost/api/v1/workspaces/sync', {
      method: 'OPTIONS',
      headers: { host: 'localhost:4321', origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
    expect(preflight.headers.get('access-control-allow-credentials')).toBeNull();
    const response = await get(app, { ...auth, origin: 'https://evil.example' });
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });
});
