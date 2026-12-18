import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listConfigBackups, readConfigBackup, writeFileSafe } from '@acc/core';
import { bundleHook } from '../bundle.js';
import { safeWriteFile } from './writeSafe.js';

const posix = process.platform !== 'win32';

/** What a write left on disk, so two implementations can be compared. */
interface Snapshot {
  result: unknown;
  files: Record<string, { text: string; mode: number | null; link: boolean }>;
}

type Writer = (file: string, content: string, options: { format: 'json' | 'text'; expected?: string | null; createMode?: number; backup?: false }) => unknown;

interface Fixture {
  name: string;
  /** Files to create first, relative to the fixture folder. A `->` value makes a symlink to that relative path. */
  before: Record<string, string>;
  modes?: Record<string, number>;
  target: string;
  content: string;
  options: { format: 'json' | 'text'; expected?: string | null; createMode?: number };
  needsPosix?: boolean;
}

const FIXTURES: Fixture[] = [
  { name: 'new file', before: {}, target: 'new/mcp.json', content: '{}\n', options: { format: 'json' } },
  { name: 'new file with createMode', before: {}, target: 'guard.json', content: '{}\n', options: { format: 'json', createMode: 0o600 }, needsPosix: true },
  { name: 'same bytes', before: { 'mcp.json': '{"a":1}\n' }, target: 'mcp.json', content: '{"a":1}\n', options: { format: 'json' } },
  { name: 'replace', before: { 'mcp.json': '{"a":1}\n' }, target: 'mcp.json', content: '{"a":2}\n', options: { format: 'json' } },
  {
    name: 'keep mode 0600',
    before: { 'mcp.json': '{}\n' },
    modes: { 'mcp.json': 0o600 },
    target: 'mcp.json',
    content: '{"a":1}\n',
    options: { format: 'json' },
    needsPosix: true,
  },
  {
    name: 'through a symlink',
    before: { 'real/mcp.json': '{}\n', 'mcp.json': '-> real/mcp.json' },
    target: 'mcp.json',
    content: '{"a":1}\n',
    options: { format: 'json' },
  },
  { name: 'dangling symlink', before: { 'mcp.json': '-> missing.json' }, target: 'mcp.json', content: '{}\n', options: { format: 'json' } },
  {
    name: 'expected matches',
    before: { 'mcp.json': '{"a":1}\n' },
    target: 'mcp.json',
    content: '{"a":2}\n',
    options: { format: 'json', expected: '{"a":1}\n' },
  },
  {
    name: 'expected differs',
    before: { 'mcp.json': '{"a":9}\n' },
    target: 'mcp.json',
    content: '{"a":2}\n',
    options: { format: 'json', expected: '{"a":1}\n' },
  },
  { name: 'invalid json', before: { 'mcp.json': '{"a":1}\n' }, target: 'mcp.json', content: '{"a":', options: { format: 'json' } },
  { name: 'text is not parsed', before: { 'config.toml': 'a = 1\n' }, target: 'config.toml', content: '[[[\n', options: { format: 'text' } },
];

/** Windows without the privilege cannot make a symlink. */
const canLink = ((): boolean => {
  const probe = mkdtempSync(path.join(tmpdir(), 'acc-write-link-'));
  try {
    symlinkSync(probe, path.join(probe, 'link'));
    return true;
  } catch {
    return false;
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
})();

let root: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-write-parity-')));
  vi.stubEnv('ACC_HOME', path.join(root, '.acc'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function prepare(fixture: Fixture, name: string): string {
  const base = path.join(root, name);
  mkdirSync(base, { recursive: true });
  for (const [rel, value] of Object.entries(fixture.before)) {
    const file = path.join(base, ...rel.split('/'));
    mkdirSync(path.dirname(file), { recursive: true });
    if (value.startsWith('-> ')) symlinkSync(path.join(base, ...value.slice(3).split('/')), file);
    else writeFileSync(file, value);
  }
  for (const [rel, mode] of Object.entries(fixture.modes ?? {})) chmodSync(path.join(base, ...rel.split('/')), mode);
  return base;
}

function snapshot(base: string, result: unknown): Snapshot {
  const files: Snapshot['files'] = {};
  const walk = (folder: string): void => {
    for (const name of readdirSync(folder)) {
      const full = path.join(folder, name);
      const rel = path.relative(base, full).split(path.sep).join('/');
      const stat = lstatSync(full);
      if (stat.isDirectory()) walk(full);
      else
        files[rel] = {
          text: stat.isSymbolicLink() && !existsSync(full) ? '(dangling)' : readFileSync(full, 'utf8'),
          mode: posix && !(stat.isSymbolicLink() && !existsSync(full)) ? statSync(full).mode & 0o777 : null,
          link: stat.isSymbolicLink(),
        };
    }
  };
  walk(base);
  const scrub = (_key: string, value: unknown): unknown => (typeof value === 'string' ? value.split(base).join('<base>') : value);
  return { result: JSON.parse(JSON.stringify(result ?? null, scrub)) as unknown, files };
}

function run(writer: Writer, fixture: Fixture, name: string): Snapshot {
  const base = prepare(fixture, name);
  const result = writer(path.join(base, ...fixture.target.split('/')), fixture.content, { ...fixture.options, backup: false });
  return snapshot(base, result);
}

describe('hot writeSafe against writeFileSafe in @acc/core', () => {
  for (const fixture of FIXTURES) {
    const links = Object.values(fixture.before).some((value) => value.startsWith('-> '));
    it.skipIf((fixture.needsPosix === true && !posix) || (links && !canLink))(`same result and same files: ${fixture.name}`, () => {
      const core = run(writeFileSafe as Writer, fixture, 'core');
      const hot = run(safeWriteFile as Writer, fixture, 'hot');
      expect(hot).toEqual(core);
    });
  }

  it('leaves the mtime of an unchanged file alone, like the core helper', () => {
    const file = path.join(root, 'mcp.json');
    writeFileSync(file, '{}\n');
    const old = new Date('2020-01-01T00:00:00Z');
    utimesSync(file, old, old);
    expect(safeWriteFile(file, '{}\n', { format: 'json' })).toEqual({ status: 'unchanged' });
    expect(statSync(file).mtime.getTime()).toBe(old.getTime());
  });

  it('uses the same bytes, index metadata and deduplication in both writers', () => {
    const file = path.join(root, 'mcp.json');
    const home = path.join(root, '.acc');
    const options = { format: 'json' as const, backup: { accHome: home, by: 'test', reason: 'mcp' } };
    writeFileSync(file, '{}\r\n');
    const core = writeFileSafe(file, '{"new":true}\n', options);
    writeFileSync(file, '{}\r\n');
    expect(safeWriteFile(file, '{"new":true}\n', options)).toEqual(core);
    const rows = listConfigBackups(home, file);
    expect(rows).toHaveLength(1);
    expect(readConfigBackup(home, rows[0]!).toString()).toBe('{}\r\n');
  });

  it('removes its temp file when the rename throws', () => {
    const file = path.join(root, 'mcp.json');
    writeFileSync(file, '{"old":true}\n');
    const io = {
      renameSync: () => {
        throw Object.assign(new Error('boom'), { code: 'EIO' });
      },
    };
    expect(() => safeWriteFile(file, '{"new":true}\n', { format: 'json', io })).toThrow('boom');
    expect(readdirSync(root).sort()).toEqual(['.acc', 'mcp.json']);
    expect(readFileSync(file, 'utf8')).toBe('{"old":true}\n');
  });

  it('retries a busy rename on Windows with the same waits as the core helper', () => {
    const waits: number[] = [];
    let calls = 0;
    const file = path.join(root, 'mcp.json');
    const io = {
      platform: 'win32' as const,
      sleep: (ms: number) => waits.push(ms),
      renameSync: () => {
        calls += 1;
        throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      },
    };
    expect(() => safeWriteFile(file, '{}\n', { format: 'json', io })).toThrow('busy');
    expect(waits).toEqual([20, 40, 80, 160, 320]);
    expect(calls).toBe(6);
    expect(readdirSync(root)).toEqual([]);
  });
});

describe('hot writeSafe in the hook bundle', () => {
  it('is part of the bundle, before mcpRepair, with no import of another module', () => {
    const bundle = bundleHook();
    expect(bundle).toContain('function safeWriteFile(');
    expect(bundle.indexOf('function safeWriteFile(')).toBeLessThan(bundle.indexOf('function repairUserMcp('));
    expect(bundle).not.toMatch(/from '\.\.?\//);
  });
});
