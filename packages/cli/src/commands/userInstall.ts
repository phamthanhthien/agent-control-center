import { existsSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { AccDatabase } from '@acc/db';
import {
  contentHash,
  ConfigMergeError,
  jsonObject,
  loadConfig,
  loadMcpServers,
  loadRegistry,
  materialize,
  ownedMcpFields,
  parseConfigJson,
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
  withoutOldMcpKey,
  writeCliPointer,
} from './engine.js';
import { hookNode, readTelemetryConfig } from '../hooks/telemetry.js';
import { filterTargetIds } from './tool-detect.js';
import { configWritePath, readConfigInput, readConfigOwnership, recordConfigWrite, withConfigDatabase } from './config-writes.js';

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
    ...(server.args ? { args: server.args.filter((arg, index, all) => arg !== '--workspace' && all[index - 1] !== '--workspace') } : {}),
  }));
}

/** Workspace id the user-level files are recorded under in `managed_files`. Not a repo, so no workspace row exists for it. */
export const USER_WORKSPACE_ID = 'user';

/**
 * The user-level MCP file of every target that has one: Cursor, Kiro, Claude Code (`~/.claude.json`), Codex
 * (`~/.codex/config.toml`) and Hermes (`mcp_servers:` of `<hermes home>/config.yaml`).
 */
function userMcpFiles(servers: McpServer[]): OutputFile[] {
  const patch = Object.fromEntries(servers.map((server) => [server.id, { command: server.command, args: server.args, url: server.url, env: server.env }]));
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
    const entry = jsonObject(jsonObject(parseConfigJson(text))?.mcpServers)?.[MCP_KEY];
    return entry === undefined ? '' : JSON.stringify(entry);
  } catch {
    return '';
  }
}

/** Record the ACC entry of one user-level MCP file the way workspace files are recorded: a managed row, plus drift events when the entry was changed or lost. */
function recordUserMcp(db: AccDatabase, file: OutputFile, destination: string, before: string, after: string, machineId: string): void {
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

/** Folders of the registered workspaces, from acc.db. Empty when there is no database yet. */
function registeredWorkspacePaths(db: AccDatabase | undefined): string[] {
  try {
    return (
      (db?.$sqlite.prepare('SELECT path FROM workspaces ORDER BY id').all() as { path: string }[] | undefined)?.map((row) => row.path).filter(Boolean) ?? []
    );
  } catch {
    return [];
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
  let hasMcp = false;
  const workspaces = withConfigDatabase(accHome(), options.dryRun === true, (db) => {
    for (const file of files) {
      const destination = destinationFor(file, home, home);
      const jsonMcp = file.mergeKey === 'mcpServers';
      const mcp = jsonMcp || file.mergeKey === 'mcp_servers' || file.format === 'toml-region';
      const owned = jsonMcp ? ownedMcpFields(JSON.parse(file.content) as Record<string, unknown>) : undefined;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const canonical = configWritePath(destination);
        let previous: string | null;
        let next: string;
        let removedOldKey = false;
        try {
          previous = readConfigInput(destination);
          // Hermes writes its own config.yaml on first setup. Creating it would pass for a finished setup.
          if (file.targetId === 'hermes' && previous === null)
            throw new ConfigMergeError('Hermes has no config.yaml here yet: run `hermes setup`, then `acc sync --user`');
          if (jsonMcp && previous === '') parseConfigJson(previous);
          next = materialize(previous ?? '', file, jsonMcp ? readConfigOwnership(db, canonical) : undefined);
          if (jsonMcp) {
            const cleaned = withoutOldMcpKey(next);
            removedOldKey = next !== cleaned;
            next = cleaned;
          }
        } catch (error) {
          if (!(error instanceof YamlRegionConflict || error instanceof ConfigMergeError || error instanceof SyntaxError)) throw error;
          if (mcp && !options.dryRun) recordConfigWrite(db, canonical, by, { status: 'refused', reason: 'invalid-output', detail: error.message });
          actions.push({ path: destination, status: 'manual', note: error.message });
          break;
        }
        if (options.dryRun) {
          actions.push({ path: destination, status: next === previous ? 'unchanged' : 'written' });
          if (removedOldKey) actions.push({ path: destination, status: 'removed-old-key' });
          break;
        }
        const result = writeFileSafe(destination, next, {
          format: jsonMcp ? 'jsonc' : file.format === 'yaml-region' ? 'yaml' : file.format === 'hooks-merge' ? 'json' : 'text',
          expected: previous,
          linkRoots: file.targetId === 'hermes' ? [path.dirname(destination), home] : [home],
          ...(mcp ? { createMode: 0o600 } : {}),
          backup: { by, reason: mcp ? 'user-mcp' : 'user-config' },
        });
        if (result.status === 'refused' && result.reason === 'changed-underneath' && attempt === 0) continue;
        if (mcp) recordConfigWrite(db, configWritePath(destination), by, result, owned);
        if (result.status === 'refused') {
          const note = result.reason === 'changed-underneath' ? 'the file changed while ACC was writing it, run acc init again' : result.detail;
          actions.push({ path: destination, status: 'manual', note });
        } else {
          if (mcp) {
            hasMcp = true;
            try {
              if (db) recordUserMcp(db, file, destination, previous ?? '', next, readMachine()?.machineId ?? 'unknown');
            } catch {
              // The file is already written; recording is best effort.
            }
          }
          actions.push({ path: destination, status: result.status });
          if (removedOldKey && result.status === 'written') actions.push({ path: destination, status: 'removed-old-key' });
        }
        break;
      }
    }
    return options.workspacePaths ?? registeredWorkspacePaths(db);
  });
  if (hasMcp) {
    // The hook repairs the entries from this pointer when the node or the package moves (see hot/mcpRepair.ts).
    writeCliPointer();
  }
  // A workspace install made before the key was renamed still carries an `acc` entry. The user-level server serves every repo
  // now, so the stale entry would start a second server under the old name.
  const relatives = userMcpFiles(servers)
    .filter((item) => (item.targetId === 'cursor' || item.targetId === 'kiro') && mcpTargets.has(item.targetId))
    .map((item) => item.path);
  for (const folder of workspaces) {
    if (!existsSync(folder)) continue;
    for (const relative of relatives) {
      const destination = path.join(folder, ...relative.split('/'));
      if (removeOldMcpKey(destination, options.dryRun, by, [folder, home])) actions.push({ path: destination, status: 'removed-old-key' });
    }
  }
  return actions;
}
