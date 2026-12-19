import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { SecretStore } from '@acc/core';
import { createStoredOAuthProvider, loginGatewayServer, oauthSecretName, readOAuthState, signInCommand, storedProviderFor } from './oauth.js';
import { createPool } from './pool.js';
import type { GatewayServerDef } from './types.js';

const memoryStore = (values: Record<string, string> = {}): SecretStore => ({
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

const ACCESS = 'access-token-0123456789';

/** An MCP server over HTTP that wants a bearer token, with the OAuth endpoints a client needs to get one. */
async function fakeOAuthServer() {
  const seen = { registered: 0, authorized: 0, tokenRequests: [] as URLSearchParams[], refuse: false };
  let origin = '';
  const body = async (req: IncomingMessage): Promise<string> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk as Buffer));
    return Buffer.concat(chunks).toString('utf8');
  };
  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', origin);
      const json = (status: number, data: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      };
      if (url.pathname === '/.well-known/oauth-authorization-server')
        return json(200, {
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
        });
      if (url.pathname === '/register') {
        seen.registered += 1;
        return json(201, { ...(JSON.parse(await body(req)) as object), client_id: 'client-1' });
      }
      if (url.pathname === '/authorize') {
        seen.authorized += 1;
        const back = new URL(url.searchParams.get('redirect_uri') ?? '');
        if (seen.refuse) back.searchParams.set('error', 'access_denied');
        else back.searchParams.set('code', 'code-1');
        back.searchParams.set('state', url.searchParams.get('state') ?? '');
        res.writeHead(302, { location: back.toString() }).end();
        return;
      }
      if (url.pathname === '/token') {
        const form = new URLSearchParams(await body(req));
        seen.tokenRequests.push(form);
        return json(200, { access_token: ACCESS, token_type: 'Bearer', refresh_token: 'refresh-token-0123456789', expires_in: 3600 });
      }
      if (url.pathname === '/mcp') {
        if (req.headers.authorization !== `Bearer ${ACCESS}`) {
          res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer' }).end('{"error":"unauthorized"}');
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405).end();
          return;
        }
        const mcp = new McpServer({ name: 'oauth-fixture', version: '1.0.0' });
        mcp.registerTool('ping', { description: 'Reply with pong', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: 'pong' }] }));
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        await mcp.connect(transport);
        await transport.handleRequest(req, res, JSON.parse(await body(req)) as unknown);
        return;
      }
      res.writeHead(404).end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    seen,
    def: { id: 'hosted', source: 'tool', url: `${origin}/mcp`, args: [], env: {} } as GatewayServerDef,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** The browser: follow the sign-in page to the redirect, which lands on the loopback listener of the login. */
const browser = async (url: string): Promise<void> => {
  const page = await fetch(url, { redirect: 'manual' });
  const back = page.headers.get('location');
  if (back) await fetch(back);
};

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

describe('OAuth sign-in for gateway servers', () => {
  it('names the entry oauth-<server> and the command that signs in', () => {
    expect(oauthSecretName('figma')).toBe('oauth-figma');
    expect(signInCommand('figma')).toBe('acc gateway login figma');
  });

  it('keeps client, tokens and verifier in one store entry and refuses a sign-in it was not asked to start', async () => {
    const values: Record<string, string> = {};
    const store = memoryStore(values);
    const provider = await createStoredOAuthProvider('figma', store);
    expect(provider.tokens()).toBeUndefined();
    await provider.saveClientInformation?.({ client_id: 'c1' });
    await provider.saveCodeVerifier('verifier-1');
    expect(provider.codeVerifier()).toBe('verifier-1');
    await provider.saveTokens({ access_token: 'at', token_type: 'Bearer' });
    const state = await readOAuthState(store, 'figma');
    expect(state).toEqual({ clientInformation: { client_id: 'c1' }, tokens: { access_token: 'at', token_type: 'Bearer' } });
    expect(Object.keys(values)).toEqual(['oauth-figma']);
    const again = await createStoredOAuthProvider('figma', store);
    expect(again.tokens()).toMatchObject({ access_token: 'at' });
    await expect(again.redirectToAuthorization(new URL('https://x.test/authorize'))).rejects.toThrow('Run: acc gateway login figma');
  });

  it('ignores a damaged entry', async () => {
    expect(await readOAuthState(memoryStore({ 'oauth-figma': '{broken' }), 'figma')).toBeNull();
    expect(await readOAuthState(memoryStore({ 'oauth-figma': '[1]' }), 'figma')).toBeNull();
    expect(
      await storedProviderFor({ id: 'figma', source: 'tool', url: 'https://x.test', args: [], env: {} }, memoryStore({ 'oauth-figma': '{}' }))
    ).toBeUndefined();
  });

  it('signs in through the browser, keeps the tokens in the store, and the pool then connects with them', async () => {
    const remote = await fakeOAuthServer();
    closers.push(remote.close);
    const store = memoryStore();

    // Before the login the pool reports the command that fixes it, and does not register a client.
    const before = createPool({ secrets: store });
    await expect(before.list(remote.def)).rejects.toThrow('hosted needs sign-in. Run: acc gateway login hosted');
    await before.close();
    expect(remote.seen.registered).toBe(0);

    const lines: string[] = [];
    const result = await loginGatewayServer(remote.def, store, { open: browser, log: (line) => lines.push(line), timeoutMs: 10_000 });
    expect(result).toEqual({ server: 'hosted', tools: 1 });
    expect(lines.join('\n')).toContain(`${remote.origin}/authorize`);
    expect(remote.seen.registered).toBe(1);
    expect(remote.seen.tokenRequests[0]?.get('grant_type')).toBe('authorization_code');
    expect(remote.seen.tokenRequests[0]?.get('code')).toBe('code-1');
    expect(remote.seen.tokenRequests[0]?.get('code_verifier')).toBeTruthy();
    const state = await readOAuthState(store, 'hosted');
    expect(state?.tokens?.access_token).toBe(ACCESS);
    expect(state?.codeVerifier).toBeUndefined();

    const after = createPool({ secrets: store });
    const listed = await after.list(remote.def);
    expect(listed.tools.map((tool) => tool.name)).toEqual(['ping']);
    expect((await after.call(remote.def, 'ping', {})).content).toEqual([{ type: 'text', text: 'pong' }]);
    await after.close();

    // Signed in already: no second trip to the browser.
    const authorized = remote.seen.authorized;
    expect(await loginGatewayServer(remote.def, store, { open: browser, timeoutMs: 10_000 })).toEqual({ server: 'hosted', tools: 1 });
    expect(remote.seen.authorized).toBe(authorized);
  }, 30_000);

  it('fails clearly when the person refuses, and leaves no tokens', async () => {
    const remote = await fakeOAuthServer();
    closers.push(remote.close);
    remote.seen.refuse = true;
    const store = memoryStore();
    await expect(loginGatewayServer(remote.def, store, { open: browser, timeoutMs: 10_000 })).rejects.toThrow('access_denied');
    expect((await readOAuthState(store, 'hosted'))?.tokens).toBeUndefined();
  }, 30_000);

  it('gives up when no browser comes back', async () => {
    const remote = await fakeOAuthServer();
    closers.push(remote.close);
    await expect(loginGatewayServer(remote.def, memoryStore(), { open: () => undefined, timeoutMs: 300 })).rejects.toThrow('No sign-in came back in time');
  }, 30_000);

  it('refuses a server without a URL', async () => {
    await expect(loginGatewayServer({ id: 'local', source: 'tool', command: 'node', args: [], env: {} }, memoryStore())).rejects.toThrow('not a URL server');
  });
});
