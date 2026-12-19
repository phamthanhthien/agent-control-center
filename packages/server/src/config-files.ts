/*
 * Payloads of the config file routes behind Settings > Config files (safe-config-writes, phase 4):
 * GET /api/v1/settings/config-files, GET .../config-files/history, GET .../config-files/diff and POST .../config-files/restore.
 * This file holds types only, so browser code (apps/dashboard) can import it without pulling in Node modules.
 * The work lives in the CLI package, which this one cannot import; the host injects it as ConfigFileServices.
 */

/** One saved copy of a config file, as `acc config backups` lists it. Never carries the file's bytes. */
export interface ConfigBackupRow {
  id: string;
  /** ISO time the copy was made. */
  at: string;
  /** What made the change the copy precedes (`acc init`, `hook repair`, `acc config restore`). */
  by: string;
  reason: string;
  bytes: number;
  /** A copy kept by the first version of ACC, before backups were indexed. */
  legacy: boolean;
}

/** One entry of the write log (`config_writes`): what ACC did to the file and when. */
export interface ConfigWriteRow {
  at: string;
  by: string;
  status: 'written' | 'unchanged' | 'refused';
  reason: string | null;
  backupId: string | null;
}

/** A file ACC has kept at least one copy of. */
export interface ConfigFileRow {
  /** Absolute path, as the restore command takes it. */
  path: string;
  /** The same path with the home folder written as `~`. */
  display: string;
  backups: number;
  /** Time of the newest copy. */
  latestAt: string;
  /** The newest write-log entry, or null when the database has none (hook repairs are not logged there). */
  lastWrite: ConfigWriteRow | null;
  /** False when the file is gone and a restore would create it again. */
  exists: boolean;
}

export interface ConfigFilesData {
  files: ConfigFileRow[];
  /** `<ACC_HOME>/backups` with the home folder written as `~`. */
  backupsDir: string;
}

export interface ConfigHistoryData {
  path: string;
  display: string;
  backups: ConfigBackupRow[];
  writes: ConfigWriteRow[];
}

export interface ConfigDiffData {
  path: string;
  /** Id of the copy compared with the file as it is now. */
  id: string;
  /** Unified diff, copy first. Secret values are masked. Empty when there is no difference. */
  diff: string;
  same: boolean;
}

/** Same as `acc config restore <path> --id <id> --yes`. The message is what the command prints. */
export type ConfigRestoreResult = { ok: true; message: string } | { ok: false; error: string };

export interface ConfigFileServices {
  files(): Promise<ConfigFilesData>;
  /** Null when ACC holds no copy of this path. */
  history(path: string): Promise<ConfigHistoryData | null>;
  /** Null when ACC holds no copy of this path or id. */
  diff(path: string, id: string | null): Promise<ConfigDiffData | null>;
  restore(path: string, id: string | null): Promise<ConfigRestoreResult>;
}
