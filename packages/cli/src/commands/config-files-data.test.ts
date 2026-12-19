import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listConfigBackups, writeFileSafe } from '@acc/core';
import { closeDatabase, openDatabase } from '@acc/db';
import { createConfigFileServices, readConfigDiffCore, readConfigFilesCore, readConfigHistoryCore, restoreConfigCore } from './config-files-data.js';
import { configWritePath, recordConfigWrite } from './config-writes.js';

let root: string;
let home: string;
let accHome: string;
let file: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-config-files-')));
  home = path.join(root, 'user home');
  accHome = path.join(root, '.acc');
  file = path.join(home, '.cursor', 'mcp.json');
  mkdirSync(path.dirname(file), { recursive: true });
  mkdirSync(accHome, { recursive: true });
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('ACC_HOME', accHome);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

/** The file holds `first`, then ACC changes it to `second`: one copy of `first` exists. */
function changeOnce(first: string, second: string): string {
  writeFileSync(file, first);
  const result = writeFileSafe(file, second, { format: 'text' });
  if (result.status !== 'written' || !result.backupId) throw new Error('expected a backup');
  return result.backupId;
}

function logWrite(id: string | null, status: 'written' | 'unchanged' | 'refused' = 'written'): void {
  const db = openDatabase(path.join(accHome, 'acc.db'));
  try {
    recordConfigWrite(
      db,
      configWritePath(file),
      'acc init',
      status === 'refused' ? { status, reason: 'lost-keys', detail: 'x' } : status === 'written' ? { status, backupId: id } : { status },
      {}
    );
  } finally {
    closeDatabase(db);
  }
}

describe('Settings > Config files data', () => {
  it('lists nothing before ACC has changed a file', () => {
    expect(readConfigFilesCore(accHome)).toEqual({ files: [], backupsDir: expect.stringContaining('backups') });
    expect(readConfigHistoryCore(file, accHome)).toBeNull();
    expect(readConfigDiffCore(file, null, accHome)).toBeNull();
  });

  it('lists each file with its copies, newest first, and the last write of the log', () => {
    const second = path.join(home, '.kiro', 'settings', 'mcp.json');
    mkdirSync(path.dirname(second), { recursive: true });
    writeFileSync(second, '{"a":1}');
    writeFileSafe(second, '{"a":2}', { format: 'text' });
    const id = changeOnce('{"mcpServers":{}}', '{"mcpServers":{"x":{"command":"y"}}}');
    writeFileSafe(file, '{"mcpServers":{"x":{"command":"z"}}}', { format: 'text' });
    logWrite(id);
    logWrite(null, 'refused');

    const data = readConfigFilesCore(accHome);
    expect(data.files.map((row) => row.path).sort()).toEqual([second, file].sort());
    const row = data.files.find((item) => item.path === file);
    expect(row).toMatchObject({ backups: 2, exists: true, display: expect.stringContaining('mcp.json') });
    expect(row?.lastWrite).toMatchObject({ by: 'acc init', status: 'refused', reason: 'lost-keys', backupId: null });
    // The most recently changed file is first.
    expect(data.files[0]?.path).toBe(file);
    expect(JSON.stringify(data)).not.toContain('"command"');
  });

  it('reports a file that is gone, and omits the bytes of every copy', () => {
    changeOnce('{"token":"abc"}', '{"token":"def"}');
    rmSync(file);
    const data = readConfigFilesCore(accHome);
    expect(data.files).toEqual([expect.objectContaining({ path: file, exists: false, backups: 1, lastWrite: null })]);
    expect(JSON.stringify(data)).not.toContain('abc');
  });

  it('gives the copies and the write log of one file', () => {
    const id = changeOnce('{"v":1}', '{"v":2}');
    logWrite(id);
    const history = readConfigHistoryCore(file, accHome);
    expect(history?.path).toBe(file);
    expect(history?.backups).toEqual([expect.objectContaining({ id, by: expect.any(String), bytes: 7, legacy: false })]);
    expect(history?.writes).toEqual([expect.objectContaining({ status: 'written', by: 'acc init', backupId: id })]);
    expect(JSON.stringify(history)).not.toContain('"v"');
  });

  it('works with no database and with a database that has no log rows', () => {
    changeOnce('{"v":1}', '{"v":2}');
    expect(readConfigHistoryCore(file, accHome)?.writes).toEqual([]);
    const db = openDatabase(path.join(accHome, 'acc.db'));
    closeDatabase(db);
    expect(readConfigHistoryCore(file, accHome)?.writes).toEqual([]);
    expect(readConfigFilesCore(accHome).files[0]?.lastWrite).toBeNull();
  });

  it('diffs a copy against the file now and masks secret values', () => {
    const id = changeOnce(
      '{"env":{"GITHUB_TOKEN":"ghp_abcdefghijklmnopqrstuvwxyz0123456789"},"name":"old"}\n',
      '{"env":{"GITHUB_TOKEN":"ghp_ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ"},"name":"new"}\n'
    );
    const data = readConfigDiffCore(file, id, accHome);
    expect(data).toMatchObject({ path: file, id, same: false });
    expect(data?.diff).toContain('"name":"old"');
    expect(data?.diff).toContain('"name":"new"');
    expect(data?.diff).not.toContain('ghp_');
    expect(data?.diff).toContain('REDACTED');
    expect(readFileSync(file, 'utf8')).toContain('ghp_ZZZ');
  });

  it('says a copy is the same as the file, and answers null for an unknown id or path', () => {
    const id = changeOnce('{"v":1}', '{"v":2}');
    writeFileSync(file, '{"v":1}');
    expect(readConfigDiffCore(file, id, accHome)).toEqual({ path: file, id, same: true, diff: '' });
    expect(readConfigDiffCore(file, '01M8RDAAMHZT0000000000000A', accHome)).toBeNull();
    expect(readConfigDiffCore(path.join(home, 'other.json'), null, accHome)).toBeNull();
  });

  it('restores a copy, backs up the file it replaces, and logs the restore', () => {
    const id = changeOnce('{"v":1}', '{"v":2}');
    closeDatabase(openDatabase(path.join(accHome, 'acc.db')));
    const result = restoreConfigCore(file, id, accHome);
    expect(result).toMatchObject({ ok: true, message: expect.stringContaining('Restored') });
    expect(readFileSync(file, 'utf8')).toBe('{"v":1}');
    const [newest] = listConfigBackups(accHome, file);
    expect(newest).toMatchObject({ by: 'acc config restore', reason: 'restore' });
    const history = readConfigHistoryCore(file, accHome);
    expect(history?.backups).toHaveLength(2);
    expect(history?.writes[0]).toMatchObject({ by: 'acc config restore', status: 'written' });
    // Restoring the newest copy undoes the restore.
    expect(restoreConfigCore(file, null, accHome)).toMatchObject({ ok: true });
    expect(readFileSync(file, 'utf8')).toBe('{"v":2}');
  });

  it('refuses a path without copies and an id that does not exist, and leaves the files alone', () => {
    const id = changeOnce('{"v":1}', '{"v":2}');
    const other = path.join(home, 'other.json');
    writeFileSync(other, 'keep');
    expect(restoreConfigCore(other, id, accHome)).toEqual({ ok: false, error: `No config backups for ${other}` });
    expect(restoreConfigCore(file, '01M8RDAAMHZT0000000000000A', accHome)).toMatchObject({ ok: false, error: expect.stringContaining('No backup') });
    expect(readFileSync(other, 'utf8')).toBe('keep');
    expect(readFileSync(file, 'utf8')).toBe('{"v":2}');
  });

  it('gives the server the same answers through its services', async () => {
    const id = changeOnce('{"v":1}', '{"v":2}');
    const services = createConfigFileServices(accHome);
    expect((await services.files()).files).toHaveLength(1);
    expect((await services.history(file))?.backups[0]?.id).toBe(id);
    expect((await services.diff(file, id))?.same).toBe(false);
    expect(await services.restore(file, id)).toMatchObject({ ok: true });
    expect(readFileSync(file, 'utf8')).toBe('{"v":1}');
  });
});
