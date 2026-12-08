import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { closeDatabase, openDatabase } from '@acc/db';

/*
 * Repo catalog (docs/spec-repo-catalog.md). One row per registered workspace, computed on read from `workspaces` in acc.db.
 * It never opens a CodeGraph database: it only checks that the file exists.
 */

export type CodegraphStatus = 'present' | 'missing' | 'repo-missing';

export interface CatalogRepo {
  id: string;
  path: string;
  disabled: boolean;
  codegraph: { status: CodegraphStatus; indexPath: string | null; projectPath: string | null };
}

function isDirectory(target: string): boolean {
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function isFile(target: string): boolean {
  try {
    return statSync(target).isFile();
  } catch {
    return false;
  }
}

/** Index lookup order: the repo's own `.codegraph`, then the one ACC keeps under `.acc/codegraph`. */
const INDEX_LOCATIONS = [path.join('.codegraph', 'codegraph.db'), path.join('.acc', 'codegraph', 'codegraph.db')];

function codegraphOf(repoPath: string): CatalogRepo['codegraph'] {
  if (!isDirectory(repoPath)) return { status: 'repo-missing', indexPath: null, projectPath: null };
  for (const location of INDEX_LOCATIONS) {
    const indexPath = path.join(/*turbopackIgnore: true*/ repoPath, location);
    if (isFile(indexPath)) return { status: 'present', indexPath, projectPath: repoPath };
  }
  return { status: 'missing', indexPath: null, projectPath: repoPath };
}

/** `find_repo`: registered workspaces whose id contains `query` (case-insensitive), ordered by id. */
export function findRepos(query?: string): { repos: CatalogRepo[] } {
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  if (!existsSync(file)) return { repos: [] };
  const db = openDatabase(file);
  try {
    const rows = db.$sqlite.prepare('SELECT id, path, disabled_at AS disabledAt FROM workspaces ORDER BY id').all() as {
      id: string;
      path: string;
      disabledAt: string | null;
    }[];
    const needle = (query ?? '').trim().toLowerCase();
    return {
      repos: rows
        .filter((row) => !needle || row.id.toLowerCase().includes(needle))
        .map((row) => ({ id: row.id, path: row.path, disabled: row.disabledAt !== null, codegraph: codegraphOf(row.path) })),
    };
  } finally {
    closeDatabase(db);
  }
}
