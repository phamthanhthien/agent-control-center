import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { loadTools, toolEnabled, type ToolDef } from '@acc/core';
import { closeDatabase, openDatabase, readWorkspaceTools } from '@acc/db';
import { parseArgs, flagValues } from '../args.js';
import { accHome, resolveAccRoot, syncRepo, type SyncOptions, type SyncResult } from './engine.js';
import { speckitInstall } from './speckit.js';
import { installTool, toolStatus } from './tools.js';
import { readWorkspace } from './workspace.js';

export const TOOLS_USAGE = `Usage:
  acc tools list [--workspace <id>]            tools in the registry, their state on this machine and in a workspace
  acc tools install <id> [--yes]               install the pinned version (--yes also allows installing uv)
  acc tools enable <id...> [--workspace <id>]  switch tools on for a workspace and sync it
  acc tools disable <id...> [--workspace <id>] [--delete-data] [--yes]
                                               switch tools off; --delete-data (asks, or --yes) also deletes .acc/codegraph
  acc sync [repo] --tools codegraph,archify    choose the tools of a new workspace; --skip-tools leaves the tool layer alone
`;

/** Asks a yes/no question on the terminal. No terminal means no. */
export async function askYesNo(question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(`${question} [y/N] `)).trim().toLowerCase();
    return answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
}

/** A new workspace on a terminal: one question per tool, the registry default as the answer to Enter. */
export async function promptTools(defs: ToolDef[]): Promise<string[]> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const chosen: string[] = [];
  try {
    for (const def of defs) {
      const answer = (await rl.question(`Enable ${def.name} (${def.description.split('.')[0]})? [${def.default ? 'Y/n' : 'y/N'}] `)).trim().toLowerCase();
      if (answer === '' ? def.default : answer === 'y' || answer === 'yes') chosen.push(def.id);
    }
  } finally {
    rl.close();
  }
  return chosen;
}

function resolveWorkspace(flag: string | undefined): { id: string; path: string } {
  const target = flag ?? process.cwd();
  const row = readWorkspace(target);
  if (row) return { id: row.id, path: row.path };
  const full = path.resolve(target);
  const byPath = readWorkspaceByPath(full);
  if (byPath) return byPath;
  throw new Error(`Unknown workspace: ${target}. Register it first with acc sync <repo>.`);
}

function readWorkspaceByPath(full: string): { id: string; path: string } | null {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return null;
  const db = openDatabase(file);
  try {
    const rows = db.$sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[];
    const row = rows.find((item) => path.resolve(item.path) === full);
    return row ? { id: row.id, path: row.path } : null;
  } finally {
    closeDatabase(db);
  }
}

function storedFor(id: string): Record<string, boolean> {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return {};
  const db = openDatabase(file);
  try {
    return readWorkspaceTools(db, id);
  } finally {
    closeDatabase(db);
  }
}

/** Run `acc speckit install` for a repo that switched Spec Kit on and has no `.specify/` yet. Returns its output. */
export function speckitFollowUp(result: SyncResult, repo: string, start: string): string | null {
  if (!result.tools?.some((tool) => tool.id === 'speckit' && tool.enabled && tool.install?.status !== 'skipped' && tool.install?.status !== 'failed'))
    return null;
  if (existsSync(path.join(repo, '.specify', 'integration.json'))) return null;
  return speckitInstall(repo, start);
}

export function formatToolOutcomes(result: SyncResult): string[] {
  const lines: string[] = [];
  for (const tool of result.tools ?? []) {
    if (tool.install && tool.install.status !== 'present') lines.push(`  tool ${tool.id}: ${tool.install.status}, ${tool.install.message}`);
    if (tool.setup) lines.push(`  tool ${tool.id}: ${tool.setup}`);
  }
  return lines;
}

export async function toolsCommand(
  args: string[],
  options: { yes: boolean; sync?: (repo: string, options: SyncOptions) => Promise<SyncResult> }
): Promise<string> {
  const parsed = parseArgs(args, ['workspace']);
  const [sub, ...ids] = parsed.positional;
  const root = resolveAccRoot(process.cwd());
  const defs = loadTools(root);
  const home = accHome();
  const sync = options.sync ?? ((repo, syncOptions) => syncRepo(repo, syncOptions));
  const workspaceFlag = flagValues(parsed, 'workspace')[0];

  if (sub === 'list') {
    let stored: Record<string, boolean> | null = null;
    if (workspaceFlag) stored = storedFor(resolveWorkspace(workspaceFlag).id);
    const lines = defs.map((def) => {
      const status = toolStatus(def, home, root);
      const here = stored ? (toolEnabled(def, stored) ? 'on' : 'off') : `default ${def.default ? 'on' : 'off'}`;
      return `${def.id}  ${def.name}  pinned ${def.version}  ${status.installed ? `installed ${status.installed}` : 'not installed'}${status.problems.length > 0 && status.installed ? ` (${status.problems.join('; ')})` : ''}  ${here}`;
    });
    return `${lines.join('\n')}\n`;
  }

  if (sub === 'install') {
    const def = defs.find((item) => item.id === ids[0]);
    if (!def) return `Unknown tool: ${ids[0] ?? ''}\n${TOOLS_USAGE}`;
    const result = await installTool(def, { home, root, yes: options.yes, confirm: askYesNo });
    return `${result.status}: ${result.message}\n`;
  }

  if (sub === 'enable' || sub === 'disable') {
    const unknown = ids.filter((id) => !defs.some((def) => def.id === id));
    if (ids.length === 0 || unknown.length > 0) return `${unknown.length > 0 ? `Unknown tool: ${unknown.join(', ')}\n` : ''}${TOOLS_USAGE}`;
    const workspace = resolveWorkspace(workspaceFlag);
    const stored = storedFor(workspace.id);
    const on = new Set(defs.filter((def) => toolEnabled(def, stored)).map((def) => def.id));
    for (const id of ids) {
      if (sub === 'enable') on.add(id);
      else on.delete(id);
    }
    let purge: string[] = [];
    if (sub === 'disable') {
      const withData = defs.filter((def) => ids.includes(def.id) && def.cleanup.length > 0);
      for (const def of withData) {
        const question = `Delete the data of ${def.name} in ${workspace.path} (${def.cleanup.join(', ')})?`;
        if (parsed.flags['delete-data'] === true && (options.yes || (await askYesNo(question)))) purge.push(def.id);
      }
      purge = [...new Set(purge)];
    }
    const result = await sync(workspace.path, { tools: [...on], yes: options.yes, confirm: askYesNo, purgeToolData: purge });
    const lines = [`${sub === 'enable' ? 'enabled' : 'disabled'} ${ids.join(', ')} in ${workspace.id}`, ...formatToolOutcomes(result)];
    const kept = defs.filter((def) => sub === 'disable' && ids.includes(def.id) && def.cleanup.length > 0 && !purge.includes(def.id));
    for (const def of kept) lines.push(`  ${def.name} data kept (${def.cleanup.join(', ')}); delete it with: acc tools disable ${def.id} --delete-data`);
    const followUp = sub === 'enable' ? speckitFollowUp(result, workspace.path, process.cwd()) : null;
    if (followUp) lines.push(followUp);
    return `${lines.join('\n')}\n`;
  }
  return TOOLS_USAGE;
}

/** One tool as the dashboard shows it for a workspace. */
export interface WorkspaceToolRow {
  id: string;
  name: string;
  description: string;
  pinned: string;
  default: boolean;
  /** On for this workspace (a stored choice, else the registry default). */
  enabled: boolean;
  /** Version found on this machine, null when not installed. */
  installed: string | null;
  problems: string[];
  /** The tool keeps data in the repo that is deleted only on request (e.g. `.acc/codegraph`). */
  hasData: boolean;
}

/** The registry with the state of each tool for a workspace. `id` may be a workspace that is not registered yet: defaults then. */
export function workspaceToolRows(id: string | null): WorkspaceToolRow[] {
  const root = resolveAccRoot(process.cwd());
  const stored = id ? storedFor(id) : {};
  return loadTools(root).map((def) => {
    const status = toolStatus(def, accHome(), root);
    return {
      id: def.id,
      name: def.name,
      description: def.description,
      pinned: def.version,
      default: def.default,
      enabled: toolEnabled(def, stored),
      installed: status.installed,
      problems: status.problems,
      hasData: def.cleanup.length > 0,
    };
  });
}

/** Store the tool choices of a registered workspace and sync it. `purge` names tools whose data is deleted (the caller asked the owner). */
export async function applyWorkspaceTools(id: string, tools: string[], purge: string[]): Promise<SyncResult> {
  const row = readWorkspace(id);
  if (!row) throw new Error(`Unknown workspace: ${id}`);
  const known = loadTools(resolveAccRoot(process.cwd())).map((def) => def.id);
  return syncRepo(row.path, {
    tools: tools.filter((tool) => known.includes(tool)),
    purgeToolData: purge.filter((tool) => known.includes(tool)),
    skipTools: false,
  });
}
