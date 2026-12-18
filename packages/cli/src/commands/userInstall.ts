import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { closeDatabase, openDatabase } from '@acc/db';
import {
  contentHash,
  loadConfig,
  loadMcpServers,
  loadRegistry,
  materialize,
  writeFileSafe,
  YamlRegionConflict,
  type McpServer,
  type OutputFile,
} from '@acc/core';
import { shimPath } from '@acc/hooks-runtime';
import { renderClaudeMcp } from '@acc/adapters-claude-code';
import { renderCodexMcp } from '@acc/adapters-codex';
import { renderHermesMcp } from '@acc/adapters-hermes';
import { renderCursorHooks } from '@acc/adapters-cursor';
import { renderKiro, renderKiroHooks } from '@acc/adapters-kiro';
import { guardRenderOptions } from '../hooks/guard.js';
import {
  MCP_KEY,
  accHome,
  destinationFor,
  installShimOnce,
  kiroCliAgent,
  readMachine,
  removeOldMcpKey,
  resolveAccRoot,
  resolveMcpServers,
  writeCliPointer,
} from './engine.js';
import { hookNode, readTelemetryConfig } from '../hooks/telemetry.js';
import { filterTargetIds } from './tool-detect.js';

export interface UserInstallOptions {
  dryRun?: boolean;
  by?: 'acc init' | 'acc sync --user';
  home?: string;
  accRoot?: string;
  /** Targets to install for. Default: cursor and kiro for the handoff rule and hooks, every enabled target for the MCP entry. */
  targets?: string[];
  /** Repo folders whose workspace-level MCP files are checked for the old `acc` entry. Default: the registered workspaces. */
  workspacePaths?: string[];
}

export interface UserInstallAction {
  path: string;
  /**
   * `written` changed the file, `unchanged` left it alone, `removed-old-key` dropped the old `acc` entry, `manual` means ACC
   * did not touch the file because of its shape (see `note`) and the entry has to be added by hand.
   */
  status: 'written' | 'unchanged' | 'removed-old-key' | 'manual';
  note?: string;
}

/** The ACC server without `--workspace`: the server works out the repo per request. */
export function userMcpServers(servers: McpServer[]): McpServer[] {
  return servers.map((server) => ({
    ...server,
    id: MCP_KEY,
    args: (server.args ?? []).filter((arg, index, all) => arg !== '--workspace' && all[index - 1] !== '--workspace'),
  }));
}

/** Workspace id the user-level files are recorded under in `managed_files`. Not a repo, so no workspace row exists for it. */
export const USER_WORKSPACE_ID = 'user';

/**
 * The user-level MCP file of every target that has one: Cursor, Kiro, Claude Code (`~/.claude.json`), Codex
 * (`~/.codex/config.toml`) and Hermes (`mcp_servers:` of `<hermes home>/config.yaml`).
 */
function userMcpFiles(servers: McpServer[]): OutputFile[] {
  const patch = Object.fromEntries(servers.map((server) => [server.id, { command: server.command, args: server.args, url: server.url }]));
  const json = (path: string, targetId: string): OutputFile => ({
    path,
    scope: 'user',
    targetId,
    format: 'json-merge',
    mergeKey: 'mcpServers',
    content: JSON.stringify(patch),
  });
  return [
    json('.cursor/mcp.json', 'cursor'),
    json('.kiro/settings/mcp.json', 'kiro'),
    ...renderClaudeMcp(servers).map((file) => ({ ...file, scope: 'user' as const })),
    ...renderCodexMcp(servers).map((file) => ({ ...file, scope: 'user' as const })),
    ...renderHermesMcp(servers),
  ];
}

/** Targets that are enabled in `acc.config.yaml` and have a user-level MCP file. */
function enabledMcpTargets(accRoot: string): string[] {
  try {
    const config = loadConfig(path.join(accRoot, 'acc.config.yaml'));
    return filterTargetIds(config.targets, readMachine()?.targets).map((target) =>
      target.use.startsWith('builtin:') ? target.use.slice('builtin:'.length) : target.id
    );
  } catch {
    return machineDefaultTargets();
  }
}

/** Cursor and Kiro get the handoff rule and hooks, but only when this machine has them (`machine.yaml` `targets`). */
function machineDefaultTargets(): string[] {
  const chosen = readMachine()?.targets;
  return ['cursor', 'kiro'].filter((id) => !chosen || chosen.includes(id));
}

/** The part of an MCP file ACC owns: the ACC server entry (JSON) or the marked region (TOML). Other servers never count as drift. */
function managedPart(file: OutputFile, text: string): string {
  if (file.format === 'toml-region' || file.format === 'yaml-region') {
    const match = /# >>> agent-control-center[\s\S]*?# <<< agent-control-center/.exec(text);
    return match?.[0] ?? '';
  }
  try {
    const entry = (JSON.parse(text) as { mcpServers?: Record<string, unknown> }).mcpServers?.[MCP_KEY];
    return entry === undefined ? '' : JSON.stringify(entry);
  } catch {
    return '';
  }
}

/** Record the ACC entry of one user-level MCP file the way workspace files are recorded: a managed row, plus drift events when the entry was changed or lost. */
function recordUserMcp(db: ReturnType<typeof openDatabase>, file: OutputFile, destination: string, before: string, after: string, machineId: string): void {
  const hash = contentHash(managedPart(file, after));
  const previous = db.$sqlite.prepare('SELECT hash FROM managed_files WHERE workspace_id = ? AND path = ?').get(USER_WORKSPACE_ID, destination) as
    { hash: string } | undefined;
  const now = new Date().toISOString();
  const actual = managedPart(file, before);
  if (previous && contentHash(actual) !== previous.hash) {
    const insert = db.$sqlite.prepare(
      'INSERT INTO drift_events (id, workspace_id, machine_id, path, expected_hash, actual_hash, detected_by, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const found = actual ? contentHash(actual) : null;
    insert.run(randomUUID(), USER_WORKSPACE_ID, machineId, destination, previous.hash, found, 'detected', null);
    insert.run(randomUUID(), USER_WORKSPACE_ID, machineId, destination, previous.hash, found, 'restored', now);
  }
  db.$sqlite
    .prepare(
      `INSERT INTO managed_files (workspace_id, path, target_id, sync_run_id, scope, hash, status) VALUES (?, ?, ?, 'user-install', 'user', ?, 'managed')
       ON CONFLICT (workspace_id, path) DO UPDATE SET hash = excluded.hash, status = 'managed', sync_run_id = 'user-install', target_id = excluded.target_id`
    )
    .run(USER_WORKSPACE_ID, destination, file.targetId, hash);
}

/** Record the user-level MCP entries in acc.db when it exists. Never creates the database and never fails the install. */
function recordUserEntries(records: { file: OutputFile; destination: string; before: string; after: string }[]): void {
  const dbFile = path.join(accHome(), 'acc.db');
  if (!existsSync(dbFile)) return;
  let db: ReturnType<typeof openDatabase> | undefined;
  try {
    db = openDatabase(dbFile);
    const machineId = readMachine()?.machineId ?? 'unknown';
    for (const record of records) recordUserMcp(db, record.file, record.destination, record.before, record.after, machineId);
  } catch {
    // The files are already written; recording is best effort.
  } finally {
    if (db) closeDatabase(db);
  }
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
 * `acc init` and `acc sync --user`: one ACC MCP entry in the user-level MCP file of every enabled target (absolute node and
 * `acc.js` of this machine, since these files are in no repo), plus telemetry hooks and the global `session-handoff` rule for
 * Cursor and Kiro. A workspace entry with the same key wins for its repo in every agent, see the README.
 */
export function syncUser(options: UserInstallOptions = {}): UserInstallAction[] {
  const home = options.home ?? homedir();
  const accRoot = options.accRoot ?? resolveAccRoot(process.cwd());
  const targets = new Set(options.targets ?? machineDefaultTargets());
  const mcpTargets = new Set(options.targets ?? enabledMcpTargets(accRoot));
  const servers = userMcpServers(resolveMcpServers(loadMcpServers(accRoot)));
  const registry = loadRegistry(accRoot);
  const handoff = registry.rules.filter((rule) => rule.id === 'session-handoff');
  const telemetry = readTelemetryConfig().enabled ? { node: hookNode(), shim: options.dryRun ? shimPath(accHome()) : installShimOnce() } : undefined;
  const by = options.by ?? 'acc sync --user';
  const files: OutputFile[] = userMcpFiles(servers).filter((file) => mcpTargets.has(file.targetId));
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
    if (targets.has('kiro')) files.push(...renderKiroHooks(hooks, { telemetry, guard: guardRenderOptions(), scope: 'user', cliAgent: kiroCliAgent() }));
  }
  const actions: UserInstallAction[] = [];
  const mcpRecords: { file: OutputFile; destination: string; before: string; after: string }[] = [];
  for (const file of files) {
    const destination = destinationFor(file, home, home);
    // Hermes writes its own config.yaml on first setup. A file ACC creates first would pass for a finished setup.
    if (file.targetId === 'hermes' && !existsSync(destination)) {
      actions.push({ path: destination, status: 'manual', note: 'Hermes has no config.yaml here yet: run `hermes setup`, then `acc sync --user`' });
      continue;
    }
    const previous = existsSync(destination) ? readFileSync(destination, 'utf8') : null;
    const existing = previous ?? '';
    let next: string;
    try {
      next = materialize(existing, file);
    } catch (error) {
      if (!(error instanceof YamlRegionConflict)) throw error;
      actions.push({ path: destination, status: 'manual', note: error.message });
      continue;
    }
    const mcp = file.mergeKey === 'mcpServers' || file.format === 'yaml-region' || file.path === '.codex/config.toml';
    let status: 'written' | 'unchanged' = next === existing ? 'unchanged' : 'written';
    if (status === 'written' && !options.dryRun) {
      const result = writeFileSafe(destination, next, {
        format: 'text',
        expected: previous,
        backup: { by, reason: mcp ? 'user-mcp' : 'user-config' },
      });
      if (result.status === 'refused') {
        actions.push({ path: destination, status: 'manual', note: result.detail });
        continue;
      }
      status = result.status;
    }
    if (mcp) mcpRecords.push({ file, destination, before: existing, after: next });
    actions.push({ path: destination, status });
  }
  if (!options.dryRun && mcpRecords.length > 0) {
    // The hook repairs the entries from this pointer when the node or the package moves (see hot/mcpRepair.ts).
    writeCliPointer();
    recordUserEntries(mcpRecords);
  }
  for (const file of userMcpFiles(servers).filter((item) => item.format === 'json-merge' && mcpTargets.has(item.targetId))) {
    const destination = destinationFor(file, home, home);
    if (removeOldMcpKey(destination, options.dryRun, by)) actions.push({ path: destination, status: 'removed-old-key' });
  }
  // A workspace install made before the key was renamed still carries an `acc` entry. The user-level server serves every repo
  // now, so the stale entry would start a second server under the old name.
  const relatives = userMcpFiles(servers)
    .filter((item) => (item.targetId === 'cursor' || item.targetId === 'kiro') && mcpTargets.has(item.targetId))
    .map((item) => item.path);
  for (const folder of options.workspacePaths ?? registeredWorkspacePaths()) {
    if (!existsSync(folder)) continue;
    for (const relative of relatives) {
      const destination = path.join(folder, ...relative.split('/'));
      if (removeOldMcpKey(destination, options.dryRun, by)) actions.push({ path: destination, status: 'removed-old-key' });
    }
  }
  return actions;
}
