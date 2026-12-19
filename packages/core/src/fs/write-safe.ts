import { randomBytes } from 'node:crypto';
import { closeSync, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { parseConfigJson } from '../config/json-config.js';
import { LostConfigKeys } from '../config/mcp-file-schema.js';
import { backupBeforeWrite, type BackupContext } from './config-backups.js';

/*
 * The one way ACC replaces a file it does not fully own (docs/design/safe-config-writes.md, phase 1): a user-level MCP
 * file, a hook file, `acc.config.yaml`, ACC's own state files.
 *
 * What it guarantees: a reader sees the old file or the new one, never a half-written one (temp file in the same
 * folder, `fsync`, `rename`); the mode of an existing file is kept; a symlinked file is written through, so the link
 * stays a link; a temp file never outlives a failed write. `hooks-runtime/src/hot/writeSafe.ts` is the hot-path copy
 * of the same steps and a test keeps the two in step.
 */

export type ConfigFormat = 'json' | 'jsonc' | 'toml' | 'yaml' | 'text';

/** Calls the tests replace. `platform` only changes the rename retry and the folder `fsync`. */
export interface WriteSafeIo {
  renameSync: (from: string, to: string) => void;
  fsyncSync: (fd: number) => void;
  sleep: (ms: number) => void;
  platform: NodeJS.Platform;
}

export interface WriteSafeOptions {
  /**
   * Format of `content`, checked before it replaces the old text. `text` and `toml` skip the parse check: ACC has no
   * TOML parser and the region check of the design is a later phase.
   */
  format: ConfigFormat;
  /**
   * The bytes the caller read before it computed `content`, or `null` when it saw no file. When the file on disk
   * differs now, the write is refused (`changed-underneath`). Omit for a file nobody else edits.
   */
  expected?: string | Buffer | null;
  /** Existing files outside ACC_HOME are backed up by default. Supply metadata or disable explicitly. */
  backup?: BackupContext | false;
  /** Extra check of the parsed new value (and the parsed old one, when it parses). Throw to refuse. */
  validate?: (next: unknown, previous: unknown) => void;
  /** Mode of a file that does not exist yet. Default `0o666`, which the umask narrows (what `writeFileSync` did). */
  createMode?: number;
  /** When set, a symlink whose real target is outside every one of these folders is refused. */
  linkRoots?: string[];
  /** Replace the file system calls that fail rarely. For tests. */
  io?: Partial<WriteSafeIo>;
}

export type WriteSafeResult =
  | { status: 'unchanged' }
  | { status: 'written'; backupId: string | null }
  | { status: 'refused'; reason: 'changed-underneath' | 'invalid-output' | 'lost-keys' | 'not-a-file'; detail: string };

const RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_WAITS_MS = [20, 40, 80, 160, 320];

function realSleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function codeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : undefined;
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function parseNew(content: string, format: ConfigFormat): unknown {
  if (format === 'json') return JSON.parse(content) as unknown;
  if (format === 'jsonc') return parseConfigJson(content);
  if (format === 'yaml') return parseYaml(content) as unknown;
  return content;
}

function parseOld(text: string | null, format: ConfigFormat): unknown {
  if (text === null) return undefined;
  try {
    return parseNew(text, format);
  } catch {
    return undefined;
  }
}

function readOrNull(file: string): Buffer | null {
  try {
    return readFileSync(file);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return null;
    throw error;
  }
}

/** The path to write: a symlink is followed to its target. `null` plus a reason when that cannot be done safely. */
function resolveTarget(file: string, linkRoots: string[] | undefined): { target: string } | { refused: string } {
  let stat;
  try {
    stat = lstatSync(file);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return { target: file };
    throw error;
  }
  let target = file;
  if (stat.isSymbolicLink()) {
    try {
      target = realpathSync(file);
    } catch {
      return { refused: `${file} is a link whose target does not exist` };
    }
    if (linkRoots && !linkRoots.some((root) => isInside(root, target))) return { refused: `${file} links to ${target}, outside the allowed folders` };
  }
  try {
    if (!statSync(target).isFile()) return { refused: `${target} is not a regular file` };
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw error;
  }
  return { target };
}

function renameWithRetry(from: string, to: string, io: WriteSafeIo): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      io.renameSync(from, to);
      return;
    } catch (error) {
      const wait = RENAME_WAITS_MS[attempt];
      // An editor or antivirus holds the target for a moment on Windows. Elsewhere these codes are real errors.
      if (io.platform !== 'win32' || wait === undefined || !RENAME_RETRY_CODES.has(codeOf(error) ?? '')) throw error;
      io.sleep(wait);
    }
  }
}

function syncFolder(dir: string, io: WriteSafeIo): void {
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

/**
 * Replace `file` with `content`. Returns `unchanged` (no write, mtime untouched) when the bytes already match, and
 * `refused` for a file it will not touch safely. A real I/O failure (no permission, disk full) throws, after the temp
 * file is removed.
 */
export function writeFileSafe(file: string, content: string | Buffer, options: WriteSafeOptions): WriteSafeResult {
  const io: WriteSafeIo = { renameSync, fsyncSync, sleep: realSleep, platform: process.platform, ...options.io };
  const resolved = resolveTarget(file, options.linkRoots);
  if ('refused' in resolved) return { status: 'refused', reason: 'not-a-file', detail: resolved.refused };
  const target = resolved.target;
  const current = readOrNull(target);
  const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  if (current?.equals(bytes)) return { status: 'unchanged' };
  const expected = typeof options.expected === 'string' ? Buffer.from(options.expected, 'utf8') : options.expected;
  if (expected !== undefined && (expected === null ? current !== null : !current?.equals(expected)))
    return { status: 'refused', reason: 'changed-underneath', detail: `${target} changed since it was read` };
  try {
    const next = parseNew(typeof content === 'string' ? content : content.toString('utf8'), options.format);
    options.validate?.(next, parseOld(current?.toString('utf8') ?? null, options.format));
  } catch (error) {
    return {
      status: 'refused',
      reason: error instanceof LostConfigKeys ? 'lost-keys' : 'invalid-output',
      detail: error instanceof Error ? error.message : String(error),
    };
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
    // `open` applies the umask, so a file kept at 0664 would come back as 0644 without this.
    if (existingMode !== undefined && io.platform !== 'win32') fchmodSync(fd, existingMode);
    for (let written = 0; written < bytes.length;) written += writeSync(fd, bytes, written);
    io.fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameWithRetry(temporary, target, io);
  } finally {
    if (fd !== undefined) closeSync(fd);
    rmSync(temporary, { force: true });
  }
  syncFolder(dir, io);
  return { status: 'written', backupId };
}

/** The same call for a file ACC owns: a refusal becomes an error, `true` means the file changed. */
export function writeFileSafeOrThrow(file: string, content: string, options: WriteSafeOptions): boolean {
  const result = writeFileSafe(file, content, options);
  if (result.status === 'refused') throw new Error(`Refusing to write ${file}: ${result.detail}`);
  return result.status === 'written';
}
