import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contentHash } from '../config/hash.js';
import { listConfigBackups, pruneConfigBackups, readConfigBackup } from './config-backups.js';
import { writeFileSafe } from './write-safe.js';

const day = 86_400_000;
const now = Date.parse('2026-12-18T05:00:00Z');
let root: string;
let home: string;
let file: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-config-backups-')));
  home = path.join(root, '.acc');
  file = path.join(root, 'mcp.json');
  vi.stubEnv('ACC_HOME', home);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('config backup storage', () => {
  it('keeps exact prior bytes, indexed with their hash, size, path and private permissions', () => {
    const bytes = Buffer.from('{"secret":"abc"}\r\n');
    writeFileSync(file, bytes);
    const result = writeFileSafe(file, '{}\n', { format: 'json', backup: { by: 'acc init', reason: 'user-mcp' } });
    const [row] = listConfigBackups(home, file);
    expect(row).toMatchObject({
      id: expect.stringMatching(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
      at: expect.any(String),
      path: file,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      by: 'acc init',
      reason: 'user-mcp',
    });
    if (!row) throw new Error('Missing backup');
    expect(result).toEqual({ status: 'written', backupId: row.id });
    const folder = path.join(home, 'backups');
    const index = path.join(folder, 'index.jsonl');
    const date = path.join(folder, row.at.slice(0, 10));
    const copy = path.join(date, `${row.id}-mcp.json`);
    expect(JSON.parse(readFileSync(index, 'utf8'))).toEqual(row);
    expect(readFileSync(copy)).toEqual(bytes);
    expect(readConfigBackup(home, row)).toEqual(bytes);
    if (process.platform !== 'win32') {
      for (const dir of [folder, date]) expect(statSync(dir).mode & 0o777).toBe(0o700);
      for (const saved of [index, copy]) expect(statSync(saved).mode & 0o777).toBe(0o600);
    }
    writeFileSync(copy, Buffer.alloc(bytes.length));
    expect(() => readConfigBackup(home, row)).toThrow(/integrity/);
  });

  it('skips creation, no-ops, validation refusals, races and files inside ACC_HOME', () => {
    const write = (text: string) => writeFileSafe(file, text, { format: 'json' });
    expect(write('{}')).toEqual({ status: 'written', backupId: null });
    expect(write('{}')).toEqual({ status: 'unchanged' });
    expect(write('{').status).toBe('refused');
    expect(writeFileSafe(file, '{"edited":true}', { format: 'json', expected: null }).status).toBe('refused');
    const state = path.join(home, 'state.json');
    writeFileSafe(state, '{}', { format: 'json' });
    expect(writeFileSafe(state, '{"x":1}', { format: 'json' })).toEqual({ status: 'written', backupId: null });
    expect(existsSync(path.join(home, 'backups'))).toBe(false);
  });

  it('reuses only the previous backup for the same path and orders same-time writes by append order', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const other = path.join(root, 'other.json');
    const backup = (target: string, before: string) => {
      writeFileSync(target, before);
      return writeFileSafe(target, '{}', { format: 'json' });
    };
    const first = backup(file, '{"first":true}');
    expect(backup(file, '{"first":true}')).toEqual(first);
    expect(backup(other, '{"first":true}')).not.toEqual(first);
    const second = backup(file, '{"second":true}');
    const third = backup(file, '{"first":true}');
    expect(third).not.toEqual(first);
    expect(listConfigBackups(home, file).map((row) => ({ status: 'written', backupId: row.id }))).toEqual([third, second, first]);
  });

  it('finds oversized metadata on rescan without appending the line', () => {
    writeFileSync(file, 'before');
    const result = writeFileSafe(file, 'after', { format: 'text', backup: { by: 'test', reason: 'x'.repeat(4096) } });
    expect(result).toMatchObject({ status: 'written', backupId: expect.any(String) });
    expect(existsSync(path.join(home, 'backups', 'index.jsonl'))).toBe(false);
    expect(listConfigBackups(home, file)).toEqual([]);
    const rescued = listConfigBackups(home, file, true);
    expect(rescued).toHaveLength(1);
    expect(readConfigBackup(home, rescued[0]!)).toEqual(Buffer.from('before'));
  });

  it('keeps the newest ten per path, all recent copies and legacy copies', () => {
    const clock = vi.spyOn(Date, 'now');
    const other = path.join(root, 'other.json');
    mkdirSync(path.join(home, 'backups'), { recursive: true });
    const legacy = `${contentHash(file).slice(0, 10)}-mcp.json.bak`;
    writeFileSync(path.join(home, 'backups', legacy), 'original');
    for (const [target, age, copies] of [
      [file, 60, 12],
      [other, 60, 12],
      [other, 20, 11],
    ] as const) {
      for (let i = 0; i < copies; i += 1) {
        clock.mockReturnValue(now - (age - i) * day);
        writeFileSync(target, `value ${age}/${i}`);
        writeFileSafe(target, 'new', { format: 'text' });
      }
    }
    const index = path.join(home, 'backups', 'index.jsonl');
    const before = readFileSync(index, 'utf8');
    writeFileSync(index, `broken row\n${before}`);
    expect(pruneConfigBackups(home, now)).toBe(14);
    expect(listConfigBackups(home, file)).toHaveLength(11);
    expect(listConfigBackups(home, file).at(-1)).toMatchObject({ id: legacy, generation: 0, path: file });
    expect(listConfigBackups(home, other)).toHaveLength(11);
    expect(listConfigBackups(home, other).every((row) => now - Date.parse(row.at) < 30 * day)).toBe(true);
    expect(readFileSync(index, 'utf8')).toBe(`broken row\n${before}`);
    expect(pruneConfigBackups(home, now)).toBe(0);
  });

  it('leaves the config intact if the backup cannot be indexed', () => {
    writeFileSync(file, 'before');
    mkdirSync(path.join(home, 'backups', 'index.jsonl'), { recursive: true });
    expect(() => writeFileSafe(file, 'after', { format: 'text' })).toThrow();
    expect(readFileSync(file, 'utf8')).toBe('before');
  });
});
