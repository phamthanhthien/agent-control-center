import path from 'node:path';
import { existsSync } from 'node:fs';
import { stringify } from 'yaml';
import {
  gatewayDecision,
  gatewayDecisionFor,
  gatewayDefaults,
  loadMcpServers,
  loadTools,
  readGatewayPolicy,
  secretStore,
  writeGatewayPolicy,
  type SecretStore,
} from '@acc/core';
import { closeDatabase, gatewayCalls, openDatabase, readGatewayServers, readGatewayTool, type AccDatabase } from '@acc/db';
import { libraryServerDef, loginGatewayServer, serverDefOf, type GatewayServerDef } from '@acc/mcp';
import { accHome, resolveAccRoot } from './engine.js';
import { openUrl } from '../open-url.js';
import { parseArgs, flagValues } from '../args.js';

const usage = 'Usage: acc gateway policy list | policy set <server>/<tool|*> allow|ask|deny | calls [--since 7d] [--workspace <id>] | login <server>';
function withCatalog<T>(fn: (db: AccDatabase) => T): T {
  const file = path.join(accHome(), 'acc.db');
  const db = openDatabase(existsSync(file) ? file : ':memory:');
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

export function gatewayCommand(args: string[]): string {
  const parsed = parseArgs(args, ['workspace', 'since']);
  const [group, action, target, value] = parsed.positional;
  const workspace = flagValues(parsed, 'workspace')[0];
  for (const flag of Object.keys(parsed.flags)) {
    const values = flagValues(parsed, flag);
    if (!(flag === 'workspace' || (group === 'calls' && flag === 'since')) || values.length !== 1 || !/^\w[\w.-]*$/.test(values[0] ?? ''))
      throw new Error(usage);
  }
  if (group === 'calls' && !action) {
    const duration = flagValues(parsed, 'since')[0] ?? '7d';
    if (!/^[1-9]\d*d$/.test(duration)) throw new Error(usage);
    const since = new Date(Date.now() - Number(duration.slice(0, -1)) * 86400000).toISOString();
    return withCatalog((db) => JSON.stringify(gatewayCalls(db, { workspaceId: workspace, since }), null, 2) + '\n');
  }
  const policy = readGatewayPolicy(accHome());
  if (!policy) throw new Error('Invalid gateway/policy.yaml. Repair it before editing.');
  if (group !== 'policy') throw new Error(usage);
  if (action === 'list' && !target)
    return stringify({
      ...policy,
      defaults: { ...gatewayDefaults, ...policy.defaults },
      ...(workspace ? { workspaces: { [workspace]: policy.workspaces?.[workspace] ?? { servers: {} } } } : {}),
    });
  const [id, tool, ...extra] = (target ?? '').split('/');
  const decision = gatewayDecision.safeParse(value);
  if (
    action !== 'set' ||
    !id ||
    !tool ||
    extra.length ||
    parsed.positional.length !== 4 ||
    !decision.success ||
    !/^[-.\w]+$/.test(id) ||
    !/^([-.\w]+|\*)$/.test(tool) ||
    [workspace, id, tool].some((key) => key && Object.hasOwn(Object.prototype, key))
  )
    throw new Error(usage);
  const scope = workspace ? ((policy.workspaces ??= {})[workspace] ??= { servers: {} }) : policy;
  const server = ((scope.servers ??= {})[id] ??= {});
  const rules = (server.tools ??= {});
  const previous = rules[tool];
  rules[tool] = typeof previous === 'object' ? { ...previous, approval: decision.data } : decision.data;
  writeGatewayPolicy(accHome(), policy);
  return `${workspace ?? 'machine'} ${target} = ${decision.data}\n`;
}

export function gatewayDiagnostics(root: string, lint: boolean): string[] {
  const policy = readGatewayPolicy(accHome());
  if (!policy) return ['Invalid gateway/policy.yaml. All gateway tools require approval.'];
  if (!Object.keys(policy).length) return [];
  const messages: string[] = [];
  const registered = new Set(
    loadTools(resolveAccRoot(root))
      .filter((t) => t.mcp?.gateway)
      .map((t) => t.id)
  );
  return withCatalog((db) => {
    const listed = new Set(
      readGatewayServers(db)
        .filter((s) => s.listedAt)
        .map((s) => s.serverId)
    );
    for (const workspace of [undefined, ...Object.keys(policy.workspaces ?? {})]) {
      const servers = workspace ? policy.workspaces?.[workspace]?.servers : policy.servers;
      for (const [id, server] of Object.entries(servers ?? {})) {
        if (lint && !registered.has(id)) messages.push('Unknown gateway server ' + id);
        for (const tool of Object.keys(server.tools ?? {})) {
          if (lint && tool !== '*' && listed.has(id) && !readGatewayTool(db, id, tool)) messages.push('Unknown gateway tool ' + id + '/' + tool);
        }
      }
      if (!lint) {
        const tools = db.$sqlite.prepare('SELECT server_id AS id,tool FROM gateway_tools').all() as { id: string; tool: string }[];
        for (const { id, tool } of tools) {
          const { access, approval } = gatewayDecisionFor(policy, workspace, id, tool, readGatewayTool(db, id, tool)?.annotations ?? null);
          if (access !== 'read' && approval === 'allow') messages.push(`Gateway allows ${access} ${id}/${tool} (${workspace ?? 'machine'})`);
        }
      }
    }
    return messages;
  });
}

export interface GatewayLoginOptions {
  store?: SecretStore;
  open?: (url: string) => void | Promise<void>;
  log?: (line: string) => void;
  timeoutMs?: number;
}

/** The URL server `acc gateway login` signs in to: a registry tool or a library server with a `url`. */
function loginTarget(server: string): GatewayServerDef {
  const root = resolveAccRoot(process.cwd());
  const tool = loadTools(root).find((def) => def.id === server && def.mcp?.url);
  if (tool) return serverDefOf(tool);
  const library = loadMcpServers(root).find((item) => item.id === server && item.url);
  if (library) return libraryServerDef(library);
  throw new Error(`No MCP server with a URL is called ${server}. Only a URL server can sign in with OAuth.`);
}

/** `acc gateway login <server>`: sign in to an OAuth server in the browser; the tokens stay in the secret store. */
export async function gatewayLogin(args: string[], options: GatewayLoginOptions = {}): Promise<string> {
  const [server, ...extra] = args;
  if (!server || extra.length > 0 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(server)) throw new Error('Usage: acc gateway login <server>');
  const store = options.store ?? secretStore({ home: accHome() });
  const result = await loginGatewayServer(loginTarget(server), store, {
    open: options.open ?? openUrl,
    log: options.log ?? ((line) => process.stderr.write(`${line}\n`)),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
  return `Signed in to ${result.server} (${result.tools} tools). The tokens are in the secret store as oauth-${result.server}.\n`;
}

/** `acc gateway ...`: `login` waits for the browser, so it is the one async subcommand. */
export async function gatewayRun(args: string[], options: GatewayLoginOptions = {}): Promise<string> {
  return args[0] === 'login' ? gatewayLogin(args.slice(1), options) : gatewayCommand(args);
}
