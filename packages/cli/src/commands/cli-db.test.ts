import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import type { CliServices } from '@acc/server';
import { cliDb, cliModeOf, isCliDbOp, runCliDbOp, type CliDbOpName } from './cli-db.js';
import { initAcc, statusRepo, syncRepo } from './engine.js';
import { workspaceCommand } from './workspaceCommand.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME, mode: process.env.ACC_CLI_MODE };
let root: string;
let home: string;
let repo: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'acc-cli-db-'));
  home = path.join(root, 'acc');
  repo = path.join(root, 'app');
  mkdirSync(repo, { recursive: true });
  mkdirSync(path.join(root, 'home'), { recursive: true });
  process.env.ACC_HOME = home;
  process.env.HOME = path.join(root, 'home');
  delete process.env.ACC_CLI_MODE;
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(process.cwd());
});

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
    ['ACC_CLI_MODE', saved.mode],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

/** The services of `acc server run`, with a log of the operations the server was asked for. */
function services(): { cli: CliServices; asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    cli: {
      dbOp: async (op, args) => {
        if (!isCliDbOp(op)) return null;
        asked.push(op);
        return { result: (await runCliDbOp(op, args, home)) ?? null };
      },
    },
  };
}

function boot(cli: CliServices) {
  return runServer(createContainer({ home, schemaVersion: 'test-schema', appVersion: 'test-app' }), { home, appVersion: 'test-app', cli });
}

describe('acc sync, status and workspace database work through the local server', () => {
  it('defaults to direct mode and only asks the server for ACC_CLI_MODE=server', () => {
    expect(cliModeOf({})).toBe('direct');
    expect(cliModeOf({ ACC_CLI_MODE: 'server' })).toBe('server');
    expect(cliModeOf({ ACC_CLI_MODE: 'other' })).toBe('direct');
  });

  it('answers an operation the same way in this process and through the server', async () => {
    await syncRepo(repo, { accRoot: process.cwd() });
    const { cli, asked } = services();
    const stopped = boot(cli);
    await waitForServer(home);
    const ops: [CliDbOpName, Record<string, unknown>][] = [
      ['syncRead', { workspaceId: 'app', repo }],
      ['managedRows', { workspaceId: 'app' }],
      ['workspaceRead', { id: 'app' }],
      ['workspaceRead', { id: 'missing' }],
    ];
    for (const [op, args] of ops) {
      const direct = await cliDb(home, op, args, 'direct');
      const served = await cliDb(home, op, args, 'server');
      expect(served).toEqual(direct);
    }
    expect(asked).toEqual(ops.map(([op]) => op));
    await stopServer(home);
    await stopped;
  });

  it('syncs and reports status with one read and one write on the server', async () => {
    const { cli, asked } = services();
    const stopped = boot(cli);
    await waitForServer(home);
    process.env.ACC_CLI_MODE = 'server';
    const result = await syncRepo(repo, { accRoot: process.cwd() });
    expect(result.files.some((file) => file.path === '.cursor/rules/acc/line-endings.mdc' && file.status === 'managed')).toBe(true);
    expect(asked).toEqual(['syncRead', 'syncCommit']);
    const status = await statusRepo(repo);
    expect(status.find((row) => row.path.endsWith('line-endings.mdc'))?.status).toBe('managed');
    expect(asked.at(-1)).toBe('managedRows');
    // The row the server wrote is the row a direct read sees.
    delete process.env.ACC_CLI_MODE;
    expect(await statusRepo(repo)).toEqual(status);
    await stopServer(home);
    await stopped;
  });

  it('runs workspace disable, enable and delete through the server', async () => {
    await syncRepo(repo, { accRoot: process.cwd() });
    const { cli, asked } = services();
    const stopped = boot(cli);
    await waitForServer(home);
    process.env.ACC_CLI_MODE = 'server';
    expect(await workspaceCommand(['disable', 'app'], { yes: false })).toContain('disabled app');
    await expect(syncRepo(repo, { accRoot: process.cwd() })).rejects.toThrow(/disabled/);
    expect(await workspaceCommand(['enable', 'app'], { yes: false })).toContain('enabled app');
    expect(await workspaceCommand(['delete', 'app'], { yes: true })).toContain('deleted app');
    expect(existsSync(path.join(repo, '.cursor/rules/acc/line-endings.mdc'))).toBe(false);
    expect(await workspaceCommand(['undelete', 'app'], { yes: false })).toContain('undeleted app');
    expect(asked).toEqual([
      'workspaceRead',
      'workspaceSetDisabled',
      'syncRead',
      'workspaceRead',
      'workspaceSetDisabled',
      'workspaceRead',
      'workspaceRead',
      'managedRows',
      'workspaceArchive',
      'workspaceUndelete',
    ]);
    await stopServer(home);
    await stopped;
  });

  it('runs the operation in this process when the server does not answer', async () => {
    await syncRepo(repo, { accRoot: process.cwd() });
    // No server runs and nothing may be started: the starter does nothing and the wait is short.
    const rows = await cliDb(home, 'managedRows', { workspaceId: 'app' }, 'server', { start: () => undefined, startTimeoutMs: 100 });
    expect(rows.length).toBeGreaterThan(0);
    expect(readFileSync(path.join(repo, '.acc/rules/acc-bootstrap.md'), 'utf8')).toContain('get_rules');
  });
});
