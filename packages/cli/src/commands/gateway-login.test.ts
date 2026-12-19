import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { secretStore, type SecretStore } from '@acc/core';
import { gatewayLogin, gatewayRun } from './gateway.js';

let home = '';
let before: string | undefined;
let store: SecretStore;
let remote: Server | null = null;

beforeEach(() => {
  before = process.env.ACC_HOME;
  home = mkdtempSync(path.join(tmpdir(), 'acc-gateway-login-'));
  process.env.ACC_HOME = home;
  store = secretStore({ home, backend: 'file' });
});
afterEach(() => {
  remote?.closeAllConnections();
  remote?.close();
  remote = null;
  if (before === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = before;
  rmSync(home, { recursive: true, force: true });
});

describe('acc gateway login', () => {
  it('needs exactly one valid server id', async () => {
    for (const args of [[], ['a', 'b'], ['Bad Id'], ['../x']]) await expect(gatewayLogin(args, { store })).rejects.toThrow('Usage: acc gateway login <server>');
  });

  it('refuses a server that is unknown or has no URL', async () => {
    mkdirSync(path.join(home, 'library', 'mcp'), { recursive: true });
    writeFileSync(path.join(home, 'library', 'mcp', 'servers.yaml'), 'servers:\n  local:\n    command: node\n');
    await expect(gatewayLogin(['nope'], { store })).rejects.toThrow('Only a URL server can sign in with OAuth');
    await expect(gatewayLogin(['local'], { store })).rejects.toThrow('Only a URL server can sign in with OAuth');
  });

  it('takes the server from the library and says where the tokens are, without a browser when none is asked', async () => {
    // A server that wants no sign-in at all: the login connects, lists and finishes without a browser.
    remote = createServer((req, res) => {
      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk as Buffer));
        if (req.method !== 'POST') return void res.writeHead(405).end();
        const message = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id?: number; method: string; params?: { protocolVersion?: string } };
        if (message.id === undefined) return void res.writeHead(202).end();
        const result =
          message.method === 'initialize'
            ? { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'open', version: '1.0.0' } }
            : { tools: [{ name: 'ping', description: 'pong', inputSchema: { type: 'object' } }] };
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
      })();
    });
    await new Promise<void>((resolve) => remote?.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${((remote as Server).address() as AddressInfo).port}/mcp`;
    mkdirSync(path.join(home, 'library', 'mcp'), { recursive: true });
    writeFileSync(path.join(home, 'library', 'mcp', 'servers.yaml'), `servers:\n  open-server:\n    url: ${url}\n`);
    const opened: string[] = [];
    const out = await gatewayRun(['login', 'open-server'], { store, open: (page) => void opened.push(page), log: () => undefined });
    expect(out).toBe('Signed in to open-server (1 tools). The tokens are in the secret store as oauth-open-server.\n');
    expect(opened).toEqual([]);
  }, 30_000);

  it('leaves the other subcommands to gatewayCommand', async () => {
    expect(await gatewayRun(['policy', 'list'])).toContain('write: ask');
  });
});
