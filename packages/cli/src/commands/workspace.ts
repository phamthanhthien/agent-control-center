import { existsSync, lstatSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import path from 'node:path';
import { EXCLUDE_BEGIN, EXCLUDE_END, resolveGitExcludePath, sameLinkTarget } from '@acc/core';
import { archiveWorkspace, closeDatabase, openDatabase, purgeTrash, readTrash, setWorkspaceDisabled, undeleteWorkspace, type TrashEntry } from '@acc/db';
import { uninstallHooks } from '../hooks/hooks.js';
import { cleanAccFile, dropEmptyDirs, writeAtomic } from './accFiles.js';
import { cliDb, hasDatabase, refreshHookFiles, type ManagedRow } from './cli-db.js';
import { accHome } from './engine.js';
import { MANIFEST_PATH, readManifest } from './links.js';

/*
 * `acc workspace disable|enable|delete|undelete|deleted`. Disable keeps everything and makes sync skip the repo.
 * Delete removes the files ACC wrote into the repo, takes the repo out of every hook file, and moves its data to the
 * trash for 30 days (packages/db/src/registry/trash.ts); undelete brings the data back (run `acc sync` for the files).
 */

export interface WorkspaceRow {
  id: string;
  path: string;
  delivery: 'local' | 'commit';
  disabledAt: string | null;
}

export interface RemovedFile {
  path: string;
  result: 'deleted' | 'restored' | 'cleaned' | 'kept-modified' | 'missing';
}

export interface DeleteResult {
  id: string;
  files: RemovedFile[];
  hooks: number;
  trash: TrashEntry;
  /** False when the repo folder is gone, so nothing on disk could be cleaned. */
  repoFound: boolean;
}

function dbFile(): string {
  return path.join(accHome(), 'acc.db');
}

export function readWorkspace(id: string): WorkspaceRow | null {
  if (!existsSync(dbFile())) return null;
  const db = openDatabase(dbFile());
  try {
    const row = db.$sqlite.prepare('SELECT id, path, delivery, disabled_at AS disabledAt FROM workspaces WHERE id = ?').get(id) as
      { id: string; path: string; delivery: string; disabledAt: string | null } | undefined;
    if (!row) return null;
    return { id: row.id, path: row.path, delivery: row.delivery === 'commit' ? 'commit' : 'local', disabledAt: row.disabledAt };
  } finally {
    closeDatabase(db);
  }
}

export function setDisabled(id: string, disabled: boolean): WorkspaceRow {
  const db = openDatabase(dbFile());
  try {
    setWorkspaceDisabled(db, id, disabled);
  } finally {
    closeDatabase(db);
  }
  return readWorkspace(id)!;
}

/** True when a sync of this repo should be refused because the owner turned it off. */
export function disabledWorkspaceAt(repo: string): WorkspaceRow | null {
  if (!existsSync(dbFile())) return null;
  const db = openDatabase(dbFile());
  try {
    const rows = db.$sqlite.prepare('SELECT id, path, delivery, disabled_at AS disabledAt FROM workspaces WHERE disabled_at IS NOT NULL').all() as {
      id: string;
      path: string;
      delivery: string;
      disabledAt: string;
    }[];
    const want = path.resolve(repo);
    const hit = rows.find((row) => path.resolve(row.path) === want);
    return hit ? { id: hit.id, path: hit.path, delivery: hit.delivery === 'commit' ? 'commit' : 'local', disabledAt: hit.disabledAt } : null;
  } finally {
    closeDatabase(db);
  }
}

/**
 * Remove what ACC wrote into the repo: whole files ACC owns (unless edited by hand), ACC's part of shared files (hook
 * files, MCP configs, AGENTS.md region, Codex TOML region) and the `.git/info/exclude` block. User-level files are left
 * to `uninstallHooks`, which knows the other repos that share them.
 */
export function removeAccFiles(id: string, repo: string): RemovedFile[] {
  const db = openDatabase(dbFile());
  let rows: ManagedRow[];
  try {
    rows = db.$sqlite
      .prepare('SELECT path, target_id AS targetId, hash, status, scope FROM managed_files WHERE workspace_id = ?')
      .all(id) as unknown as ManagedRow[];
  } finally {
    closeDatabase(db);
  }
  return removeAccFilesOf(rows, repo);
}

/** The file work of `removeAccFiles` for rows that were read already. */
export function removeAccFilesOf(rows: ManagedRow[], repo: string): RemovedFile[] {
  const out: RemovedFile[] = [];
  const manifest = readManifest(repo);
  for (const row of rows) {
    if (row.scope !== 'workspace' || row.status === 'tracked-skipped') continue;
    const pointer = manifest.entries[row.path];
    if (pointer?.kind === 'link') {
      // A link ACC made: remove it when it still points where ACC put it. Never follow it.
      const file = path.join(repo, ...row.path.split('/'));
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat) out.push({ path: row.path, result: 'missing' });
      else if (stat.isSymbolicLink() && sameLinkTarget(file, readlinkSync(file), pointer.target)) {
        rmSync(file, { force: true });
        out.push({ path: row.path, result: 'deleted' });
        dropEmptyDirs(repo, row.path);
      } else out.push({ path: row.path, result: 'kept-modified' });
      continue;
    }
    out.push({ path: row.path, result: cleanAccFile(repo, row.path, row.hash) });
  }
  if (Object.keys(manifest.entries).length > 0 || existsSync(path.join(repo, MANIFEST_PATH))) {
    rmSync(path.join(repo, MANIFEST_PATH), { force: true });
    dropEmptyDirs(repo, MANIFEST_PATH);
  }
  const exclude = resolveGitExcludePath(repo);
  if (exclude && existsSync(exclude)) {
    const text = readFileSync(exclude, 'utf8');
    const pattern = new RegExp(`\\n*${EXCLUDE_BEGIN}[\\s\\S]*?${EXCLUDE_END}\\n?`, 'm');
    if (pattern.test(text)) {
      const rest = text.replace(pattern, '\n').replace(/\s*$/, '');
      writeAtomic(exclude, rest ? `${rest}\n` : '');
      out.push({ path: '.git/info/exclude', result: 'cleaned' });
    }
  }
  return out;
}

/** Delete a workspace: clean the repo, take it out of the hook files, move its data to the trash. */
export function deleteWorkspace(id: string, now: Date = new Date()): DeleteResult {
  const row = readWorkspace(id);
  if (!row) throw new Error(`Unknown workspace: ${id}`);
  const repoFound = existsSync(row.path);
  const hooks = uninstallHooks({ workspaces: [{ id: row.id, path: row.path, delivery: row.delivery }] });
  const files = repoFound ? removeAccFiles(row.id, row.path) : [];
  const db = openDatabase(dbFile());
  let trash: TrashEntry;
  try {
    trash = archiveWorkspace(db, accHome(), row.id, now);
    refreshHookFiles(db, accHome());
  } finally {
    closeDatabase(db);
  }
  return { id: row.id, files, hooks: hooks.length, trash, repoFound };
}

/** Bring a deleted workspace back. Its repo files come back with the next `acc sync`. */
export function restoreDeletedWorkspace(id: string): TrashEntry {
  const db = openDatabase(dbFile());
  try {
    const entry = undeleteWorkspace(db, accHome(), id);
    refreshHookFiles(db, accHome());
    return entry;
  } finally {
    closeDatabase(db);
  }
}

export function deletedWorkspaces(): TrashEntry[] {
  purgeTrash(accHome());
  return readTrash(accHome());
}

/*
 * The same commands for the command line: every database step goes through `cliDb` (the local server with
 * ACC_CLI_MODE=server, this process otherwise). The files in the repo stay with this process.
 */

export async function readWorkspaceVia(id: string): Promise<WorkspaceRow | null> {
  return hasDatabase(accHome()) ? cliDb(accHome(), 'workspaceRead', { id }) : null;
}

export async function setDisabledVia(id: string, disabled: boolean): Promise<WorkspaceRow> {
  return (await cliDb(accHome(), 'workspaceSetDisabled', { id, disabled }))!;
}

/** `deleteWorkspace` with its database steps through `cliDb`. */
export async function deleteWorkspaceVia(id: string, now: Date = new Date()): Promise<DeleteResult> {
  const row = await readWorkspaceVia(id);
  if (!row) throw new Error(`Unknown workspace: ${id}`);
  const repoFound = existsSync(row.path);
  const hooks = uninstallHooks({ workspaces: [{ id: row.id, path: row.path, delivery: row.delivery }] });
  const files = repoFound ? removeAccFilesOf(await cliDb(accHome(), 'managedRows', { workspaceId: row.id }), row.path) : [];
  const trash = await cliDb(accHome(), 'workspaceArchive', { id: row.id, now: now.toISOString() });
  return { id: row.id, files, hooks: hooks.length, trash, repoFound };
}

export async function restoreDeletedWorkspaceVia(id: string): Promise<TrashEntry> {
  return cliDb(accHome(), 'workspaceUndelete', { id });
}
