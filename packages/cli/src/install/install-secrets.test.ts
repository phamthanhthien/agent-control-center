import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InstallError, loadMcpServers, secretStore, type McpServer, type SecretStore } from '@acc/core';
import { credentialKeysOf, moveServerSecrets } from './secrets.js';
import { buildPreview, installPrepared, prepareInstall, type InstallContext } from './service.js';

const GITHUB = 'ghp_0123456789abcdefghijklmnopqrstuvwxyz';

let home = '';
let accRoot = '';
let store: SecretStore;
let ctx: InstallContext;
let before: string | undefined;

const memory = (values: Record<string, string>): SecretStore => ({
  id: 'file',
  getSync: (name) => values[name] ?? null,
  get: async (name) => values[name] ?? null,
  set: async (name, value) => {
    values[name] = value;
  },
  remove: async (name) => {
    delete values[name];
  },
  list: async () => Object.keys(values).sort(),
});

beforeEach(() => {
  before = process.env.ACC_HOME;
  home = mkdtempSync(path.join(tmpdir(), 'acc-install-secret-home-'));
  process.env.ACC_HOME = home;
  accRoot = mkdtempSync(path.join(tmpdir(), 'acc-install-secret-root-'));
  writeFileSync(
    path.join(accRoot, 'acc.config.yaml'),
    'schemaVersion: 1\nrulesVersion: 0.0.1\nowner: me\nsource: { type: local }\ntargets:\n  - { id: cursor, use: "builtin:cursor", enabled: true }\n'
  );
  store = secretStore({ home, backend: 'file' });
  ctx = { home, accRoot, secrets: store };
});
afterEach(() => {
  if (before === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = before;
  rmSync(home, { recursive: true, force: true });
  rmSync(accRoot, { recursive: true, force: true });
});

const server = (extra: Partial<McpServer>): McpServer => ({ id: 'github', command: 'npx', args: ['-y', 'server-github'], ...extra });

describe('moving credentials of an MCP server into the store', () => {
  it('moves values under credential keys and values that look like secrets, and keeps the rest', async () => {
    const s = memory({});
    const result = await moveServerSecrets(
      server({
        env: {
          GITHUB_PERSONAL_ACCESS_TOKEN: 'plain-token-value',
          LOG_LEVEL: 'debug',
          ANY_NAME: GITHUB,
          FROM_AGENT: '${GITHUB_TOKEN}',
          REF: '${secret:kept}',
          EMPTY: '',
        },
        headers: { Authorization: 'Bearer abc.def.ghi-123456', Accept: 'application/json' },
      }),
      s
    );
    expect(result.server.env).toEqual({
      GITHUB_PERSONAL_ACCESS_TOKEN: '${secret:github-github-personal-access-token}',
      LOG_LEVEL: 'debug',
      ANY_NAME: '${secret:github-any-name}',
      FROM_AGENT: '${GITHUB_TOKEN}',
      REF: '${secret:kept}',
      EMPTY: '',
    });
    expect(result.server.headers).toEqual({ Authorization: '${secret:github-authorization}', Accept: 'application/json' });
    expect(result.moved.map((item) => `${item.field}:${item.key}`)).toEqual(['env:GITHUB_PERSONAL_ACCESS_TOKEN', 'env:ANY_NAME', 'headers:Authorization']);
    expect(await s.get('github-github-personal-access-token')).toBe('plain-token-value');
    expect(await s.get('github-any-name')).toBe(GITHUB);
    expect(JSON.stringify(result)).not.toContain('plain-token-value');
  });

  it('reuses a name that holds the same value and picks a free one for a different value', async () => {
    const s = memory({ 'github-token': 'same-value-1', 'github-api-key': 'someone-elses-1' });
    const first = await moveServerSecrets(server({ env: { TOKEN: 'same-value-1', API_KEY: 'new-value-12' } }), s);
    expect(first.server.env).toEqual({ TOKEN: '${secret:github-token}', API_KEY: '${secret:github-api-key-2}' });
    expect(await s.get('github-api-key')).toBe('someone-elses-1');
    expect(await s.get('github-api-key-2')).toBe('new-value-12');
  });

  it('returns the server unchanged when there is nothing to move', async () => {
    const s = memory({});
    const input = server({ env: { LOG: 'x' } });
    const result = await moveServerSecrets(input, s);
    expect(result.server).toEqual(input);
    expect(result.moved).toEqual([]);
    expect(await s.list()).toEqual([]);
  });

  it('stops with an InstallError, and no value in the message, when the store cannot take it', async () => {
    const broken: SecretStore = { ...memory({}), set: async () => Promise.reject(new Error('backend down for plain-token-value')) };
    const error = await moveServerSecrets(server({ env: { TOKEN: 'plain-token-value' } }), broken).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InstallError);
    expect((error as Error).message).not.toContain('plain-token-value');
    const multi = await moveServerSecrets(server({ env: { TOKEN: 'line1\nline2' } }), store).catch((e: unknown) => e);
    expect((multi as Error).message).toContain('single line');
  });

  it('lists credential keys for the preview', () => {
    expect(credentialKeysOf(server({ env: { TOKEN: 'x', LOG: 'y' }, headers: { 'X-Api-Key': 'z' } }))).toEqual(['TOKEN', 'X-Api-Key']);
  });
});

describe('quick install of an MCP server with credentials', () => {
  const json = JSON.stringify({ mcpServers: { github: { command: 'npx', args: ['-y', 'server-github'], env: { GITHUB_TOKEN: GITHUB, LOG: 'debug' } } } });

  it('warns in the preview, writes only a reference to the library and tells what moved', async () => {
    const prepared = await prepareInstall({ text: json }, ctx);
    const preview = buildPreview(prepared, ctx);
    expect(preview.items[0]?.warnings).toEqual(['Moves GITHUB_TOKEN into the secret store and keeps a reference in the config.']);

    const dry = await installPrepared(prepared, { scope: 'global', loadMode: 'always', dryRun: true }, ctx);
    expect(dry.dryRun).toBe(true);
    expect(await store.list()).toEqual([]);

    const result = await installPrepared(prepared, { scope: 'global', loadMode: 'always' }, ctx);
    expect(result.messages).toContain('Moved GITHUB_TOKEN of github to the secret store as github-github-token.');
    expect(JSON.stringify(result)).not.toContain(GITHUB);
    expect(await store.get('github-github-token')).toBe(GITHUB);
    expect(loadMcpServers(accRoot)).toEqual([
      { id: 'github', command: 'npx', args: ['-y', 'server-github'], env: { GITHUB_TOKEN: '${secret:github-github-token}', LOG: 'debug' } },
    ]);

    // The value is nowhere under the library folder or the ledger.
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'secrets') walk(full);
        } else files.push(full);
      }
    };
    mkdirSync(home, { recursive: true });
    walk(home);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(readFileSync(file).toString('latin1'), file).not.toContain(GITHUB);
  });

  it('installs nothing when the value cannot be stored', async () => {
    const prepared = await prepareInstall({ text: json }, { ...ctx, secrets: { ...memory({}), set: async () => Promise.reject(new Error('locked')) } });
    await expect(
      installPrepared(
        prepared,
        { scope: 'global', loadMode: 'always' },
        { ...ctx, secrets: { ...memory({}), set: async () => Promise.reject(new Error('locked')) } }
      )
    ).rejects.toThrow('Nothing was installed');
    expect(loadMcpServers(accRoot)).toEqual([]);
  });
});
