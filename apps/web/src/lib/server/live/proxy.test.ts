import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { proxyApprovalsStream, proxyLiveStream, rejectForeignOrigin } from './proxy';

vi.mock('server-only', () => ({}));

interface Upstream {
  url: string;
  requests: IncomingMessage[];
  closed: () => number;
}

const servers: Server[] = [];

/** A stand-in for the local server's stream route: checks the bearer, sends one frame, then stays open until the client leaves. */
async function upstream(status = 200): Promise<Upstream> {
  const requests: IncomingMessage[] = [];
  let closed = 0;
  const server = createServer((req, res) => {
    requests.push(req);
    if (req.headers.authorization !== 'Bearer secret') {
      res.writeHead(401).end();
      return;
    }
    if (status !== 200) {
      res.writeHead(status).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('retry: 2000\n\n: heartbeat\n\nid: e1:5\nevent: event\ndata: {"seq":5}\n\n');
    res.on('close', () => (closed += 1));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, closed: () => closed };
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => (s.closeAllConnections(), s.close(resolve)))));
});

const serverMode = { ACC_READ_MODE: 'server' };

describe('live stream proxy', () => {
  it('forwards frames, adds the credential upstream and never exposes it to the browser', async () => {
    const up = await upstream();
    const request = new Request('http://localhost:3456/api/live/stream?session=s1&since=4&open=1,2&token=leak', {
      headers: { 'last-event-id': 'e1:4', cookie: 'x=1' },
    });
    const response = await proxyLiveStream(request, { env: serverMode, endpoint: () => ({ url: up.url, token: 'secret' }) });
    expect(response?.headers.get('content-type')).toContain('text/event-stream');
    const reader = response!.body!.getReader();
    let text = '';
    while (!text.includes('"seq":5')) text += new TextDecoder().decode((await reader.read()).value);
    expect(text).toContain('id: e1:5\nevent: event');
    expect(text).not.toContain('secret');
    expect(JSON.stringify([...response!.headers])).not.toContain('secret');
    const seen = up.requests[0];
    expect(seen.url).toBe('/api/v1/live/stream?session=s1&since=4&open=1%2C2');
    expect(seen.headers['last-event-id']).toBe('e1:4');
    expect(seen.headers.cookie).toBeUndefined();
    void reader.cancel();
  });

  it('closes the upstream stream when the browser cancels or aborts', async () => {
    const up = await upstream();
    const cancelled = await proxyLiveStream(new Request('http://localhost:3456/api/live/stream'), {
      env: serverMode,
      endpoint: () => ({ url: up.url, token: 'secret' }),
    });
    const cancelReader = cancelled!.body!.getReader();
    await cancelReader.read();
    await cancelReader.cancel();
    await vi.waitFor(() => expect(up.closed()).toBe(1));

    const controller = new AbortController();
    const aborted = await proxyLiveStream(new Request('http://localhost:3456/api/live/stream', { signal: controller.signal }), {
      env: serverMode,
      endpoint: () => ({ url: up.url, token: 'secret' }),
    });
    const reader = aborted!.body!.getReader();
    await reader.read();
    controller.abort();
    await vi.waitFor(() => expect(up.closed()).toBe(2));
    await reader.cancel().catch(() => undefined);
  });

  it('returns null so the dashboard serves the stream itself', async () => {
    const request = () => new Request('http://localhost:3456/api/live/stream');
    // Direct mode never asks the server.
    expect(await proxyLiveStream(request(), { env: {}, endpoint: () => ({ url: 'http://127.0.0.1:1', token: 'x' }) })).toBeNull();
    // No server running, a refused credential, a server error and a dead port.
    expect(await proxyLiveStream(request(), { env: serverMode, endpoint: () => null })).toBeNull();
    const up = await upstream();
    expect(await proxyLiveStream(request(), { env: serverMode, endpoint: () => ({ url: up.url, token: 'wrong' }) })).toBeNull();
    const broken = await upstream(500);
    expect(await proxyLiveStream(request(), { env: serverMode, endpoint: () => ({ url: broken.url, token: 'secret' }) })).toBeNull();
    expect(await proxyLiveStream(request(), { env: serverMode, endpoint: () => ({ url: 'http://127.0.0.1:1', token: 'secret' }) })).toBeNull();
  });
});

describe('approvals stream proxy', () => {
  it('proxies the approvals-only stream to the server route with the credential and no browser parameters', async () => {
    const up = await upstream();
    const response = await proxyApprovalsStream(new Request('http://localhost:3456/api/acp/stream?token=leak', { headers: { cookie: 'x=1' } }), {
      env: serverMode,
      endpoint: () => ({ url: up.url, token: 'secret' }),
    });
    const reader = response!.body!.getReader();
    await reader.read();
    expect(up.requests[0].url).toBe('/api/v1/acp/approvals/stream');
    expect(up.requests[0].headers.authorization).toBe('Bearer secret');
    expect(up.requests[0].headers.cookie).toBeUndefined();
    await reader.cancel();
  });

  it('leaves per-session streams, direct mode and a missing server to the dashboard hub', async () => {
    const up = await upstream();
    const endpoint = () => ({ url: up.url, token: 'secret' });
    expect(await proxyApprovalsStream(new Request('http://localhost:3456/api/acp/stream?session=s1'), { env: serverMode, endpoint })).toBeNull();
    expect(await proxyApprovalsStream(new Request('http://localhost:3456/api/acp/stream'), { env: {}, endpoint })).toBeNull();
    expect(await proxyApprovalsStream(new Request('http://localhost:3456/api/acp/stream'), { env: serverMode, endpoint: () => null })).toBeNull();
    expect(up.requests).toHaveLength(0);
  });
});

describe('rejectForeignOrigin', () => {
  const req = (headers: Record<string, string>) => new Request('http://localhost:3456/api/live/stream', { headers });
  it('lets same-origin and origin-less requests through and refuses another site', () => {
    expect(rejectForeignOrigin(req({ host: 'localhost:3456' }))).toBeNull();
    expect(rejectForeignOrigin(req({ host: 'localhost:3456', origin: 'http://localhost:3456' }))).toBeNull();
    expect(rejectForeignOrigin(req({ host: 'localhost:3456', origin: 'http://evil.test' }))?.status).toBe(403);
    expect(rejectForeignOrigin(req({ host: 'localhost:3456', origin: 'null' }))?.status).toBe(403);
  });
});
