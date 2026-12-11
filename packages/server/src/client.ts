import { hc } from 'hono/client';
import type { AppType } from './app.js';

/** Create a server-side client; keep the credential out of browser bundles and URLs. */
export function createLocalServerClient(origin: string, token: string) {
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
  return hc<AppType>(url.origin, { headers: { authorization: `Bearer ${token}` } });
}

export { assertCompatibleServer, type ExpectedServerIdentity } from './compatibility.js';
