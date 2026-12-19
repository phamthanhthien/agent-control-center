import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { openDatabase } from '@acc/db';
import { writeFileSafe } from '@acc/core';
import { initAcc, removeOldMcpKey } from './engine.js';
import { syncUser } from './userInstall.js';

vi.mock('@acc/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@acc/core')>();
  return { ...actual, writeFileSafe: vi.fn(actual.writeFileSafe) };
});

const directories: string[] = [];

function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  directories.push(dir);
  return dir;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(writeFileSafe).mockReset();
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(): { home: string; accHome: string } {
  const home = tempDir('acc-uhome-');
  const accHome = tempDir('acc-uacc-');
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('ACC_HOME', accHome);
  vi.stubEnv('HERMES_HOME', path.join(home, '.hermes'));
  initAcc(process.cwd());
  return { home, accHome };
}

function json(file: string): { mcpServers: Record<string, { args?: string[] }> } {
  return JSON.parse(readFileSync(file, 'utf8')) as { mcpServers: Record<string, { args?: string[] }> };
}

describe('syncUser', () => {
  it('writes one MCP entry without --workspace and the handoff rule for Cursor and Kiro, then leaves unchanged files alone', () => {
    const { home } = setup();
    mkdirSync(path.join(home, '.cursor'), { recursive: true });
    writeFileSync(path.join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
    syncUser({ home, accRoot: process.cwd(), workspacePaths: [] });
    for (const file of ['.cursor/mcp.json', '.kiro/settings/mcp.json']) {
      const parsed = json(path.join(home, ...file.split('/')));
      expect(parsed.mcpServers['agent-control-center']?.args).toContain('serve');
      expect(parsed.mcpServers['agent-control-center']?.args).not.toContain('--workspace');
    }
    expect(json(path.join(home, '.cursor', 'mcp.json')).mcpServers.other).toBeDefined();
    expect(readFileSync(path.join(home, '.kiro', 'steering', 'acc-session-handoff.md'), 'utf8')).toContain('agent-control-center MCP tool');
    expect(existsSync(path.join(home, '.cursor', 'skills', 'acc-session-handoff', 'SKILL.md'))).toBe(true);
    const again = syncUser({ home, accRoot: process.cwd(), workspacePaths: [] });
    expect(again.every((action) => action.status === 'unchanged')).toBe(true);
  });

  it('writes nothing on a dry run', () => {
    const { home } = setup();
    expect(syncUser({ home, accRoot: process.cwd(), dryRun: true, workspacePaths: [] }).length).toBeGreaterThan(0);
    expect(existsSync(path.join(home, '.cursor'))).toBe(false);
  });

  it('drops the old `acc` entry, keeps a backup outside the folder, and keeps entries that are not ACC', () => {
    const { home, accHome } = setup();
    const file = path.join(home, '.cursor', 'mcp.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify({ mcpServers: { acc: { command: 'node', args: ['/x/acc.js', 'mcp', 'serve', '--workspace', 'a'] }, keep: { command: 'y' } } })
    );
    const actions = syncUser({ home, accRoot: process.cwd(), targets: ['cursor'], workspacePaths: [] });
    expect(actions.some((action) => action.status === 'removed-old-key')).toBe(true);
    const parsed = json(file);
    expect(parsed.mcpServers.acc).toBeUndefined();
    expect(parsed.mcpServers.keep).toBeDefined();
    expect(existsSync(path.join(accHome, 'backups'))).toBe(true);
    const foreign = path.join(home, 'foreign.json');
    writeFileSync(foreign, JSON.stringify({ mcpServers: { acc: { command: 'something-else' } } }));
    expect(removeOldMcpKey(foreign)).toBe(false);
  });

  it('removes the old `acc` entry from the MCP files of registered repos, with a backup, and rewrites nothing that is clean', () => {
    const { home, accHome } = setup();
    const repo = tempDir('acc-uws-');
    const stale = path.join(repo, '.cursor', 'mcp.json');
    const clean = path.join(repo, '.kiro', 'settings', 'mcp.json');
    const foreign = path.join(repo, 'other', 'mcp.json');
    mkdirSync(path.dirname(stale), { recursive: true });
    mkdirSync(path.dirname(clean), { recursive: true });
    const serve = { command: 'node', args: ['/x/acc.js', 'mcp', 'serve', '--workspace', 'a'] };
    writeFileSync(stale, JSON.stringify({ mcpServers: { acc: serve, 'agent-control-center': serve, keep: { command: 'y' } } }));
    const cleanText = `${JSON.stringify({ mcpServers: { 'agent-control-center': serve } }, null, 2)}\n`;
    writeFileSync(clean, cleanText);
    mkdirSync(path.dirname(foreign), { recursive: true });
    const dry = syncUser({ home, accRoot: process.cwd(), workspacePaths: [repo], dryRun: true });
    expect(dry.filter((action) => action.status === 'removed-old-key').map((action) => action.path)).toEqual([stale]);
    expect(json(stale).mcpServers.acc).toBeDefined();
    const actions = syncUser({ home, accRoot: process.cwd(), workspacePaths: [repo] });
    expect(actions.filter((action) => action.status === 'removed-old-key').map((action) => action.path)).toEqual([stale]);
    const parsed = json(stale);
    expect(parsed.mcpServers.acc).toBeUndefined();
    expect(parsed.mcpServers['agent-control-center']).toBeDefined();
    expect(parsed.mcpServers.keep).toBeDefined();
    expect(readFileSync(clean, 'utf8')).toBe(cleanText);
    expect(existsSync(path.join(accHome, 'backups'))).toBe(true);
    // The second run finds nothing to remove.
    expect(syncUser({ home, accRoot: process.cwd(), workspacePaths: [repo] }).some((action) => action.status === 'removed-old-key')).toBe(false);
  });

  it('reads the registered repos from acc.db when no folders are passed', () => {
    const { home } = setup();
    const repo = tempDir('acc-uws2-');
    const file = path.join(repo, '.cursor', 'mcp.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ mcpServers: { acc: { command: 'node', args: ['/x/acc.js', 'mcp', 'serve'] } } }));
    const db = openDatabase(path.join(process.env.ACC_HOME!, 'acc.db'));
    db.$sqlite
      .prepare(
        "INSERT OR REPLACE INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('uws', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run(repo);
    // Only the temporary repo may be touched, not the checkout this test runs in.
    db.$sqlite.prepare("DELETE FROM workspaces WHERE id != 'uws'").run();
    db.$sqlite.close();
    const actions = syncUser({ home, accRoot: process.cwd(), targets: ['cursor'] }).filter((action) => action.status === 'removed-old-key');
    expect(actions.map((action) => action.path)).toContain(file);
    expect(json(file).mcpServers.acc).toBeUndefined();
  });

  it('reports malformed user JSON and continues with the other targets and rules', () => {
    const { home, accHome } = setup();
    const file = path.join(home, '.cursor', 'mcp.json');
    mkdirSync(path.dirname(file), { recursive: true });
    const malformed = '{\r\n  "mcpServers": [}\r\n';
    writeFileSync(file, malformed);
    const options = { home, accRoot: process.cwd(), targets: ['cursor', 'kiro'], workspacePaths: [] };
    const actions = syncUser(options);
    expect(actions.find((item) => item.path === file)).toMatchObject({
      status: 'manual',
      note: expect.stringMatching(/not valid JSON \(line 2, column \d+\)/),
    });
    expect(actions.find((item) => item.path === path.join(home, '.kiro', 'settings', 'mcp.json'))?.status).toBe('written');
    expect(readFileSync(file, 'utf8')).toBe(malformed);
    const db = openDatabase(path.join(accHome, 'acc.db'));
    try {
      expect(db.$sqlite.prepare('SELECT status, reason, owned_json FROM config_writes WHERE path = ?').get(file)).toEqual({
        status: 'refused',
        reason: 'invalid-output',
        owned_json: null,
      });
    } finally {
      db.$sqlite.close();
    }
  });

  it('uses prior ownership to remove stale fields after switching transport and records the backup', () => {
    const { home, accHome } = setup();
    const accRoot = tempDir('acc-mcp-registry-');
    const registry = path.join(accRoot, 'registry', 'mcp', 'servers.yaml');
    mkdirSync(path.dirname(registry), { recursive: true });
    writeFileSync(registry, 'servers:\n  agent-control-center:\n    url: https://example.com/mcp\n    env: { ACC_SETTING: old }\n');
    const file = path.join(home, '.cursor', 'mcp.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      '{\n  // personal settings\n  "mcpServers": {"agent-control-center":{"command":"old","autoApprove":["search"],"env":{"PERSONAL":"yes"}}},\n}\n'
    );
    const options = { home, accRoot, targets: ['cursor'], workspacePaths: [] };
    expect(syncUser({ ...options, by: 'acc init' }).find((item) => item.path === file)?.status).toBe('written');
    writeFileSync(registry, 'servers:\n  agent-control-center:\n    command: acc\n    args: [mcp, serve]\n');
    expect(syncUser({ ...options, dryRun: true }).find((item) => item.path === file)?.status).toBe('written');
    expect(readFileSync(file, 'utf8')).toContain('https://example.com/mcp');
    expect(syncUser(options).find((item) => item.path === file)?.status).toBe('written');
    expect(syncUser(options).find((item) => item.path === file)?.status).toBe('unchanged');
    const next = readFileSync(file, 'utf8');
    expect(next).toContain('// personal settings');
    expect(next).toContain('"PERSONAL": "yes"');
    expect(next).toContain('"autoApprove"');
    expect(next).not.toContain('https://example.com/mcp');
    expect(next).not.toContain('ACC_SETTING');
    const db = openDatabase(path.join(accHome, 'acc.db'));
    try {
      const rows = db.$sqlite.prepare('SELECT id, status, "by", backup_id, owned_json FROM config_writes WHERE path = ? ORDER BY rowid').all(file);
      expect(rows).toEqual([
        expect.objectContaining({ id: expect.stringMatching(/^[A-Z0-9]{26}$/), status: 'written', by: 'acc init', backup_id: expect.any(String) }),
        expect.objectContaining({
          status: 'written',
          by: 'acc sync --user',
          backup_id: expect.any(String),
          owned_json: '{"agent-control-center":["command","args"]}',
        }),
        expect.objectContaining({ status: 'unchanged', backup_id: null }),
      ]);
    } finally {
      db.$sqlite.close();
    }
  });

  it.each([1, 2])('re-reads on a concurrent change, allowing exactly one retry (%i changes)', async (conflicts) => {
    const { home } = setup();
    const file = path.join(home, '.cursor', 'mcp.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '{}');
    const actual = await vi.importActual<typeof import('@acc/core')>('@acc/core');
    let writes = 0;
    vi.mocked(writeFileSafe).mockImplementation((destination, content, options) => {
      if (destination === file && ++writes <= conflicts) writeFileSync(file, JSON.stringify({ concurrent: writes }));
      return actual.writeFileSafe(destination, content, options);
    });
    const action = syncUser({ home, accRoot: process.cwd(), targets: ['cursor'], workspacePaths: [] }).find((item) => item.path === file);
    expect(writes).toBe(2);
    if (conflicts === 1) {
      expect(action?.status).toBe('written');
      expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ concurrent: 1, mcpServers: { 'agent-control-center': { command: expect.any(String) } } });
    } else {
      expect(action).toMatchObject({ status: 'manual', note: expect.stringContaining('run acc init again') });
      expect(readFileSync(file, 'utf8')).toBe('{"concurrent":2}');
    }
  });
});

describe('syncUser: Hermes', () => {
  const enableHermes = (): string => {
    const root = tempDir('acc-uroot-');
    const config = readFileSync(path.join(process.cwd(), 'acc.config.yaml'), 'utf8').replace(
      '{ id: hermes, use: builtin:hermes, enabled: false }',
      '{ id: hermes, use: builtin:hermes, enabled: true }'
    );
    writeFileSync(path.join(root, 'acc.config.yaml'), config);
    cpSync(path.join(process.cwd(), 'registry'), path.join(root, 'registry'), { recursive: true });
    return root;
  };

  it('writes the ACC server into mcp_servers of an existing config.yaml, keeps the rest, and is idempotent', () => {
    const { home } = setup();
    const accRoot = enableHermes();
    const file = path.join(home, '.hermes', 'config.yaml');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '# Hermes\nmodel: nous/x\nmcp_servers:\n  github:\n    command: npx\n');
    const first = syncUser({ home, accRoot, targets: ['hermes'], workspacePaths: [] });
    expect(first.find((action) => action.path === file)?.status).toBe('written');
    const parsed = parse(readFileSync(file, 'utf8')) as { model: string; mcp_servers: Record<string, { command: string; args?: string[] }> };
    expect(parsed.model).toBe('nous/x');
    expect(parsed.mcp_servers.github?.command).toBe('npx');
    expect(parsed.mcp_servers['agent-control-center']?.args).toContain('serve');
    expect(parsed.mcp_servers['agent-control-center']?.args).not.toContain('--workspace');
    expect(readFileSync(file, 'utf8').startsWith('# Hermes\n')).toBe(true);
    expect(syncUser({ home, accRoot, targets: ['hermes'], workspacePaths: [] }).find((action) => action.path === file)?.status).toBe('unchanged');
  });

  it('does not create config.yaml when Hermes has none yet', () => {
    const { home } = setup();
    const accRoot = enableHermes();
    const actions = syncUser({ home, accRoot, targets: ['hermes'], workspacePaths: [] });
    const manual = actions.find((action) => action.status === 'manual');
    expect(manual?.note).toMatch(/hermes setup/);
    expect(existsSync(path.join(home, '.hermes'))).toBe(false);
  });

  it('leaves a file it cannot merge alone and says what to do', () => {
    const { home } = setup();
    const accRoot = enableHermes();
    const file = path.join(home, '.hermes', 'config.yaml');
    mkdirSync(path.dirname(file), { recursive: true });
    const text = 'mcp_servers: {a: {command: x}}\n';
    writeFileSync(file, text);
    const action = syncUser({ home, accRoot, targets: ['hermes'], workspacePaths: [] }).find((item) => item.path === file);
    expect(action).toMatchObject({ status: 'manual' });
    expect(action?.note).toMatch(/not a block mapping/);
    expect(readFileSync(file, 'utf8')).toBe(text);
  });

  it('writes nothing on a dry run', () => {
    const { home } = setup();
    const accRoot = enableHermes();
    const file = path.join(home, '.hermes', 'config.yaml');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'a: 1\n');
    syncUser({ home, accRoot, targets: ['hermes'], dryRun: true, workspacePaths: [] });
    expect(readFileSync(file, 'utf8')).toBe('a: 1\n');
  });
});
