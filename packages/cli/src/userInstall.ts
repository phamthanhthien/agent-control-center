import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { openDatabase } from '@acc/db';
import { loadMcpServers, loadRegistry, materialize, type McpServer, type OutputFile } from '@acc/core';
import { renderCursorHooks } from '@acc/adapters-cursor';
import { renderKiro, renderKiroHooks } from '@acc/adapters-kiro';
import {
  MCP_KEY,
  accHome,
  backupOnce,
  destinationFor,
  installShimOnce,
  kiroCliAgent,
  removeOldMcpKey,
  resolveAccRoot,
  resolveMcpServers,
  writeAtomic,
} from './engine.js';
import { hookNode, readTelemetryConfig } from './telemetry.js';

export interface UserInstallOptions {
  dryRun?: boolean;
  home?: string;
  accRoot?: string;
  /** Targets to install for. Default: cursor and kiro. */
  targets?: string[];
  /** Repo folders whose workspace-level MCP files are checked for the old `acc` entry. Default: the registered workspaces. */
  workspacePaths?: string[];
}

export interface UserInstallAction {
  path: string;
  /** `written` changed the file, `unchanged` left it alone, `removed-old-key` dropped the old `acc` entry. */
  status: 'written' | 'unchanged' | 'removed-old-key';
}

/** The ACC server without `--workspace`: the server works out the repo per request. */
export function userMcpServers(servers: McpServer[]): McpServer[] {
  return servers.map((server) => ({
    ...server,
    id: MCP_KEY,
    args: (server.args ?? []).filter((arg, index, all) => arg !== '--workspace' && all[index - 1] !== '--workspace'),
  }));
}

function userMcpFiles(servers: McpServer[]): OutputFile[] {
  const patch = Object.fromEntries(servers.map((server) => [server.id, { command: server.command, args: server.args, url: server.url }]));
  return [
    { path: '.cursor/mcp.json', scope: 'user', targetId: 'cursor', format: 'json-merge', mergeKey: 'mcpServers', content: JSON.stringify(patch) },
    { path: '.kiro/settings/mcp.json', scope: 'user', targetId: 'kiro', format: 'json-merge', mergeKey: 'mcpServers', content: JSON.stringify(patch) },
  ];
}

/** Folders of the registered workspaces, from acc.db. Empty when there is no database yet. */
function registeredWorkspacePaths(): string[] {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return [];
  const db = openDatabase(file);
  try {
    return (db.$sqlite.prepare('SELECT path FROM workspaces ORDER BY id').all() as { path: string }[]).map((row) => row.path).filter(Boolean);
  } catch {
    return [];
  } finally {
    db.$sqlite.close();
  }
}

/**
 * `acc sync --user`: one ACC MCP entry, telemetry hooks and the global `session-handoff` rule in the home folder, for Cursor
 * and Kiro. A workspace install keeps working and wins for its repo (same key, workspace config overrides user config).
 */
export function syncUser(options: UserInstallOptions = {}): UserInstallAction[] {
  const home = options.home ?? homedir();
  const accRoot = options.accRoot ?? resolveAccRoot(process.cwd());
  const targets = new Set(options.targets ?? ['cursor', 'kiro']);
  const servers = userMcpServers(resolveMcpServers(loadMcpServers(accRoot)));
  const registry = loadRegistry(accRoot);
  const handoff = registry.rules.filter((rule) => rule.id === 'session-handoff');
  const telemetry = readTelemetryConfig().enabled ? { node: hookNode(), shim: installShimOnce() } : undefined;
  const files: OutputFile[] = userMcpFiles(servers).filter((file) => targets.has(file.targetId));
  if (targets.has('kiro')) {
    files.push(...renderKiro(handoff).map((file) => ({ ...file, scope: 'user' as const })));
  }
  if (targets.has('cursor')) {
    for (const rule of handoff) {
      files.push({
        path: `.cursor/rules/acc/${rule.id}.mdc`,
        scope: 'user',
        targetId: 'cursor',
        content: `---\nname: acc-${rule.id}\ndescription: ${JSON.stringify(rule.description ?? rule.title)}\n---\n\n${rule.body.trimEnd()}\n`,
      });
    }
  }
  // The re-sync hook runs `acc sync` in whatever folder the agent opens, so it stays workspace-only.
  const hooks: never[] = [];
  if (telemetry) {
    if (targets.has('cursor')) files.push(...renderCursorHooks(hooks, { telemetry, scope: 'user' }));
    if (targets.has('kiro')) files.push(...renderKiroHooks(hooks, { telemetry, scope: 'user', cliAgent: kiroCliAgent() }));
  }
  const actions: UserInstallAction[] = [];
  for (const file of files) {
    const destination = destinationFor(file, home, home);
    const existing = existsSync(destination) ? readFileSync(destination, 'utf8') : '';
    const next = materialize(existing, file);
    if (next === existing) {
      actions.push({ path: destination, status: 'unchanged' });
      continue;
    }
    if (!options.dryRun) {
      backupOnce(destination);
      writeAtomic(destination, next);
    }
    actions.push({ path: destination, status: 'written' });
  }
  for (const file of userMcpFiles(servers).filter((item) => targets.has(item.targetId))) {
    const destination = destinationFor(file, home, home);
    if (removeOldMcpKey(destination, options.dryRun)) actions.push({ path: destination, status: 'removed-old-key' });
  }
  // A workspace install made before the key was renamed still carries an `acc` entry. The user-level server serves every repo
  // now, so the stale entry would start a second server under the old name. Backed up once; a clean file is not rewritten.
  const relatives = userMcpFiles(servers)
    .filter((item) => targets.has(item.targetId))
    .map((item) => item.path);
  for (const folder of options.workspacePaths ?? registeredWorkspacePaths()) {
    if (!existsSync(folder)) continue;
    for (const relative of relatives) {
      const destination = path.join(folder, ...relative.split('/'));
      if (removeOldMcpKey(destination, options.dryRun)) actions.push({ path: destination, status: 'removed-old-key' });
    }
  }
  return actions;
}
