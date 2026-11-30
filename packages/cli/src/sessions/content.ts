import { cpSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  CONTENT_DIR,
  contentStateOf,
  contentSummary,
  openDatabase,
  purgeContent,
  setContentState,
  writeContentRoots,
  type AccDatabase,
  type ContentSummary,
  type PurgeResult,
} from '@acc/db';
import { accHome } from '../commands/engine.js';

/*
 * `acc content on|off|status|purge` (spec-phase1 §8.5, owner decisions of 26/11/2026).
 * PRIVACY: session content stays on this machine. No command here sends it anywhere.
 */

function withDb<T>(fn: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  try {
    return fn(db);
  } finally {
    db.$sqlite.close();
  }
}

/** Regenerate `<ACC_HOME>/content.json` (the hot path's view of which repos record content). Never throws. */
export function refreshContentRoots(): string[] {
  try {
    if (!existsSync(path.join(accHome(), 'acc.db'))) return [];
    return withDb((db) => writeContentRoots(db, accHome()));
  } catch {
    return [];
  }
}

export function setWorkspaceContent(workspaceId: string, state: 'on' | 'off'): string[] {
  return withDb((db) => {
    const known = db.$sqlite.prepare('SELECT 1 AS hit FROM workspaces WHERE id = ?').get(workspaceId);
    if (!known) throw new Error(`Unknown workspace: ${workspaceId}`);
    setContentState(db, workspaceId, state);
    return writeContentRoots(db, accHome());
  });
}

export interface ContentStatusRow {
  workspace: string;
  state: 'on' | 'off';
  summary: ContentSummary;
}

export function contentStatus(): ContentStatusRow[] {
  if (!existsSync(path.join(accHome(), 'acc.db'))) return [];
  return withDb((db) => {
    const ids = (db.$sqlite.prepare('SELECT id FROM workspaces ORDER BY id').all() as { id: string }[]).map((row) => row.id);
    return ids.map((id) => ({ workspace: id, state: contentStateOf(db, id), summary: contentSummary(db, accHome(), id) }));
  });
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatContentStatus(rows: ContentStatusRow[]): string {
  if (rows.length === 0) return 'no registered workspaces';
  const lines = rows.map(
    (row) =>
      `${row.state === 'on' ? 'on ' : 'off'} ${row.workspace}: ${row.summary.sessions} sessions, ${row.summary.records} records, ${size(row.summary.bytes)}${row.summary.oldest ? `, oldest ${row.summary.oldest.slice(0, 10)}` : ''}`
  );
  lines.push(`content folder: ${path.join(accHome(), CONTENT_DIR)} (kept 30 days, never leaves this machine)`);
  return lines.join('\n');
}

/** `--before` accepts a date (`2026-11-01`) or a full ISO instant. */
export function parseBefore(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  if (!Number.isFinite(parsed)) throw new Error(`--before must be a date such as 2026-11-01, got ${value}`);
  return new Date(parsed).toISOString();
}

export function purgeNow(options: { workspaceId?: string; before?: string }): PurgeResult {
  if (!existsSync(path.join(accHome(), 'acc.db'))) return { sessions: 0, records: 0 };
  return withDb((db) => purgeContent(db, accHome(), options));
}

/** `acc db backup --with-content`: copy the content folder next to the database backup. */
export function backupContent(databaseBackupFile: string): string | null {
  const source = path.join(accHome(), CONTENT_DIR);
  if (!existsSync(source)) return null;
  const destination = `${databaseBackupFile}.content`;
  cpSync(source, destination, { recursive: true });
  return destination;
}
