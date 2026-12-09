import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { isAlive, killCommand, spawnGroup, waitExit } from './group.js';
import { nodeCmd } from './test-commands.js';

const posix = process.platform === 'win32' ? describe.skip : describe;

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Pids of every process whose command line holds the marker, from `ps`. */
const find = (marker: string): number[] =>
  execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
    .split('\n')
    .filter((line) => line.includes(marker) && !line.includes('ps -axo'))
    .map((line) => Number(line.trim().split(/\s+/)[0]));

const idle = nodeCmd('setInterval(() => {}, 1000)');
const printHelloAndFail = nodeCmd("console.log('hello'); console.error('oops'); process.exit(3)");
const printPort = nodeCmd("console.log('port=' + process.env.PORT)");

describe('spawnGroup', () => {
  it('runs a command and reports its exit code and output', async () => {
    const run = spawnGroup({
      cmd: printHelloAndFail,
      cwd: process.cwd(),
    });
    const chunks: string[] = [];
    run.onOutput((text) => chunks.push(text));
    const done = await waitExit(run);
    expect(done.code).toBe(3);
    expect(chunks.join('')).toContain('hello');
    expect(chunks.join('')).toContain('oops');
  });

  it('passes the environment, including PORT', async () => {
    const run = spawnGroup({
      cmd: printPort,
      cwd: process.cwd(),
      env: { PORT: '3461' },
    });
    const chunks: string[] = [];
    run.onOutput((text) => chunks.push(text));
    await waitExit(run);
    expect(chunks.join('')).toContain('port=3461');
  });
});

posix('process groups', () => {
  it('stop kills the whole group: no orphan is left (checked with ps)', async () => {
    const marker = `acc-orphan-${process.pid}-${Date.now()}`;
    // A shell that starts a nested shell with a node child, plus a second node child: three levels deep.
    const run = spawnGroup({ cmd: `sh -c '${idle} ${marker}a' & ${idle} ${marker}b & wait`, cwd: process.cwd() });
    await new Promise((r) => setTimeout(r, 600));
    const before = find(marker);
    expect(before.length).toBeGreaterThanOrEqual(2);
    killCommand(run.pid!, { graceMs: 200 });
    const done = await waitExit(run);
    expect(done.signal ?? done.code).not.toBeNull();
    await new Promise((r) => setTimeout(r, 400));
    expect(find(marker)).toEqual([]);
    for (const pid of before) expect(alive(pid)).toBe(false);
  });

  it('stop leaves a process outside the group alone', async () => {
    const bystander = spawnGroup({ cmd: idle, cwd: process.cwd() });
    const target = spawnGroup({ cmd: idle, cwd: process.cwd() });
    await new Promise((r) => setTimeout(r, 200));
    killCommand(target.pid!, { graceMs: 100 });
    await waitExit(target);
    expect(isAlive(bystander.pid!)).toBe(true);
    killCommand(bystander.pid!, { graceMs: 100 });
    await waitExit(bystander);
  });

  it('escalates to SIGKILL when the process ignores SIGTERM', async () => {
    const run = spawnGroup({ cmd: "trap '' TERM; echo ready; while true; do sleep 1; done", cwd: process.cwd() });
    // Wait for the trap itself: a fixed delay raced a slow shell start under load, and SIGTERM then ended it.
    await new Promise<void>((resolve) => run.onOutput((text) => text.includes('ready') && resolve()));
    killCommand(run.pid!, { graceMs: 300 });
    const done = await waitExit(run);
    expect(done.signal).toBe('SIGKILL');
  });
});

describe('killCommand on Windows', () => {
  it('builds the taskkill call for the whole tree', async () => {
    const { taskkillArgs } = await import('./group.js');
    expect(taskkillArgs(123)).toEqual(['/pid', '123', '/T', '/F']);
  });
});
