import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { vendoredSkillDir, type ToolDef } from '@acc/core';

/*
 * Machine-level side of the tool registry: which tools are installed, at which version, and how to install one.
 * Nothing here knows about a repo; `engine.ts` and the CLI decide where a tool is switched on.
 * Installs go to `<ACC_HOME>/tools/<id>/` and are never global (`npm i -g` and `codegraph install` are not used).
 */

export interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
}
export type Runner = (command: string, args: string[], options?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number }) => RunResult;

/** Runs a command without a shell. Telemetry variables of the tool are always added. */
export const defaultRunner: Runner = (command, args, options = {}) => {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    encoding: 'utf8',
    timeout: options.timeoutMs ?? 300_000,
    maxBuffer: 32 * 1024 * 1024,
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
};

export interface ToolRecord {
  version: string;
  /** Absolute path of the executable (npm and uv installs). */
  bin?: string;
  /** Absolute folder of the installed skills (vendored installs). */
  skillsDir?: string;
  installedAt: string;
}
interface ToolState {
  tools: Record<string, ToolRecord>;
}

export const toolsRoot = (home: string): string => path.join(home, 'tools');
const stateFile = (home: string): string => path.join(toolsRoot(home), 'state.json');

export function readToolState(home: string): ToolState {
  try {
    const parsed = JSON.parse(readFileSync(stateFile(home), 'utf8')) as Partial<ToolState>;
    if (parsed.tools && typeof parsed.tools === 'object') return { tools: parsed.tools };
  } catch {
    // Missing or unreadable: nothing is installed as far as ACC knows.
  }
  return { tools: {} };
}

function writeToolState(home: string, state: ToolState): void {
  mkdirSync(toolsRoot(home), { recursive: true });
  writeFileSync(stateFile(home), `${JSON.stringify(state, null, 2)}\n`);
}

const VERSION = /\d+\.\d+\.\d+[0-9A-Za-z.+-]*/;

/** Version a binary reports, or null when it does not run. */
export function binVersion(bin: string, args: string[], run: Runner, env: Record<string, string> = {}): string | null {
  const result = run(bin, args, { env, timeoutMs: 20_000 });
  if (result.status !== 0) return null;
  return VERSION.exec(`${result.stdout}\n${result.stderr}`)?.[0] ?? null;
}

/** The `uv` binary: on PATH or in the folder its installer uses. */
export function findUv(run: Runner = defaultRunner, home = process.env.HOME ?? ''): string | null {
  for (const candidate of ['uv', path.join(home, '.local', 'bin', 'uv')]) if (binVersion(candidate, ['--version'], run)) return candidate;
  return null;
}

export function prereqOk(name: 'node' | 'uv', run: Runner = defaultRunner): boolean {
  return name === 'node' ? true : findUv(run) !== null;
}

/** Executable to start for a tool: the one ACC installed, else the bare name on PATH. */
export function resolveToolBin(def: ToolDef, home: string): string | null {
  const record = readToolState(home).tools[def.id];
  if (record?.bin && existsSync(record.bin)) return record.bin;
  return def.install.bin ?? null;
}

/** Installed skills folder of a vendored tool. */
export function toolSkillsDir(def: ToolDef, home: string): string {
  return path.join(toolsRoot(home), def.id, 'skills');
}

export interface ToolStatus {
  id: string;
  name: string;
  pinned: string;
  installed: string | null;
  bin: string | null;
  problems: string[];
  ok: boolean;
}

/** Where a tool stands on this machine. `installed` is the version found, for the bin ACC installed or the one on PATH. */
export function toolStatus(def: ToolDef, home: string, root: string, run: Runner = defaultRunner): ToolStatus {
  const problems: string[] = [];
  let installed: string | null = null;
  let bin: string | null = null;
  for (const prereq of def.prereqs) if (!prereqOk(prereq, run)) problems.push(`prerequisite ${prereq} is missing`);
  if (def.install.method === 'vendored') {
    const record = readToolState(home).tools[def.id];
    installed = record?.version ?? null;
    // Vendored: nothing to run; the copy in ACC_HOME must match the registry.
    if (!def.skills.every((skill) => existsSync(vendoredSkillDir(root, skill.source)))) problems.push('vendored files are missing from the registry');
  } else if (def.install.method !== 'none') {
    bin = resolveToolBin(def, home);
    installed = bin ? binVersion(bin, def.install.versionArgs, run, def.privacy.env) : null;
    if (!installed) problems.push(`not installed (acc tools install ${def.id})`);
  }
  if (installed && def.install.method !== 'vendored' && installed !== def.version) problems.push(`version ${installed} is installed, ${def.version} is pinned`);
  if (def.install.method === 'vendored' && installed !== def.version) problems.push(`not installed (acc tools install ${def.id})`);
  return { id: def.id, name: def.name, pinned: def.version, installed, bin, problems, ok: problems.length === 0 };
}

export interface InstallResult {
  status: 'installed' | 'present' | 'skipped' | 'failed';
  message: string;
}

export interface InstallOptions {
  home: string;
  root: string;
  /** `--yes`: install a missing system prerequisite without asking. */
  yes?: boolean;
  /** Asks the owner. Without it (no terminal) a missing prerequisite is reported, not installed. */
  confirm?: (question: string) => Promise<boolean>;
  run?: Runner;
  now?: Date;
}

/** Installs `uv` with its official installer. Always asked first. */
async function installUv(options: InstallOptions, run: Runner): Promise<string | null> {
  const question = 'Spec Kit needs uv, which is not installed. Install it now with the official installer (https://astral.sh/uv)?';
  const allowed = options.yes === true || (options.confirm ? await options.confirm(question) : false);
  if (!allowed) return 'uv is required and was not installed: run again with --yes, or install it yourself (https://docs.astral.sh/uv/)';
  const result = run('sh', ['-c', 'curl -LsSf https://astral.sh/uv/install.sh | sh'], { env: { UV_NO_MODIFY_PATH: '1', UV_NO_UPDATE_CHECK: '1' } });
  return result.status === 0 ? null : `uv install failed: ${result.stderr.trim().split('\n').pop() ?? 'unknown error'}`;
}

/**
 * Bring a tool to its pinned version. Safe to call every time: an up-to-date tool is `present`.
 * npm: into `<home>/tools/<id>`. uv: `uv tool install` (uv keeps its own folder). vendored: copy the skills out of the registry.
 */
export async function installTool(def: ToolDef, options: InstallOptions): Promise<InstallResult> {
  const run = options.run ?? defaultRunner;
  const before = toolStatus(def, options.home, options.root, run);
  if (def.install.method === 'none') return { status: 'present', message: `${def.name}: nothing to install` };
  if (before.ok) return { status: 'present', message: `${def.name} ${before.installed} is installed` };
  const env = def.privacy.env;
  const state = readToolState(options.home);
  const record = (extra: Partial<ToolRecord>): void => {
    state.tools[def.id] = { version: def.version, installedAt: (options.now ?? new Date()).toISOString(), ...extra };
    writeToolState(options.home, state);
  };

  if (def.install.method === 'vendored') {
    const target = toolSkillsDir(def, options.home);
    rmSync(target, { recursive: true, force: true });
    for (const skill of def.skills) {
      const source = vendoredSkillDir(options.root, skill.source);
      if (!existsSync(source)) return { status: 'failed', message: `${def.name}: ${source} is missing` };
      cpSync(source, path.join(target, skill.name), { recursive: true });
    }
    record({ skillsDir: target });
    return { status: 'installed', message: `${def.name} ${def.version} copied to ${target}` };
  }

  if (def.prereqs.includes('uv') && !prereqOk('uv', run)) {
    const problem = await installUv(options, run);
    if (problem) return { status: problem.startsWith('uv is required') ? 'skipped' : 'failed', message: problem };
  }

  if (def.install.method === 'npm') {
    const prefix = path.join(toolsRoot(options.home), def.id);
    mkdirSync(prefix, { recursive: true });
    const result = run('npm', ['install', '--prefix', prefix, '--no-audit', '--no-fund', '--loglevel=error', `${def.install.package}@${def.version}`], { env });
    if (result.status !== 0) return { status: 'failed', message: `${def.name}: npm install failed: ${result.stderr.trim().split('\n').pop() ?? ''}` };
    const bin = path.join(prefix, 'node_modules', '.bin', def.install.bin ?? def.id);
    const found = binVersion(bin, def.install.versionArgs, run, env);
    if (found !== def.version) return { status: 'failed', message: `${def.name}: installed ${found ?? 'nothing that runs'}, expected ${def.version}` };
    record({ bin });
    return { status: 'installed', message: `${def.name} ${def.version} installed in ${prefix}` };
  }

  // uv
  const uv = findUv(run) ?? 'uv';
  const result = run(uv, ['tool', 'install', '--force', '--prerelease', 'allow', `${def.install.package}==${def.version}`], { env });
  if (result.status !== 0) return { status: 'failed', message: `${def.name}: uv tool install failed: ${result.stderr.trim().split('\n').pop() ?? ''}` };
  const found =
    binVersion(def.install.bin ?? def.id, def.install.versionArgs, run, env) ??
    binVersion(path.join(process.env.HOME ?? '', '.local', 'bin', def.install.bin ?? def.id), def.install.versionArgs, run, env);
  if (!found) return { status: 'failed', message: `${def.name}: installed, but ${def.install.bin} does not run (is ~/.local/bin on PATH?)` };
  record({});
  return { status: 'installed', message: `${def.name} ${found} installed with uv` };
}

/** `ok` / `warn` lines for `acc doctor`, one per tool in `wanted`. */
export function doctorToolLines(defs: ToolDef[], wanted: Set<string>, home: string, root: string, run: Runner = defaultRunner): string[] {
  const lines: string[] = [];
  for (const def of defs.filter((item) => wanted.has(item.id))) {
    const status = toolStatus(def, home, root, run);
    lines.push(status.ok ? `ok tool ${def.id} ${status.installed ?? def.version}` : `warn tool ${def.id}: ${status.problems.join('; ')}`);
  }
  if (lines.length === 0) lines.push('ok tools: none enabled in a workspace');
  return lines;
}
