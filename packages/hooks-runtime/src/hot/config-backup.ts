// Mirrors the dependency-free writer in core/src/fs/config-backups.ts.
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export interface BackupContext {
  accHome?: string;
  by: string;
  reason: string;
}

export interface BackupEntry {
  id: string;
  at: string;
  path: string;
  sha256: string;
  bytes: number;
  by: string;
  reason: string;
}

const BACKUP_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BACKUP_ID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const BACKUP_DAY = /^\d{4}-\d{2}-\d{2}$/;
const BACKUP_INDEX_LIMIT = 4096;

function backupUlid(now: number): string {
  let time = '';
  for (let i = 0; i < 10; i += 1) {
    time = BACKUP_ALPHABET.charAt(now % 32) + time;
    now = Math.floor(now / 32);
  }
  return time + Array.from(randomBytes(16), (byte) => BACKUP_ALPHABET.charAt(byte % 32)).join('');
}

function backupSha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function backupMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function backupRead(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (!backupMissing(error)) throw error;
    return '';
  }
}

function backupDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((item) => item.isDirectory() && BACKUP_DAY.test(item.name))
      .map((item) => item.name);
  } catch (error) {
    if (!backupMissing(error)) throw error;
    return [];
  }
}

function backupParse(line: string): BackupEntry | undefined {
  try {
    const row = JSON.parse(line) as Partial<BackupEntry> | null;
    if (
      row &&
      typeof row.id === 'string' &&
      BACKUP_ID.test(row.id) &&
      typeof row.at === 'string' &&
      BACKUP_DAY.test(row.at.slice(0, 10)) &&
      Number.isFinite(Date.parse(row.at)) &&
      typeof row.path === 'string' &&
      path.isAbsolute(row.path) &&
      path.basename(row.path) &&
      typeof row.sha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(row.sha256) &&
      typeof row.bytes === 'number' &&
      Number.isSafeInteger(row.bytes) &&
      row.bytes >= 0 &&
      typeof row.by === 'string' &&
      typeof row.reason === 'string'
    )
      return row as BackupEntry;
  } catch {
    // A truncated or corrupt line must not make the remaining copies inaccessible.
  }
  return undefined;
}

function backupFile(dir: string, row: BackupEntry): string {
  return path.join(dir, row.at.slice(0, 10), `${row.id}-${path.basename(row.path)}`);
}

function backupSidecar(dir: string, row: BackupEntry): string {
  return path.join(dir, row.at.slice(0, 10), `.${row.id}.json`);
}

function backupIsFile(file: string): boolean {
  try {
    return lstatSync(file).isFile();
  } catch (error) {
    if (!backupMissing(error)) throw error;
    return false;
  }
}

function backupKey(file: string): string {
  return process.platform === 'win32' ? file.toLowerCase() : file;
}

function backupSyncDir(dir: string): void {
  if (process.platform === 'win32') return;
  let fd: number | undefined;
  try {
    fd = openSync(dir, 'r');
    fsyncSync(fd);
  } catch {
    // Some file systems cannot sync a folder. The copy and its metadata have been flushed.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function backupCanonical(file: string): string {
  try {
    return realpathSync(file);
  } catch (error) {
    if (!backupMissing(error)) throw error;
    // Canonicalize the parent of a missing destination when it still exists.
    const parent = path.dirname(file);
    return parent === file ? file : path.join(backupCanonical(parent), path.basename(file));
  }
}

function backupEntries(dir: string, rescan: boolean, file?: string): BackupEntry[] {
  const rows = new Map<string, BackupEntry>();
  const keep = (row: BackupEntry | undefined): void => {
    if (row && (!file || backupKey(row.path) === backupKey(file)) && backupIsFile(backupFile(dir, row))) rows.set(row.id, row);
  };
  for (const line of backupRead(path.join(dir, 'index.jsonl')).split('\n')) {
    if (line) keep(backupParse(line));
  }
  if (rescan) {
    for (const day of backupDirs(dir)) {
      for (const item of readdirSync(path.join(dir, day), { withFileTypes: true })) {
        if (!item.isFile() || !/^\.[0-7][0-9A-HJKMNP-TV-Z]{25}\.json$/.test(item.name)) continue;
        const row = backupParse(backupRead(path.join(dir, day, item.name)));
        if (row && backupSidecar(dir, row) === path.join(dir, day, item.name)) keep(row);
      }
    }
  }
  // When timestamps tie, the last appended row is the newest.
  return [...rows.values()].reverse().sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Keep the exact bytes read by the writer. A backup failure stops the replacement. */
export function backupBeforeWrite(file: string, bytes: Buffer, context: BackupContext): string | null {
  const home = backupCanonical(path.resolve(context.accHome ?? process.env.ACC_HOME ?? path.join(homedir(), '.acc')));
  const target = backupCanonical(path.resolve(file));
  const relative = path.relative(home, target);
  if (relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) return null;

  const dir = path.join(home, 'backups');
  const sha256 = backupSha256(bytes);
  const now = Date.now();
  const at = new Date(now).toISOString();
  const entry: BackupEntry = { id: backupUlid(now), at, path: target, sha256, bytes: bytes.length, by: context.by, reason: context.reason };
  const line = JSON.stringify(entry) + '\n';
  const overflow = Buffer.byteLength(line) > BACKUP_INDEX_LIMIT;
  const previous = backupEntries(dir, overflow, target)[0];
  if (previous?.sha256 === sha256) {
    try {
      if (readFileSync(backupFile(dir, previous)).equals(bytes)) return previous.id;
    } catch (error) {
      if (!backupMissing(error)) throw error;
    }
  }

  const copy = backupFile(dir, entry);
  const dayDir = path.dirname(copy);
  mkdirSync(dayDir, { recursive: true, mode: 0o700 });
  const fd = openSync(copy, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    // Long lines stay out of the shared append log. A sidecar preserves the original absolute path for --rescan.
    if (overflow) writeFileSync(backupSidecar(dir, entry), line, { flag: 'wx', mode: 0o600, flush: true });
    else appendFileSync(path.join(dir, 'index.jsonl'), line, { mode: 0o600, flush: true });
  } catch (error) {
    rmSync(copy, { force: true });
    if (overflow) rmSync(backupSidecar(dir, entry), { force: true });
    throw error;
  }
  backupSyncDir(dayDir);
  backupSyncDir(dir);
  return entry.id;
}
