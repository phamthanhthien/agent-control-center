import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isInside } from '../pathGuard.js';

/*
 * The commands a repo can run: the scripts of package.json (and of the workspace packages when the repo uses turbo) mapped to
 * a few well-known ids, then `.acc/run.json` on top. Nothing here runs a command.
 */

export interface RunCommand {
  id: string;
  label: string;
  cmd: string;
  /** Folder to run in, relative to the session folder. */
  cwd: string;
  /** Gets a free port in `PORT`. A dev server. */
  port: boolean;
  /** Milliseconds; 0 means no limit. Unset means the default (15 minutes, none for a dev server). */
  timeoutMs?: number;
  source: 'package.json' | 'run.json';
}

export interface Detected {
  commands: RunCommand[];
  warnings: string[];
}

export const DEFAULT_TIMEOUT_MS = 15 * 60_000;

/** The time limit of a command in milliseconds, or null for no limit. */
export function timeoutOf(command: Pick<RunCommand, 'id' | 'port' | 'timeoutMs'>): number | null {
  if (command.timeoutMs !== undefined) return command.timeoutMs > 0 ? command.timeoutMs : null;
  return command.port || command.id === 'dev' || command.id.endsWith(':dev') ? null : DEFAULT_TIMEOUT_MS;
}

const WELL_KNOWN: { id: string; label: string; scripts: string[]; port: boolean }[] = [
  { id: 'dev', label: 'Dev server', scripts: ['dev', 'start', 'serve'], port: true },
  { id: 'test', label: 'Test', scripts: ['test'], port: false },
  { id: 'lint', label: 'Lint', scripts: ['lint'], port: false },
  { id: 'typecheck', label: 'Typecheck', scripts: ['typecheck', 'check-types', 'types', 'tsc'], port: false },
  { id: 'build', label: 'Build', scripts: ['build'], port: false },
];

type Manager = 'pnpm' | 'yarn' | 'bun' | 'npm';

function managerOf(root: string): Manager {
  if (existsSync(path.join(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(path.join(root, 'yarn.lock'))) return 'yarn';
  if (existsSync(path.join(root, 'bun.lock')) || existsSync(path.join(root, 'bun.lockb'))) return 'bun';
  return 'npm';
}

function scriptCommand(manager: Manager, script: string): string {
  if (manager === 'yarn') return `yarn ${script}`;
  if (manager === 'npm' && script === 'test') return 'npm test';
  return `${manager} run ${script}`;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function scriptsOf(dir: string): Record<string, string> {
  const json = readJson(path.join(dir, 'package.json'));
  const scripts = typeof json === 'object' && json !== null ? (json as { scripts?: unknown }).scripts : null;
  if (typeof scripts !== 'object' || scripts === null) return {};
  return Object.fromEntries(Object.entries(scripts as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

/** Workspace package patterns of package.json (`workspaces`) and pnpm-workspace.yaml (`packages:`). */
function workspacePatterns(root: string): string[] {
  const patterns: string[] = [];
  const json = readJson(path.join(root, 'package.json'));
  if (typeof json === 'object' && json !== null) {
    const ws = (json as { workspaces?: unknown }).workspaces;
    const list = Array.isArray(ws) ? ws : typeof ws === 'object' && ws !== null ? (ws as { packages?: unknown }).packages : null;
    if (Array.isArray(list)) for (const item of list) if (typeof item === 'string') patterns.push(item);
  }
  try {
    const yaml = readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
    let inPackages = false;
    for (const raw of yaml.split(/\r?\n/)) {
      if (/^packages\s*:/.test(raw)) {
        inPackages = true;
        continue;
      }
      if (inPackages && /^\S/.test(raw)) inPackages = false;
      const item = inPackages ? /^\s*-\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/.exec(raw) : null;
      if (item?.[1]) patterns.push(item[1]);
    }
  } catch {
    // No pnpm-workspace.yaml.
  }
  return patterns.filter((pattern) => !pattern.startsWith('!'));
}

/** Package folders for patterns like `apps/*`, `packages/**` and a plain folder. Relative, with `/`. */
function workspaceDirs(root: string, patterns: string[]): string[] {
  const found = new Set<string>();
  for (const pattern of patterns) {
    const clean = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
    const base = clean.replace(/\/\*\*?$/, '');
    if (base.includes('*')) continue;
    const star = clean !== base;
    if (!star) {
      if (existsSync(path.join(root, clean, 'package.json'))) found.add(clean);
      continue;
    }
    try {
      for (const entry of readdirSync(path.join(root, base), { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name !== 'node_modules' && existsSync(path.join(root, base, entry.name, 'package.json')))
          found.add(`${base}/${entry.name}`);
      }
    } catch {
      // The folder does not exist.
    }
  }
  return [...found].sort();
}

function fromScripts(scripts: Record<string, string>, manager: Manager, prefix: string, cwd: string): RunCommand[] {
  const out: RunCommand[] = [];
  for (const known of WELL_KNOWN) {
    const script = known.scripts.find((name) => name in scripts);
    if (!script) continue;
    out.push({
      id: prefix ? `${prefix}:${known.id}` : known.id,
      label: prefix ? `${known.label} (${prefix})` : known.label,
      cmd: scriptCommand(manager, script),
      cwd,
      port: known.port,
      source: 'package.json',
    });
  }
  return out;
}

const ID = /^[\w:.-]{1,40}$/;

export interface RunConfig {
  commands: unknown[];
}

/** `.acc/run.json` of a folder, or null when there is none. Throws on a file that is not JSON. */
export function readRunConfig(dir: string): RunConfig | null {
  const file = path.join(dir, '.acc', 'run.json');
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as { commands?: unknown }).commands)) {
    throw new Error('expected { "commands": [...] }');
  }
  return { commands: (parsed as { commands: unknown[] }).commands };
}

function fromConfig(config: RunConfig, session: string, warnings: string[]): RunCommand[] {
  const out: RunCommand[] = [];
  config.commands.forEach((item, index) => {
    const entry = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
    const where = `.acc/run.json command ${index + 1}`;
    const id = typeof entry.id === 'string' ? entry.id : '';
    const cmd = typeof entry.cmd === 'string' ? entry.cmd.trim() : '';
    if (!ID.test(id)) return void warnings.push(`${where}: "id" must be 1-40 letters, digits, "-", "_", ":" or "."`);
    if (!cmd || cmd.length > 2000) return void warnings.push(`${where} (${id}): "cmd" must be a command of at most 2000 characters`);
    const cwd = typeof entry.cwd === 'string' && entry.cwd.trim() ? entry.cwd.trim() : '.';
    if (path.isAbsolute(cwd) || !isInside(session, path.resolve(session, cwd)))
      return void warnings.push(`${where} (${id}): "cwd" must stay inside the session folder`);
    const command: RunCommand = {
      id,
      label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim().slice(0, 60) : id,
      cmd,
      cwd: cwd.replace(/\\/g, '/'),
      port: entry.port === true,
      source: 'run.json',
    };
    if (typeof entry.timeoutMs === 'number' && Number.isFinite(entry.timeoutMs) && entry.timeoutMs >= 0) command.timeoutMs = entry.timeoutMs;
    out.push(command);
  });
  return out;
}

export interface DetectOptions {
  /** The session folder (the worktree). */
  cwd: string;
  /** The repository the worktree was made from. `.acc/run.json` is read from there when the worktree has none. */
  originCwd?: string | null;
}

export function detectCommands(options: DetectOptions): Detected {
  const warnings: string[] = [];
  const root = options.cwd;
  const manager = managerOf(root);
  const commands: RunCommand[] = fromScripts(scriptsOf(root), manager, '', '.');
  if (existsSync(path.join(root, 'turbo.json'))) {
    const dirs = workspaceDirs(root, workspacePatterns(root));
    const names = dirs.map((dir) => path.posix.basename(dir));
    dirs.forEach((dir, index) => {
      const short = names.filter((name) => name === names[index]).length > 1 ? dir.replace(/\//g, '-') : (names[index] as string);
      commands.push(...fromScripts(scriptsOf(path.join(root, dir)), manager, short, dir));
    });
  }
  let config: RunConfig | null = null;
  for (const dir of [root, options.originCwd].filter((item): item is string => Boolean(item))) {
    try {
      config = readRunConfig(dir);
    } catch (error) {
      warnings.push(`.acc/run.json in ${dir} could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (config) break;
  }
  if (config) {
    for (const custom of fromConfig(config, root, warnings)) {
      const at = commands.findIndex((item) => item.id === custom.id);
      if (at >= 0) commands[at] = custom;
      else commands.push(custom);
    }
  }
  return { commands, warnings };
}
