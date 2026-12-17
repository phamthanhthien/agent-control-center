import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { accBinPath, initAcc, removeLegacyKiroHooks, resolveMcpServers, setKiroCliAgent, statusRepo, syncRepo } from './engine.js';
import { doctorChecks } from '../doctor/doctorChecks.js';
import { hooksStatus, installHooks, uninstallHooks, type WorkspaceRef } from '../hooks/hooks.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME };

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-kiro-'));
  const acc = path.join(root, 'acc-home');
  const home = path.join(root, 'home');
  const repo = path.join(root, 'repo');
  mkdirSync(home, { recursive: true });
  mkdirSync(repo, { recursive: true });
  process.env.ACC_HOME = acc;
  process.env.HOME = home;
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(process.cwd());
  const db = openDatabase(path.join(acc, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('d2c', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  closeDatabase(db);
  const workspace: WorkspaceRef = { id: 'd2c', path: repo, delivery: 'local' };
  return { acc, home, repo, workspace };
}

describe('MCP command', () => {
  it('replaces the bare `acc` of servers.yaml with node plus the absolute acc.js', () => {
    const [server] = resolveMcpServers([{ id: 'acc', command: 'acc', args: ['mcp', 'serve'] }], '/n/node', '/x/acc.js');
    expect(server).toEqual({ id: 'acc', command: '/n/node', args: ['/x/acc.js', 'mcp', 'serve'] });
    expect(resolveMcpServers([{ id: 'other', command: 'npx', args: ['-y', 'x'] }])[0]?.command).toBe('npx');
    expect(path.isAbsolute(accBinPath())).toBe(true);
    expect(existsSync(accBinPath())).toBe(true);
  });

  it('sync writes the absolute command to every adapter and a hand-fixed file is not drift', async () => {
    const env = setup();
    await syncRepo(env.repo, { accRoot: process.cwd() });
    const expected = { command: process.execPath, args: [accBinPath(), 'mcp', 'serve', '--workspace', path.basename(env.repo)] };
    for (const file of ['.cursor/mcp.json', '.kiro/settings/mcp.json']) {
      const parsed = JSON.parse(readFileSync(path.join(env.repo, file), 'utf8')) as { mcpServers: { 'agent-control-center': unknown } };
      expect(parsed.mcpServers['agent-control-center']).toEqual(expected);
    }
    // The owner's hand edit: same content, plus a server of their own. A second sync keeps both and reports no drift.
    const kiro = path.join(env.repo, '.kiro/settings/mcp.json');
    const parsed = JSON.parse(readFileSync(kiro, 'utf8')) as { mcpServers: Record<string, unknown> };
    parsed.mcpServers.figma = { command: 'npx', args: ['figma'] };
    writeFileSync(kiro, `${JSON.stringify(parsed, null, 2)}\n`);
    await syncRepo(env.repo, { accRoot: process.cwd() });
    expect(JSON.parse(readFileSync(kiro, 'utf8')).mcpServers.figma).toBeDefined();
    const rows = await statusRepo(env.repo);
    expect(rows.filter((row) => row.path.endsWith('mcp.json') && row.status === 'drift')).toEqual([]);
  });
});

describe('MCP server root', () => {
  it('starts from a workspace without acc.config.yaml by using the path saved by acc init', () => {
    const env = setup();
    const init =
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}\n';
    const out = execFileSync(process.execPath, [accBinPath(), 'mcp', 'serve'], {
      cwd: env.repo,
      input: init,
      encoding: 'utf8',
      timeout: 20000,
      env: { ...process.env, ACC_HOME: env.acc },
    });
    expect(out).toContain('"serverInfo"');
  });
});

describe('legacy Kiro file', () => {
  it('sync removes acc-sessionStart.json when ACC wrote it and never recreates it', async () => {
    const env = setup();
    const dir = path.join(env.repo, '.kiro', 'hooks');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'acc-sessionStart.json'),
      JSON.stringify({ hooks: [{ name: 'acc-sessionStart', trigger: 'sessionStart', action: { type: 'command', command: 'node resync.js kiro' } }] })
    );
    writeFileSync(path.join(dir, 'mine.json'), '{"version":"v1","hooks":[]}');
    await syncRepo(env.repo, { accRoot: process.cwd() });
    expect(existsSync(path.join(dir, 'acc-sessionStart.json'))).toBe(false);
    expect(existsSync(path.join(dir, 'mine.json'))).toBe(true);
    await syncRepo(env.repo, { accRoot: process.cwd() });
    expect(existsSync(path.join(dir, 'acc-sessionStart.json'))).toBe(false);
  });

  it('leaves a file with that name alone when it is not ACC content', () => {
    const env = setup();
    const dir = path.join(env.repo, '.kiro', 'hooks');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'acc-sessionStart.json'), '{"hooks":[]}');
    expect(removeLegacyKiroHooks(env.repo)).toEqual([]);
  });
});

describe('kiro-cli agent hooks', () => {
  it('are not written until an agent is chosen, then go to ~/.kiro/agents/<agent>.json and can be removed', () => {
    const env = setup();
    const options = { workspaces: [env.workspace], home: env.home, node: 'node', targets: ['kiro'] };
    installHooks(options);
    expect(existsSync(path.join(env.home, '.kiro', 'agents', 'acc.json'))).toBe(false);
    expect(existsSync(path.join(env.repo, '.kiro', 'hooks', 'acc-telemetry.json'))).toBe(true);
    setKiroCliAgent('acc');
    installHooks(options);
    const agent = JSON.parse(readFileSync(path.join(env.home, '.kiro', 'agents', 'acc.json'), 'utf8')) as { hooks: Record<string, unknown[]> };
    expect(Object.keys(agent.hooks).sort()).toEqual(['agentSpawn', 'postToolUse', 'preToolUse', 'stop', 'userPromptSubmit']);
    uninstallHooks({ workspaces: [env.workspace], targets: ['kiro'] });
    expect(existsSync(path.join(env.home, '.kiro', 'agents', 'acc.json'))).toBe(false);
  });

  it('merges into an agent the owner already has without losing its hooks', () => {
    const env = setup();
    const file = path.join(env.home, '.kiro', 'agents', 'mine.json');
    mkdirSync(path.dirname(file), { recursive: true });
    const original = `${JSON.stringify({ name: 'mine', tools: ['fs_read'], hooks: { stop: [{ command: './mine.sh' }] } }, null, 2)}\n`;
    writeFileSync(file, original);
    installHooks({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['kiro'], kiroAgent: 'mine' });
    const merged = JSON.parse(readFileSync(file, 'utf8')) as { tools: string[]; hooks: { stop: { command: string }[] } };
    expect(merged.tools).toEqual(['fs_read']);
    expect(merged.hooks.stop[0]?.command).toBe('./mine.sh');
    expect(merged.hooks.stop).toHaveLength(2);
    uninstallHooks({ workspaces: [env.workspace], targets: ['kiro'] });
    expect(readFileSync(file, 'utf8')).toBe(original);
  });
});

describe('hooks status per Kiro surface', () => {
  it('reports the IDE and kiro-cli rows apart', async () => {
    const env = setup();
    setKiroCliAgent('acc');
    installHooks({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['kiro'] });
    const db = openDatabase(path.join(env.acc, 'acc.db'));
    db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status) VALUES ('s1','kiro','n1',0,'cli','d2c','m','me','2026-11-26T00:00:00Z','2026-11-26T01:00:00Z','done')"
      )
      .run();
    closeDatabase(db);
    const status = await hooksStatus({ workspaces: [env.workspace], home: env.home });
    const kiro = status.rows.filter((row) => row.target === 'kiro');
    expect(kiro.map((row) => row.surface)).toEqual(['ide', 'cli']);
    expect(kiro[0]).toMatchObject({ installed: true, lastSeenAt: null });
    expect(kiro[1]).toMatchObject({ installed: true, lastSeenAt: '2026-11-26T01:00:00Z' });
    expect(kiro[0]?.actions.join(' ')).toContain('trusted');
  });
});

describe('acc doctor checks', () => {
  it('flags a bare acc that is not on PATH, a missing command, and a kiro-cli with no agent', async () => {
    const env = setup();
    mkdirSync(path.join(env.repo, '.cursor'), { recursive: true });
    mkdirSync(path.join(env.repo, '.kiro', 'settings'), { recursive: true });
    writeFileSync(path.join(env.repo, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { acc: { command: 'acc', args: ['mcp', 'serve'] } } }));
    writeFileSync(
      path.join(env.repo, '.kiro', 'settings', 'mcp.json'),
      JSON.stringify({ mcpServers: { acc: { command: '/nope/node', args: ['/nope/acc.js'] } } })
    );
    installHooks({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['kiro'] });
    const lines = await doctorChecks({ workspaces: [env.workspace], home: env.home, pathEnv: '/nonexistent', kiroVersion: 'kiro-cli 2.27.1' });
    const text = lines.join('\n');
    expect(text).toContain('warn mcp d2c/.cursor/mcp.json runs bare "acc" and it is not on PATH');
    expect(text).toContain('warn mcp d2c/.kiro/settings/mcp.json command /nope/node is not executable');
    expect(text).toContain('warn kiro-cli hooks are off');
    expect(text).toContain('warn hooks d2c kiro IDE: installed, no event ever arrived');
    // Only a written command that is still bare needs acc on PATH; a global "acc is not on PATH" line is gone.
    expect(text).not.toContain('warn acc is not on PATH');
    expect(text).not.toContain('npx cache');
  });

  it('warns when acc runs from the npx cache', async () => {
    const env = setup();
    const accBin = path.join(env.home, '.npm', '_npx', 'abc123', 'node_modules', '@ptthien', 'acc', 'bin', 'acc.js');
    const lines = await doctorChecks({ workspaces: [env.workspace], home: env.home, pathEnv: '/nonexistent', kiroVersion: null, accBin });
    expect(lines.some((line) => line.startsWith('warn acc runs from the npx cache') && line.includes(accBin))).toBe(true);
  });

  it('passes a working absolute command, a V3 CLI, and warns when the last event is older than 24 h', async () => {
    const env = setup();
    const node = path.join(env.home, 'node');
    writeFileSync(node, '#!/bin/sh\n');
    chmodSync(node, 0o755);
    const script = path.join(env.home, 'acc.js');
    writeFileSync(script, '');
    mkdirSync(path.join(env.repo, '.cursor'), { recursive: true });
    writeFileSync(path.join(env.repo, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { acc: { command: node, args: [script, 'mcp', 'serve'] } } }));
    installHooks({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['kiro'] });
    const db = openDatabase(path.join(env.acc, 'acc.db'));
    db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status) VALUES ('s2','kiro','n2',0,'ide','d2c','m','me','2026-11-20T00:00:00Z','2026-11-20T01:00:00Z','done')"
      )
      .run();
    closeDatabase(db);
    const lines = await doctorChecks({ workspaces: [env.workspace], home: env.home, kiroVersion: 'kiro-cli 3.4.0', now: Date.parse('2026-11-26T00:00:00Z') });
    const text = lines.join('\n');
    expect(text).toContain('ok mcp d2c/.cursor/mcp.json');
    expect(text).toContain('ok kiro-cli kiro-cli 3.4.0 reads .kiro/hooks/*.json');
    expect(text).toContain('warn hooks d2c kiro IDE: installed, last event 2026-11-20T01:00:00Z (over 24 h ago)');
  });
});
