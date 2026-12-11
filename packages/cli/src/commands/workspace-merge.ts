import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  MERGE_CATEGORIES,
  MERGE_CONFLICT_KEYS,
  closeDatabase,
  mergeWorkspace,
  openDatabase,
  planWorkspaceMerge,
  type ConflictChoice,
  type MergeCategory,
  type MergeConflictKey,
  type MergePlan,
  type MergeResult,
} from '@acc/db';
import { cliDb } from './cli-db.js';
import { deleteWorkspace, deleteWorkspaceVia, type DeleteResult } from './workspace.js';
import { accHome } from './engine.js';

/*
 * `acc workspace merge <from> <to>`: move the data of an old workspace into the one that replaced it (a repo that was moved
 * or cloned again). The data model lives in packages/db/src/registry/merge.ts; this file opens the database, validates the
 * words the person typed and prints the plan.
 */

export interface MergeRequest {
  from: string;
  to: string;
  categories?: MergeCategory[];
  /** Conflicts settled in favour of the source; every other conflict keeps the target. */
  useSource?: MergeConflictKey[];
  /** Turn the source off afterwards. Default true. */
  disableSource?: boolean;
  /** Delete the source workspace afterwards (30 days in the trash). */
  removeSource?: boolean;
}

export interface MergeOutcome {
  plan: MergePlan;
  result: MergeResult;
  removed: DeleteResult | null;
}

function dbFile(): string {
  return path.join(accHome(), 'acc.db');
}

/** Words typed after `--only` / `--use-source`, checked against the known ids. */
export function parseCategories(words: string[]): MergeCategory[] {
  for (const word of words)
    if (!(MERGE_CATEGORIES as readonly string[]).includes(word)) throw new Error(`Unknown category: ${word}. Use ${MERGE_CATEGORIES.join(', ')}.`);
  return words as MergeCategory[];
}

export function parseConflictKeys(words: string[]): MergeConflictKey[] {
  for (const word of words)
    if (!(MERGE_CONFLICT_KEYS as readonly string[]).includes(word)) throw new Error(`Unknown conflict: ${word}. Use ${MERGE_CONFLICT_KEYS.join(', ')}.`);
  return words as MergeConflictKey[];
}

/** Where `mergeWorkspace` puts the database copy it takes first. */
export function mergeBackupFolder(): string {
  return path.join(accHome(), 'backup');
}

export function readMergePlan(from: string, to: string): MergePlan {
  if (!existsSync(dbFile())) throw new Error('No acc.db yet. Run acc init first.');
  const db = openDatabase(dbFile());
  try {
    return planWorkspaceMerge(db, from, to);
  } finally {
    closeDatabase(db);
  }
}

export function applyMerge(request: MergeRequest): MergeOutcome {
  if (!existsSync(dbFile())) throw new Error('No acc.db yet. Run acc init first.');
  const db = openDatabase(dbFile());
  let plan: MergePlan;
  let result: MergeResult;
  try {
    plan = planWorkspaceMerge(db, request.from, request.to);
    const conflicts: Partial<Record<MergeConflictKey, ConflictChoice>> = {};
    for (const key of request.useSource ?? []) conflicts[key] = 'source';
    result = mergeWorkspace(db, request.from, request.to, {
      ...(request.categories ? { categories: request.categories } : {}),
      conflicts,
      // Removing the source turns it off first anyway.
      disableSource: request.disableSource !== false,
      accHome: accHome(),
    });
  } finally {
    closeDatabase(db);
  }
  // Deleting the source cleans ACC's files from the old folder (if it is still there) and trashes what stays on it.
  const removed = request.removeSource ? deleteWorkspace(request.from) : null;
  return { plan, result, removed };
}

export async function readMergePlanVia(from: string, to: string): Promise<MergePlan> {
  if (!existsSync(dbFile())) throw new Error('No acc.db yet. Run acc init first.');
  return cliDb(accHome(), 'mergePlan', { from, to });
}

/** `applyMerge` with its database steps through `cliDb`. */
export async function applyMergeVia(request: MergeRequest): Promise<MergeOutcome> {
  if (!existsSync(dbFile())) throw new Error('No acc.db yet. Run acc init first.');
  const { plan, result } = await cliDb(accHome(), 'mergeApply', {
    request: { from: request.from, to: request.to, categories: request.categories, useSource: request.useSource, disableSource: request.disableSource },
  });
  const removed = request.removeSource ? await deleteWorkspaceVia(request.from) : null;
  return { plan, result, removed };
}
export function formatPlan(plan: MergePlan, picked?: MergeCategory[]): string {
  const lines = [`merge ${plan.from} (${plan.fromPath}) into ${plan.to} (${plan.toPath})`];
  for (const category of plan.categories) {
    const mark = picked && !picked.includes(category.id) ? ' (skipped)' : '';
    const detail = Object.entries(category.detail)
      .filter(([, rows]) => rows > 0)
      .map(([table, rows]) => `${table} ${rows}`)
      .join(', ');
    lines.push(`  ${category.id.padEnd(9)} ${String(category.count).padStart(5)}${detail ? `  (${detail})` : ''}${mark}`);
  }
  for (const conflict of plan.conflicts)
    lines.push(`  conflict ${conflict.key} (${conflict.count} on both sides): the target stays unless you pass --use-source ${conflict.key}`);
  const left = plan.dropped.filter((item) => item.rows > 0);
  if (left.length > 0) lines.push(`  stays on ${plan.from}: ${left.map((item) => `${item.table} ${item.rows}`).join(', ')}`);
  return `${lines.join('\n')}\n`;
}

export function formatOutcome(outcome: MergeOutcome): string {
  const { result, plan } = outcome;
  const lines = [`merged ${plan.from} into ${plan.to}`];
  for (const [id, rows] of Object.entries(result.moved)) lines.push(`  ${id.padEnd(9)} ${String(rows).padStart(5)}`);
  if (result.folded.memories > 0) lines.push(`  ${result.folded.memories} memories were duplicates and were folded into the stronger copy`);
  if (result.rewritten.paths > 0) lines.push(`  ${result.rewritten.paths} stored paths rewritten to ${plan.toPath}`);
  lines.push(result.backup ? `  backup ${result.backup}` : '  nothing to move, no backup made');
  if (outcome.removed) lines.push(`  removed ${plan.from}; its data is in the trash until ${outcome.removed.trash.purgeAfter.slice(0, 10)}`);
  else if (result.disabledSource) lines.push(`  ${plan.from} is disabled (acc workspace enable ${plan.from} to undo)`);
  lines.push(`  next: acc sync ${plan.toPath}, then acc rules scan ${plan.to}`);
  return `${lines.join('\n')}\n`;
}

export interface MergeTarget {
  id: string;
  path: string;
  pathMissing: boolean;
  disabled: boolean;
  /** Why the dashboard puts it first: the same git remote, or the same repo folder name. */
  suggestion: 'remote' | 'name' | null;
}

/** The `origin` URL of a repo, read from `.git/config` (no process is started). Null when there is none. */
export function gitRemoteOf(folder: string): string | null {
  try {
    const text = readFileSync(path.join(folder, '.git', 'config'), 'utf8');
    const block = /\[remote "origin"\]([^[]*)/.exec(text)?.[1] ?? '';
    const url = /^\s*url\s*=\s*(.+?)\s*$/m.exec(block)?.[1];
    return url
      ? url
          .replace(/\.git$/, '')
          .replace(/\/+$/, '')
          .toLowerCase()
      : null;
  } catch {
    return null;
  }
}

const folderName = (value: string): string =>
  value
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop()
    ?.toLowerCase() ?? '';

/** The workspaces `from` can be merged into, the likely replacement (same git remote, then same folder name) first. */
export function listMergeTargets(from: string): MergeTarget[] {
  if (!existsSync(dbFile())) return [];
  const db = openDatabase(dbFile());
  let rows: { id: string; path: string; disabledAt: string | null }[];
  try {
    rows = db.$sqlite.prepare('SELECT id, path, disabled_at AS disabledAt FROM workspaces ORDER BY id').all() as typeof rows;
  } finally {
    closeDatabase(db);
  }
  const source = rows.find((row) => row.id === from);
  if (!source) throw new Error(`Unknown workspace: ${from}`);
  const remote = existsSync(source.path) ? gitRemoteOf(source.path) : null;
  const name = folderName(source.path);
  const rank = { remote: 0, name: 1 } as const;
  return rows
    .filter((row) => row.id !== from)
    .map((row): MergeTarget => {
      const pathMissing = !existsSync(row.path);
      const sameRemote = remote !== null && !pathMissing && gitRemoteOf(row.path) === remote;
      const sameName = name !== '' && (folderName(row.path) === name || row.id.toLowerCase() === name);
      return { id: row.id, path: row.path, pathMissing, disabled: row.disabledAt !== null, suggestion: sameRemote ? 'remote' : sameName ? 'name' : null };
    })
    .sort(
      (a, b) =>
        (a.suggestion ? rank[a.suggestion] : 2) - (b.suggestion ? rank[b.suggestion] : 2) ||
        Number(a.pathMissing) - Number(b.pathMissing) ||
        Number(a.disabled) - Number(b.disabled) ||
        a.id.localeCompare(b.id)
    );
}
