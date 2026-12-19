import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { validSecretName, type SecretStore } from '@acc/core';
import type { GatewayServerDef } from './types.js';

/*
 * OAuth servers of docs/design/tool-gateway.md §9.5 (Figma, for one). Behind the gateway the agent cannot run the
 * browser flow for ACC's client, so `acc gateway login <server>` runs it once and keeps the result in the secret store
 * under `oauth-<server>`: the client registration, the tokens and, while a login runs, the PKCE verifier. One JSON line
 * per server, so a single store entry is read and written at a time.
 */

export const oauthSecretName = (server: string): string => `oauth-${server}`;

export const signInCommand = (server: string): string => `acc gateway login ${server}`;

/** The error `find_mcp` shows for a server that needs a sign-in. */
export function signInError(server: string): Error {
  return new Error(`${server} needs sign-in. Run: ${signInCommand(server)}`);
}

/** True for what an HTTP server answers when it wants a token (HTTP 401, or the SDK's own `UnauthorizedError`). */
export function isUnauthorized(error: unknown): boolean {
  return error instanceof UnauthorizedError || (error instanceof StreamableHTTPError && error.code === 401);
}

interface OAuthState {
  clientInformation?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  codeVerifier?: string;
}

export async function readOAuthState(store: SecretStore, server: string): Promise<OAuthState | null> {
  const name = oauthSecretName(server);
  if (!validSecretName(name)) return null;
  const raw = await store.get(name);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as OAuthState) : null;
  } catch {
    return null;
  }
}

export interface StoredProviderOptions {
  /** Where the browser comes back to. Only a login has one. */
  redirectUrl?: string;
  /** Sends the person to the sign-in page. Without it a sign-in is refused with `acc gateway login <server>`. */
  onRedirect?: (url: URL) => void | Promise<void>;
  /** The `state` the callback must return. */
  state?: string;
}

/** The SDK's OAuth client provider, over one entry of the secret store. */
export async function createStoredOAuthProvider(server: string, store: SecretStore, options: StoredProviderOptions = {}): Promise<OAuthClientProvider> {
  const name = oauthSecretName(server);
  if (!validSecretName(name)) throw new Error(`"${server}" is too long to keep an OAuth sign-in for.`);
  const state: OAuthState = (await readOAuthState(store, server)) ?? {};
  const persist = async (): Promise<void> => store.set(name, JSON.stringify(state));
  const redirectUrl = options.redirectUrl;
  return {
    get redirectUrl() {
      return redirectUrl;
    },
    get clientMetadata() {
      return {
        client_name: 'Agent Control Center',
        redirect_uris: redirectUrl ? [redirectUrl] : [],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      };
    },
    ...(options.state ? { state: () => options.state as string } : {}),
    clientInformation: () => state.clientInformation,
    async saveClientInformation(info) {
      state.clientInformation = info;
      await persist();
    },
    tokens: () => state.tokens,
    async saveTokens(tokens) {
      state.tokens = tokens;
      delete state.codeVerifier;
      await persist();
    },
    async redirectToAuthorization(url) {
      if (!options.onRedirect) throw signInError(server);
      await options.onRedirect(url);
    },
    async saveCodeVerifier(verifier) {
      state.codeVerifier = verifier;
      await persist();
    },
    codeVerifier() {
      if (!state.codeVerifier) throw new Error('No code verifier is saved.');
      return state.codeVerifier;
    },
  };
}

/** A provider for a pool start: only when this server has stored tokens, so an unsigned server is never registered as a client. */
export async function storedProviderFor(def: GatewayServerDef, store: SecretStore): Promise<OAuthClientProvider | undefined> {
  if (!def.url) return undefined;
  const hasAuthorization = Object.keys(def.headers ?? {}).some((key) => key.toLowerCase() === 'authorization');
  if (hasAuthorization) return undefined;
  const state = await readOAuthState(store, def.id);
  return state?.tokens ? createStoredOAuthProvider(def.id, store) : undefined;
}

/* ------------------------------------------------------------------------------------------------------- login */

export interface LoginOptions {
  /** Opens the sign-in page. Default: print the URL only. */
  open?: (url: string) => void | Promise<void>;
  log?: (line: string) => void;
  /** Give up waiting for the browser after this long. Default 5 minutes. */
  timeoutMs?: number;
}

export interface LoginResult {
  server: string;
  tools: number;
}

const PAGE = (text: string): string =>
  `<!doctype html><meta charset="utf-8"><title>ACC</title><body style="font-family:system-ui;margin:3rem"><p>${text}</p></body>`;

interface Callback {
  redirectUrl: string;
  /** Resolves with the authorization code. */
  code: Promise<string>;
  close(): void;
}

/** A loopback listener for the one redirect of a sign-in. It answers nothing else. */
async function listenForCallback(state: string, timeoutMs: number): Promise<Callback> {
  let finish!: (code: string) => void;
  let fail!: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  code.catch(() => undefined);
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/callback') {
      res.writeHead(404).end();
      return;
    }
    const error = url.searchParams.get('error');
    const got = url.searchParams.get('code');
    if (url.searchParams.get('state') !== state || (!got && !error)) {
      res.writeHead(400, { 'content-type': 'text/html' }).end(PAGE('This sign-in link is not valid.'));
      return;
    }
    if (error || !got) {
      res.writeHead(400, { 'content-type': 'text/html' }).end(PAGE('Sign-in was refused. You can close this tab.'));
      fail(new Error(`The server refused the sign-in: ${error ?? 'no code'}`));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE('Signed in. You can close this tab and go back to the terminal.'));
    finish(got);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const timer = setTimeout(() => fail(new Error('No sign-in came back in time.')), timeoutMs);
  timer.unref?.();
  return {
    redirectUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`,
    code,
    close: () => {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections?.();
    },
  };
}

const newClient = (): Client => new Client({ name: 'agent-control-center-gateway', version: '0.0.0' });

/**
 * `acc gateway login <server>`: sign in to an OAuth server through the browser and keep the tokens in the store.
 * The sign-in page is opened with `options.open`; the callback is a loopback listener on 127.0.0.1 that lives until
 * the code arrives. A server that already accepts the stored tokens is not asked again.
 */
export async function loginGatewayServer(def: GatewayServerDef, store: SecretStore, options: LoginOptions = {}): Promise<LoginResult> {
  if (!def.url) throw new Error(`${def.id} is not a URL server: there is nothing to sign in to.`);
  const state = randomBytes(16).toString('hex');
  const callback = await listenForCallback(state, options.timeoutMs ?? 5 * 60_000);
  const log = options.log ?? (() => undefined);
  try {
    const provider = await createStoredOAuthProvider(def.id, store, {
      redirectUrl: callback.redirectUrl,
      state,
      onRedirect: async (url) => {
        log(`Opening the sign-in page for ${def.id}. If nothing opens, go to:\n${url.toString()}`);
        await options.open?.(url.toString());
      },
    });
    const connect = async (): Promise<Client> => {
      const client = newClient();
      await client.connect(new StreamableHTTPClientTransport(new URL(def.url as string), { authProvider: provider }));
      return client;
    };
    let client: Client;
    try {
      client = await connect();
    } catch (error) {
      if (!isUnauthorized(error)) throw error;
      // The SDK has sent the person to the sign-in page. Wait for the code, hand it over, connect again.
      const code = await callback.code;
      const transport = new StreamableHTTPClientTransport(new URL(def.url), { authProvider: provider });
      await transport.finishAuth(code);
      client = newClient();
      await client.connect(transport);
    }
    try {
      const listed = await client.listTools(undefined, { timeout: 30_000 });
      return { server: def.id, tools: listed.tools.length };
    } finally {
      await client.close().catch(() => undefined);
    }
  } finally {
    callback.close();
  }
}
