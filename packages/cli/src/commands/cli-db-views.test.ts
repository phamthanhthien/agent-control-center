import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import type { CliServices } from '@acc/server';
import { budgetCommand } from '../budget/command.js';
import { listWorkspaces } from '../hooks/hooks.js';
import { memoryCommand } from '../memory/memory.js';
import { sessionsArchiveCommand } from '../sessions/sessions-archive.js';
import { cliDb, isCliDbOp, runCliDbOp, type CliDbOpName } from './cli-db.js';
import { initAcc, syncRepo } from './engine.js';
import { speckitRepoStatusVia } from './speckit.js';
import { toolsCommand } from './toolsCommand.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME, mode: process.env.ACC_CLI_MODE };
let root: string;
let home: string;
let repo: string;

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'acc-cli-views-'));
  home = path.join(root, 'acc');
  repo = path.join(root, 'app');
  mkdirSync(repo, { recursive: true });
  mkdirSync(path.join(root, 'home'), { recursive: true });
  process.env.ACC_HOME = home;
  process.env.HOME = path.join(root, 'home');
  delete process.env.ACC_CLI_MODE;
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(process.cwd());
  await syncRepo(repo, { accRoot: process.cwd() });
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

function boot() {
  const asked: string[] = [];
  const cli: CliServices = {
    dbOp: async (op, args) => {
      if (!isCliDbOp(op)) return null;
      asked.push(op);
      return { result: (await runCliDbOp(op, args, home)) ?? null };
    },
  };
  const stopped = runServer(createContainer({ home, schemaVersion: 'test-schema', appVersion: 'test-app' }), { home, appVersion: 'test-app', cli });
  return { asked, stopped };
}

describe('budget, hooks, tools, speckit, sessions and memory commands through the local server', () => {
  it('answers the read operations the same way in this process and through the server', async () => {
    const { asked, stopped } = boot();
    await waitForServer(home);
    const ops: [CliDbOpName, Record<string, unknown>][] = [
      ['workspaceList', {}],
      ['workspaceResolve', { target: 'app' }],
      ['workspaceResolve', { target: repo }],
      ['workspaceResolve', { target: 'missing' }],
      ['toolChoices', { workspaceId: 'app' }],
      ['hookHealth', {}],
      ['memoryList', { limit: 5 }],
      ['memoryDetail', { id: 'nope' }],
      ['memoryStatus', {}],
    ];
    for (const [op, args] of ops) {
      expect(await cliDb(home, op, args, 'server')).toEqual(await cliDb(home, op, args, 'direct'));
    }
    expect(asked).toEqual(ops.map(([op]) => op));
    expect((await cliDb(home, 'workspaceResolve', { target: repo }, 'direct'))?.id).toBe('app');
    await stopServer(home);
    await stopped;
  });

  it('runs the commands with ACC_CLI_MODE=server and prints what direct mode prints', async () => {
    const direct = {
      thresholds: await budgetCommand(['thresholds', '--set', 'rules=777'], { yes: false }),
      memory: await memoryCommand(['status']),
      tools: await toolsCommand(['list', '--workspace', 'app'], { yes: false }),
    };
    expect(direct.thresholds).toContain('rules 777 (default 5000)');
    await budgetCommand(['thresholds', '--reset'], { yes: false });

    const { asked, stopped } = boot();
    await waitForServer(home);
    process.env.ACC_CLI_MODE = 'server';
    expect(await budgetCommand(['thresholds', '--set', 'rules=777'], { yes: false })).toBe(direct.thresholds);
    expect(await memoryCommand(['status'])).toBe(direct.memory);
    expect(await toolsCommand(['list', '--workspace', 'app'], { yes: false })).toBe(direct.tools);
    expect((await listWorkspaces()).map((item) => item.id)).toContain('app');
    expect((await speckitRepoStatusVia(repo, 'app')).workspaceId).toBe('app');
    await expect(sessionsArchiveCommand('archive', ['zzzz'])).rejects.toThrow(/No Agents-page session/);
    await expect(budgetCommand(['thresholds', '--set', 'nope=1'], { yes: false })).rejects.toThrow(/Unknown limit/);
    expect(asked).toEqual(expect.arrayContaining(['budgetThresholds', 'memoryStatus', 'workspaceResolve', 'toolChoices', 'workspaceList', 'speckitIndex']));
    await stopServer(home);
    await stopped;
  });

  it('runs the operation in this process when the server does not answer', async () => {
    // No server runs and nothing may be started: the starter does nothing and the wait is short.
    const list = await cliDb(home, 'workspaceList', {}, 'server', { start: () => undefined, startTimeoutMs: 100 });
    expect(list.map((item) => item.id)).toContain('app');
    const status = await cliDb(home, 'memoryStatus', {}, 'server', { start: () => undefined, startTimeoutMs: 100 });
    expect(status.counts.active).toBe(0);
  });
});
