import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contentHash, listConfigBackups, readConfigBackup, writeFileSafe } from '@acc/core';
import { run } from '../index.js';
import { configCommand } from './config-restore.js';
import { syncUser } from './userInstall.js';

let root: string;
let home: string;
let accHome: string;
let file: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-config-restore-')));
  home = path.join(root, 'user home');
  accHome = path.join(root, '.acc');
  file = path.join(home, '.cursor', 'mcp.json');
  mkdirSync(path.dirname(file), { recursive: true });
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('ACC_HOME', accHome);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('acc config', () => {
  it('lists and diffs backups through the CLI without changing either file', async () => {
    const before = '{"secret":"old"}\r\n';
    writeFileSync(file, before);
    writeFileSafe(file, '{"secret":"new"}\n', { format: 'json' });
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run(['config', 'backups', '~/.cursor/mcp.json', '--json']);
    const rows = JSON.parse(String(stdout.mock.calls[0]?.[0])) as unknown;
    expect(rows).toEqual([expect.objectContaining({ path: file, bytes: Buffer.byteLength(before) })]);
    expect(stdout.mock.calls[0]?.[0]).not.toContain('secret');
    const diff = await configCommand(['diff', file]);
    expect(diff).toMatch(/-\{"secret":"old"\}/);
    expect(diff).toMatch(/\+\{"secret":"new"\}/);
    expect(readFileSync(file, 'utf8')).toBe('{"secret":"new"}\n');
    expect(listConfigBackups(accHome, file)).toHaveLength(1);
  });

  it('restores the selected bytes and backs up the current state, even with an older id', async () => {
    const before = Buffer.from([0xff, 0x0d, 0x0a]);
    writeFileSync(file, before);
    writeFileSafe(file, '{"version":2}', { format: 'text' });
    const [older] = listConfigBackups(accHome, file);
    writeFileSafe(file, '{"version":3}', { format: 'text' });
    const confirm = vi.fn(async () => true);
    const message = await configCommand(['restore', file, '--id', older!.id], confirm);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(older!.id));
    expect(message).toContain('Restored');
    expect(message).toContain('acc sync --user --dry-run');
    expect(readFileSync(file)).toEqual(before);
    const [current] = listConfigBackups(accHome, file);
    expect(current).toMatchObject({ by: 'acc config restore', reason: 'restore' });
    expect(readConfigBackup(accHome, current!).toString()).toBe('{"version":3}');
    await configCommand(['restore', file, '--yes']);
    expect(readFileSync(file, 'utf8')).toBe('{"version":3}');
  });

  it('reports when the next sync would rewrite the restored config and saves each distinct user sync', async () => {
    writeFileSync(file, '{"mcpServers":{"mine":{"command":"one"}}}');
    syncUser({ targets: ['cursor'], workspacePaths: [], by: 'acc init' });
    const [first] = listConfigBackups(accHome, file);
    writeFileSync(file, '{"mcpServers":{"mine":{"command":"two"}}}');
    syncUser({ targets: ['cursor'], workspacePaths: [] });
    expect(listConfigBackups(accHome, file).map((row) => row.by)).toEqual(['acc sync --user', 'acc init']);
    const dry = await configCommand(['restore', file, '--id', first!.id, '--yes']);
    expect(dry).toContain('would change this file again');
    expect(readFileSync(file, 'utf8')).toBe('{"mcpServers":{"mine":{"command":"one"}}}');
  });

  it('restores a missing file from generation zero and lists it by the original path', async () => {
    const dir = path.join(accHome, 'backups');
    mkdirSync(dir, { recursive: true });
    const legacy = `${contentHash(file).slice(0, 10)}-mcp.json.bak`;
    writeFileSync(path.join(dir, legacy), '{}\r\n');
    expect(await configCommand(['backups'])).toContain('generation 0');
    expect(JSON.parse(await configCommand(['backups', file, '--json']))).toEqual([expect.objectContaining({ id: legacy, path: file, generation: 0 })]);
    const confirm = vi.fn(async () => false);
    expect(await configCommand(['restore', file], confirm)).toBe('Restore cancelled.\n');
    expect(existsSync(file)).toBe(false);
    await configCommand(['restore', file, '--yes'], confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(readFileSync(file, 'utf8')).toBe('{}\r\n');
    expect(listConfigBackups(accHome, file)).toHaveLength(1);
  });

  it('refuses a concurrent edit during confirmation and a backup from a different path', async () => {
    writeFileSync(file, '{}');
    writeFileSafe(file, '{"edited":true}', { format: 'json' });
    const [backup] = listConfigBackups(accHome, file);
    await expect(configCommand(['restore', path.join(home, 'unrelated.json'), '--id', backup!.id, '--yes'])).rejects.toThrow(/No backup/);
    await expect(
      configCommand(['restore', file], async () => {
        writeFileSync(file, '{"concurrent":true}');
        return true;
      })
    ).rejects.toThrow(/changed since it was read/);
    expect(readFileSync(file, 'utf8')).toBe('{"concurrent":true}');
    expect(listConfigBackups(accHome, file)).toHaveLength(1);
  });

  it('uses the canonical path through a symlink and leaves the link intact', async (context) => {
    const target = path.join(home, 'dotfile.json');
    writeFileSync(target, '{"portable":true}');
    try {
      symlinkSync(target, file);
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') return context.skip();
      throw error;
    }
    writeFileSafe(file, '{}', { format: 'json' });
    expect(listConfigBackups(accHome, file)[0]?.path).toBe(target);
    await configCommand(['restore', file, '--yes']);
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('{"portable":true}');
  });
});
