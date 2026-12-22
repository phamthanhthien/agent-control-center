import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { closeDatabase, openDatabase, ulid, type AccDatabase } from '@acc/db';
import { ConfigMergeError, jsonObject, type OwnedFields, type WriteSafeResult } from '@acc/core';

export function readConfigInput(file: string): string | null {
  try {
    if (!statSync(file).isFile()) throw new ConfigMergeError('expected a regular config file');
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
}

/** History is best effort. An install can also run before acc.db exists. */
export function withConfigDatabase<T>(home: string, dryRun: boolean, run: (db: AccDatabase | undefined) => T): T {
  const file = path.join(home, 'acc.db');
  let db: AccDatabase | undefined;
  try {
    if (existsSync(file)) db = openDatabase(file, dryRun ? { readOnly: true, migrate: false } : undefined);
  } catch {
    // A missing or unavailable database grants no prior ownership.
  }
  try {
    return run(db);
  } finally {
    if (db) closeDatabase(db);
  }
}

export function configWritePath(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

export function readConfigOwnership(db: AccDatabase | undefined, file: string): OwnedFields {
  try {
    const row = db?.$sqlite
      .prepare("SELECT owned_json FROM config_writes WHERE path = ? AND owned_json IS NOT NULL AND status != 'refused' ORDER BY at DESC, rowid DESC LIMIT 1")
      .get(file) as { owned_json: string } | undefined;
    const owned = row ? jsonObject(JSON.parse(row.owned_json)) : undefined;
    if (owned) {
      return Object.fromEntries(
        Object.entries(owned).filter((pair): pair is [string, string[]] => Array.isArray(pair[1]) && pair[1].every((field) => typeof field === 'string'))
      );
    }
  } catch {
    // Old databases can lack this table during a dry run.
  }
  return {};
}

export function recordConfigWrite(db: AccDatabase | undefined, file: string, by: string, result: WriteSafeResult, owned?: OwnedFields): void {
  try {
    db?.$sqlite
      .prepare('INSERT INTO config_writes (id, path, at, "by", status, reason, backup_id, owned_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        ulid(),
        file,
        new Date().toISOString(),
        by,
        result.status,
        result.status === 'refused' ? result.reason : null,
        result.status === 'written' ? result.backupId : null,
        owned === undefined || result.status === 'refused' ? null : JSON.stringify(owned)
      );
  } catch {
    // The file operation already completed.
  }
}
