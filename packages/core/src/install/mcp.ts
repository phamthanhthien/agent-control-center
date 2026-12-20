import type { McpServer } from '../config/load.js';
import { trimChars } from '../text/linear.js';

/**
 * MCP server input: an `npx ...` command or MCP JSON. Parsed and validated, never executed.
 */

export type McpParse = { ok: true; servers: McpServer[] } | { ok: false; reason: string };

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHELL = /[|;&`<>]|\$\(|\$\{|\n/;

/** Splits a command line into words, keeping "quoted text" together. Returns null on a dangling quote. */
export function splitCommand(command: string): string[] | null {
  const words: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let has = false;
  for (const char of command) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      has = true;
    } else if (/\s/.test(char)) {
      if (has || current) words.push(current);
      current = '';
      has = false;
    } else current += char;
  }
  if (quote) return null;
  if (has || current) words.push(current);
  return words;
}

/** `@scope/server-files@1.2.3` becomes `server-files`; anything else is made kebab-case. */
export function serverIdFromPackage(spec: string): string {
  const withoutVersion = spec.replace(/(?<!^)@[^/]*$/, '');
  const base = withoutVersion.split('/').pop() ?? withoutVersion;
  const id = trimChars(base.toLowerCase().replace(/[^a-z0-9]+/g, '-'), '-');
  return id || 'mcp-server';
}

function fromCommand(command: string): McpParse {
  if (SHELL.test(command)) return { ok: false, reason: 'The command contains shell operators or substitutions. Paste a single command.' };
  const words = splitCommand(command);
  if (!words || words.length < 2) return { ok: false, reason: 'The command is incomplete.' };
  const [runner, ...args] = words as [string, ...string[]];
  const pkg = args.find((arg) => !arg.startsWith('-'));
  if (!pkg) return { ok: false, reason: 'No package name found after the runner.' };
  return { ok: true, servers: [{ id: serverIdFromPackage(pkg), command: runner, args }] };
}

function stringMap(value: unknown): Record<string, string> | null {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') return null;
    out[key] = item;
  }
  return out;
}

function oneServer(id: string, raw: unknown): { ok: true; server: McpServer } | { ok: false; reason: string } {
  if (!ID.test(id)) return { ok: false, reason: `Server name "${id}" must be lowercase kebab-case.` };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: `Server "${id}" must be an object.` };
  const entry = raw as Record<string, unknown>;
  const { command, url, args } = entry;
  if (command === undefined && url === undefined) return { ok: false, reason: `Server "${id}" needs a "command" or a "url".` };
  if (command !== undefined && (typeof command !== 'string' || !command.trim())) return { ok: false, reason: `Server "${id}": "command" must be text.` };
  if (url !== undefined) {
    let parsed: URL | null = null;
    try {
      parsed = typeof url === 'string' ? new URL(url) : null;
    } catch {
      parsed = null;
    }
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:'))
      return { ok: false, reason: `Server "${id}": "url" must be an http(s) link.` };
  }
  if (args !== undefined && (!Array.isArray(args) || args.some((item) => typeof item !== 'string'))) {
    return { ok: false, reason: `Server "${id}": "args" must be a list of text.` };
  }
  const env = stringMap(entry.env);
  if (!env) return { ok: false, reason: `Server "${id}": "env" must map names to text.` };
  const headers = stringMap(entry.headers);
  if (!headers) return { ok: false, reason: `Server "${id}": "headers" must map names to text.` };
  if (entry.gateway !== undefined && typeof entry.gateway !== 'boolean') return { ok: false, reason: `Server "${id}": "gateway" must be true or false.` };
  const server: McpServer = { id };
  if (typeof command === 'string') server.command = command;
  if (Array.isArray(args)) server.args = args as string[];
  if (typeof url === 'string') server.url = url;
  if (Object.keys(env).length > 0) server.env = env;
  if (Object.keys(headers).length > 0) server.headers = headers;
  if (entry.gateway === true) server.gateway = true;
  return { ok: true, server };
}

function fromJson(json: string): McpParse {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, reason: 'The JSON does not parse.' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'Expected a JSON object.' };
  const root = data as Record<string, unknown>;
  const map = root.mcpServers ?? root.servers;
  const entries: [string, unknown][] = [];
  if (map !== undefined) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return { ok: false, reason: '"mcpServers" must be an object of servers.' };
    entries.push(...Object.entries(map));
  } else if ('command' in root || 'url' in root) {
    const { name, ...rest } = root;
    const args = Array.isArray(rest.args) ? (rest.args as unknown[]).filter((item): item is string => typeof item === 'string') : [];
    const guess = args.find((item) => !item.startsWith('-')) ?? (typeof rest.command === 'string' ? rest.command : 'mcp-server');
    entries.push([typeof name === 'string' ? name : serverIdFromPackage(guess), rest]);
  } else return { ok: false, reason: 'No "mcpServers" object, and no single server with a "command" or "url".' };
  if (entries.length === 0) return { ok: false, reason: 'The server list is empty.' };
  const servers: McpServer[] = [];
  for (const [id, raw] of entries) {
    const parsed = oneServer(id, raw);
    if (!parsed.ok) return parsed;
    servers.push(parsed.server);
  }
  return { ok: true, servers };
}

export function parseMcpInput(input: { type: 'npx'; command: string } | { type: 'mcp-json'; json: string }): McpParse {
  return input.type === 'npx' ? fromCommand(input.command) : fromJson(input.json);
}
