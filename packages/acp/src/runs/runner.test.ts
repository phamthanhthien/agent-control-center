import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getSmartRun, openDatabase } from '@acc/db';
import { RunManager } from './runner.js';
import type { RunCommand } from './detect.js';
import { nodeCmd, samePath } from './test-commands.js';

const posix = process.platform === 'win32' ? describe.skip : describe;

const ok = nodeCmd('process.exit(0)');
const idle = nodeCmd('setInterval(() => {}, 1000)');
const fail = (code: number, text: string) => nodeCmd(`console.log(${JSON.stringify(text)}); process.exit(${code})`);
const printCwd = nodeCmd('console.log(process.cwd())');
const printTwo = nodeCmd("console.log('one'); console.log('two')");
const printCwdAndHello = nodeCmd("console.log(process.cwd()); console.log('hello')");
const printPortAndIdle = nodeCmd("console.log('ready on http://localhost:' + process.env.PORT + '/app'); setInterval(() => {}, 1000)");

let home = '';
let cwd = '';
let manager: RunManager;

const command = (patch: Partial<RunCommand> & { cmd: string }): RunCommand => ({
  id: 'test',
  label: 'Test',
  cwd: '.',
  port: false,
  source: 'run.json',
  ...patch,
});

const row = (id: string) => {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    return getSmartRun(db, id);
  } finally {
    closeDatabase(db);
  }
};

const until = async (check: () => boolean, ms = 8000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 25));
  }
};

const settled = async (id: string) => {
  await until(() => row(id)?.status !== 'running');
  return row(id)!;
};

beforeEach(() => {
  home = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-run-home-')));
  cwd = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-run-cwd-')));
  manager = new RunManager({ accHome: home, dbFile: path.join(home, 'acc.db'), graceMs: 200 });
});

afterEach(() => manager.killAllSync());

describe('RunManager', () => {
  it('runs a command in the session folder, records it and keeps a log file', async () => {
    const run = await manager.start({ sessionId: 's1', cwd, command: command({ cmd: printCwdAndHello, id: 'lint' }), requestedBy: 'user' });
    const done = await settled(run.id);
    expect(done).toMatchObject({ status: 'passed', exitCode: 0, commandId: 'lint', requestedBy: 'user', ownerPid: process.pid });
    expect(done.logPath).toBe(path.join(home, 'runs', 's1', `${run.id}.log`));
    const log = readFileSync(done.logPath, 'utf8');
    expect(log).toContain('hello');
    expect(
      samePath(
        log.split(/\r?\n/).find((line) => line.length > 0)!,
        cwd
      )
    ).toBe(true);
  });

  it('marks a non-zero exit as failed and builds the block for the agent', async () => {
    const run = await manager.start({
      sessionId: 's1',
      cwd,
      command: command({ cmd: fail(4, 'FAIL src/a.test.ts') }),
      requestedBy: 'user',
    });
    const done = await settled(run.id);
    expect(done).toMatchObject({ status: 'failed', exitCode: 4 });
    const block = manager.failure(run.id)!;
    expect(block).toContain('exit code 4');
    expect(block).toContain('FAIL src/a.test.ts');
    expect(manager.failure('nope')).toBeNull();
  });

  it('gives a passed run no failure block', async () => {
    const run = await manager.start({ sessionId: 's1', cwd, command: command({ cmd: ok }), requestedBy: 'user' });
    await settled(run.id);
    expect(manager.failure(run.id)).toBeNull();
  });

  it('reads output from a cursor', async () => {
    const run = await manager.start({ sessionId: 's1', cwd, command: command({ cmd: printTwo }), requestedBy: 'user' });
    await settled(run.id);
    const first = manager.output(run.id, 0)!;
    expect(first.lines).toEqual(['one', 'two']);
    expect(first.reset).toBe(true);
    const again = manager.output(run.id, first.next)!;
    expect(again.lines).toEqual([]);
    expect(again.reset).toBe(false);
    expect(manager.tail(run.id, 1)).toEqual(['two']);
  });

  it('gives a dev server a free port from 3460, sets PORT, and finds the URL it prints', async () => {
    const run = await manager.start({
      sessionId: 's1',
      cwd,
      command: command({ id: 'dev', cmd: printPortAndIdle, port: true }),
      requestedBy: 'user',
    });
    expect(run.port).toBeGreaterThanOrEqual(3460);
    expect([3456, 3457, 3458, 3459]).not.toContain(run.port);
    await until(() => row(run.id)?.url !== null);
    expect(row(run.id)!.url).toBe(`http://localhost:${run.port}/app`);
    expect(manager.stop(run.id)).toBe(true);
    expect((await settled(run.id)).status).toBe('stopped');
  });

  it('two dev servers started together get different ports', async () => {
    const [a, b] = await Promise.all([
      manager.start({ sessionId: 's1', cwd, command: command({ id: 'dev', cmd: idle, port: true }), requestedBy: 'user' }),
      manager.start({ sessionId: 's1', cwd, command: command({ id: 'dev2', cmd: idle, port: true }), requestedBy: 'user' }),
    ]);
    expect(a.port).not.toBe(b.port);
  });

  it('kills a command that runs past its timeout', async () => {
    const run = await manager.start({ sessionId: 's1', cwd, command: command({ cmd: idle, timeoutMs: 250 }), requestedBy: 'user' });
    const done = await settled(run.id);
    expect(done.status).toBe('timeout');
    expect(manager.failure(run.id)).toContain('timed out');
  });

  it('does not time out a dev server by default', () => {
    // timeoutOf is covered in detect; here the run just has to stay up past a short wait.
    return manager.start({ sessionId: 's1', cwd, command: command({ id: 'dev', cmd: idle, port: true }), requestedBy: 'user' }).then(async (run) => {
      await new Promise((r) => setTimeout(r, 400));
      expect(row(run.id)!.status).toBe('running');
    });
  });

  it('refuses a folder outside the session', async () => {
    await expect(manager.start({ sessionId: 's1', cwd, command: command({ cmd: ok, cwd: '..' }), requestedBy: 'user' })).rejects.toThrow(/outside/);
  });

  it('runs in a sub folder of the session', async () => {
    const run = await manager.start({ sessionId: 's1', cwd, command: command({ cmd: printCwd, cwd: '.' }), requestedBy: 'user' });
    await settled(run.id);
    expect(samePath(manager.tail(run.id, 1)[0]!, cwd)).toBe(true);
  });

  it('restart stops a running command and starts the same one again', async () => {
    const first = await manager.start({ sessionId: 's1', cwd, command: command({ id: 'dev', cmd: idle, port: true }), requestedBy: 'user' });
    const second = await manager.restart(first.id);
    expect(second.id).not.toBe(first.id);
    expect(second.cmd).toBe(idle);
    expect(second.commandId).toBe('dev');
    expect((await settled(first.id)).status).toBe('stopped');
    expect(row(second.id)!.status).toBe('running');
  });

  it('stop returns false for a run that already ended or does not exist', async () => {
    const run = await manager.start({ sessionId: 's1', cwd, command: command({ cmd: ok }), requestedBy: 'user' });
    await settled(run.id);
    expect(manager.stop(run.id)).toBe(false);
    expect(manager.stop('missing')).toBe(false);
  });

  it('lists the runs of a session, newest first, with the other sessions left out', async () => {
    const a = await manager.start({ sessionId: 's1', cwd, command: command({ cmd: ok, id: 'a' }), requestedBy: 'user' });
    const b = await manager.start({ sessionId: 's1', cwd, command: command({ cmd: ok, id: 'b' }), requestedBy: 'agent' });
    await manager.start({ sessionId: 's2', cwd, command: command({ cmd: ok, id: 'c' }), requestedBy: 'user' });
    expect(manager.list('s1').map((r) => r.id)).toEqual([b.id, a.id]);
  });
});

posix('runs another process owns', () => {
  it('reads the output from the log file and stops it by its process group', async () => {
    const owner = manager;
    const run = await owner.start({
      sessionId: 's1',
      cwd,
      command: command({ id: 'dev', cmd: `echo up; ${idle}` }),
      requestedBy: 'agent',
    });
    await until(() => owner.tail(run.id, 5).includes('up'));
    const other = new RunManager({ accHome: home, dbFile: path.join(home, 'acc.db'), graceMs: 200 });
    const page = other.output(run.id, 0)!;
    expect(page.lines).toContain('up');
    expect(other.output(run.id, page.next)!).toMatchObject({ lines: [], reset: false });
    expect(other.stop(run.id)).toBe(true);
    const done = await settled(run.id);
    expect(done.status).toBe('stopped');
    expect(done.requestedBy).toBe('agent');
  });

  it('leaves no process behind when a run is stopped (ps)', async () => {
    const marker = `acc-run-orphan-${process.pid}-${Date.now()}`;
    const run = await manager.start({
      sessionId: 's1',
      cwd,
      command: command({ cmd: `sh -c '${idle} ${marker}' & ${idle} ${marker}x & wait` }),
      requestedBy: 'user',
    });
    const find = () =>
      execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
        .split('\n')
        .filter((line) => line.includes(marker) && !line.includes('ps -axo'));
    await until(() => find().length >= 2);
    manager.stop(run.id);
    await settled(run.id);
    await until(() => find().length === 0);
    expect(find()).toEqual([]);
  });

  it('does not signal a run whose owner is gone: it only records that it ended', async () => {
    const run = await manager.start({ sessionId: 's1', cwd, command: command({ cmd: idle }), requestedBy: 'user' });
    const db = openDatabase(path.join(home, 'acc.db'));
    // A pid that cannot belong to a live process of ours.
    db.$sqlite.prepare('UPDATE session_runs SET owner_pid = 2147483000 WHERE id = ?').run(run.id);
    closeDatabase(db);
    const other = new RunManager({ accHome: home, dbFile: path.join(home, 'acc.db') });
    expect(other.list('s1')[0]!.status).toBe('stopped');
    // The process of that run is still there: it was not signalled.
    expect(() => process.kill(run.pid!, 0)).not.toThrow();
    expect(existsSync(run.logPath)).toBe(true);
  });
});
