import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { accBinPath, cliPointerPath, initAcc, statusRepo, syncRepo } from './engine.js';
import { doctorChecks } from '../doctor/doctorChecks.js';
import { syncUser, USER_WORKSPACE_ID } from './userInstall.js';

const previous = process.env.ACC_HOME;

afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

/**
 * A copy of this repo's registry with every AI tool on. These tests check the MCP file of each tool, so they must not
 * follow which tools the owner switched on in the real acc.config.yaml.
 */
function allToolsRoot(root: string): string {
  const accRoot = path.join(root, 'acc-root');
  cpSync(path.join(process.cwd(), 'registry'), path.join(accRoot, 'registry'), { recursive: true });
  const config = readFileSync(path.join(process.cwd(), 'acc.config.yaml'), 'utf8').replace(/\benabled:\s*false\b/g, 'enabled: true');
  writeFileSync(path.join(accRoot, 'acc.config.yaml'), config);
  return accRoot;
}

function setup(): { root: string; home: string; accHome: string; repo: string; accRoot: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-mcpcmd-'));
  const home = path.join(root, 'home dir');
  const accHome = path.join(root, 'acc-home');
  const repo = path.join(root, 'repo');
  mkdirSync(home, { recursive: true });
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  process.env.ACC_HOME = accHome;
  const accRoot = allToolsRoot(root);
  initAcc(accRoot);
  return { root, home, accHome, repo, accRoot };
}

type McpFile = { mcpServers: Record<string, { command?: string; args?: string[] }> };
const read = (file: string): McpFile => JSON.parse(readFileSync(file, 'utf8')) as McpFile;
const WORKSPACE_MCP = ['.cursor/mcp.json', '.kiro/settings/mcp.json', '.mcp.json'];

describe('workspace MCP entry by delivery', () => {
  it('local delivery writes node plus the absolute acc.js; a second sync rewrites nothing and shows no drift', async () => {
    const env = setup();
    await syncRepo(env.repo, { accRoot: env.accRoot, delivery: 'local' });
    for (const rel of WORKSPACE_MCP) {
      const entry = read(path.join(env.repo, rel)).mcpServers['agent-control-center'];
      expect(entry?.command).toBe(process.execPath);
      expect(entry?.args?.[0]).toBe(accBinPath());
    }
    const file = path.join(env.repo, '.cursor', 'mcp.json');
    // Whole seconds: utimes takes float seconds, so a millisecond value can read back as x.999 on APFS.
    const old = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
    utimesSync(file, old, old);
    await syncRepo(env.repo, { accRoot: env.accRoot, delivery: 'local' });
    expect(statSync(file).mtimeMs).toBe(old.getTime());
    expect((await statusRepo(env.repo)).filter((row) => row.status === 'drift')).toEqual([]);
  });

  it('commit delivery keeps the portable `acc` in every MCP file, with no path of this machine', async () => {
    const env = setup();
    await syncRepo(env.repo, { accRoot: env.accRoot, delivery: 'commit' });
    for (const rel of [...WORKSPACE_MCP]) {
      const text = readFileSync(path.join(env.repo, rel), 'utf8');
      const entry = read(path.join(env.repo, rel)).mcpServers['agent-control-center'];
      expect(entry?.command).toBe('acc');
      expect(entry?.args?.slice(0, 2)).toEqual(['mcp', 'serve']);
      expect(text).not.toContain(process.execPath);
      expect(text).not.toContain(accBinPath());
      expect(text).not.toContain(env.root);
    }
    expect(readFileSync(path.join(env.repo, '.codex', 'config.toml'), 'utf8')).toContain('command = "acc"');
    const file = path.join(env.repo, '.cursor', 'mcp.json');
    // Whole seconds: utimes takes float seconds, so a millisecond value can read back as x.999 on APFS.
    const old = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
    utimesSync(file, old, old);
    await syncRepo(env.repo, { accRoot: env.accRoot, delivery: 'commit' });
    expect(statSync(file).mtimeMs).toBe(old.getTime());
    expect((await statusRepo(env.repo)).filter((row) => row.status === 'drift')).toEqual([]);
  });

  it('a file tracked by git is left byte for byte as it is, so no absolute path lands in it', async () => {
    const env = setup();
    const file = path.join(env.repo, '.cursor', 'mcp.json');
    mkdirSync(path.dirname(file), { recursive: true });
    const committed = `${JSON.stringify({ mcpServers: { 'agent-control-center': { command: 'acc', args: ['mcp', 'serve'] }, other: { command: 'x' } } }, null, 2)}\n`;
    writeFileSync(file, committed);
    execFileSync('git', ['add', '.cursor/mcp.json'], { cwd: env.repo });
    const result = await syncRepo(env.repo, { accRoot: env.accRoot, delivery: 'local' });
    expect(result.files.find((item) => item.path === '.cursor/mcp.json')?.status).toBe('tracked-skipped');
    expect(readFileSync(file, 'utf8')).toBe(committed);
    // The untracked MCP files of the same repo still get the absolute command.
    expect(read(path.join(env.repo, '.kiro', 'settings', 'mcp.json')).mcpServers['agent-control-center']?.command).toBe(process.execPath);
  });
});

describe('user-level MCP entry (acc init)', () => {
  it('writes the absolute entry for every enabled target, keeps other servers and keys, and is idempotent', () => {
    const env = setup();
    mkdirSync(path.join(env.home, '.cursor'), { recursive: true });
    writeFileSync(path.join(env.home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } }, extra: 1 }));
    writeFileSync(path.join(env.home, '.claude.json'), JSON.stringify({ numStartups: 3, mcpServers: { mine: { command: 'y' } } }));
    mkdirSync(path.join(env.home, '.codex'), { recursive: true });
    writeFileSync(path.join(env.home, '.codex', 'config.toml'), 'model = "x"\n\n[mcp_servers.mine]\ncommand = "z"\n');
    syncUser({ home: env.home, accRoot: env.accRoot, workspacePaths: [] });
    for (const rel of ['.cursor/mcp.json', '.kiro/settings/mcp.json', '.claude.json']) {
      const entry = read(path.join(env.home, ...rel.split('/'))).mcpServers['agent-control-center'];
      expect(entry?.command).toBe(process.execPath);
      expect(entry?.args).toEqual([accBinPath(), 'mcp', 'serve']);
    }
    expect(read(path.join(env.home, '.cursor', 'mcp.json')).mcpServers.other).toEqual({ command: 'x' });
    expect(JSON.parse(readFileSync(path.join(env.home, '.cursor', 'mcp.json'), 'utf8')) as { extra: number }).toMatchObject({ extra: 1 });
    expect(JSON.parse(readFileSync(path.join(env.home, '.claude.json'), 'utf8')) as { numStartups: number }).toMatchObject({ numStartups: 3 });
    const toml = readFileSync(path.join(env.home, '.codex', 'config.toml'), 'utf8');
    expect(toml).toContain('[mcp_servers.mine]\ncommand = "z"');
    expect(toml).toContain(`command = ${JSON.stringify(process.execPath)}`);
    expect(JSON.parse(readFileSync(cliPointerPath(), 'utf8'))).toEqual({ node: process.execPath, bin: accBinPath() });
    // Second run: nothing is rewritten.
    const file = path.join(env.home, '.claude.json');
    // Whole seconds: utimes takes float seconds, so a millisecond value can read back as x.999 on APFS.
    const old = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
    utimesSync(file, old, old);
    const again = syncUser({ home: env.home, accRoot: env.accRoot, workspacePaths: [] });
    // Hermes has no config.yaml in this home, so ACC leaves it to the user (`manual`) and writes nothing.
    expect(again.filter((action) => !action.path.includes('.hermes')).every((action) => action.status === 'unchanged')).toBe(true);
    expect(again.find((action) => action.path.includes('.hermes'))?.status).toBe('manual');
    expect(statSync(file).mtimeMs).toBe(old.getTime());
  });

  it('records the entries in managed_files and logs drift when the entry was changed by hand', () => {
    const env = setup();
    syncUser({ home: env.home, accRoot: env.accRoot, workspacePaths: [] });
    const dbFile = path.join(env.accHome, 'acc.db');
    const count = (sql: string): number => {
      const db = openDatabase(dbFile);
      try {
        return (db.$sqlite.prepare(sql).get(USER_WORKSPACE_ID) as { n: number }).n;
      } finally {
        closeDatabase(db);
      }
    };
    expect(count("SELECT count(*) AS n FROM managed_files WHERE workspace_id = ? AND scope = 'user'")).toBe(4);
    expect(count('SELECT count(*) AS n FROM drift_events WHERE workspace_id = ?')).toBe(0);
    syncUser({ home: env.home, accRoot: env.accRoot, workspacePaths: [] });
    expect(count('SELECT count(*) AS n FROM drift_events WHERE workspace_id = ?')).toBe(0);
    const file = path.join(env.home, '.cursor', 'mcp.json');
    const parsed = read(file);
    parsed.mcpServers['agent-control-center'] = { command: '/hand/edited', args: ['mcp', 'serve'] };
    writeFileSync(file, JSON.stringify(parsed));
    syncUser({ home: env.home, accRoot: env.accRoot, workspacePaths: [] });
    expect(count('SELECT count(*) AS n FROM drift_events WHERE workspace_id = ?')).toBe(2);
    expect(read(file).mcpServers['agent-control-center']?.command).toBe(process.execPath);
  });

  it('does not write the pointer or the database on a dry run', () => {
    const env = setup();
    syncUser({ home: env.home, accRoot: env.accRoot, dryRun: true, workspacePaths: [] });
    expect(existsSync(cliPointerPath())).toBe(false);
    expect(existsSync(path.join(env.home, '.cursor'))).toBe(false);
  });
});

describe('doctor', () => {
  it('flags a stale absolute user-level entry and says which command fixes it; a bare acc only warns when it is not on PATH', async () => {
    const env = setup();
    mkdirSync(path.join(env.home, '.cursor'), { recursive: true });
    writeFileSync(
      path.join(env.home, '.cursor', 'mcp.json'),
      JSON.stringify({ mcpServers: { 'agent-control-center': { command: '/gone/node', args: ['/gone/acc.js', 'mcp', 'serve'] } } })
    );
    mkdirSync(path.join(env.home, '.kiro', 'settings'), { recursive: true });
    writeFileSync(
      path.join(env.home, '.kiro', 'settings', 'mcp.json'),
      JSON.stringify({ mcpServers: { 'agent-control-center': { command: process.execPath, args: ['/gone/acc.js', 'mcp', 'serve'] } } })
    );
    mkdirSync(path.join(env.home, '.codex'), { recursive: true });
    writeFileSync(
      path.join(env.home, '.codex', 'config.toml'),
      `# >>> agent-control-center\n[mcp_servers.agent-control-center]\ncommand = "acc"\nargs = ["mcp", "serve"]\n# <<< agent-control-center\n`
    );
    const text = (await doctorChecks({ workspaces: [], home: env.home, pathEnv: '/nonexistent', kiroVersion: null })).join('\n');
    expect(text).toContain('warn mcp ~/.cursor/mcp.json command /gone/node is not executable');
    expect(text).toContain('acc init (or acc sync for a repo file) rewrites it');
    expect(text).toContain('warn mcp ~/.kiro/settings/mcp.json script /gone/acc.js does not exist');
    expect(text).toContain('warn mcp ~/.codex/config.toml runs bare "acc" and it is not on PATH');
    expect(text).not.toContain('warn acc is not on PATH');
  });

  it('passes the entries `acc init` wrote', async () => {
    const env = setup();
    syncUser({ home: env.home, accRoot: env.accRoot, workspacePaths: [] });
    const text = (await doctorChecks({ workspaces: [], home: env.home, pathEnv: '/nonexistent', kiroVersion: null })).join('\n');
    for (const rel of ['.cursor/mcp.json', '.kiro/settings/mcp.json', '.claude.json', '.codex/config.toml']) expect(text).toContain(`ok mcp ~/${rel}`);
    expect(text).not.toContain('warn mcp');
  });
});
