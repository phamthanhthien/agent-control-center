import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { AccDatabase } from '../client.js';
import { extractImported } from '../import/extract.js';
import { UNASSIGNED_WORKSPACE } from '../import/write.js';
import { ensureWorkspace, repoRootOf } from '../sessions/workspaceAuto.js';
import { MIN_TURNS } from './extract/pipeline.js';
import { MemoryError } from './types.js';

/*
 * Imported sessions whose folder is in no registered repo keep the workspace `unassigned` and the folder in `origin_path`.
 * They hold no memory until the folder is registered: registering assigns them to the repo and the extraction tick reads them.
 */

export interface UnassignedFolder {
  /** Folder the sessions ran in; null for chats whose files could not be placed. */
  folder: string | null;
  sessions: number;
  /** Sessions with enough turns for extraction to read them. */
  extractable: number;
  lastAt: string;
  /** The folder is still on this machine, so it can be registered. */
  exists: boolean;
  /** Git root that would be registered (the folder itself when it is no repo). */
  root: string | null;
}

export function listUnassignedFolders(db: AccDatabase): UnassignedFolder[] {
  const rows = db.$sqlite
    .prepare(
      `SELECT origin_path AS folder, COUNT(*) AS sessions, SUM(turns >= ?) AS extractable, MAX(last_event_at) AS lastAt
         FROM agent_sessions WHERE workspace_id = ? GROUP BY origin_path ORDER BY sessions DESC, folder`
    )
    .all(MIN_TURNS, UNASSIGNED_WORKSPACE) as { folder: string | null; sessions: number; extractable: number | null; lastAt: string }[];
  return rows.map((row) => {
    const exists = Boolean(row.folder && existsSync(row.folder) && statSync(row.folder).isDirectory());
    return {
      folder: row.folder,
      sessions: Number(row.sessions),
      extractable: Number(row.extractable ?? 0),
      lastAt: row.lastAt,
      exists,
      root: exists ? (repoRootOf(row.folder!) ?? path.resolve(row.folder!)) : null,
    };
  });
}

export interface RegisterResult {
  workspace: string;
  path: string;
  created: boolean;
  /** Sessions moved from `unassigned` to the repo. */
  assigned: number;
  /** Of those, the sessions with enough turns: the next extraction tick reads them (or `acc memory extract`). */
  queued: number;
  /** Rule tier run right away over the assigned sessions (when `accHome` was given); the LLM tier waits for the normal tick and its daily limits. */
  extracted: { sessions: number; created: number; merged: number } | null;
}

function inside(child: string, root: string): boolean {
  const a = path.resolve(child);
  const b = path.resolve(root);
  const fold = process.platform === 'win32' || process.platform === 'darwin';
  const left = fold ? a.toLowerCase() : a;
  const right = fold ? b.toLowerCase() : b;
  return left === right || left.startsWith(right.endsWith(path.sep) ? right : right + path.sep);
}

/**
 * Register the repo around `folder` (its git root, or the folder itself) and move every unassigned session that ran inside it
 * to that repo. Nothing is written into the folder. The folder has to exist and may not be the home folder.
 */
export function registerUnassignedFolder(db: AccDatabase, folder: string, options: { now?: Date; accHome?: string } = {}): RegisterResult {
  const now = options.now ?? new Date();
  const full = path.resolve(folder);
  if (!existsSync(full) || !statSync(full).isDirectory()) throw new MemoryError('invalid', `Folder not found on this machine: ${full}`);
  const root = repoRootOf(full) ?? full;
  if (path.resolve(root) === path.resolve(homedir()) || path.parse(root).root === root)
    throw new MemoryError('invalid', 'Pick a project folder, not your home or the disk root.');
  const candidates = (
    db.$sqlite
      .prepare('SELECT id, origin_path AS folder, turns FROM agent_sessions WHERE workspace_id = ? AND origin_path IS NOT NULL')
      .all(UNASSIGNED_WORKSPACE) as {
      id: string;
      folder: string;
      turns: number;
    }[]
  ).filter((row) => inside(row.folder, root));
  if (candidates.length === 0) throw new MemoryError('not_found', `No unassigned session ran in ${root}.`);
  db.$sqlite.exec('BEGIN IMMEDIATE');
  try {
    const workspace = ensureWorkspace(db, root, now);
    const update = db.$sqlite.prepare('UPDATE agent_sessions SET workspace_id = ? WHERE id = ? AND workspace_id = ?');
    for (const row of candidates) update.run(workspace.id, row.id, UNASSIGNED_WORKSPACE);
    db.$sqlite.exec('COMMIT');
    const queued = candidates.filter((row) => row.turns >= MIN_TURNS);
    let extracted: RegisterResult['extracted'] = null;
    if (options.accHome && queued.length) {
      const run = extractImported(
        db,
        queued.map((row) => row.id),
        { accHome: options.accHome, llm: 'off', now: now.getTime() }
      );
      extracted = { sessions: run.sessions, created: run.rule.created, merged: run.rule.merged };
    }
    return { workspace: workspace.id, path: workspace.path, created: workspace.created, assigned: candidates.length, queued: queued.length, extracted };
  } catch (error) {
    db.$sqlite.exec('ROLLBACK');
    throw error;
  }
}
