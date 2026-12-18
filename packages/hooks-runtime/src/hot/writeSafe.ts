import { randomBytes } from 'node:crypto';
import { closeSync, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';
import { backupBeforeWrite, type BackupContext } from './config-backup.js';

/*
 * Hot-path copy of `writeFileSafe` (packages/core/src/fs/write-safe.ts). The hook bundle is one file with only `node:`
 * imports, so it cannot import the core package. Same steps: follow a symlink, skip equal bytes, check the
 * new text, write a temp file next to the target with the old mode, `fsync`, rename (retried on Windows), sync the
 * folder, and remove the temp file on any failure. `writeSafe.test.ts` runs both on the same fixtures.
 *
 * Only `json` and `text` are supported here (a TOML region is checked by the caller).
 */

export type SafeWriteFormat = 'json' | 'text';

export interface SafeWriteIo {
  renameSync: (from: string, to: string) => void;
  fsyncSync: (fd: number) => void;
  sleep: (ms: number) => void;
  platform: NodeJS.Platform;
}

export interface SafeWriteOptions {
  format: SafeWriteFormat;
  expected?: string | null;
  backup?: BackupContext | false;
  validate?: (next: unknown, previous: unknown) => void;
  createMode?: number;
  linkRoots?: string[];
  io?: Partial<SafeWriteIo>;
}

export type SafeWriteResult =
  | { status: 'unchanged' }
  | { status: 'written'; backupId: string | null }
  | { status: 'refused'; reason: 'changed-underneath' | 'invalid-output' | 'not-a-file'; detail: string };

const SAFE_RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const SAFE_RENAME_WAITS_MS = [20, 40, 80, 160, 320];

function safeSleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function safeCodeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : undefined;
}

function safeInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function safeParse(text: string, format: SafeWriteFormat): unknown {
  return format === 'json' ? (JSON.parse(text) as unknown) : text;
}

function safeParseOld(text: string | null, format: SafeWriteFormat): unknown {
  if (text === null) return undefined;
  try {
    return safeParse(text, format);
  } catch {
    return undefined;
  }
}

function safeReadOrNull(file: string): Buffer | null {
  try {
    return readFileSync(file);
  } catch (error) {
    if (safeCodeOf(error) === 'ENOENT') return null;
    throw error;
  }
}

function safeResolve(file: string, linkRoots: string[] | undefined): { target: string } | { refused: string } {
  let stat;
  try {
    stat = lstatSync(file);
  } catch (error) {
    if (safeCodeOf(error) === 'ENOENT') return { target: file };
    throw error;
  }
  let target = file;
  if (stat.isSymbolicLink()) {
    try {
      target = realpathSync(file);
    } catch {
      return { refused: `${file} is a link whose target does not exist` };
    }
    if (linkRoots && !linkRoots.some((root) => safeInside(root, target))) return { refused: `${file} links to ${target}, outside the allowed folders` };
  }
  try {
    if (!statSync(target).isFile()) return { refused: `${target} is not a regular file` };
  } catch (error) {
    if (safeCodeOf(error) !== 'ENOENT') throw error;
  }
  return { target };
}

function safeRename(from: string, to: string, io: SafeWriteIo): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      io.renameSync(from, to);
      return;
    } catch (error) {
      const wait = SAFE_RENAME_WAITS_MS[attempt];
      if (io.platform !== 'win32' || wait === undefined || !SAFE_RENAME_RETRY_CODES.has(safeCodeOf(error) ?? '')) throw error;
      io.sleep(wait);
    }
  }
}

function safeSyncFolder(dir: string, io: SafeWriteIo): void {
  if (io.platform === 'win32') return;
  let fd: number | undefined;
  try {
    fd = openSync(dir, 'r');
    io.fsyncSync(fd);
  } catch {
    // Some file systems cannot sync a folder. The file itself is already on disk.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Replace `file` with `content` the way `writeFileSafe` does. Refusals are results; real I/O errors throw. */
export function safeWriteFile(file: string, content: string, options: SafeWriteOptions): SafeWriteResult {
  const io: SafeWriteIo = { renameSync, fsyncSync, sleep: safeSleep, platform: process.platform, ...options.io };
  const resolved = safeResolve(file, options.linkRoots);
  if ('refused' in resolved) return { status: 'refused', reason: 'not-a-file', detail: resolved.refused };
  const target = resolved.target;
  const current = safeReadOrNull(target);
  const bytes = Buffer.from(content, 'utf8');
  if (current?.equals(bytes)) return { status: 'unchanged' };
  const expected = options.expected;
  if (expected !== undefined && (expected === null ? current !== null : !current?.equals(Buffer.from(expected, 'utf8'))))
    return { status: 'refused', reason: 'changed-underneath', detail: `${target} changed since it was read` };
  try {
    const next = safeParse(content, options.format);
    options.validate?.(next, safeParseOld(current?.toString('utf8') ?? null, options.format));
  } catch (error) {
    return { status: 'refused', reason: 'invalid-output', detail: error instanceof Error ? error.message : String(error) };
  }

  const dir = path.dirname(target);
  mkdirSync(dir, { recursive: true });
  const existingMode = current === null ? undefined : statSync(target).mode & 0o777;
  const backupId =
    current === null || options.backup === false ? null : backupBeforeWrite(target, current, options.backup ?? { by: 'acc', reason: 'config-write' });
  const temporary = path.join(dir, `.${path.basename(target)}.acc-${process.pid}-${randomBytes(3).toString('hex')}.tmp`);
  let fd: number | undefined;
  try {
    fd = openSync(temporary, 'wx', existingMode ?? options.createMode ?? 0o666);
    if (existingMode !== undefined && io.platform !== 'win32') fchmodSync(fd, existingMode);
    for (let written = 0; written < bytes.length;) written += writeSync(fd, bytes, written);
    io.fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    safeRename(temporary, target, io);
  } finally {
    if (fd !== undefined) closeSync(fd);
    rmSync(temporary, { force: true });
  }
  safeSyncFolder(dir, io);
  return { status: 'written', backupId };
}
