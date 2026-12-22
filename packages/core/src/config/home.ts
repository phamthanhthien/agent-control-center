import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parse as parseYaml, YAMLParseError } from 'yaml';
import { PathEscapeError, joinInside } from '../fs/safe-path.js';
import { HOME_FILE, HOME_FORBIDDEN_DIRS, isMarkdown, isSkillFile, scanHome, toRelative } from './home-files.js';
import { homeConfigSchema, type HomeConfig } from './home-schema.js';
import { parseRule } from './load.js';
import type { RegistryLayers } from './load.js';

/** One home repo registered on this machine, as the `homes:` list of `<ACC_HOME>/machine.yaml` holds it. */
export interface HomeEntry {
  id: string;
  /** Absolute folder the home is read from: the folder given to `acc home add`, or the checkout of a clone. */
  dir: string;
  /** Git remote of a cloned home. Unset for a local folder. */
  url?: string;
  ref?: string;
  /** The commit ACC last applied. Informational for a local folder. */
  sha?: string;
}

/** Reads the `homes:` value of machine.yaml. Entries that are not objects with a string `id` and `dir` are dropped. */
export function parseHomeEntries(value: unknown): HomeEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: HomeEntry[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    if (typeof raw.id !== 'string' || !raw.id || typeof raw.dir !== 'string' || !raw.dir || seen.has(raw.id)) continue;
    seen.add(raw.id);
    entries.push({
      id: raw.id,
      dir: raw.dir,
      ...(typeof raw.url === 'string' && raw.url ? { url: raw.url } : {}),
      ...(typeof raw.ref === 'string' && raw.ref ? { ref: raw.ref } : {}),
      ...(typeof raw.sha === 'string' && raw.sha ? { sha: raw.sha } : {}),
    });
  }
  return entries;
}

/** The `homes:` block of `<ACC_HOME>/machine.yaml`. A missing or unreadable file means no homes. */
export function machineHomes(env: NodeJS.ProcessEnv = process.env): HomeEntry[] {
  try {
    const file = path.join(env.ACC_HOME ?? path.join(homedir(), '.acc'), 'machine.yaml');
    if (!existsSync(file)) return [];
    const raw = parseYaml(readFileSync(file, 'utf8')) as { homes?: unknown } | null;
    return parseHomeEntries(raw?.homes);
  } catch {
    return [];
  }
}

export type HomeConfigResult = { ok: true; config: HomeConfig } | { ok: false; error: string };

/** Reads and checks `<dir>/acc.home.yaml`. The file must be inside the folder, links followed. */
export function readHomeConfig(dir: string): HomeConfigResult {
  let file: string;
  try {
    file = joinInside(dir, HOME_FILE);
  } catch (error) {
    if (error instanceof PathEscapeError) return { ok: false, error: `${HOME_FILE} points outside the home folder` };
    throw error;
  }
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { ok: false, error: code === 'ENOENT' ? `${HOME_FILE} not found in ${dir}` : `cannot read ${HOME_FILE}: ${(error as Error).message}` };
  }
  let raw: unknown;
  try {
    raw = parseYaml(source);
  } catch (error) {
    return { ok: false, error: `${HOME_FILE}: ${error instanceof YAMLParseError ? error.message : String(error)}` };
  }
  const parsed = homeConfigSchema.safeParse(raw);
  if (!parsed.success)
    return { ok: false, error: `${HOME_FILE}: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ')}` };
  return { ok: true, config: parsed.data };
}

export interface HomeCounts {
  rules: number;
  skills: number;
  prompts: number;
  agents: number;
  teams: number;
  workspaces: number;
  project: number;
  memory: number;
}

export interface HomeSummary {
  dir: string;
  exists: boolean;
  config: HomeConfigResult;
  counts: HomeCounts;
  /** Ids of home rules that apply on every prompt (`activation: always`). Shown before a home is added. */
  alwaysApply: string[];
  /** Forbidden folders (hooks, MCP servers, tools) the home holds. ACC ignores them. */
  forbidden: string[];
  /** Links left out because they lead outside the home. */
  skipped: string[];
}

const count = (dir: string, sub: string, match: (file: string) => boolean): number => scanHome(dir, sub, match).files.length;

/** What a home holds, without applying anything. */
export function inspectHome(dir: string): HomeSummary {
  const exists = (() => {
    try {
      return statSync(dir).isDirectory();
    } catch {
      return false;
    }
  })();
  const empty: HomeCounts = { rules: 0, skills: 0, prompts: 0, agents: 0, teams: 0, workspaces: 0, project: 0, memory: 0 };
  if (!exists) return { dir, exists, config: { ok: false, error: `folder not found: ${dir}` }, counts: empty, alwaysApply: [], forbidden: [], skipped: [] };
  const rules = scanHome(dir, 'registry/rules', isMarkdown);
  const alwaysApply: string[] = [];
  for (const file of rules.files) {
    try {
      const rule = parseRule(readFileSync(file, 'utf8'), toRelative(dir, file));
      if (rule.activation === 'always') alwaysApply.push(rule.id);
    } catch {
      // Reported by lintHome.
    }
  }
  const skills = scanHome(dir, 'registry/skills', isSkillFile);
  const prompts = scanHome(dir, 'registry/prompts', isMarkdown);
  const agents = scanHome(dir, 'registry/agents', isMarkdown);
  const project = scanHome(dir, 'project', isMarkdown);
  const forbidden = HOME_FORBIDDEN_DIRS.filter((sub) => {
    const found = scanHome(dir, sub, () => true);
    return found.files.length > 0 || found.skipped.length > 0;
  });
  return {
    dir,
    exists,
    config: readHomeConfig(dir),
    counts: {
      rules: rules.files.length,
      skills: skills.files.length,
      prompts: prompts.files.length,
      agents: agents.files.length,
      teams: count(dir, 'teams', (file) => file.endsWith('.yaml')),
      workspaces: count(dir, 'workspaces', (file) => file.endsWith('.yaml')),
      project: project.files.length,
      memory: count(dir, 'memory', (file) => file.endsWith('.jsonl')),
    },
    alwaysApply: alwaysApply.sort(),
    forbidden,
    skipped: [...rules.skipped, ...skills.skipped, ...prompts.skipped, ...agents.skipped, ...project.skipped].sort(),
  };
}

/** The layers to read the registry with for a home entry (and, once known, the manifest of the workspace). */
export function homeLayers(base: string, entry: Pick<HomeEntry, 'id' | 'dir'>, workspace?: { manifestId: string; workspaceId?: string }): RegistryLayers {
  return {
    base,
    home: {
      id: entry.id,
      dir: entry.dir,
      ...(workspace ? { manifestId: workspace.manifestId, ...(workspace.workspaceId ? { workspaceId: workspace.workspaceId } : {}) } : {}),
    },
  };
}
