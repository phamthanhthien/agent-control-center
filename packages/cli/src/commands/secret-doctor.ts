import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { checkSecretBackend, loadMcpServers, secretRefNamesOf, secretStore, type McpServer, type SecretStore } from '@acc/core';
import { accHome, resolveAccRoot } from './engine.js';
import { MCP_JSON_FILES } from './toolsSync.js';

/** Checks of docs/design/tool-gateway.md §10.1 that concern secrets. Each line starts with `warn `. Nothing here prints a value. */

const refsOf = (server: McpServer): string[] => [...new Set([...secretRefNamesOf(server.env), ...secretRefNamesOf(server.headers)])];

/** Plain values the agent's own MCP file holds for a server whose config in ACC only has references. */
function plainSecretsIn(repo: string, servers: McpServer[]): string[] {
  const lines: string[] = [];
  const withRefs = new Map(servers.filter((server) => refsOf(server).length > 0).map((server) => [server.id, server]));
  if (withRefs.size === 0) return lines;
  for (const name of MCP_JSON_FILES) {
    const file = path.join(repo, name);
    if (!existsSync(file)) continue;
    let entries: Record<string, { env?: Record<string, unknown>; headers?: Record<string, unknown> }>;
    try {
      entries = (JSON.parse(readFileSync(file, 'utf8')) as { mcpServers?: typeof entries }).mcpServers ?? {};
    } catch {
      continue;
    }
    for (const [id, entry] of Object.entries(entries)) {
      const server = withRefs.get(id);
      if (!server) continue;
      for (const field of ['env', 'headers'] as const) {
        for (const [key, value] of Object.entries(server[field] ?? {})) {
          if (!value.includes('${secret:')) continue;
          const written = entry?.[field]?.[key];
          if (typeof written === 'string' && !written.includes('${secret:'))
            lines.push(
              `warn secrets: ${name} holds the value of ${key} for ${id} in plain text, because the agent starts that server. Set gateway: true on it to keep the value out of the file.`
            );
        }
      }
    }
  }
  return lines;
}

export interface SecretDiagnosticsOptions {
  store?: SecretStore;
  home?: string;
}

export async function secretDiagnostics(repo: string, options: SecretDiagnosticsOptions = {}): Promise<string[]> {
  const home = options.home ?? accHome();
  let servers: McpServer[] = [];
  try {
    servers = loadMcpServers(resolveAccRoot(repo));
  } catch {
    // No registry here: only the store is checked.
  }
  const referenced = new Set(servers.flatMap(refsOf));
  const store = options.store ?? secretStore({ home });
  let stored: string[] = [];
  try {
    stored = await store.list();
  } catch {
    // Reported by the probe below.
  }
  if (referenced.size === 0 && stored.length === 0) return [];
  const lines: string[] = [];
  const check = await checkSecretBackend(store);
  if (!check.ok)
    lines.push(
      `warn secrets: the ${store.id} backend does not work: ${check.error ?? 'unknown error'}. Set ACC_SECRET_BACKEND=file to use a file with mode 600.`
    );
  else if (store.id === 'file')
    lines.push(`warn secrets: stored in plain files under ${path.join(home, 'secrets')} (mode 600), because no system store was found.`);
  const have = new Set(stored);
  for (const server of servers)
    for (const name of refsOf(server))
      if (!have.has(name)) lines.push(`warn secrets: ${server.id} refers to the secret ${name}, which is not stored. Run: acc secret set ${name}`);
  lines.push(...plainSecretsIn(repo, servers));
  return lines;
}
