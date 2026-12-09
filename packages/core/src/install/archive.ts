import { gunzipSync, inflateRawSync } from 'node:zlib';

/**
 * Reads .tar.gz (GitHub codeload) and .zip (drag and drop) into memory, with the checks an untrusted archive needs:
 * path traversal (zip-slip), absolute and drive paths, NUL bytes, symlinks and hard links, and size and entry caps
 * that also apply while inflating, so a zip bomb stops early. Nothing here touches the disk.
 */

export type InstallErrorCode = 'unsafe-path' | 'too-large' | 'too-many-files' | 'bad-archive' | 'not-text' | 'fetch' | 'no-content' | 'invalid';

export class InstallError extends Error {
  constructor(
    readonly code: InstallErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'InstallError';
  }
}

export interface ArchiveLimits {
  /** Inflated bytes of the whole archive. */
  maxArchiveBytes: number;
  /** Entries in the archive. */
  maxEntries: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = { maxArchiveBytes: 64 * 1024 * 1024, maxEntries: 20_000 };

export interface ArchiveFile {
  /** Forward-slash path relative to the archive root, already checked. */
  path: string;
  data: Buffer;
}

export interface Archive {
  files: ArchiveFile[];
  /** Commit id from the pax global header of a GitHub tarball. */
  comment?: string;
  /** Entries left out (symlinks, hard links, devices) with the reason. */
  skipped: { path: string; reason: string }[];
}

/** Normalizes an archive entry name, or throws when it could escape the folder it is extracted to. */
export function safeArchivePath(name: string): string {
  if (name.includes('\0')) throw new InstallError('unsafe-path', `Unsafe path in the archive (NUL byte): ${JSON.stringify(name)}`);
  if (name.includes('\\')) throw new InstallError('unsafe-path', `Unsafe path in the archive (backslash): ${name}`);
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) throw new InstallError('unsafe-path', `Unsafe path in the archive (absolute): ${name}`);
  const parts = name.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.includes('..')) throw new InstallError('unsafe-path', `Unsafe path in the archive (".."): ${name}`);
  if (parts.length === 0) throw new InstallError('unsafe-path', 'Unsafe path in the archive (empty)');
  return parts.join('/');
}

function octal(buffer: Buffer, start: number, length: number): number {
  const text = buffer
    .toString('latin1', start, start + length)
    .replace(/\0[\s\S]*$/, '')
    .trim();
  if (!text) return 0;
  if (!/^[0-7]+$/.test(text)) throw new InstallError('bad-archive', 'The tar header has a bad number.');
  return Number.parseInt(text, 8);
}

function cString(buffer: Buffer, start: number, length: number): string {
  const end = buffer.indexOf(0, start);
  return buffer.toString('utf8', start, end === -1 || end > start + length ? start + length : end);
}

function paxFields(data: Buffer): Record<string, string> {
  const fields: Record<string, string> = {};
  let at = 0;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    if (space === -1) break;
    const length = Number.parseInt(data.toString('latin1', at, space), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = data.toString('utf8', space + 1, at + length - 1);
    const eq = record.indexOf('=');
    if (eq > 0) fields[record.slice(0, eq)] = record.slice(eq + 1);
    at += length;
  }
  return fields;
}

export function readTar(tar: Buffer, limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): Archive {
  const archive: Archive = { files: [], skipped: [] };
  let at = 0;
  let longName: string | undefined;
  let pax: Record<string, string> = {};
  let total = 0;
  let entries = 0;
  while (at + 512 <= tar.length) {
    const header = tar.subarray(at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 0x30);
    const dataStart = at + 512;
    if (dataStart + size > tar.length) throw new InstallError('bad-archive', 'The tar archive is cut short.');
    const data = tar.subarray(dataStart, dataStart + size);
    at = dataStart + Math.ceil(size / 512) * 512;
    if (type === 'g') {
      const fields = paxFields(data);
      if (fields.comment) archive.comment = fields.comment;
      continue;
    }
    if (type === 'x') {
      pax = paxFields(data);
      continue;
    }
    if (type === 'L') {
      longName = cString(data, 0, data.length);
      continue;
    }
    const prefix = cString(header, 345, 155);
    const base = cString(header, 0, 100);
    const name = pax.path ?? longName ?? (prefix ? `${prefix}/${base}` : base);
    pax = {};
    longName = undefined;
    entries += 1;
    if (entries > limits.maxEntries) throw new InstallError('too-many-files', `The archive has more than ${limits.maxEntries} entries.`);
    if (type === '5') {
      safeArchivePath(name);
      continue;
    }
    if (type === '1' || type === '2') {
      archive.skipped.push({ path: safeArchivePath(name), reason: type === '2' ? 'symlink' : 'hard link' });
      continue;
    }
    if (type !== '0' && type !== '7') {
      archive.skipped.push({ path: safeArchivePath(name), reason: `unsupported entry type ${type}` });
      continue;
    }
    const safe = safeArchivePath(name);
    total += size;
    if (total > limits.maxArchiveBytes) throw new InstallError('too-large', 'The archive is too large.');
    archive.files.push({ path: safe, data: Buffer.from(data) });
  }
  return archive;
}

export function readTarGz(buffer: Buffer, limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): Archive {
  let tar: Buffer;
  try {
    // Tar adds 512-byte headers and padding on top of the file bytes; leave room for them.
    tar = gunzipSync(buffer, { maxOutputLength: limits.maxArchiveBytes + limits.maxEntries * 1024 + 4096 });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/larger than|maxOutputLength|Cannot create a Buffer/i.test(message)) throw new InstallError('too-large', 'The archive is too large once unpacked.');
    throw new InstallError('bad-archive', 'The file is not a valid .tar.gz.');
  }
  return readTar(tar, limits);
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function readZip(buffer: Buffer, limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): Archive {
  let eocd = -1;
  for (let at = buffer.length - 22; at >= Math.max(0, buffer.length - 22 - 65_535); at -= 1) {
    if (buffer.readUInt32LE(at) === EOCD) {
      eocd = at;
      break;
    }
  }
  if (eocd === -1) throw new InstallError('bad-archive', 'The file is not a valid .zip.');
  const count = buffer.readUInt16LE(eocd + 10);
  let at = buffer.readUInt32LE(eocd + 16);
  if (count === 0xffff || at === 0xffffffff) throw new InstallError('bad-archive', 'Zip64 archives are not supported.');
  if (count > limits.maxEntries) throw new InstallError('too-many-files', `The archive has more than ${limits.maxEntries} entries.`);
  const archive: Archive = { files: [], skipped: [] };
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== CENTRAL) throw new InstallError('bad-archive', 'The zip directory is damaged.');
    const flags = buffer.readUInt16LE(at + 8);
    const method = buffer.readUInt16LE(at + 10);
    const compressed = buffer.readUInt32LE(at + 20);
    const size = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const attributes = buffer.readUInt32LE(at + 38);
    const offset = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) {
      safeArchivePath(name);
      continue;
    }
    const safe = safeArchivePath(name);
    if (((attributes >>> 16) & 0xf000) === 0xa000) {
      archive.skipped.push({ path: safe, reason: 'symlink' });
      continue;
    }
    if (flags & 1) throw new InstallError('bad-archive', 'Encrypted zip entries are not supported.');
    total += size;
    if (total > limits.maxArchiveBytes) throw new InstallError('too-large', 'The archive is too large once unpacked.');
    if (offset + 30 > buffer.length || buffer.readUInt32LE(offset) !== LOCAL) throw new InstallError('bad-archive', 'The zip entry is damaged.');
    const start = offset + 30 + buffer.readUInt16LE(offset + 26) + buffer.readUInt16LE(offset + 28);
    const raw = buffer.subarray(start, start + compressed);
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) {
      try {
        data = inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) });
      } catch {
        throw new InstallError('too-large', `The zip entry ${safe} is larger than it says or damaged.`);
      }
    } else throw new InstallError('bad-archive', `Zip entry ${safe} uses an unsupported compression method.`);
    if (data.length !== size) throw new InstallError('bad-archive', `The zip entry ${safe} does not match its size.`);
    archive.files.push({ path: safe, data });
  }
  return archive;
}

/** Reads a .zip or .tar.gz by its first bytes. */
export function readArchive(buffer: Buffer, limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): Archive {
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b) return readZip(buffer, limits);
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) return readTarGz(buffer, limits);
  throw new InstallError('bad-archive', 'Unknown archive type. Use .zip or .tar.gz.');
}

/** Drops the single top folder every GitHub tarball and most zips have (`repo-<sha>/...`). */
export function stripCommonRoot(files: ArchiveFile[]): ArchiveFile[] {
  if (files.length === 0) return files;
  const first = files[0]?.path.split('/')[0];
  if (!first || files.some((file) => !file.path.includes('/') || file.path.split('/')[0] !== first)) return files;
  return files.map((file) => ({ path: file.path.slice(first.length + 1), data: file.data }));
}
