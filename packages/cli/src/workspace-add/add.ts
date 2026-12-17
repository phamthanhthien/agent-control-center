import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { resolveAccRoot, syncRepo } from '../commands/engine.js';
import { listTargets } from '../commands/targets.js';
import { workspaceToolRows, type WorkspaceToolRow } from '../commands/toolsCommand.js';
import { loadConfig, loadProfiles } from '@acc/core';
import { closeDatabase, openDatabase, type AccDatabase } from '@acc/db';
import { browseHome, checkRepo, resolveInHome, type FolderProblem, type RegisteredWorkspace } from './browse.js';

export type SyncResult = Awaited<ReturnType<typeof syncRepo>>;

export type AddDelivery = 'local' | 'commit';

export interface AddInput {
  path: unknown;
  delivery: AddDelivery;
  /** Personal profile id, or null for none. */
  profile: string | null;
  /** Tool ids (registry/tools) to switch on. Left out: the registry defaults. */
  tools?: string[];
}

export interface AddOptions {
  /** Profile ids from `profiles:` of machine.yaml (and acc.config.yaml). Empty hides the field. */
  profiles: string[];
  defaultDelivery: AddDelivery;
  /** Adapters that `acc sync` writes for every repo. They are machine-wide, so the dialog lists them read-only. */
  targets: { id: string; enabled: boolean }[];
  /** Registry tools with their default state; the dialog shows one checkbox each. */
  tools: Pick<WorkspaceToolRow, 'id' | 'name' | 'description' | 'default' | 'pinned' | 'installed'>[];
  home: string;
}

export type AddFailure = 'invalid-path' | 'outside-home' | 'bad-profile' | FolderProblem | 'sync-failed';

export type AddResult =
  | {
      ok: true;
      id: string;
      path: string;
      delivery: AddDelivery;
      profile: string | null;
      written: number;
      trackedSkipped: number;
      files: SyncResult['files'];
      /** What happened to each tool: installed, skipped (needs uv), failed. */
      tools: { id: string; enabled: boolean; message: string | null }[];
    }
  | { ok: false; code: AddFailure; message: string; id?: string | null; otherId?: string | null; otherPath?: string | null };

export interface AddDeps {
  home?: string;
  /** The engine behind `acc sync <repo>`. Tests replace it to count calls. */
  sync?: (repo: string, options: { delivery: AddDelivery; tools?: string[] }) => Promise<SyncResult>;
}

export function accDbFile(): string {
  return path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
}

/** The workspaces ACC already has. A machine that never ran `acc init` has none. */
export function readRegistered(): RegisteredWorkspace[] {
  const file = accDbFile();
  if (!existsSync(file)) return [];
  const db = openDatabase(file);
  try {
    return db.$sqlite.prepare('SELECT id, path FROM workspaces').all() as unknown as RegisteredWorkspace[];
  } finally {
    closeDatabase(db);
  }
}

/** What the dialog offers: profiles, the default delivery and the adapters `acc sync` writes. */
export function readAddOptions(home?: string): AddOptions {
  const root = resolveAccRoot(process.cwd());
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  return {
    profiles: Object.keys(loadProfiles(root)).sort(),
    defaultDelivery: config.defaults.delivery,
    targets: listTargets(root).map((target) => ({ id: target.id, enabled: target.enabled })),
    tools: workspaceToolRows(null).map(({ id, name, description, default: on, pinned, installed }) => ({
      id,
      name,
      description,
      default: on,
      pinned,
      installed,
    })),
    home: browseHome(home),
  };
}

const MESSAGES: Record<FolderProblem, string> = {
  'not-git': 'This folder is not in a git repository. Pick a repo, or run git init first.',
  'outside-home': 'The repository is outside your home folder.',
  'bad-id': 'The folder name cannot be a workspace id. Use letters, digits, dot, dash or underscore.',
  registered: 'This repo is already a workspace.',
  'id-taken': 'Another workspace already uses this folder name as its id.',
};

function insertRow(db: AccDatabase, row: { id: string; path: string; profile: string | null; delivery: AddDelivery; contentMode: string }): void {
  db.$sqlite
    .prepare('INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.id, row.path, row.profile, row.delivery, row.contentMode, new Date().toISOString());
}

/**
 * Register a repository and run the sync `acc sync <repo>` runs. The row is written first so the chosen delivery and profile
 * are what the engine finds; if the sync throws, the row is removed again so a failed add leaves no half-registered repo.
 */
export async function addWorkspace(input: AddInput, deps: AddDeps = {}): Promise<AddResult> {
  const home = browseHome(deps.home);
  const resolved = resolveInHome(input.path, home);
  if (!resolved.ok) return { ok: false, code: resolved.code === 'outside-home' ? 'outside-home' : 'invalid-path', message: resolved.message };
  const registered = readRegistered();
  const check = checkRepo(resolved.path, home, registered);
  if (check.problem || !check.root || !check.id) {
    const code = check.problem ?? 'not-git';
    return { ok: false, code, message: MESSAGES[code], id: check.id, otherId: check.otherId, otherPath: check.otherPath };
  }
  const root = resolveAccRoot(process.cwd());
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  if (input.profile !== null && !Object.keys(loadProfiles(root)).includes(input.profile)) {
    return { ok: false, code: 'bad-profile', message: 'This profile is not configured' };
  }
  const db = openDatabase(accDbFile());
  try {
    try {
      insertRow(db, { id: check.id, path: check.root, profile: input.profile, delivery: input.delivery, contentMode: config.defaults.contentMode });
    } catch {
      // A concurrent add took the id between the check and the insert.
      return { ok: false, code: 'id-taken', message: MESSAGES['id-taken'], id: check.id };
    }
  } finally {
    closeDatabase(db);
  }
  try {
    const sync = deps.sync ?? ((repo, options) => syncRepo(repo, options));
    // The dialog always sends a list (possibly empty); without one the registry defaults apply.
    const tools =
      input.tools ??
      workspaceToolRows(null)
        .filter((tool) => tool.default)
        .map((tool) => tool.id);
    const result = await sync(check.root, { delivery: input.delivery, tools });
    return {
      ok: true,
      id: check.id,
      path: check.root,
      delivery: input.delivery,
      profile: input.profile,
      written: result.files.filter((file) => file.status === 'managed').length,
      trackedSkipped: result.files.filter((file) => file.status === 'tracked-skipped').length,
      files: result.files,
      tools: (result.tools ?? []).map((tool) => ({
        id: tool.id,
        enabled: tool.enabled,
        message: tool.install && tool.install.status !== 'present' ? tool.install.message : (tool.setup ?? null),
      })),
    };
  } catch (error) {
    const undo = openDatabase(accDbFile());
    try {
      undo.$sqlite.prepare('DELETE FROM workspaces WHERE id = ? AND NOT EXISTS (SELECT 1 FROM sync_runs WHERE workspace_id = ?)').run(check.id, check.id);
    } finally {
      closeDatabase(undo);
    }
    return { ok: false, code: 'sync-failed', message: error instanceof Error ? error.message : 'Sync failed', id: check.id };
  }
}
