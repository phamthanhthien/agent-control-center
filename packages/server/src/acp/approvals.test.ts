import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createContainer } from '../container.js';
import { createApprovalsStream, type ApprovalsState } from './approvals.js';

const state = (count: number): ApprovalsState => ({
  enabled: true,
  count,
  items: Array.from({ length: count }, (_, i) => ({ id: `p${i}`, sessionId: 's1', title: `card ${i}` })),
});

async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, text: string): Promise<string> {
  const decoder = new TextDecoder();
  let all = '';
  while (!all.includes(text)) {
    const { value, done } = await reader.read();
    if (done) break;
    all += decoder.decode(value);
  }
  return all;
}

describe('approvals stream', () => {
  it('sends the state on connect and again only when it changes', async () => {
    let current = state(1);
    const stream = createApprovalsStream(() => current, { intervalMs: 10 });
    const controller = new AbortController();
    const response = stream.handle(new Request('http://x/api/v1/acp/approvals/stream', { signal: controller.signal }));
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const first = await readUntil(reader, 'event: approvals');
    expect(first).toContain('"count":1');
    await new Promise((r) => setTimeout(r, 60));
    current = state(2);
    const second = await readUntil(reader, '"count":2');
    // The unchanged state was not sent a second time.
    expect(second.match(/event: approvals/g)).toHaveLength(1);
    controller.abort();
    expect(stream.size()).toBe(0);
  });

  it('stops reading the source when the last client leaves', async () => {
    let reads = 0;
    const stream = createApprovalsStream(() => ((reads += 1), state(0)), { intervalMs: 10 });
    const controller = new AbortController();
    const reader = stream.handle(new Request('http://x/', { signal: controller.signal })).body!.getReader();
    await readUntil(reader, 'event: approvals');
    controller.abort();
    const after = reads;
    await new Promise((r) => setTimeout(r, 60));
    expect(reads).toBe(after);
  });

  it('is served by the app behind the bearer token and answers 503 when not configured', async () => {
    const container = createContainer({ home: 'h', schemaVersion: 's', appVersion: 'a' });
    const stream = createApprovalsStream(() => state(0), { intervalMs: 10 });
    const app = createApp(container, 'tok', { approvals: stream });
    const url = 'http://localhost/api/v1/acp/approvals/stream';
    expect((await app.request(url, { headers: { host: 'localhost' } })).status).toBe(401);
    const ok = await app.request(url, { headers: { host: 'localhost', authorization: 'Bearer tok' } });
    expect(ok.status).toBe(200);
    await ok.body!.cancel();
    const bare = createApp(container, 'tok', {});
    expect((await bare.request(url, { headers: { host: 'localhost', authorization: 'Bearer tok' } })).status).toBe(503);
  });
});
