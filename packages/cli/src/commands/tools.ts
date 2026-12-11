import { spawnSync } from 'cross-spawn';
import { homedir } from 'node:os';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readToolState, resolveToolBin, toolsRoot, vendoredSkillDir, type ToolDef, type ToolRecord } from '@acc/core';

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

/** Runs commands including Windows batch shims, with arguments escaped by cross-spawn. */
export const defaultRunner: Runner = (command, args, options = {}) => {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    encoding: 'utf8',
    timeout: options.timeoutMs ?? 300_000,
    maxBuffer: 32 * 1024 * 1024,
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr || result.error?.message || '' };
};

const stateFile = (home: string): string => path.join(toolsRoot(home), 'state.json');

function writeToolState(home: string, state: { tools: Record<string, ToolRecord> }): void {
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
export function findUv(run: Runner = defaultRunner, home = homedir()): string | null {
  for (const candidate of ['uv', ...['.local', '.cargo'].map((dir) => path.join(home, dir, 'bin', process.platform === 'win32' ? 'uv.exe' : 'uv'))])
    if (binVersion(candidate, ['--version'], run)) return candidate;
  return null;
}

export function prereqOk(name: 'node' | 'uv', run: Runner = defaultRunner): boolean {
  return name === 'node' ? true : findUv(run) !== null;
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
  run?: Runner;
  now?: Date;
}

/** ACC never downloads or runs an installer script. A missing uv is reported with how to install it. */
const UV_MISSING =
  'Spec Kit needs uv, which is not installed, so Spec Kit was skipped. Install uv yourself (macOS: `brew install uv`; other systems: https://docs.astral.sh/uv/getting-started/installation/), then run this again.';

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
    return { status: 'skipped', message: UV_MISSING };
  }

  if (def.install.method === 'npm') {
    const prefix = path.join(toolsRoot(options.home), def.id);
    mkdirSync(prefix, { recursive: true });
    const result = run(
      'npm',
      ['install', '--prefix', prefix, '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error', `${def.install.package}@${def.version}`],
      { env }
    );
    if (result.status !== 0) return { status: 'failed', message: `${def.name}: npm install failed: ${result.stderr.trim().split('\n').pop() ?? ''}` };
    const bin = resolveToolBin(def, options.home);
    const found = bin && path.isAbsolute(bin) ? binVersion(bin, def.install.versionArgs, run, env) : null;
    if (found !== def.version) return { status: 'failed', message: `${def.name}: installed ${found ?? 'nothing that runs'}, expected ${def.version}` };
    record({ bin: bin ?? undefined });
    return { status: 'installed', message: `${def.name} ${def.version} installed in ${prefix}` };
  }

  // uv
  const uv = findUv(run) ?? 'uv';
  const result = run(uv, ['tool', 'install', '--force', `${def.install.package}==${def.version}`], { env });
  if (result.status !== 0) return { status: 'failed', message: `${def.name}: uv tool install failed: ${result.stderr.trim().split('\n').pop() ?? ''}` };
  const found =
    binVersion(def.install.bin ?? def.id, def.install.versionArgs, run, env) ??
    binVersion(
      path.join(homedir(), '.local', 'bin', `${def.install.bin ?? def.id}${process.platform === 'win32' ? '.exe' : ''}`),
      def.install.versionArgs,
      run,
      env
    );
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
