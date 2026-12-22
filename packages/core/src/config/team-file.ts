import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseDocument } from 'yaml';
import { contentHash, normalizeNewlines } from './hash.js';
import { roleNameSchema, type RolesFile } from './role-schema.js';
import { editRolesFile, writeFileAtomic, type EditResult } from './roles-file.js';
import { teamFileSchema, type TeamFile } from './team-schema.js';

type Env = Record<string, string | undefined>;

/** Biggest team file ACC reads. A team file is a few KB; a larger one is not a team file. */
export const MAX_TEAM_FILE_BYTES = 256 * 1024;

/** `<ACC_HOME>/teams`: team files, one `<id>.yaml` each. Next to `roles.yaml`, never in a repo. */
export function teamsDir(env: Env = process.env): string {
  return path.join(env.ACC_HOME ?? path.join(homedir(), '.acc'), 'teams');
}

/** Path of `<ACC_HOME>/teams/<id>.yaml`. The id must be a role-style kebab-case id, so it cannot leave the folder. */
export function teamFilePath(id: string, env: Env = process.env): string {
  const parsed = roleNameSchema.safeParse(id);
  if (!parsed.success) throw new Error(`not a team id: ${JSON.stringify(id)} (lowercase kebab-case, at most 64 characters)`);
  return path.join(teamsDir(env), `${parsed.data}.yaml`);
}

export interface TeamLoad {
  file: string;
  /** Null when the file is missing, empty or invalid. */
  data: TeamFile | null;
  /** Hash of the text (line endings normalized), shown before a team is applied. */
  sha256: string | null;
  error?: string;
}

function describeIssues(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues.map((issue) => `${issue.path.map(String).join('.') || '(file)'}: ${issue.message}`).join('; ');
}

/** Parse and validate the text of a team file. A broken file is reported as a whole, never merged partly. */
export function parseTeamText(text: string, label: string): { data: TeamFile } | { error: string } {
  if (Buffer.byteLength(text, 'utf8') > MAX_TEAM_FILE_BYTES) return { error: `${label}: larger than ${MAX_TEAM_FILE_BYTES / 1024} KB` };
  const document = parseDocument(normalizeNewlines(text), { prettyErrors: false });
  if (document.errors.length > 0) return { error: `${label}: ${document.errors[0]?.message ?? 'invalid YAML'}` };
  const value: unknown = document.toJS();
  if (value === null || value === undefined) return { error: `${label}: empty file` };
  const parsed = teamFileSchema.safeParse(value);
  if (!parsed.success) return { error: `${label}: ${describeIssues(parsed.error)}` };
  return { data: parsed.data };
}

export function loadTeamFile(file: string): TeamLoad {
  if (!existsSync(file)) return { file, data: null, sha256: null, error: `${file}: no such file` };
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return { file, data: null, sha256: null, error: `cannot read ${file}: ${error instanceof Error ? error.message : String(error)}` };
  }
  const sha256 = contentHash(text);
  const parsed = parseTeamText(text, file);
  return 'error' in parsed ? { file, data: null, sha256, error: parsed.error } : { file, data: parsed.data, sha256 };
}

/** One team of `<ACC_HOME>/teams`, by id. The `id:` inside the file must equal the file name. */
export function loadTeam(id: string, env: Env = process.env): TeamLoad {
  const file = teamFilePath(id, env);
  const load = loadTeamFile(file);
  if (load.data && load.data.id !== id) return { ...load, data: null, error: `${file}: id "${load.data.id}" does not match the file name "${id}"` };
  return load;
}

/** Every `*.yaml` in `<ACC_HOME>/teams`, sorted by file name. A broken file is listed with its error. */
export function listTeams(env: Env = process.env): TeamLoad[] {
  const dir = teamsDir(env);
  if (!existsSync(dir)) return [];
  const names = readdirSync(dir)
    .filter((name) => name.endsWith('.yaml'))
    .sort();
  return names.map((name) => {
    const file = path.join(dir, name);
    const load = loadTeamFile(file);
    const id = name.slice(0, -'.yaml'.length);
    if (load.data && load.data.id !== id) return { ...load, data: null, error: `${file}: id "${load.data.id}" does not match the file name "${id}"` };
    return load;
  });
}

export interface InstalledTeam {
  id: string;
  file: string;
  sha256: string;
  data: TeamFile;
  changed: boolean;
}

/**
 * Validate the text of a team file and copy it to `<ACC_HOME>/teams/<id>.yaml` (LF line endings, mode 600). With `dryRun`
 * nothing is written. Throws with the reason when the text is not a valid team file.
 */
export function installTeamText(text: string, options: { env?: Env; label?: string; dryRun?: boolean } = {}): InstalledTeam {
  const env = options.env ?? process.env;
  const parsed = parseTeamText(text, options.label ?? 'team file');
  if ('error' in parsed) throw new Error(parsed.error);
  const file = teamFilePath(parsed.data.id, env);
  const normalized = normalizeNewlines(text);
  const before = existsSync(file) ? normalizeNewlines(readFileSync(file, 'utf8')) : null;
  const changed = before !== normalized;
  if (changed && !options.dryRun) writeFileAtomic(file, normalized);
  return { id: parsed.data.id, file, sha256: contentHash(text), data: parsed.data, changed };
}

/** Id of the team in use: the workspace's own, else the machine default, else none. */
export function activeTeamId(overrides: RolesFile | null, workspaceId?: string): string | null {
  const workspaces = overrides?.workspaces ?? {};
  if (workspaceId !== undefined && Object.hasOwn(workspaces, workspaceId)) {
    const own = workspaces[workspaceId]?.team;
    if (own) return own;
  }
  return overrides?.team ?? null;
}

export interface ActiveTeam {
  id: string | null;
  team: TeamFile | null;
  /** The team is named but its file is missing or invalid. Roles then resolve without it. */
  error?: string;
}

export function loadActiveTeam(overrides: RolesFile | null, workspaceId: string | undefined, env: Env = process.env): ActiveTeam {
  const id = activeTeamId(overrides, workspaceId);
  if (!id) return { id: null, team: null };
  const load = loadTeam(id, env);
  if (!load.data) return { id, team: null, error: load.error ?? `team ${id} is not available` };
  return { id, team: load.data };
}

/** Name a team (or, with `null`, none) for a workspace, or for the machine without `workspaceId`. Writes `roles.yaml` only. */
export function setActiveTeam(id: string | null, options: { workspaceId?: string; env?: Env; dryRun?: boolean } = {}): EditResult {
  const base = options.workspaceId ? ['workspaces', options.workspaceId, 'team'] : ['team'];
  return editRolesFile(
    (document) => {
      if (id === null) {
        if (document.hasIn(base)) document.deleteIn(base);
        // A workspace entry the removal left empty goes too.
        if (options.workspaceId) {
          const entry = document.getIn(['workspaces', options.workspaceId], true) as { items?: unknown[] } | undefined;
          if (entry && Array.isArray(entry.items) && entry.items.length === 0) document.deleteIn(['workspaces', options.workspaceId]);
          const all = document.getIn(['workspaces'], true) as { items?: unknown[] } | undefined;
          if (all && Array.isArray(all.items) && all.items.length === 0) document.deleteIn(['workspaces']);
        }
      } else document.setIn(base, id);
    },
    { ...(options.env ? { env: options.env } : {}), ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}) }
  );
}
