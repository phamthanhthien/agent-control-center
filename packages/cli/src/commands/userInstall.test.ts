import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { openDatabase } from '@acc/db';
import { initAcc, removeOldMcpKey } from './engine.js';
import { syncUser } from './userInstall.js';

const previous = process.env.ACC_HOME;

afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

function setup(): { home: string; accHome: string } {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-uhome-'));
  const accHome = mkdtempSync(path.join(tmpdir(), 'acc-uacc-'));
  process.env.ACC_HOME = accHome;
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
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-uws-'));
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
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-uws2-'));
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
});

describe('syncUser: Hermes', () => {
  const enableHermes = (): string => {
    const root = mkdtempSync(path.join(tmpdir(), 'acc-uroot-'));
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
