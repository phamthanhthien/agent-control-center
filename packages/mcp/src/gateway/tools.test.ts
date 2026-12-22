import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { decideAcpPermission, gatewayCalls, listAcpPermissions, writeBrokerBeat } from '@acc/db';
import { vi } from 'vitest';
import { writeGatewayPolicy } from '@acc/core';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, readGatewayServer } from '@acc/db';
import { capContent, createGateway, type Gateway } from './tools.js';
import type { GatewayServerDef, McpHit } from './types.js';

const fixture = path.join(import.meta.dirname, '../fixtures/gateway-server.mjs');
let home: string;
let gateways: Gateway[] = [];

const server = (id: string, env: Record<string, string> = {}): GatewayServerDef => ({
  id,
  source: 'tool',
  command: process.execPath,
  args: [fixture],
  env: { FIXTURE_EXTRAS: '1', ...env },
});
const startsOf = (log: string): number => {
  try {
    return readFileSync(log, 'utf8').split('\n').filter(Boolean).length;
  } catch {
    return 0;
  }
};
/** acc.db exists, so the catalog is stored in the file like on a real machine. */
function gateway(options: Parameters<typeof createGateway>[0] = {}): Gateway {
  const file = path.join(home, 'acc.db');
  closeDatabase(openDatabase(file));
  const created = createGateway({ file, ...options });
  gateways.push(created);
  return created;
}

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-gw-tools-'));
  writeGatewayPolicy(home, { defaults: { write: 'allow' } });
});
afterEach(async () => {
  await Promise.all(gateways.map((item) => item.close()));
  gateways = [];
  rmSync(home, { recursive: true, force: true });
});

describe('find_mcp', () => {
  it('returns hits with the schema, the access class and the approval', async () => {
    const found = await gateway().findMcp([server('big')], { query: 'read data' });
    expect(found.errors).toBeUndefined();
    const hit = found.hits[0] as McpHit;
    expect(hit).toMatchObject({
      id: 'big/read_data',
      kind: 'mcp',
      server: 'big',
      tool: 'read_data',
      delivery: 'gateway',
      source: 'tool:big',
      description: 'Read a record',
      approval: 'allow',
    });
    expect(hit.inputSchema).toMatchObject({ type: 'object' });
    // No server is trusted yet, so a read-only hint does not make a tool `read`.
    expect(hit.access).toBe('write');
    const drop = (await gateway().findMcp([server('big')], { query: 'drop' })).hits[0];
    expect(drop).toMatchObject({ tool: 'drop_all', access: 'destructive' });
  });

  it('answers from the catalog without starting any server after the first listing', async () => {
    const log = path.join(home, 'starts.log');
    const defs = [server('big', { FIXTURE_START_LOG: log })];
    const first = gateway();
    await first.findMcp(defs, { query: 'echo text' });
    expect(startsOf(log)).toBe(1);
    await first.close();
    // A new gateway (a new agent connection) with an empty pool reads the stored catalog.
    const second = gateway();
    const found = await second.findMcp(defs, { query: 'echo text' });
    expect(found.hits.map((hit) => hit.tool)).toEqual(['echo_text']);
    expect(startsOf(log)).toBe(1);
    expect(second.pool.stats().live).toEqual([]);
  });

  it('stores the server in gateway_servers with the size of its tool list', async () => {
    const gw = gateway();
    await gw.findMcp([server('big')], { query: '' });
    const db = openDatabase(path.join(home, 'acc.db'));
    const row = readGatewayServer(db, 'big');
    closeDatabase(db);
    expect(row).toMatchObject({ source: 'tool', toolCount: 7, lastError: null, serverVersion: '1.0.0' });
    expect(row?.descriptorTokens).toBeGreaterThan(50);
    expect(row?.listedAt).not.toBeNull();
  });

  it('lists the tools of one server for an empty query, and caps the answer', async () => {
    const gw = gateway();
    const defs = [server('big'), server('other')];
    const listed = await gw.findMcp(defs, { query: '', server: 'other', limit: 3 });
    expect(listed.hits).toHaveLength(3);
    expect(new Set(listed.hits.map((hit) => hit.server))).toEqual(new Set(['other']));
    expect((await gw.findMcp(defs, { query: '' })).hits).toHaveLength(8);
    expect((await gw.findMcp(defs, { query: '', limit: 99 })).hits).toHaveLength(14);
    expect((await gw.findMcp(defs, { query: '', limit: 0 })).hits).toHaveLength(8);
  });

  it('merges several queries without repeating a hit', async () => {
    const found = await gateway().findMcp([server('big')], { query: 'echo text', queries: ['echo', 'drop', 'echo text', ''] });
    expect(found.hits.map((hit) => hit.tool)).toEqual(['echo_text', 'show_env', 'drop_all']);
  });

  it('gives a hint when nothing matches, for an unknown server and for no servers', async () => {
    const gw = gateway();
    expect((await gw.findMcp([server('big')], { query: 'zzzz' })).hint).toContain('Nothing matched');
    expect((await gw.findMcp([server('big')], { query: 'echo text', server: 'nope' })).hint).toContain('Unknown or disabled gateway server: nope');
    expect((await gw.findMcp([], { query: 'echo text' })).hint).toContain('No MCP server');
  });

  it('reports a server that does not start in errors and still answers for the others', async () => {
    const broken: GatewayServerDef = { id: 'broken', source: 'tool', command: path.join(home, 'no-such-server'), args: [], env: {} };
    const found = await gateway().findMcp([broken, server('big')], { query: 'echo text' });
    expect(found.hits.map((hit) => hit.server)).toEqual(['big']);
    expect(found.errors).toEqual([{ source: 'tool:broken', error: expect.any(String) }]);
  });

  it('does not start a failing server again for every search, but does after the retry delay', async () => {
    const log = path.join(home, 'starts.log');
    let clock = 1_000_000;
    const { createCatalog } = await import('./catalog.js');
    const catalog = createCatalog({ file: path.join(home, 'acc.db'), now: () => clock, retryAfterMs: 30_000 });
    const gw = gateway({ catalog });
    // A command that exits at once never completes `initialize`.
    const dead: GatewayServerDef = {
      id: 'dead',
      source: 'tool',
      command: process.execPath,
      args: ['-e', `require('fs').appendFileSync(${JSON.stringify(log)}, 'x\\n')`],
      env: {},
    };
    expect((await gw.findMcp([dead], { query: 'a' })).errors).toHaveLength(1);
    expect((await gw.findMcp([dead], { query: 'a' })).errors).toHaveLength(1);
    expect(startsOf(log)).toBe(1);
    clock += 31_000;
    await gw.findMcp([dead], { query: 'a' });
    expect(startsOf(log)).toBe(2);
  });

  it('lists a server again when its config changed, and keeps the old rows when that fails', async () => {
    const gw = gateway();
    await gw.findMcp([server('big')], { query: 'echo text' });
    const broken: GatewayServerDef = { ...server('big'), command: path.join(home, 'gone') };
    const found = await gw.findMcp([broken], { query: 'echo text' });
    expect(found.hits.map((hit) => hit.tool)).toEqual(['echo_text']);
    expect(found.errors?.[0]?.source).toBe('tool:big');
  });

  it('lists a server again when the catalog is older than the TTL, behind the current answer', async () => {
    const log = path.join(home, 'starts.log');
    let clock = Date.now();
    const { createCatalog } = await import('./catalog.js');
    const catalog = createCatalog({ file: path.join(home, 'acc.db'), now: () => clock, ttlMs: 1000 });
    const gw = gateway({ catalog });
    const defs = [server('big', { FIXTURE_START_LOG: log })];
    await gw.findMcp(defs, { query: 'echo text' });
    clock += 5000;
    const stale = await gw.findMcp(defs, { query: 'echo text' });
    expect(stale.hits).toHaveLength(1);
    await catalog.settled();
    const db = openDatabase(path.join(home, 'acc.db'));
    const row = readGatewayServer(db, 'big');
    closeDatabase(db);
    expect(Date.parse(row?.listedAt as string)).toBeGreaterThanOrEqual(clock);
  });

  it('refreshes the catalog when a server sends tools/list_changed', async () => {
    const gw = gateway();
    const defs = [server('big')];
    expect((await gw.findMcp(defs, { query: 'late' })).hits).toEqual([]);
    await gw.callTool(defs, 'big', 'add_tool', {});
    await gw.catalog.settled();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await gw.catalog.settled();
    expect((await gw.findMcp(defs, { query: 'late' })).hits.map((hit) => hit.tool)).toEqual(['late_tool']);
  });

  it('refresh() lists again now, whatever the rows say', async () => {
    const log = path.join(home, 'starts.log');
    const gw = gateway();
    const defs = [server('big', { FIXTURE_START_LOG: log })];
    await gw.findMcp(defs, { query: 'echo text' });
    await gw.callTool(defs, 'big', 'add_tool', {});
    expect(await gw.refresh(defs, 'big')).toEqual([]);
    expect((await gw.findMcp(defs, { query: 'late' })).hits).toHaveLength(1);
    expect(startsOf(log)).toBe(1);
  });
});

describe('call_tool', () => {
  it('reuses the warm process that find_mcp started', async () => {
    const log = path.join(home, 'starts.log');
    const gw = gateway();
    const defs = [server('big', { FIXTURE_START_LOG: log })];
    await gw.findMcp(defs, { query: 'echo text' });
    const one = (await gw.callTool(defs, 'big', 'echo_text', { text: 'a' })) as { content: { text: string }[]; isError: boolean };
    const two = (await gw.callTool(defs, 'big', 'echo_text', { text: 'b' })) as { content: { text: string }[] };
    expect(one.content[0]?.text).toBe('echo:a');
    expect(one.isError).toBe(false);
    expect(two.content[0]?.text).toBe('echo:b');
    expect(startsOf(log)).toBe(1);
    expect(gw.pool.stats().live).toMatchObject([{ server: 'big', calls: 2 }]);
  });

  it('refuses a server that is not served, without throwing', async () => {
    const result = await gateway().callTool([server('big')], 'nope', 'echo_text', {});
    expect(result).toEqual({
      server: 'nope',
      tool: 'echo_text',
      refused: true,
      reason: 'Unknown or disabled gateway server: nope',
      approval: 'deny',
      servers: ['big'],
    });
  });

  it('returns a downstream error as isError content, and a failed start as error', async () => {
    const gw = gateway();
    const missing = (await gw.callTool([server('big')], 'big', 'no_such_tool', {})) as { isError?: boolean; error?: string };
    expect(missing.isError === true || typeof missing.error === 'string').toBe(true);
    const broken: GatewayServerDef = { id: 'broken', source: 'tool', command: path.join(home, 'gone'), args: [], env: {} };
    expect(await gw.callTool([broken], 'broken', 'x', {})).toMatchObject({ server: 'broken', tool: 'x', error: expect.any(String) });
  });

  it('restarts a server that crashed, and reports the call that was running when it died', async () => {
    const log = path.join(home, 'starts.log');
    const gw = gateway();
    const defs = [server('big', { FIXTURE_START_LOG: log, FIXTURE_CRASH_AFTER: '2' })];
    await gw.callTool(defs, 'big', 'echo_text', { text: '1' });
    await gw.callTool(defs, 'big', 'echo_text', { text: '2' });
    const crashed = (await gw.callTool(defs, 'big', 'echo_text', { text: '3' })) as { error?: string };
    expect(crashed.error).toBeTruthy();
    expect(startsOf(log)).toBe(1);
    await vi_waitFor(() => gw.pool.stats().live.length === 0);
    const again = (await gw.callTool(defs, 'big', 'echo_text', { text: '4' })) as { content: { text: string }[] };
    expect(again.content[0]?.text).toBe('echo:4');
    expect(startsOf(log)).toBe(2);
  });

  it('cuts a large result at the cap and says so', async () => {
    const gw = gateway({ maxResultBytes: 1000 });
    const defs = [server('big')];
    const small = (await gw.callTool(defs, 'big', 'big_text', { bytes: 100 })) as { truncated?: boolean };
    expect(small.truncated).toBeUndefined();
    const big = (await gw.callTool(defs, 'big', 'big_text', { bytes: 5000 })) as { content: { text: string }[]; truncated: boolean; originalBytes: number };
    expect(big.truncated).toBe(true);
    expect(big.originalBytes).toBeGreaterThan(5000);
    expect(Buffer.byteLength(big.content[0]?.text ?? '')).toBeLessThanOrEqual(1000);
  });

  it('passes the environment of the definition to the process and nothing from the machine settings', async () => {
    const gw = gateway();
    const defs = [server('big', { MY_FLAG: 'on' })];
    const shown = (await gw.callTool(defs, 'big', 'show_env', { name: 'MY_FLAG' })) as { content: { text: string }[] };
    expect(shown.content[0]?.text).toBe('MY_FLAG=on');
    process.env.GATEWAY_TEST_PARENT_ONLY = 'secret';
    try {
      const other = (await gw.callTool(defs, 'big', 'show_env', { name: 'GATEWAY_TEST_PARENT_ONLY' })) as { content: { text: string }[] };
      expect(other.content[0]?.text).toBe('GATEWAY_TEST_PARENT_ONLY=unset');
    } finally {
      delete process.env.GATEWAY_TEST_PARENT_ONLY;
    }
  });
});

describe('the old tools', () => {
  it('answer in their old shapes through the same catalog and pool', async () => {
    const log = path.join(home, 'starts.log');
    const gw = gateway();
    const defs = [server('big', { FIXTURE_START_LOG: log })];
    const searched = await gw.searchLegacy(defs, 'echo text');
    expect(searched).toEqual({
      results: [{ server: 'big', tool: 'echo_text', description: 'Echo the text it is given', inputSchema: expect.objectContaining({ type: 'object' }) }],
      servers: ['big'],
      errors: [],
    });
    const called = await gw.callLegacy(defs, 'big', 'echo_text', { text: 'hi' });
    expect(called).toEqual({ server: 'big', tool: 'echo_text', isError: false, content: [{ type: 'text', text: 'echo:hi' }] });
    expect(await gw.callLegacy(defs, 'nope', 'x', {})).toEqual({ error: 'Unknown or disabled gateway server: nope', servers: ['big'] });
    expect(startsOf(log)).toBe(1);
  });
});

describe('capContent', () => {
  it('returns a result that fits unchanged', () => {
    const content = [{ type: 'text', text: 'abc' }];
    expect(capContent(content, 100)).toMatchObject({ content, truncated: false });
  });

  it('cuts text at a character boundary and drops what is left over with a note', () => {
    const capped = capContent(
      [
        { type: 'text', text: 'é'.repeat(100) },
        { type: 'text', text: 'more' },
      ],
      50
    );
    expect(capped.truncated).toBe(true);
    const items = capped.content as { type: string; text: string }[];
    expect(Buffer.byteLength(items[0]?.text ?? '')).toBeLessThanOrEqual(51);
    expect(items[0]?.text).not.toContain('\uFFFD');
    expect(items.at(-1)?.text).toContain('1 more item omitted');
  });

  it('keeps an image that fits and replaces one that does not', () => {
    const image = { type: 'image', data: 'a'.repeat(300), mimeType: 'image/png' };
    expect((capContent([{ type: 'text', text: 'x'.repeat(500) }, image], 2000).content as unknown[])[1]).toEqual(image);
    const capped = capContent([image, { type: 'text', text: 'x'.repeat(2000) }], 200).content as { type: string; text: string }[];
    expect(capped[0]?.text).toMatch(/^\[image omitted: \d+ bytes does not fit in the 200 byte limit\]$/);
  });

  it('wraps a result that is not a content list', () => {
    const capped = capContent({ big: 'x'.repeat(500) }, 100);
    expect(capped.truncated).toBe(true);
    expect((capped.content as { type: string }[])[0]?.type).toBe('text');
  });
});

async function vi_waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('condition not met');
}

it('refuses without an approver, accepts a dashboard grant and cancels expired cards', async () => {
  writeGatewayPolicy(home, {});
  const defs = [server('big')];
  const gw = gateway();
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    const call = () => gw.callTool(defs, 'big', 'read_data', {}, 'app');
    expect(await call()).toMatchObject({
      refused: true,
      approval: 'ask',
      reason: expect.stringContaining('acc gateway policy set big/read_data allow --workspace app'),
    });
    writeBrokerBeat(db, { beatAt: Date.now(), pid: 1, maxHosts: 6, liveHosts: 1 });
    const pending = call();
    const card = await vi.waitFor(
      () => {
        const card = listAcpPermissions(db, { status: 'pending' })[0];
        expect(card?.kind).toBe('gateway');
        return card!;
      },
      { timeout: 5000 }
    );
    decideAcpPermission(db, card.id, 'allow_session', 'web');
    expect(await pending).toMatchObject({ isError: false });
    expect(await call()).toMatchObject({ isError: false });
    expect((await gw.findMcp(defs, { query: 'read data' }, 'app')).hits[0]?.approval).toBe('allow');
    expect(await gateway({ approvalMs: 0 }).callTool(defs, 'big', 'read_data', {}, 'app')).toMatchObject({ refused: true });
    expect(listAcpPermissions(db, { status: 'pending' })).toHaveLength(0);
    expect(gatewayCalls(db)).toMatchObject([
      { decidedBy: 'no-approver' },
      { decidedBy: 'card', permissionId: card.id },
      { decidedBy: 'session' },
      { decidedBy: 'timeout' },
    ]);
  } finally {
    closeDatabase(db);
  }
});
