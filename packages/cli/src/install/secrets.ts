import { InstallError, looksLikeCredentialKey, secretNameFor, secretRef, SecretError, type McpServer, type SecretStore } from '@acc/core';
import { redactText } from '@acc/hooks-runtime';

/*
 * Install-time half of docs/design/tool-gateway.md §9.3: a credential in the `env` or `headers` of an MCP server is moved
 * into the secret store and the server keeps a `${secret:<name>}` reference, so the value never reaches
 * `<ACC_HOME>/library/mcp/servers.yaml`, the ledger or the install summary.
 */

export interface MovedSecret {
  server: string;
  /** The `env` variable or header the value came from. */
  key: string;
  /** Where it is stored now. */
  name: string;
  field: 'env' | 'headers';
}

/** A placeholder the agent expands itself (`${GITHUB_TOKEN}`, `$TOKEN`) or a reference: nothing to move. */
const PLACEHOLDER = /^\s*(?:\$\{[A-Za-z_][\w:.-]*\}|\$[A-Za-z_]\w*)\s*$/;

function isSecret(key: string, value: string): boolean {
  if (value.trim().length === 0 || PLACEHOLDER.test(value) || value.includes('${secret:')) return false;
  return looksLikeCredentialKey(key) || redactText(value) !== value;
}

async function freeName(store: SecretStore, base: string, value: string): Promise<string> {
  for (let n = 1; n < 100; n += 1) {
    const name = n === 1 ? base : `${base.slice(0, 60)}-${n}`;
    const taken = await store.get(name);
    if (taken === null || taken === value) return name;
  }
  throw new InstallError('invalid', `Too many secrets are called ${base}. Remove some with acc secret rm.`);
}

/** Returns the server with references in place of its credentials, and what was moved. Nothing is changed when nothing matches. */
export async function moveServerSecrets(server: McpServer, store: SecretStore): Promise<{ server: McpServer; moved: MovedSecret[] }> {
  const moved: MovedSecret[] = [];
  const next: McpServer = { ...server };
  for (const field of ['env', 'headers'] as const) {
    const map = server[field];
    if (!map) continue;
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(map)) {
      if (!isSecret(key, value)) {
        out[key] = value;
        continue;
      }
      try {
        const name = await freeName(store, secretNameFor(server.id, key), value);
        await store.set(name, value);
        out[key] = secretRef(name);
        moved.push({ server: server.id, key, name, field });
      } catch (error) {
        if (error instanceof InstallError) throw error;
        const why = error instanceof SecretError ? error.message : 'the secret store failed';
        throw new InstallError('invalid', `Could not move ${key} of ${server.id} to the secret store: ${why} Nothing was installed.`);
      }
    }
    next[field] = out;
  }
  return { server: next, moved };
}

/** Preview wording: which values an install will move, without the values. */
export function credentialKeysOf(server: McpServer): string[] {
  return [...Object.entries(server.env ?? {}), ...Object.entries(server.headers ?? {})].filter(([key, value]) => isSecret(key, value)).map(([key]) => key);
}
