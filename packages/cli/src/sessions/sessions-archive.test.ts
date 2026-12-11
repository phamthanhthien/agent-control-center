import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AcpRecorder, closeDatabase, openDatabase } from '@acc/db';
import { acpAutoArchiveDays, initAcc, setAcpAutoArchiveDays } from '../commands/engine.js';
import { sessionsArchiveCommand } from './sessions-archive.js';

let home = '';
const saved = process.env.ACC_HOME;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-cli-archive-'));
  process.env.ACC_HOME = home;
});
afterEach(() => {
  if (saved === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved;
});

function makeSession(end: boolean): string {
  const db = openDatabase(path.join(home, 'acc.db'));
  const rec = AcpRecorder.start(db, home, {
    workspaceId: 'app',
    machineId: 'm1',
    target: 'kiro',
    nativeId: `n-${Math.random()}`,
    cwd: '/work/app',
    now: Date.now(),
  });
  rec.prompt('hi');
  rec.stop('end_turn');
  if (end) rec.end('user');
  const id = rec.id;
  closeDatabase(db);
  return id;
}

describe('acc sessions archive | unarchive | delete', () => {
  it('archives and restores by id or unique prefix', async () => {
    const id = makeSession(true);
    expect(await sessionsArchiveCommand('archive', [id.slice(0, 10)])).toBe('archived 1 of 1 sessions');
    expect(await sessionsArchiveCommand('unarchive', [id])).toBe('restored 1 of 1 sessions');
  });

  it('asks for --yes before it deletes, and keeps a running session', async () => {
    const ended = makeSession(true);
    const running = makeSession(false);
    await expect(sessionsArchiveCommand('delete', [ended])).rejects.toThrow(/--yes/);
    const out = await sessionsArchiveCommand('delete', [ended, running, '--yes']);
    expect(out).toContain('deleted 1 sessions');
    expect(out).toContain(`kept ${running}: it is still running`);
  });

  it('rejects an id nobody has', async () => {
    makeSession(true);
    await expect(sessionsArchiveCommand('archive', ['zzzz'])).rejects.toThrow(/No Agents-page session/);
  });
});

describe('auto-archive setting', () => {
  it('is off by default and keeps a number from 1 to 365', () => {
    initAcc(process.cwd());
    expect(acpAutoArchiveDays()).toBe(0);
    setAcpAutoArchiveDays(14);
    expect(acpAutoArchiveDays()).toBe(14);
    setAcpAutoArchiveDays(0);
    expect(acpAutoArchiveDays()).toBe(0);
    expect(() => setAcpAutoArchiveDays(400)).toThrow(/0 \(off\)/);
  });
});
