import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/*
 * Which AI tools are installed on this machine. `acc init` configures only these, so a Kiro-only machine gets no Cursor
 * files. Detection is synchronous and read-only: an executable on PATH, or the tool's usual install location. A config
 * folder such as `~/.cursor` does not count, because ACC itself creates it.
 */

/** Targets that follow the machine: detected on `acc init`, recorded in `machine.yaml`. `agents-md` is not a tool. */
export const DETECTABLE_TARGETS = ['cursor', 'kiro', 'claude-code', 'codex', 'hermes'] as const;
export type DetectableTarget = (typeof DETECTABLE_TARGETS)[number];

export interface DetectEnv {
  platform?: NodeJS.Platform;
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** Prefix of the absolute system folders (`/Applications`, `/opt`). Default: the env var ACC_SYSTEM_ROOT, else the filesystem root. For tests. */
  systemRoot?: string;
}

export interface ToolDetection {
  id: DetectableTarget;
  found: boolean;
  /** What matched (an executable or a folder), for the init output. */
  via: string | null;
}

const BINARIES: Record<DetectableTarget, string[]> = {
  cursor: ['cursor', 'cursor-agent'],
  kiro: ['kiro', 'kiro-cli'],
  'claude-code': ['claude'],
  codex: ['codex'],
  hermes: ['hermes'],
};

/**
 * Usual install locations of the desktop apps and per-user CLIs. `root` prefixes the absolute system folders, so a test can point
 * them at an empty folder. Paths are built with the running platform's separator.
 */
function locations(id: DetectableTarget, platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv, root: string): string[] {
  const system = (...parts: string[]): string => path.join(root, ...parts);
  const local = env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
  const out: string[] = [];
  if (platform === 'darwin' && (id === 'cursor' || id === 'kiro')) {
    const app = id === 'cursor' ? 'Cursor.app' : 'Kiro.app';
    out.push(system('Applications', app), path.join(home, 'Applications', app));
  }
  if (platform === 'win32') {
    if (id === 'cursor') out.push(path.join(local, 'Programs', 'cursor'), path.join(local, 'Programs', 'Cursor'));
    if (id === 'kiro') out.push(path.join(local, 'Programs', 'Kiro'), path.join(local, 'Programs', 'kiro'));
  }
  if (platform === 'linux') {
    if (id === 'cursor')
      out.push(system('opt', 'Cursor'), system('opt', 'cursor'), system('usr', 'share', 'cursor'), path.join(home, '.local', 'share', 'cursor'));
    if (id === 'kiro') out.push(system('opt', 'Kiro'), system('opt', 'kiro'), system('usr', 'share', 'kiro'));
  }
  if (platform !== 'win32') for (const name of BINARIES[id]) out.push(path.join(home, '.local', 'bin', name));
  if (id === 'claude-code') out.push(path.join(home, '.claude', 'local', platform === 'win32' ? 'claude.exe' : 'claude'));
  return out;
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The first match of `name` in PATH. On Windows each PATHEXT extension is tried. */
export function findOnPath(name: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string | null {
  const win = platform === 'win32';
  const key = win ? (Object.keys(env).find((item) => item.toLowerCase() === 'path') ?? 'Path') : 'PATH';
  const dirs = (env[key] ?? '').split(win ? ';' : ':').filter(Boolean);
  const exts = win ? ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : [''];
  for (const dir of dirs)
    for (const ext of exts) {
      const file = path.join(dir.replace(/^"|"$/g, ''), `${name}${ext}`);
      if (isFile(file)) return file;
    }
  return null;
}

/** Detect every detectable tool. Pass `platform`, `home` and `env` to fake a machine in a test. */
export function detectInstalledTools(options: DetectEnv = {}): ToolDetection[] {
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  const env = options.env ?? process.env;
  return DETECTABLE_TARGETS.map((id) => {
    for (const name of BINARIES[id]) {
      const found = findOnPath(name, platform, env);
      if (found) return { id, found: true, via: found };
    }
    for (const place of locations(id, platform, home, env, options.systemRoot ?? env.ACC_SYSTEM_ROOT ?? path.parse(home).root))
      if (existsSync(place)) return { id, found: true, via: place };
    return { id, found: false, via: null };
  });
}

export interface TargetChoice {
  /** Targets to set up, in a stable order. */
  chosen: DetectableTarget[];
  detected: DetectableTarget[];
  /** Skipped because the tool is absent and nobody asked for it. */
  skipped: DetectableTarget[];
  explicit: boolean;
}

/** `--target` wins, even for a tool that is not installed yet. Otherwise the detected tools. */
export function chooseTargets(detections: ToolDetection[], explicit?: string[]): TargetChoice {
  const detected = detections.filter((item) => item.found).map((item) => item.id);
  if (explicit && explicit.length > 0) {
    for (const id of explicit)
      if (!(DETECTABLE_TARGETS as readonly string[]).includes(id)) throw new Error(`Unknown target: ${id}. Use ${DETECTABLE_TARGETS.join(', ')}.`);
    const chosen = DETECTABLE_TARGETS.filter((id) => explicit.includes(id));
    return { chosen, detected, skipped: DETECTABLE_TARGETS.filter((id) => !chosen.includes(id) && !detected.includes(id)), explicit: true };
  }
  return { chosen: detected, detected, skipped: detections.filter((item) => !item.found).map((item) => item.id), explicit: false };
}

/** The lines `acc init` prints: one per tool, `ok kiro (found: ...)`, `skip cursor (not installed)`. */
export function describeChoice(choice: TargetChoice, detections: ToolDetection[]): string[] {
  return DETECTABLE_TARGETS.map((id) => {
    const found = detections.find((item) => item.id === id);
    if (choice.chosen.includes(id)) return found?.found ? `use ${id} (found ${found.via})` : `use ${id} (not installed, chosen with --target)`;
    return `skip ${id} (${found?.found ? 'not selected' : 'not installed'})`;
  });
}

/**
 * The targets a sync may write for, given the config and the machine choice. `chosen` undefined (machine set up before this
 * existed, or no init): the config alone decides. A detectable target also needs to be in `chosen`; other targets are left alone.
 */
export function filterTargetIds<T extends { id: string; use: string; enabled: boolean }>(targets: T[], chosen: string[] | undefined): T[] {
  return targets.filter((target) => {
    if (!target.enabled) return false;
    if (!chosen) return true;
    const builtin = target.use.startsWith('builtin:') ? target.use.slice('builtin:'.length) : target.id;
    return !(DETECTABLE_TARGETS as readonly string[]).includes(builtin) || chosen.includes(builtin);
  });
}
