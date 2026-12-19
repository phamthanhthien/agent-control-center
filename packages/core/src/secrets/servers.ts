import type { McpServer } from '../config/load.js';
import { secretRefNamesOf, substituteSecretRefs } from './refs.js';
import type { SecretStore } from './store.js';

/*
 * Servers that the agent starts itself (a server without `gateway: true`) cannot ask ACC for a secret at start, so the
 * agent's MCP file has to carry the value. That is the exception of docs/design/tool-gateway.md §9.3: it holds for
 * files ACC keeps out of git (`delivery: local`, the user-level files); a committed file keeps the reference.
 */

export interface NativeServers {
  servers: McpServer[];
  /** Referenced secrets that are not in the store: their references stay as written. */
  missing: string[];
}

/** Servers behind the gateway are not written to agent files; the others get their references replaced by values. */
export function resolveNativeSecrets(servers: McpServer[], store: () => SecretStore): NativeServers {
  const missing = new Set<string>();
  let opened: SecretStore | null = null;
  const lookup = (name: string): string | null => {
    try {
      opened ??= store();
      return opened.getSync(name);
    } catch {
      return null;
    }
  };
  const out: McpServer[] = [];
  for (const server of servers) {
    if (server.gateway === true) continue;
    if (secretRefNamesOf(server.env).length === 0 && secretRefNamesOf(server.headers).length === 0) {
      out.push(server);
      continue;
    }
    const next: McpServer = { ...server };
    for (const field of ['env', 'headers'] as const) {
      const map = server[field];
      if (!map) continue;
      const resolved = substituteSecretRefs(map, lookup);
      for (const name of resolved.missing) missing.add(name);
      next[field] = resolved.values;
    }
    out.push(next);
  }
  return { servers: out, missing: [...missing] };
}

/** Same filter for a committed file: gateway servers are dropped, references stay as written. */
export function withoutGatewayServers(servers: McpServer[]): McpServer[] {
  return servers.filter((server) => server.gateway !== true);
}
