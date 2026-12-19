import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { hermesHome, hooksFileEntryCount, loadProfiles, readSpeckitInstall, SPECKIT_NOT_SET_UP, unknownProfileWarnings } from '@acc/core';
import { openDatabase, rulesNeedingAudit } from '@acc/db';
import { accBinPath, accHome, kiroCliAgent, resolveAccRoot } from '../commands/engine.js';
import { hooksStatus, listWorkspaces, type WorkspaceRef } from '../hooks/hooks.js';

const MCP_FILES = ['.cursor/mcp.json', '.kiro/settings/mcp.json', '.mcp.json'];
const MCP_USER_FILES = ['.cursor/mcp.json', '.kiro/settings/mcp.json', '.claude.json', '.codex/config.toml'];
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DoctorCheckOptions {
  workspaces?: WorkspaceRef[];
  home?: string;
  /** PATH to search for a bare `acc`. Defaults to process.env.PATH. */
  pathEnv?: string;
  /** Output of `kiro-cli --version`, or null when kiro-cli is not installed. Defaults to running it. */
  kiroVersion?: string | null;
  now?: number;
  /** Path of the running `bin/acc.js`. Defaults to `accBinPath()`. */
  accBin?: string;
  /** Delete the stray temp files `acc doctor` finds (`acc doctor --fix`). */
  fix?: boolean;
}

/** Folders that hold a file ACC replaces through `writeFileSafe`, relative to the home folder or to a repo. */
const USER_TEMP_DIRS = ['', '.cursor', '.kiro/settings', '.kiro/hooks', '.claude', '.codex'];
const REPO_TEMP_DIRS = ['', '.cursor', '.kiro/settings', '.kiro/hooks', '.claude', '.codex', '.acc'];
const ACC_TEMP_DIRS = ['', 'bin', 'library', 'library/mcp'];
/** A temp file younger than this may belong to a write that is still running. */
export const STRAY_TEMP_AGE_MS = 60_000;
/** `.<name>.acc-<pid>-<hex>.tmp` from `writeFileSafe`, and `<name>.<pid>.acc-tmp` from versions before it. */
const STRAY_TEMP = /^\..+\.acc-.+\.tmp$|\.acc-tmp$/;

function executable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function onPath(name: string, pathEnv: string): boolean {
  return pathEnv.split(path.delimiter).some((dir) => dir && executable(path.join(dir, name)));
}

export function detectKiroCliVersion(): string | null {
  try {
    return execFileSync('kiro-cli', ['--version'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

interface McpEntryShape {
  command?: string;
  args?: string[];
}

/** The ACC entry of a JSON MCP file, or of the marked region ACC writes into `~/.codex/config.toml`. */
function mcpEntry(file: string): McpEntryShape | null {
  try {
    const text = readFileSync(file, 'utf8');
    if (file.endsWith('.yaml')) {
      // Hermes: the marked region `acc init` writes under `mcp_servers:` of config.yaml. Lines outside it are never read.
      const region = /# >>> agent-control-center[\s\S]*?# <<< agent-control-center/.exec(text)?.[0];
      const command = region ? /^\s+command: (".*")\s*$/m.exec(region)?.[1] : undefined;
      const args = region ? /^\s+args: (\[.*\])\s*$/m.exec(region)?.[1] : undefined;
      return command ? { command: JSON.parse(command) as string, ...(args ? { args: JSON.parse(args) as string[] } : {}) } : null;
    }
    if (file.endsWith('.toml')) {
      const region = /# >>> agent-control-center[\s\S]*?# <<< agent-control-center/.exec(text)?.[0];
      const command = region ? /^command = (".*")$/m.exec(region)?.[1] : undefined;
      const args = region ? /^args = (\[.*\])$/m.exec(region)?.[1] : undefined;
      return command ? { command: JSON.parse(command) as string, ...(args ? { args: JSON.parse(args) as string[] } : {}) } : null;
    }
    const parsed = JSON.parse(text) as { mcpServers?: Record<string, McpEntryShape> };
    return parsed.mcpServers?.['agent-control-center'] ?? parsed.mcpServers?.acc ?? null;
  } catch {
    return null;
  }
}

/**
 * One MCP file. A bare command is the only case that needs `acc` on PATH. An absolute command goes stale when node or the
 * package moves; `fix` says what rewrites it.
 */
function mcpLine(label: string, entry: McpEntryShape, pathEnv: string, fix: string): string {
  if (!entry.command) return `ok mcp ${label}`;
  if (!path.isAbsolute(entry.command)) {
    return onPath(entry.command, pathEnv)
      ? `warn mcp ${label} runs bare "${entry.command}": this shell finds it, agents started from an app may not (${fix} writes an absolute command, except in committed or tracked files)`
      : `warn mcp ${label} runs bare "${entry.command}" and it is not on PATH, so the agent has no ACC tools: put acc on PATH (npm i -g @ptthien/acc) or ${fix}`;
  }
  if (!executable(entry.command)) return `warn mcp ${label} command ${entry.command} is not executable (node moved or removed?): ${fix} rewrites it`;
  if (entry.args?.[0] && path.isAbsolute(entry.args[0]) && !existsSync(entry.args[0]))
    return `warn mcp ${label} script ${entry.args[0]} does not exist: ${fix} rewrites it`;
  return `ok mcp ${label}`;
}

/** The ACC MCP entry of every managed config must start on the PATH the agent uses, not the one of this shell. */
function mcpChecks(workspaces: WorkspaceRef[], pathEnv: string, home: string, injectedHome: boolean): string[] {
  const lines: string[] = [];
  for (const workspace of workspaces) {
    for (const rel of MCP_FILES) {
      const file = path.join(workspace.path, ...rel.split('/'));
      if (!existsSync(file)) continue;
      const entry = mcpEntry(file);
      if (entry) lines.push(mcpLine(`${workspace.id}/${rel}`, entry, pathEnv, 'acc sync'));
    }
  }
  // User-level files are in no repo: `acc init` writes them and the session-start hook repairs them.
  for (const rel of MCP_USER_FILES) {
    const file = path.join(home, ...rel.split('/'));
    if (!existsSync(file)) continue;
    const entry = mcpEntry(file);
    if (entry) lines.push(mcpLine(`~/${rel}`, entry, pathEnv, 'acc init (or acc sync for a repo file)'));
  }
  // Hermes keeps its MCP servers in its own home (HERMES_HOME), only when the `hermes` target wrote a region there.
  const hermes = path.join(hermesHome(injectedHome ? { home } : {}), 'config.yaml');
  if (existsSync(hermes)) {
    const entry = mcpEntry(hermes);
    if (entry) lines.push(mcpLine('hermes config.yaml', entry, pathEnv, 'acc init'));
  }
  return lines;
}

/** Temp files a write left behind, older than a minute, in the folders of the files ACC replaces. */
export function findStrayTemps(dirs: string[], now: number): string[] {
  const found = new Set<string>();
  for (const dir of dirs) {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!STRAY_TEMP.test(name)) continue;
      const file = path.join(dir, name);
      try {
        const stat = statSync(file);
        if (stat.isFile() && now - stat.mtimeMs > STRAY_TEMP_AGE_MS) found.add(file);
      } catch {
        // Gone already.
      }
    }
  }
  return [...found].sort();
}

function strayTempChecks(workspaces: WorkspaceRef[], home: string, hermesDir: string, now: number, fix: boolean): string[] {
  const dirs = [
    ...USER_TEMP_DIRS.map((rel) => path.join(home, ...rel.split('/').filter(Boolean))),
    ...ACC_TEMP_DIRS.map((rel) => path.join(accHome(), ...rel.split('/').filter(Boolean))),
    hermesDir,
    ...workspaces.flatMap((workspace) => REPO_TEMP_DIRS.map((rel) => path.join(workspace.path, ...rel.split('/').filter(Boolean)))),
  ];
  const stray = findStrayTemps(dirs, now);
  if (stray.length === 0) return ['ok no stray temp files next to ACC config files'];
  return stray.map((file) => {
    if (!fix) return `warn temp file ${file} was left by an interrupted write: acc doctor --fix removes it`;
    try {
      rmSync(file, { force: true });
      return `ok removed stray temp file ${file}`;
    } catch (error) {
      return `warn could not remove stray temp file ${file}: ${error instanceof Error ? error.message : String(error)}`;
    }
  });
}

/** Spec Kit per repo: skills indexed, or the way to set it up without installing it for one tool. */
function speckitChecks(workspaces: WorkspaceRef[]): string[] {
  return workspaces.flatMap((workspace) => {
    if (!existsSync(workspace.path)) return [];
    const install = readSpeckitInstall(workspace.path);
    if (!install) return [`warn speckit ${workspace.id}: ${SPECKIT_NOT_SET_UP}. Run: acc speckit install ${workspace.path}`];
    return [
      `ok speckit ${workspace.id}: ${install.skills.length} skills, Spec Kit ${install.version ?? '?'}, integrations ${install.integrations.join(', ') || 'none'}`,
    ];
  });
}

function kiroChecks(workspaces: WorkspaceRef[], home: string, version: string | null): string[] {
  const lines: string[] = [];
  const major = version ? Number(/(\d+)\.\d+/.exec(version)?.[1]) : NaN;
  const agent = kiroCliAgent();
  const ideFiles = workspaces.filter((ws) => {
    const file = path.join(ws.path, '.kiro', 'hooks', 'acc-telemetry.json');
    return existsSync(file) && hooksFileEntryCount(readFileSync(file, 'utf8'), 'kiro-v1', ['telemetry']) > 0;
  });
  if (version === null) {
    lines.push('ok kiro-cli not installed (IDE hooks only)');
  } else if (Number.isFinite(major) && major < 3) {
    lines.push(`ok kiro-cli ${version} reads hooks from agent configs, not .kiro/hooks/*.json`);
    if (!agent) lines.push('warn kiro-cli hooks are off: pick an agent with acc hooks install --target kiro --kiro-agent <name>');
    else {
      const file = path.join(home, '.kiro', 'agents', `${agent}.json`);
      const count = existsSync(file) ? hooksFileEntryCount(readFileSync(file, 'utf8'), 'kiro-agent', ['telemetry']) : 0;
      lines.push(
        count > 0 ? `ok kiro-cli agent ${agent} has ${count} ACC hooks` : `warn kiro-cli agent ${agent} has no ACC hooks: run acc hooks install --target kiro`
      );
    }
  } else {
    lines.push(`ok kiro-cli ${version} reads .kiro/hooks/*.json`);
  }
  if (ideFiles.length > 0) lines.push(`ok kiro IDE hook files in ${ideFiles.length} workspace(s); the IDE runs them only in a trusted workspace`);
  return lines;
}

async function silenceChecks(workspaces: WorkspaceRef[], home: string, now: number): Promise<string[]> {
  const lines: string[] = [];
  const status = await hooksStatus({ workspaces, home });
  for (const row of status.rows) {
    if (!row.installed) continue;
    const name = row.surface ? `kiro ${row.surface === 'ide' ? 'IDE' : 'CLI'}` : row.target;
    const last = row.lastSeenAt ? Date.parse(row.lastSeenAt) : NaN;
    if (!Number.isFinite(last)) lines.push(`warn hooks ${row.workspace} ${name}: installed, no event ever arrived`);
    else if (now - last > DAY_MS) lines.push(`warn hooks ${row.workspace} ${name}: installed, last event ${row.lastSeenAt} (over 24 h ago)`);
    else lines.push(`ok hooks ${row.workspace} ${name}: last event ${row.lastSeenAt}`);
  }
  return lines;
}

/** A workspace row whose `profile_id` is not configured is a warning. No profiles at all is fine. */
function profileChecks(start: string): string[] {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return [];
  try {
    const db = openDatabase(file);
    try {
      const rows = db.$sqlite.prepare('SELECT id, profile_id AS profileId FROM workspaces WHERE profile_id IS NOT NULL').all() as unknown as {
        id: string;
        profileId: string;
      }[];
      return unknownProfileWarnings(rows, loadProfiles(resolveAccRoot(start))).map((message) => `warn ${message}`);
    } finally {
      db.$sqlite.close();
    }
  } catch {
    return [];
  }
}

/** A rule people keep correcting is the best candidate for a check: say so until `acc rules audit` has looked at it. */
function auditChecks(now: number): string[] {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return [];
  try {
    const db = openDatabase(file);
    try {
      return rulesNeedingAudit(db, { now }).map(
        (item) => `warn rule ${item.ruleId} was corrected ${item.count} times: acc rules audit${item.workspaceId ? ` ${item.workspaceId}` : ''}`
      );
    } finally {
      db.$sqlite.close();
    }
  } catch {
    return [];
  }
}

/** Checks that need the workspace list and the DB; `doctor()` in engine.ts stays synchronous and file-only. */
export async function doctorChecks(options: DoctorCheckOptions = {}): Promise<string[]> {
  const workspaces = options.workspaces ?? (await listWorkspaces());
  const home = options.home ?? homedir();
  const pathEnv = options.pathEnv ?? process.env.PATH ?? '';
  const version = options.kiroVersion === undefined ? detectKiroCliVersion() : options.kiroVersion;
  const lines = [...mcpChecks(workspaces, pathEnv, home, options.home !== undefined), ...kiroChecks(workspaces, home, version), ...speckitChecks(workspaces)];
  const bin = options.accBin ?? accBinPath();
  if (bin.split(/[\\/]/).includes('_npx'))
    lines.push(
      `warn acc runs from the npx cache (${bin}): acc sync and acc hooks install write that path, and npm can clear or replace it. Install with npm i -g @ptthien/acc`
    );
  lines.push(...strayTempChecks(workspaces, home, hermesHome(options.home !== undefined ? { home } : {}), options.now ?? Date.now(), options.fix === true));
  lines.push(...profileChecks(process.cwd()));
  lines.push(...auditChecks(options.now ?? Date.now()));
  lines.push(...(await silenceChecks(workspaces, home, options.now ?? Date.now())));
  return lines;
}
