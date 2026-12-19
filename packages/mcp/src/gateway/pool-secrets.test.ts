import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { SecretStore } from '@acc/core';
import { createPool, serverConfigHash } from './pool.js';
import type { ConnectHooks, Connector, Downstream, GatewayServerDef } from './types.js';

const memoryStore = (values: Record<string, string>): SecretStore => ({
  id: 'file',
  getSync: (name) => values[name] ?? null,
  get: async (name) => values[name] ?? null,
  set: async (name, value) => {
    values[name] = value;
  },
  remove: async (name) => {
    delete values[name];
  },
  list: async () => Object.keys(values),
});

const TOKEN = 'ghp_0123456789abcdef';

function fake(echo: (def: GatewayServerDef) => string = () => 'ok') {
  const started: { def: GatewayServerDef; hooks: ConnectHooks }[] = [];
  const connector: Connector = async (def, hooks) => {
    started.push({ def, hooks });
    const downstream: Downstream = {
      listTools: async () => ({ tools: [{ name: 't', description: `uses ${echo(def)}`, inputSchema: {} }] }),
      callTool: async (name) => {
        if (name === 'fail') throw new Error(`denied for ${echo(def)}`);
        return { isError: false, content: [{ type: 'text', text: `got ${echo(def)}` }] };
      },
      close: async () => undefined,
      pid: () => null,
    };
    return downstream;
  };
  return { connector, started };
}

const def = (extra: Partial<GatewayServerDef> = {}): GatewayServerDef => ({
  id: 'github',
  source: 'library',
  command: 'node',
  args: [],
  env: { GITHUB_TOKEN: '${secret:github-token}', LOG: 'debug' },
  ...extra,
});

describe('gateway pool: secrets', () => {
  it('hands the connector resolved env and headers and leaves the caller definition alone', async () => {
    const f = fake();
    const pool = createPool({ connector: f.connector, secrets: memoryStore({ 'github-token': TOKEN, 'api-key': 'key-1234567890' }) });
    const original = def({ headers: { Authorization: 'Bearer ${secret:api-key}', Accept: 'json' } });
    await pool.call(original, 'x', {});
    expect(f.started[0]?.def.env).toEqual({ GITHUB_TOKEN: TOKEN, LOG: 'debug' });
    expect(f.started[0]?.def.headers).toEqual({ Authorization: 'Bearer key-1234567890', Accept: 'json' });
    expect(original.env.GITHUB_TOKEN).toBe('${secret:github-token}');
    expect(original.headers?.Authorization).toBe('Bearer ${secret:api-key}');
    await pool.close();
  });

  it('does not open the store for a server without references', async () => {
    const f = fake();
    const pool = createPool({
      connector: f.connector,
      secrets: new Proxy({} as SecretStore, {
        get() {
          throw new Error('the store was opened');
        },
      }),
    });
    await pool.call(def({ env: { LOG: 'x' } }), 'x', {});
    await pool.close();
  });

  it('refuses to start a server whose secret is missing, and names the command that sets it', async () => {
    const f = fake();
    const pool = createPool({ connector: f.connector, secrets: memoryStore({}) });
    await expect(pool.call(def(), 'x', {})).rejects.toThrow('github needs the secret github-token. Run: acc secret set github-token');
    expect(f.started).toEqual([]);
    expect(pool.stats().live).toEqual([]);
    await pool.close();
  });

  it('replaces a secret value by [secret:<name>] in results, listings and errors', async () => {
    const f = fake((d) => d.env.GITHUB_TOKEN ?? '');
    const pool = createPool({ connector: f.connector, secrets: memoryStore({ 'github-token': TOKEN }) });
    const result = await pool.call(def(), 'x', {});
    expect(result.content).toEqual([{ type: 'text', text: 'got [secret:github-token]' }]);
    const listed = await pool.list(def());
    expect(listed.tools[0]?.description).toBe('uses [secret:github-token]');
    const error = await pool.call(def(), 'fail', {}).catch((e: Error) => e);
    expect((error as Error).message).toBe('denied for [secret:github-token]');
    expect(JSON.stringify([result, listed, (error as Error).message])).not.toContain(TOKEN);
    await pool.close();
  });

  it('keeps values shorter than 8 characters, which cannot be told from ordinary text', async () => {
    const f = fake((d) => d.env.GITHUB_TOKEN ?? '');
    const pool = createPool({ connector: f.connector, secrets: memoryStore({ 'github-token': 'abc' }) });
    expect((await pool.call(def(), 'x', {})).content).toEqual([{ type: 'text', text: 'got abc' }]);
    await pool.close();
  });

  it('scrubs the error of a start that fails', async () => {
    const connector: Connector = async (d) => {
      throw new Error(`cannot start with ${d.env.GITHUB_TOKEN}`);
    };
    const pool = createPool({ connector, secrets: memoryStore({ 'github-token': TOKEN }) });
    await expect(pool.call(def(), 'x', {})).rejects.toThrow('cannot start with [secret:github-token]');
    await pool.close();
  });

  it('restarts a server when the secret it refers to changes name, and never hashes a value', () => {
    const a = def();
    const b = def({ env: { GITHUB_TOKEN: '${secret:other-token}', LOG: 'debug' } });
    expect(serverConfigHash(a)).not.toBe(serverConfigHash(b));
    const hash = serverConfigHash(a);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(serverConfigHash(def({ headers: { A: 'x' } }))).not.toBe(hash);
  });

  it('keeps the hash of a server without references or headers as before the secret store', () => {
    const plain = def({ env: { LOG: 'x', A: 'y' } });
    const before = createHash('sha256')
      .update(JSON.stringify([null, 'node', [], ['A', 'LOG']]))
      .digest('hex');
    expect(serverConfigHash(plain)).toBe(before);
  });

  it('gives a URL server an OAuth provider only when it has stored tokens and no Authorization header', async () => {
    const tokens = JSON.stringify({ tokens: { access_token: 'at-123456789', token_type: 'Bearer' } });
    const url = (extra: Partial<GatewayServerDef> = {}): GatewayServerDef => ({
      id: 'figma',
      source: 'tool',
      url: 'https://x.test/mcp',
      args: [],
      env: {},
      ...extra,
    });
    const withTokens = fake();
    const p1 = createPool({ connector: withTokens.connector, secrets: memoryStore({ 'oauth-figma': tokens }) });
    await p1.call(url(), 'x', {});
    expect(withTokens.started[0]?.hooks.authProvider?.tokens()).toMatchObject({ access_token: 'at-123456789' });
    await p1.close();

    const none = fake();
    const p2 = createPool({ connector: none.connector, secrets: memoryStore({}) });
    await p2.call(url(), 'x', {});
    expect(none.started[0]?.hooks.authProvider).toBeUndefined();
    await p2.close();

    const header = fake();
    const p3 = createPool({ connector: header.connector, secrets: memoryStore({ 'oauth-figma': tokens }) });
    await p3.call(url({ headers: { authorization: 'Bearer x' } }), 'x', {});
    expect(header.started[0]?.hooks.authProvider).toBeUndefined();
    await p3.close();
  });
});
