import { measureBudget } from '../budget/service.js';
import { gatewayState, setLoadOverride, type LoadKind } from '@acc/db';
import { importGateway } from './gateway-import.js';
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
import { syncRepo, accHome, resolveAccRoot } from './engine.js';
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
  if (args[0] === 'import') return importGateway(args.slice(1));
  if (['status', 'pin', 'unpin', 'on', 'off', 'stubs'].includes(args[0] ?? '')) {
    const parsed = parseArgs(args, ['workspace']);
    const workspace = flagValues(parsed, 'workspace')[0] ?? (args[0] === 'status' ? path.basename(process.cwd()) : '');
    if (!workspace || Object.keys(parsed.flags).some((k) => !['workspace', 'yes', 'dry-run'].includes(k))) throw new Error('Specify --workspace <id>');
    const apply = args[0] !== 'status' && !parsed.flags['dry-run'];
    const preview = await workspaceGateway(workspace, parsed.positional, false);
    const text = JSON.stringify(preview, null, 2) + '\n';
    if (!apply) return text;
    if (!parsed.flags.yes && (args[0] === 'on' || preview.warning)) {
      process.stdout.write(text);
      if (!process.stdin.isTTY) throw new Error('Review the preview and confirm with --yes');
      const rl = (await import('node:readline/promises')).createInterface({ input: process.stdin, output: process.stdout });
      try {
        if (!/^y(es)?$/i.test(await rl.question('Apply and sync? [y/N] '))) return 'Cancelled\n';
      } finally {
        rl.close();
      }
    }
    return JSON.stringify(await workspaceGateway(workspace, parsed.positional, true), null, 2) + '\n';
  }
  return args[0] === 'login' ? gatewayLogin(args.slice(1), options) : gatewayCommand(args);
}

export async function workspaceGateway(workspace: string, args: string[], apply: boolean) {
  const [action, kind, id] = args;
  const before = await measureBudget(workspace);
  const state = withCatalog((db) => gatewayState(db, workspace));
  let change: { kind: LoadKind; id: string; choice: 'pinned' | 'inherit' | 'on-demand' } | undefined;
  let warning: string | undefined;
  if ((action === 'on' || action === 'off') && args.length === 1) state.mode = action;
  else if (action === 'stubs' && (kind === 'on' || kind === 'off') && args.length === 2) state.stubs = kind === 'on';
  else if ((action === 'pin' || action === 'unpin') && args.length === 3 && id && (kind === 'rule' || kind === 'skill' || kind === 'mcp' || kind === 'agent')) {
    const key = kind + ':' + id;
    if (!before.plan.facts?.inventory?.some((i) => i.kind === kind && i.id === id) && !state.choices[key]) throw new Error('Unknown item ' + key);
    if ((kind === 'rule' && before.plan.facts?.lockedRuleIds.includes(id)) || (kind === 'mcp' && ['acc', 'agent-control-center'].includes(id)))
      throw new Error('Always native: ' + key);
    // Unpinning a native-by-default server is also how the owner routes it through the gateway.
    const direct = before.plan.facts?.inventory?.some((item) => item.kind === kind && item.id === id && item.delivery === 'native');
    change = { kind, id, choice: action === 'pin' ? 'pinned' : !state.choices[key] && direct ? 'on-demand' : 'inherit' };
    if (action === 'pin') {
      state.choices[key] = 'pinned';
      if (kind === 'mcp') warning = 'Pinning ' + id + ' can write credentials into local agent MCP files.';
    } else if (change.choice === 'on-demand') state.choices[key] = 'on-demand';
    else delete state.choices[key];
  } else if (action !== 'status' || args.length !== 1) throw new Error('Invalid gateway action');
  const after = action === 'status' ? before : await measureBudget(workspace, { gateway: state });
  const repo = withCatalog((db) => (db.$sqlite.prepare('SELECT path FROM workspaces WHERE id=?').get(workspace) as { path: string }).path);
  if (apply && action === 'status') throw new Error('Status is read-only');
  const result = apply ? await syncRepo(repo, { gateway: state }) : after.plan;
  if (apply && change) {
    const { kind, id, choice } = change;
    withCatalog((db) => setLoadOverride(db, workspace, kind, id, choice));
  }
  const catalog = withCatalog((db) => readGatewayServers(db).map((s) => ({ id: s.serverId, listedAt: s.listedAt, tools: s.toolCount })));
  const suggestions = withCatalog((db) =>
    (
      db.$sqlite
        .prepare(
          `SELECT server_id FROM gateway_calls WHERE workspace_id=? AND ts>=? AND session_id IS NOT NULL AND is_error=0 GROUP BY server_id HAVING COUNT(DISTINCT session_id)*2>(SELECT COUNT(*) FROM agent_sessions WHERE workspace_id=? AND started_at>=?)`
        )
        .all(workspace, new Date(Date.now() - 14 * 86400000).toISOString(), workspace, new Date(Date.now() - 14 * 86400000).toISOString()) as {
        server_id: string;
      }[]
    ).map((r) => r.server_id)
  );
  return {
    workspace,
    suggestions,
    locked: after.plan.facts?.lockedRuleIds,
    applied: apply,
    ...state,
    warning,
    catalog,
    inventory: after.plan.facts?.inventory,
    savings: after.report.gateway,
    before: before.report.agents.map((a) => ({ agentId: a.agentId, tokens: a.total })),
    files: result.files
      .filter((f) => ['remove', 'clean', 'kept-modified', 'tracked-skipped'].includes(f.status))
      .map((f) => ({ path: f.path, status: f.status })),
    warnings: result.warnings,
  };
}
