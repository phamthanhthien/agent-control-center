import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from './index.js';

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'acc-open-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('openDatabase options', () => {
  it('does not create a missing database or folder when migrate is false', () => {
    const file = path.join(tempDir(), 'missing', 'acc.db');
    expect(() => openDatabase(file, { migrate: false, readOnly: true })).toThrow();
    expect(existsSync(path.dirname(file))).toBe(false);
  });

  it('does not migrate or modify an existing file when migrate is false', () => {
    const file = path.join(tempDir(), 'acc.db');
    closeDatabase(openDatabase(file));
    const before = readFileSync(file);
    const mtime = statSync(file).mtimeMs;

    const client = openDatabase(file, { migrate: false, readOnly: true });
    const tables = client.$sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number };
    expect(tables.n).toBeGreaterThan(0);
    closeDatabase(client);

    expect(readFileSync(file).equals(before)).toBe(true);
    expect(statSync(file).mtimeMs).toBe(mtime);
  });

  it('leaves a database with an old schema untouched when migrate is false', () => {
    const file = path.join(tempDir(), 'acc.db');
    const setup = openDatabase(file);
    setup.$sqlite.exec('DROP TABLE memory_settings');
    closeDatabase(setup);

    const client = openDatabase(file, { migrate: false });
    const row = client.$sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'memory_settings'").get() as { n: number };
    expect(row.n).toBe(0);
    closeDatabase(client);
  });

  it('rejects writes on a read-only connection', () => {
    const file = path.join(tempDir(), 'acc.db');
    closeDatabase(openDatabase(file));
    const client = openDatabase(file, { migrate: false, readOnly: true });
    expect(() => client.$sqlite.exec('CREATE TABLE x (a integer)')).toThrow();
    closeDatabase(client);
  });

  it('rejects invalid option combinations', () => {
    expect(() => openDatabase(':memory:', { readOnly: true })).toThrow();
    expect(() => openDatabase(path.join(tempDir(), 'a.db'), { readOnly: true })).toThrow();
  });

  it('still migrates by default', () => {
    const file = path.join(tempDir(), 'sub', 'acc.db');
    const db = openDatabase(file);
    const row = db.$sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'memory_settings'").get() as { n: number };
    expect(row.n).toBe(1);
    closeDatabase(db);
  });
});
