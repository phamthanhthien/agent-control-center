import { statSync } from 'node:fs';
import path from 'node:path';
import { listConfigBackups, type ConfigBackup } from '@acc/core';
import { redactText } from '@acc/hooks-runtime';
import type { AccDatabase } from '@acc/db';
import type {
  ConfigBackupRow,
  ConfigDiffData,
  ConfigFileRow,
  ConfigFileServices,
  ConfigFilesData,
  ConfigHistoryData,
  ConfigRestoreResult,
  ConfigWriteRow,
} from '@acc/server/config-files';
import { withConfigDatabase } from './config-writes.js';
import { configBackupDiff, restoreConfigBackup, selectConfigBackup } from './config-restore.js';
import { accHome } from './engine.js';
import { tildify } from './privacy-data.js';

/** Settings > Config files: the data behind `acc config backups|diff|restore`, for the dashboard. */

const HISTORY_LIMIT = 20;

function backupRow(row: ConfigBackup): ConfigBackupRow {
  return { id: row.id, at: row.at, by: row.by, reason: row.reason, bytes: row.bytes, legacy: row.generation === 0 };
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The newest write-log rows of a path. An old database without the table, or no database, gives none. */
function readWrites(db: AccDatabase | undefined, file: string, limit: number): ConfigWriteRow[] {
  try {
    const rows = (db?.$sqlite
      .prepare('SELECT at, "by", status, reason, backup_id FROM config_writes WHERE path = ? ORDER BY at DESC, rowid DESC LIMIT ?')
      .all(file, limit) ?? []) as { at: string; by: string; status: ConfigWriteRow['status']; reason: string | null; backup_id: string | null }[];
    return rows.map((row) => ({ at: row.at, by: row.by, status: row.status, reason: row.reason, backupId: row.backup_id }));
  } catch {
    return [];
  }
}

/** Every file ACC holds a copy of, newest change first. Copies whose original path is unknown cannot be restored and are left out. */
export function readConfigFilesCore(home = accHome()): ConfigFilesData {
  const byPath = new Map<string, ConfigBackup[]>();
  for (const row of listConfigBackups(home, undefined, true)) {
    if (row.path === null) continue;
    byPath.set(row.path, [...(byPath.get(row.path) ?? []), row]);
  }
  const files = withConfigDatabase(home, true, (db): ConfigFileRow[] =>
    [...byPath].map(([file, rows]) => ({
      path: file,
      display: tildify(file),
      backups: rows.length,
      latestAt: rows.reduce((latest, row) => (Date.parse(row.at) > Date.parse(latest) ? row.at : latest), rows[0]?.at ?? ''),
      lastWrite: readWrites(db, file, 1)[0] ?? null,
      exists: isFile(file),
    }))
  );
  files.sort((a, b) => Date.parse(b.latestAt) - Date.parse(a.latestAt) || a.path.localeCompare(b.path));
  return { files, backupsDir: tildify(path.join(home, 'backups')) };
}

/** The copies and the write log of one file. Null when ACC holds no copy of it. */
export function readConfigHistoryCore(file: string, home = accHome()): ConfigHistoryData | null {
  const rows = listConfigBackups(home, file, true).filter((row) => row.path !== null);
  const target = rows[0]?.path;
  if (!target) return null;
  return {
    path: target,
    display: tildify(target),
    backups: rows.map(backupRow),
    writes: withConfigDatabase(home, true, (db) => readWrites(db, target, HISTORY_LIMIT)),
  };
}

/** The diff the dashboard shows. Values under secret-looking keys, and token shapes, are masked: the page can be shared on screen. */
export function readConfigDiffCore(file: string, id: string | null, home = accHome()): ConfigDiffData | null {
  if (!listConfigBackups(home, file, true).length) return null;
  try {
    const choice = selectConfigBackup(home, file, id ?? undefined);
    const text = configBackupDiff(choice);
    const same = text === 'No differences.\n';
    return { path: choice.target, id: choice.backup.id, same, diff: same ? '' : redactText(text) };
  } catch {
    return null;
  }
}

/** Same as `acc config restore <path> --id <id> --yes`. Only a path that has a copy can be restored. */
export function restoreConfigCore(file: string, id: string | null, home = accHome()): ConfigRestoreResult {
  try {
    if (!listConfigBackups(home, file, true).some((row) => row.path !== null)) return { ok: false, error: `No config backups for ${file}` };
    return { ok: true, message: restoreConfigBackup(home, selectConfigBackup(home, file, id ?? undefined)).trimEnd() };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not restore the file' };
  }
}

export function createConfigFileServices(home = accHome()): ConfigFileServices {
  return {
    files: async () => readConfigFilesCore(home),
    history: async (file) => readConfigHistoryCore(file, home),
    diff: async (file, id) => readConfigDiffCore(file, id, home),
    restore: async (file, id) => restoreConfigCore(file, id, home),
  };
}
