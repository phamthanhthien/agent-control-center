import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeFileSafe, writeFileSafeOrThrow, type WriteSafeIo } from './write-safe.js';

const posix = process.platform !== 'win32';

let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-write-safe-')));
  vi.stubEnv('ACC_HOME', dir);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function mode(file: string): number {
  return statSync(file).mode & 0o777;
}

/** Folder entries other than the ones a test made on purpose. */
function leftovers(folder: string, known: string[]): string[] {
  return readdirSync(folder).filter((name) => !known.includes(name));
}

/** Makes a symlink. False where the platform refuses (Windows without the privilege). */
function link(target: string, file: string): boolean {
  try {
    symlinkSync(target, file);
    return true;
  } catch {
    return false;
  }
}

describe('writeFileSafe', () => {
  it('creates a file, with its folder, and leaves no temp file', () => {
    const file = path.join(dir, 'a', 'b', 'mcp.json');
    expect(writeFileSafe(file, '{}\n', { format: 'json' })).toEqual({ status: 'written', backupId: null });
    expect(readFileSync(file, 'utf8')).toBe('{}\n');
    expect(readdirSync(path.dirname(file))).toEqual(['mcp.json']);
  });

  it('does not touch a file that already holds the bytes (mtime kept)', () => {
    const file = path.join(dir, 'mcp.json');
    writeFileSync(file, '{"a":1}\n');
    const old = new Date('2020-01-01T00:00:00Z');
    utimesSync(file, old, old);
    expect(writeFileSafe(file, '{"a":1}\n', { format: 'json' })).toEqual({ status: 'unchanged' });
    expect(statSync(file).mtime.getTime()).toBe(old.getTime());
    expect(readdirSync(dir)).toEqual(['mcp.json']);
  });

  it('replaces the content of an existing file', () => {
    const file = path.join(dir, 'mcp.json');
    writeFileSync(file, '{"a":1}\n');
    expect(writeFileSafe(file, '{"a":2}\n', { format: 'json' }).status).toBe('written');
    expect(readFileSync(file, 'utf8')).toBe('{"a":2}\n');
  });

  it('writes non-ASCII text byte for byte', () => {
    const file = path.join(dir, 'note.md');
    writeFileSafe(file, 'đã xong ✓\n', { format: 'text' });
    expect(readFileSync(file, 'utf8')).toBe('đã xong ✓\n');
  });

  it.skipIf(!posix)('keeps the mode 0600 of an existing file', () => {
    const file = path.join(dir, '.claude.json');
    writeFileSync(file, '{}\n');
    chmodSync(file, 0o600);
    writeFileSafe(file, '{"x":1}\n', { format: 'json' });
    expect(mode(file)).toBe(0o600);
  });

  it.skipIf(!posix)('keeps a mode the umask would have narrowed', () => {
    const file = path.join(dir, 'hooks.json');
    writeFileSync(file, '{}\n');
    chmodSync(file, 0o664);
    const before = process.umask(0o022);
    try {
      writeFileSafe(file, '{"x":1}\n', { format: 'json' });
    } finally {
      process.umask(before);
    }
    expect(mode(file)).toBe(0o664);
  });

  it.skipIf(!posix)('creates a new file with createMode', () => {
    const file = path.join(dir, 'guard.json');
    writeFileSafe(file, '{}\n', { format: 'json', createMode: 0o600 });
    expect(mode(file)).toBe(0o600);
  });

  it.skipIf(!posix)('syncs the file and its folder to disk', () => {
    const synced: number[] = [];
    const io: Partial<WriteSafeIo> = { fsyncSync: (fd) => synced.push(fd) };
    writeFileSafe(path.join(dir, 'a.json'), '{}\n', { format: 'json', io });
    expect(synced).toHaveLength(2);
  });

  it('does not open the folder to sync it on Windows', () => {
    const synced: number[] = [];
    const io: Partial<WriteSafeIo> = { fsyncSync: (fd) => synced.push(fd), platform: 'win32' };
    writeFileSafe(path.join(dir, 'a.json'), '{}\n', { format: 'json', io });
    expect(synced).toHaveLength(1);
  });

  it('writes through a symlink and keeps the link', (context) => {
    const target = path.join(dir, 'dotfiles', 'mcp.json');
    mkdirSync(path.dirname(target));
    writeFileSync(target, '{"a":1}\n');
    const file = path.join(dir, 'mcp.json');
    if (!link(target, file)) return context.skip();
    expect(writeFileSafe(file, '{"a":2}\n', { format: 'json' }).status).toBe('written');
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('{"a":2}\n');
    // The temp file went next to the target, and none is left in either folder.
    expect(leftovers(dir, ['dotfiles', 'mcp.json'])).toEqual([]);
    expect(readdirSync(path.dirname(target))).toEqual(['mcp.json']);
  });

  it.skipIf(!posix)('keeps the mode of the file behind a symlink', () => {
    const target = path.join(dir, 'real.json');
    writeFileSync(target, '{}\n');
    chmodSync(target, 0o600);
    const file = path.join(dir, 'link.json');
    symlinkSync(target, file);
    writeFileSafe(file, '{"x":1}\n', { format: 'json' });
    expect(mode(target)).toBe(0o600);
  });

  it('says unchanged for a symlink whose target already holds the bytes', (context) => {
    const target = path.join(dir, 'real.json');
    writeFileSync(target, '{}\n');
    const file = path.join(dir, 'link.json');
    if (!link(target, file)) return context.skip();
    expect(writeFileSafe(file, '{}\n', { format: 'json' })).toEqual({ status: 'unchanged' });
  });

  it('refuses a dangling symlink and leaves it as it was', (context) => {
    const file = path.join(dir, 'mcp.json');
    if (!link(path.join(dir, 'missing.json'), file)) return context.skip();
    const result = writeFileSafe(file, '{}\n', { format: 'json' });
    expect(result).toMatchObject({ status: 'refused', reason: 'not-a-file' });
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
    expect(existsSync(path.join(dir, 'missing.json'))).toBe(false);
  });

  it('refuses a symlink that leads outside linkRoots, and follows one inside', (context) => {
    const inside = path.join(dir, 'home');
    const outside = path.join(dir, 'etc');
    mkdirSync(inside);
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'real.json'), '{}\n');
    writeFileSync(path.join(inside, 'real.json'), '{}\n');
    const bad = path.join(inside, 'bad.json');
    const good = path.join(inside, 'good.json');
    if (!link(path.join(outside, 'real.json'), bad)) return context.skip();
    link(path.join(inside, 'real.json'), good);
    expect(writeFileSafe(bad, '{"x":1}\n', { format: 'json', linkRoots: [inside] })).toMatchObject({ status: 'refused', reason: 'not-a-file' });
    expect(readFileSync(path.join(outside, 'real.json'), 'utf8')).toBe('{}\n');
    expect(writeFileSafe(good, '{"x":1}\n', { format: 'json', linkRoots: [inside] }).status).toBe('written');
  });

  it('refuses a folder', () => {
    const file = path.join(dir, 'mcp.json');
    mkdirSync(file);
    expect(writeFileSafe(file, '{}\n', { format: 'json' })).toMatchObject({ status: 'refused', reason: 'not-a-file' });
    expect(statSync(file).isDirectory()).toBe(true);
  });

  it('removes the temp file and keeps the old file when the rename throws', () => {
    const file = path.join(dir, 'mcp.json');
    writeFileSync(file, '{"old":true}\n');
    const io: Partial<WriteSafeIo> = {
      renameSync: () => {
        throw Object.assign(new Error('boom'), { code: 'EIO' });
      },
    };
    expect(() => writeFileSafe(file, '{"new":true}\n', { format: 'json', io })).toThrow('boom');
    expect(readFileSync(file, 'utf8')).toBe('{"old":true}\n');
    expect(readdirSync(dir)).toEqual(['mcp.json']);
  });

  it('removes the temp file when fsync throws', () => {
    const file = path.join(dir, 'mcp.json');
    const io: Partial<WriteSafeIo> = {
      fsyncSync: () => {
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      },
    };
    expect(() => writeFileSafe(file, '{}\n', { format: 'json', io })).toThrow('disk full');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('refuses when the file changed since the caller read it', () => {
    const file = path.join(dir, 'mcp.json');
    writeFileSync(file, '{"agent":"wrote this"}\n');
    const result = writeFileSafe(file, '{"acc":1}\n', { format: 'json', expected: '{"agent":"read this"}\n' });
    expect(result).toMatchObject({ status: 'refused', reason: 'changed-underneath' });
    expect(readFileSync(file, 'utf8')).toBe('{"agent":"wrote this"}\n');
    expect(readdirSync(dir)).toEqual(['mcp.json']);
  });

  it('writes when the file still matches what the caller read', () => {
    const file = path.join(dir, 'mcp.json');
    writeFileSync(file, '{"a":1}\n');
    expect(writeFileSafe(file, '{"a":2}\n', { format: 'json', expected: '{"a":1}\n' }).status).toBe('written');
  });

  it('treats expected null as "there was no file"', () => {
    const file = path.join(dir, 'mcp.json');
    expect(writeFileSafe(file, '{}\n', { format: 'json', expected: null }).status).toBe('written');
    expect(writeFileSafe(file, '{"a":1}\n', { format: 'json', expected: null })).toMatchObject({ status: 'refused', reason: 'changed-underneath' });
  });

  it('refuses output that does not parse and writes nothing', () => {
    const file = path.join(dir, 'mcp.json');
    writeFileSync(file, '{"a":1}\n');
    const result = writeFileSafe(file, '{"a":', { format: 'json' });
    expect(result).toMatchObject({ status: 'refused', reason: 'invalid-output' });
    expect(readFileSync(file, 'utf8')).toBe('{"a":1}\n');
    expect(readdirSync(dir)).toEqual(['mcp.json']);
  });

  it('accepts comments for jsonc and checks yaml', () => {
    expect(writeFileSafe(path.join(dir, 'a.json'), '{\n  // note\n  "a": 1,\n}\n', { format: 'jsonc' }).status).toBe('written');
    expect(writeFileSafe(path.join(dir, 'a.yaml'), 'a: 1\n', { format: 'yaml' }).status).toBe('written');
    expect(writeFileSafe(path.join(dir, 'b.yaml'), 'a: [1\n', { format: 'yaml' })).toMatchObject({ status: 'refused', reason: 'invalid-output' });
    expect(existsSync(path.join(dir, 'b.yaml'))).toBe(false);
  });

  it('does not check text or toml', () => {
    expect(writeFileSafe(path.join(dir, 'a.toml'), '[[[ not checked', { format: 'toml' }).status).toBe('written');
    expect(writeFileSafe(path.join(dir, 'a.md'), '{"a":', { format: 'text' }).status).toBe('written');
  });

  it('passes the new and the old parsed value to validate, and refuses when it throws', () => {
    const file = path.join(dir, 'mcp.json');
    writeFileSync(file, '{"mcpServers":{"other":{}}}\n');
    const seen: unknown[] = [];
    const lost = (next: unknown, previous: unknown): void => {
      seen.push(next, previous);
      const keys = Object.keys((previous as { mcpServers: object }).mcpServers);
      for (const key of keys) if (!(key in (next as { mcpServers: object }).mcpServers)) throw new Error(`lost server ${key}`);
    };
    const result = writeFileSafe(file, '{"mcpServers":{}}\n', { format: 'json', validate: lost });
    expect(result).toMatchObject({ status: 'refused', reason: 'invalid-output', detail: 'lost server other' });
    expect(seen).toEqual([{ mcpServers: {} }, { mcpServers: { other: {} } }]);
    expect(readFileSync(file, 'utf8')).toBe('{"mcpServers":{"other":{}}}\n');
  });

  it('gives validate undefined as the old value for a new file', () => {
    const seen: unknown[] = [];
    writeFileSafe(path.join(dir, 'a.json'), '{}\n', { format: 'json', validate: (_next, previous) => seen.push(previous) });
    expect(seen).toEqual([undefined]);
  });

  describe('Windows rename retry', () => {
    const busy = Object.assign(new Error('busy'), { code: 'EBUSY' });

    it('retries EPERM and EBUSY with growing waits, then succeeds', () => {
      const file = path.join(dir, 'mcp.json');
      writeFileSync(file, '{}\n');
      const waits: number[] = [];
      let calls = 0;
      const io: Partial<WriteSafeIo> = {
        platform: 'win32',
        sleep: (ms) => waits.push(ms),
        renameSync: (from, to) => {
          calls += 1;
          if (calls <= 3) throw calls === 2 ? Object.assign(new Error('perm'), { code: 'EPERM' }) : busy;
          renameSync(from, to);
        },
      };
      expect(writeFileSafe(file, '{"a":1}\n', { format: 'json', io }).status).toBe('written');
      expect(waits).toEqual([20, 40, 80]);
      expect(readFileSync(file, 'utf8')).toBe('{"a":1}\n');
      expect(readdirSync(dir)).toEqual(['mcp.json']);
    });

    it('gives up after five waits, throws and removes the temp file', () => {
      const file = path.join(dir, 'mcp.json');
      writeFileSync(file, '{}\n');
      const waits: number[] = [];
      const io: Partial<WriteSafeIo> = {
        platform: 'win32',
        sleep: (ms) => waits.push(ms),
        renameSync: () => {
          throw busy;
        },
      };
      expect(() => writeFileSafe(file, '{"a":1}\n', { format: 'json', io })).toThrow('busy');
      expect(waits).toEqual([20, 40, 80, 160, 320]);
      expect(readFileSync(file, 'utf8')).toBe('{}\n');
      expect(readdirSync(dir)).toEqual(['mcp.json']);
    });

    it('does not retry on other platforms or for other errors', () => {
      const waits: number[] = [];
      const base: Partial<WriteSafeIo> = {
        sleep: (ms) => waits.push(ms),
        renameSync: () => {
          throw busy;
        },
      };
      expect(() => writeFileSafe(path.join(dir, 'a.json'), '{}\n', { format: 'json', io: { ...base, platform: 'linux' } })).toThrow('busy');
      const other: Partial<WriteSafeIo> = {
        ...base,
        platform: 'win32',
        renameSync: () => {
          throw Object.assign(new Error('io'), { code: 'EIO' });
        },
      };
      expect(() => writeFileSafe(path.join(dir, 'b.json'), '{}\n', { format: 'json', io: other })).toThrow('io');
      expect(waits).toEqual([]);
      expect(readdirSync(dir)).toEqual([]);
    });
  });
});

describe('writeFileSafeOrThrow', () => {
  it('returns whether the file changed and throws for a refusal', () => {
    const file = path.join(dir, 'mcp.json');
    expect(writeFileSafeOrThrow(file, '{}\n', { format: 'json' })).toBe(true);
    expect(writeFileSafeOrThrow(file, '{}\n', { format: 'json' })).toBe(false);
    expect(() => writeFileSafeOrThrow(file, '{', { format: 'json' })).toThrow(/Refusing to write/);
  });
});
