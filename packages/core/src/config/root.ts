import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

/** Environment variable that points at an ACC root: a folder holding `acc.config.yaml` and `registry/`. */
export const ACC_ROOT_ENV = 'ACC_ROOT';

/** Same as `ACC_ROOT`; the `--registry <dir>` CLI flag sets it. It wins over `ACC_ROOT` when both are set. */
export const ACC_REGISTRY_ENV = 'ACC_REGISTRY';

/** Folder name of the registry copy that ships inside the npm package, next to the bundled `dist/`. */
export const PACKAGED_ROOT_DIR = 'pack';

export interface ResolveRootOptions {
  /** Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Module URL the packaged copy is located from. Defaults to this module. Tests pass a fake tree. */
  packagedFrom?: string;
}

export function hasAccConfig(dir: string): boolean {
  return existsSync(path.join(dir, 'acc.config.yaml'));
}

function hasRegistry(dir: string): boolean {
  return hasAccConfig(dir) && existsSync(path.join(dir, 'registry'));
}

/** Walk up from `start` until a folder holds `acc.config.yaml`. This is the local development lookup. */
export function findAccRoot(start: string): string {
  let dir = path.resolve(start);
  for (;;) {
    if (hasAccConfig(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`acc.config.yaml not found from ${start}`);
    dir = parent;
  }
}

/** The `accPath` saved in `<ACC_HOME>/machine.yaml`, or null when the file is missing or unreadable. */
export function machineAccPath(env: NodeJS.ProcessEnv = process.env): string | null {
  const file = path.join(env.ACC_HOME ?? path.join(homedir(), '.acc'), 'machine.yaml');
  try {
    if (!existsSync(file)) return null;
    const raw = parseYaml(readFileSync(file, 'utf8')) as { machineId?: unknown; accPath?: unknown } | null;
    return raw && raw.machineId && typeof raw.accPath === 'string' && raw.accPath ? raw.accPath : null;
  } catch {
    return null;
  }
}

/**
 * The `acc.config.yaml` and `registry/` that ship inside the package. They sit in `pack/` next to the folder that holds
 * this module (`dist/` once bundled), one folder up, or two folders up. Only `import.meta.url` is used, so the result
 * does not depend on the current directory or on a git checkout.
 */
export function packagedAccRoot(from: string = import.meta.url): string | null {
  let moduleDir: string;
  try {
    moduleDir = path.dirname(from.startsWith('file:') ? fileURLToPath(from) : from);
  } catch {
    return null;
  }
  for (const base of [moduleDir, path.dirname(moduleDir), path.dirname(path.dirname(moduleDir))]) {
    const candidate = path.join(base, PACKAGED_ROOT_DIR);
    if (hasRegistry(candidate)) return candidate;
  }
  return null;
}

/**
 * In this monorepo the module sits at `packages/core/src/config` (source) or `packages/core/dist/config` (tsc output), so
 * the clone root is four folders up. A bundle (`packages/acc/dist`) has no `config/` folder and is three folders from a
 * clone that holds it, so both depths are tried; a candidate only counts when it holds `acc.config.yaml` and `registry/`.
 */
function monorepoRoot(from: string): string | null {
  try {
    const moduleDir = path.dirname(from.startsWith('file:') ? fileURLToPath(from) : from);
    for (const up of [
      ['..', '..', '..', '..'],
      ['..', '..', '..'],
    ]) {
      const candidate = path.resolve(moduleDir, ...up);
      if (hasRegistry(candidate)) return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

/** Where `resolveAccRoot` found the root. */
export type AccRootSource = 'env' | 'machine.yaml' | 'packaged' | 'cwd' | 'clone';

export interface ResolvedAccRoot {
  root: string;
  source: AccRootSource;
  /** The variable that supplied the root when `source` is `env`. */
  envName?: string;
}

/** True when the `pack/` copy this module would use sits inside a `node_modules` folder, so ACC runs from an installed package. */
export function runsFromInstalledPackage(from?: string): boolean {
  const packaged = packagedAccRoot(from);
  return packaged !== null && packaged.split(path.sep).includes('node_modules');
}

/**
 * The one lookup for the ACC root (the folder with `acc.config.yaml` and `registry/`), with the source it came from. Order:
 * 1. `ACC_REGISTRY` (the `--registry` flag), then `ACC_ROOT`, when set. It must hold `acc.config.yaml`, otherwise this throws.
 * 2. `accPath` in `<ACC_HOME>/machine.yaml`, while that folder still holds `acc.config.yaml`.
 * 3. The packaged copy (`pack/`, see `packagedAccRoot`).
 * 4. Walk up from `start` (default: the current directory).
 * 5. The clone this module was loaded from, when it is a monorepo checkout.
 */
export function describeAccRoot(start: string = process.cwd(), options: ResolveRootOptions = {}): ResolvedAccRoot {
  const env = options.env ?? process.env;
  for (const name of [ACC_REGISTRY_ENV, ACC_ROOT_ENV]) {
    const explicit = env[name];
    if (!explicit) continue;
    const dir = path.resolve(explicit);
    if (!hasAccConfig(dir)) throw new Error(`${name}=${explicit} has no acc.config.yaml`);
    return { root: dir, source: 'env', envName: name };
  }
  const known = machineAccPath(env);
  if (known && hasAccConfig(known)) return { root: known, source: 'machine.yaml' };
  const packaged = packagedAccRoot(options.packagedFrom);
  if (packaged) return { root: packaged, source: 'packaged' };
  try {
    return { root: findAccRoot(start), source: 'cwd' };
  } catch (error) {
    const clone = monorepoRoot(options.packagedFrom ?? import.meta.url);
    if (clone) return { root: clone, source: 'clone' };
    throw error;
  }
}

/** The root only; see `describeAccRoot` for the lookup order. */
export function resolveAccRoot(start: string = process.cwd(), options: ResolveRootOptions = {}): string {
  return describeAccRoot(start, options).root;
}

const injectCache = new Map<string, { stamp: string; value: boolean }>();

/**
 * `defaults.inject` of the active `acc.config.yaml`: the inject default for a workspace that has no setting of its own.
 * Absent key, missing or unreadable config all mean off. The parsed value is cached per file until its mtime changes.
 */
export function configInjectDefault(start: string = process.cwd(), options: ResolveRootOptions = {}): boolean {
  try {
    const file = path.join(resolveAccRoot(start, options), 'acc.config.yaml');
    const info = statSync(file);
    const stamp = `${info.mtimeMs}:${info.size}`;
    const hit = injectCache.get(file);
    if (hit && hit.stamp === stamp) return hit.value;
    const raw = parseYaml(readFileSync(file, 'utf8')) as { defaults?: { inject?: unknown } } | null;
    const value = raw?.defaults?.inject === 'on';
    injectCache.set(file, { stamp, value });
    return value;
  } catch {
    return false;
  }
}
