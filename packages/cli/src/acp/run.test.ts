import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, decideAcpPermission, listAcpPermissions, openDatabase } from '@acc/db';
import { ACP_HOSTS_DEFAULT, acpEnabled, acpMaxHosts, initAcc, readMachine, setAcpEnabled, setAcpMaxHosts, setKiroCliAgent } from '../commands/engine.js';
import { GLOBAL_WORKSPACE_ID, ensureGlobalScratchDir } from '@acc/acp';
import { OFF_MESSAGE, experimentalCommand, prepareAcpSession, runCommand, sessionLink, withoutWorkspaceFlag } from './run.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../acp/src/testing/fake-agent.mjs');
const saved = { home: process.env.ACC_HOME };
let home = '';
let repo = '';

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-run-home-')));
  process.env.ACC_HOME = home;
  repo = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-run-repo-'))), 'app');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
});

afterEach(() => {
  if (saved.home === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.home;
});

function enable() {
  initAcc(process.cwd());
  setAcpEnabled(true);
}

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, deps: { stdout: (l: string) => out.push(l), stderr: (l: string) => err.push(l), env: { ACC_ACP_KIRO: `${process.execPath} ${FAKE}` } } };
}

describe('experimental.acp setting', () => {
  it('is off until switched on, and survives acc init and other machine.yaml writes', () => {
    initAcc(process.cwd());
    expect(acpEnabled()).toBe(false);
    expect(experimentalCommand(['acp', 'on'], () => undefined)).toBe(0);
    expect(acpEnabled()).toBe(true);
    initAcc(process.cwd());
    expect(acpEnabled()).toBe(true);
    setKiroCliAgent('acc');
    expect(readMachine()?.experimental).toEqual({ acp: true });
    expect(experimentalCommand(['acp', 'off'], () => undefined)).toBe(0);
    expect(acpEnabled()).toBe(false);
  });

  it('prints the state and rejects an unknown feature', () => {
    initAcc(process.cwd());
    const lines: string[] = [];
    expect(experimentalCommand(['acp'], (l) => lines.push(l))).toBe(0);
    expect(lines).toEqual(['experimental.acp off']);
    expect(experimentalCommand(['other', 'on'], () => undefined)).toBe(2);
  });

  it('is off when there is no machine.yaml', () => {
    expect(acpEnabled()).toBe(false);
    expect(() => setAcpEnabled(true)).toThrow(/acc init/);
  });
});

describe('the limit on agent processes', () => {
  it('is 6 until it is set, is kept next to experimental.acp, and takes whole numbers from 1 to 20', () => {
    initAcc(process.cwd());
    expect(acpMaxHosts()).toBe(ACP_HOSTS_DEFAULT);
    expect(ACP_HOSTS_DEFAULT).toBe(6);
    setAcpEnabled(true);
    setAcpMaxHosts(4);
    expect(acpMaxHosts()).toBe(4);
    expect(readMachine()?.experimental).toEqual({ acp: true, acpMaxHosts: 4 });
    setAcpEnabled(false);
    expect(acpMaxHosts()).toBe(4);
    for (const bad of [0, 21, 2.5, Number.NaN]) expect(() => setAcpMaxHosts(bad)).toThrow(/whole number from 1 to 20/);
    expect(acpMaxHosts()).toBe(4);
  });

  it('falls back to the default for a value that was written by hand and is out of range', () => {
    initAcc(process.cwd());
    const file = path.join(home, 'machine.yaml');
    writeFileSync(file, `${readFileSync(file, 'utf8')}experimental:\n  acpMaxHosts: 500\n`);
    expect(acpMaxHosts()).toBe(ACP_HOSTS_DEFAULT);
  });
});

describe('prepareAcpSession', () => {
  it('registers the repository as a workspace and passes the ACC MCP server for it', () => {
    enable();
    const prepared = prepareAcpSession({ agent: 'kiro', cwd: repo });
    expect(prepared.workspaceId).toBe('app');
    expect(prepared.options).toMatchObject({ agent: 'kiro', cwd: repo, workspaceId: 'app', accHome: home, dbFile: path.join(home, 'acc.db') });
    const mcp = prepared.options.mcpServers?.[0];
    expect(mcp?.name).toBe('agent-control-center');
    expect(mcp?.args.slice(-3)).toEqual(['serve', '--workspace', 'app']);
    expect(path.isAbsolute(mcp?.command ?? '')).toBe(true);
    expect(path.isAbsolute(mcp?.args[0] ?? '')).toBe(true);
    // The MCP server finds its session from the folder, for run_command.
    expect(mcp?.env).toEqual([{ name: 'ACC_SESSION_CWD', value: repo }]);
    expect(prepared.options.sessionId).toBeUndefined();
  });

  it('names the session to its MCP server and to the host when the id is known', () => {
    enable();
    const prepared = prepareAcpSession({ agent: 'kiro', cwd: repo, sessionId: 'SESSION01' });
    expect(prepared.options.sessionId).toBe('SESSION01');
    expect(prepared.options.mcpServers?.[0]?.env).toEqual([
      { name: 'ACC_SESSION_CWD', value: repo },
      { name: 'ACC_SESSION_ID', value: 'SESSION01' },
    ]);
  });

  it('refuses an unknown agent, a missing folder and a folder outside git', () => {
    enable();
    expect(() => prepareAcpSession({ agent: 'gemini', cwd: repo })).toThrow(/Unknown agent/);
    expect(() => prepareAcpSession({ agent: 'kiro', cwd: path.join(repo, 'nope') })).toThrow(/not a folder/);
    expect(() => prepareAcpSession({ agent: 'kiro', cwd: mkdtempSync(path.join(tmpdir(), 'acc-no-git-')) })).toThrow(/not inside a git repository/);
  });

  it('starts a Global session in a folder outside git, with the ACC MCP server for every repo', () => {
    enable();
    const scratch = ensureGlobalScratchDir(home);
    const prepared = prepareAcpSession({ agent: 'kiro', cwd: scratch, workspaceId: GLOBAL_WORKSPACE_ID, sessionId: 'GLOBAL01' });
    expect(prepared.workspaceId).toBe(GLOBAL_WORKSPACE_ID);
    expect(prepared.options).toMatchObject({ cwd: scratch, workspaceId: GLOBAL_WORKSPACE_ID });
    const mcp = prepared.options.mcpServers?.[0];
    expect(mcp?.name).toBe('agent-control-center');
    expect(mcp?.args.at(-1)).toBe('serve');
    expect(mcp?.args).not.toContain('--workspace');
    // A Global session is never registered as a workspace.
    const db = openDatabase(path.join(home, 'acc.db'));
    try {
      expect(db.$sqlite.prepare('SELECT id FROM workspaces').all()).toEqual([]);
    } finally {
      closeDatabase(db);
    }
  });
});

describe('withoutWorkspaceFlag', () => {
  it('drops a --workspace pair and keeps the other arguments', () => {
    expect(withoutWorkspaceFlag([{ args: ['acc', 'mcp', 'serve', '--workspace', 'app', '--x'] }, { id: 'no-args' }])).toEqual([
      { args: ['acc', 'mcp', 'serve', '--x'] },
      { id: 'no-args' },
    ]);
  });
});

describe('acc run', () => {
  it('needs the setting', async () => {
    initAcc(process.cwd());
    const { err, deps } = io();
    expect(await runCommand(['kiro', 'hello', '--workspace', repo], deps)).toBe(2);
    expect(err).toEqual([OFF_MESSAGE]);
  });

  it('needs an agent and a prompt', async () => {
    enable();
    const { err, deps } = io();
    expect(await runCommand(['kiro'], deps)).toBe(2);
    expect(err[0]).toContain('Usage: acc run');
  });

  it('runs a prompt, asks through the terminal callback and exits 0 on end_turn', async () => {
    enable();
    const { out, deps } = io();
    const asked: string[] = [];
    const code = await runCommand(['kiro', 'write made.txt', '--workspace', repo], {
      ...deps,
      isTTY: true,
      ask: async (card) => {
        asked.push(card.title);
        return 'allow_once';
      },
    });
    expect(code).toBe(0);
    expect(asked).toEqual(['Creating made.txt']);
    expect(readFileSync(path.join(repo, 'made.txt'), 'utf8')).toBe('hi');
    expect(out.some((l) => /^session \S+ · http:\/\/127\.0\.0\.1:3456\/console\?session=/.test(l))).toBe(true);
    expect(out).toContain('Created made.txt');
    expect(out).toContain('done: end_turn');
    const db = openDatabase(path.join(home, 'acc.db'));
    try {
      expect(db.$sqlite.prepare("SELECT status, source, turns FROM agent_sessions WHERE source = 'acp'").get()).toMatchObject({ status: 'ended', turns: 1 });
      expect(listAcpPermissions(db)[0]).toMatchObject({ status: 'allowed' });
    } finally {
      closeDatabase(db);
    }
  });

  it('rejects when the terminal answers no', async () => {
    enable();
    const { deps } = io();
    const code = await runCommand(['kiro', 'write nope.txt', '--workspace', repo], { ...deps, isTTY: true, ask: async () => 'reject' });
    expect(code).toBe(0);
    expect(existsSync(path.join(repo, 'nope.txt'))).toBe(false);
  });

  it('without a terminal and without the dashboard, rejects the request and says why', async () => {
    enable();
    const { err, deps } = io();
    const code = await runCommand(['kiro', 'write headless.txt', '--workspace', repo], { ...deps, isTTY: false, dashboardUp: async () => false });
    expect(code).toBe(0);
    expect(existsSync(path.join(repo, 'headless.txt'))).toBe(false);
    expect(err.join('\n')).toMatch(/No terminal to ask and the dashboard is not running at http:\/\/127\.0\.0\.1:3456: rejected "Creating headless\.txt"/);
  });

  it('without a terminal but with the dashboard, prints the link and waits for an answer written by the web', async () => {
    enable();
    const { out, deps } = io();
    const dbFile = path.join(home, 'acc.db');
    const answering = (async () => {
      for (let i = 0; i < 200; i += 1) {
        const db = openDatabase(dbFile);
        try {
          const card = listAcpPermissions(db, { status: 'pending' })[0];
          if (card) return decideAcpPermission(db, card.id, 'allow_once', 'web');
        } finally {
          closeDatabase(db);
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    })();
    const code = await runCommand(['kiro', 'write web.txt', '--workspace', repo], { ...deps, isTTY: false, dashboardUp: async () => true });
    expect(await answering).toBe(true);
    expect(code).toBe(0);
    expect(readFileSync(path.join(repo, 'web.txt'), 'utf8')).toBe('hi');
    const link = out.find((l) => l.startsWith('Waiting for approval of "Creating web.txt"'));
    expect(link).toMatch(/Approve it at http:\/\/127\.0\.0\.1:3456\/console\?session=\w+$/);
  });

  it('exits non-zero when the agent cannot start', async () => {
    enable();
    const { err, deps } = io();
    expect(await runCommand(['kiro', 'hello', '--workspace', repo], { ...deps, env: { ACC_ACP_KIRO: '', PATH: '/nonexistent' } })).toBe(1);
    expect(err.join('\n')).toContain('not installed');
  });

  it('builds the dashboard link of a session', () => {
    expect(sessionLink('a b', 'http://127.0.0.1:3457/')).toBe('http://127.0.0.1:3457/console?session=a%20b');
  });
});
