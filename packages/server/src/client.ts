import { hc } from 'hono/client';
import type { AppType } from './app.js';
import { assertCompatibleServer, type ExpectedServerIdentity } from './compatibility.js';

/** Create a server-side client; keep the credential out of browser bundles and URLs. */
export function createLocalServerClient(origin: string, token: string, fetcher?: typeof fetch) {
  const url = new URL(origin);
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('Local server origin must be an HTTP loopback origin');
  }
  if (!token) throw new Error('A server token is required');
  return hc<AppType>(url.origin, { headers: { authorization: `Bearer ${token}`, 'x-acc-request': '1' }, ...(fetcher ? { fetch: fetcher } : {}) });
}

/** Authenticate and check the server identity before handing the client to a caller. */
export async function connectLocalServer(origin: string, token: string, expected: ExpectedServerIdentity) {
  const client = createLocalServerClient(origin, token);
  const response = await client.api.v1.health.$get();
  if (!response.ok) throw new Error(`Local server health check failed (${response.status}); check the server credential`);
  let health: unknown;
  try {
    health = await response.json();
  } catch {
    throw new Error('Invalid local server health response; restart the server');
  }
  assertCompatibleServer(health, expected);
  if (!('status' in health) || health.status !== 'ok') {
    throw new Error('Local server is not healthy; restart the server');
  }
  return client;
}

export { assertCompatibleServer, type ExpectedServerIdentity } from './compatibility.js';
