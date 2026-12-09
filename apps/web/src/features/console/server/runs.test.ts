import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AcpRecorder, closeDatabase, openDatabase } from '@acc/db';
import { sharedRunManager } from '@acc/acp';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { readRunList, readRunOutput, readRunsAsync } from './runs';
import { restartRun, runFailureBlock, startRun, stopRun } from './runs-actions';

const saved = { home: process.env.ACC_HOME };
let home = '';
let repo = '';
const NOW = Date.parse('2026-12-08T02:00:00.000Z');

const until = async (check: () => boolean, ms = 20000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 25));
  }
};

const session = (id = 'native-1', folder = repo): string => {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    return AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId: id, cwd: folder, now: NOW }).id;
  } finally {
    closeDatabase(db);
  }
};

beforeEach(() => {
  hostHeader.value = '127.0.0.1:3456';
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-webruns-home-')));
  process.env.ACC_HOME = home;
  repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-webruns-repo-')));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  writeFileSync(
    path.join(repo, 'package.json'),
    JSON.stringify({
      name: 'x',
      scripts: { test: "node -e \"console.log('running tests'); console.log('FAIL a.test'); process.exit(1)\"", lint: 'node -e "console.log(1)"' },
    })
  );
  mkdirSync(path.join(repo, '.acc'));
  writeFileSync(path.join(repo, '.acc/run.json'), JSON.stringify({ commands: [{ id: 'sleepy', cmd: 'sleep 30' }] }));
});

afterEach(() => {
  sharedRunManager({ accHome: home, dbFile: path.join(home, 'acc.db') }).killAllSync();
  if (saved.home === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.home;
});

describe('readRuns', () => {
  it('lists the detected commands of the session folder and no runs yet', async () => {
    const id = session();
    const data = await readRunsAsync(id);
    expect(data.ok).toBe(true);
    if (!data.ok) return;
    expect(data.commands.map((c) => c.id)).toEqual(expect.arrayContaining(['test', 'lint', 'sleepy']));
    expect(data.runs).toEqual([]);
  });

  it('says so for a session that does not exist', async () => {
    expect(await readRunsAsync('missing')).toMatchObject({ ok: false });
  });
});

describe('run actions', () => {
  it('starts a failing test, and "Send to agent" gets the command, exit code and output', async () => {
    const id = session();
    const started = await startRun({ sessionId: id, commandId: 'test' });
    expect(started.ok).toBe(true);
    const runId = started.runId!;
    await until(() => readRunList(id)[0]?.status === 'failed');
    const block = await runFailureBlock({ sessionId: id, runId });
    expect(block.ok).toBe(true);
    expect(block.text).toContain('exit code 1');
    expect(block.text).toContain('FAIL a.test');
    expect(block.text).toContain('npm test');
    const out = readRunOutput(id, runId, 0);
    expect(out.ok && out.page.lines).toContain('FAIL a.test');
  });

  it('gives no failure block for a run that passed', async () => {
    const id = session();
    const started = await startRun({ sessionId: id, commandId: 'lint' });
    await until(() => readRunList(id)[0]?.status === 'passed');
    expect((await runFailureBlock({ sessionId: id, runId: started.runId! })).ok).toBe(false);
  });

  it('stops a running command and restarts it', async () => {
    const id = session();
    const started = await startRun({ sessionId: id, commandId: 'sleepy' });
    const again = await restartRun({ sessionId: id, runId: started.runId! });
    expect(again.ok).toBe(true);
    expect(again.runId).not.toBe(started.runId);
    await until(() => readRunList(id).find((r) => r.id === started.runId)?.status === 'stopped');
    expect((await stopRun({ sessionId: id, runId: again.runId! })).ok).toBe(true);
    await until(() => readRunList(id).every((r) => r.status !== 'running'));
  });

  it('refuses an unknown command, an unknown session and another session run', async () => {
    const id = session();
    expect(await startRun({ sessionId: id, commandId: 'nope' })).toMatchObject({ ok: false });
    expect(await startRun({ sessionId: 'missing', commandId: 'test' })).toMatchObject({ ok: false });
    const other = session('native-2');
    const started = await startRun({ sessionId: other, commandId: 'sleepy' });
    expect(await stopRun({ sessionId: id, runId: started.runId! })).toMatchObject({ ok: false });
    expect(readRunOutput(id, started.runId!, 0)).toMatchObject({ ok: false });
  });

  it('turns away a request that is not local', async () => {
    const id = session();
    hostHeader.value = 'evil.example:3456';
    expect(await startRun({ sessionId: id, commandId: 'test' })).toMatchObject({ ok: false, message: expect.stringContaining('127.0.0.1') });
    expect(readRunList(id)).toEqual([]);
  });

  it('rejects malformed ids', async () => {
    expect(await startRun({ sessionId: '../x', commandId: 'test' })).toMatchObject({ ok: false });
    expect(await stopRun({ sessionId: 'a', runId: '../../etc' })).toMatchObject({ ok: false });
  });
});
