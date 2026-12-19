import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ConfigMergeError, jsonObject } from './json-config.js';

const transport = z.enum(['http', 'sse', 'streamable-http']);
const args = z.array(z.string()).optional();
const env = z.record(z.string(), z.string()).optional();
export const mcpServerEntrySchema = z.union([
  z.looseObject({ command: z.string().min(1), args, env, url: z.url().optional() }),
  z.looseObject({ url: z.url(), type: transport.optional(), command: z.string().min(1).optional(), args, env }),
]);
export const mcpJsonFileSchema = z.looseObject({ mcpServers: z.record(z.string(), mcpServerEntrySchema) });

/** Previously written fields by server name. An `env.` prefix identifies one environment variable. */
export type OwnedFields = Record<string, string[]>;
export const MCP_FIELDS = new Set(['command', 'args', 'url', 'type']);
export const ENV_PREFIX = 'env.';

export function ownedMcpFields(patch: Record<string, unknown>): OwnedFields {
  return Object.fromEntries(
    Object.entries(patch).map(([name, value]) => {
      const entry = jsonObject(value) ?? {};
      return [
        name,
        [
          ...Object.keys(entry).filter((field) => MCP_FIELDS.has(field) && entry[field] !== undefined),
          ...Object.entries(jsonObject(entry.env) ?? {})
            .filter(([, item]) => item !== undefined)
            .map(([key]) => ENV_PREFIX + key),
        ],
      ];
    })
  );
}

export class LostConfigKeys extends ConfigMergeError {}

export function checkTopLevelKeys(next: unknown, previous: unknown): void {
  const before = jsonObject(previous) ?? {};
  const after = jsonObject(next) ?? {};
  for (const key of Object.keys(before)) {
    if (!Object.hasOwn(after, key)) throw new LostConfigKeys(`would remove config key ${key}`);
  }
}

export function validateMcpJson(next: unknown, previous: unknown, owned: OwnedFields, removedServers: readonly string[] = []): void {
  checkTopLevelKeys(next, previous);
  const schema = mcpJsonFileSchema.safeParse(next);
  if (!schema.success) throw new ConfigMergeError(`invalid MCP configuration at ${schema.error.issues[0]?.path.join('.') || 'mcpServers'}`);
  const before = jsonObject(previous);
  const after = jsonObject(next);
  for (const [key, value] of Object.entries(before ?? {})) {
    if (key !== 'mcpServers' && !isDeepStrictEqual(value, after?.[key])) throw new LostConfigKeys(`would change config key ${key}`);
  }
  const servers = jsonObject(after?.mcpServers) ?? {};
  for (const [name, value] of Object.entries(jsonObject(before?.mcpServers) ?? {})) {
    if (removedServers.includes(name)) continue;
    const fields = Object.hasOwn(owned, name) ? owned[name] : undefined;
    if (!fields) {
      if (!isDeepStrictEqual(value, servers[name])) throw new LostConfigKeys(`would change MCP server ${name}`);
      continue;
    }
    const server = jsonObject(servers[name]);
    if (!server) throw new LostConfigKeys(`would remove MCP server ${name}`);
    const entry = jsonObject(value) ?? {};
    for (const [field, original] of Object.entries(entry)) {
      if (field === 'env' && jsonObject(original)) {
        const resultingEnv = jsonObject(server.env);
        for (const [key, item] of Object.entries(jsonObject(original) ?? {})) {
          if (!fields.includes(ENV_PREFIX + key) && !isDeepStrictEqual(item, resultingEnv?.[key]))
            throw new LostConfigKeys(`would change MCP environment key ${name}.${key}`);
        }
        continue;
      }
      if (!fields.includes(field) && !isDeepStrictEqual(original, server[field])) throw new LostConfigKeys(`would change MCP field ${name}.${field}`);
    }
  }
}
