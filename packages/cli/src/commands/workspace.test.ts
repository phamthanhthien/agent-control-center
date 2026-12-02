import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, purgeTrash, readTrash, trashedAt } from '@acc/db';
import { initAcc, syncRepo } from './engine.js';
import { deleteWorkspace, readWorkspace, restoreDeletedWorkspace, setDisabled } from './workspace.js';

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

function setup(): { home: string; repo: string; id: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-ws-'));
  const home = path.join(root, 'acc');
  const repo = path.join(root, 'app');
  mkdirSync(repo, { recursive: true });
  mkdirSync(path.join(root, 'home'), { recursive: true });
  process.env.ACC_HOME = home;
  process.env.HOME = path.join(root, 'home');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(process.cwd());
  return { home, repo, id: 'app' };
}

const count = (home: string, sql: string, ...args: string[]): number => {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    return (db.$sqlite.prepare(sql).get(...args) as { n: number }).n;
  } finally {
    closeDatabase(db);
  }
};

describe('acc workspace disable and delete', () => {
  it('disable makes sync refuse the repo and enable lets it sync again', async () => {
    const { repo, id } = setup();
    await syncRepo(repo, { accRoot: process.cwd() });
    setDisabled(id, true);
    expect(readWorkspace(id)?.disabledAt).not.toBeNull();
    await expect(syncRepo(repo, { accRoot: process.cwd() })).rejects.toThrow(/disabled/);
    expect(existsSync(path.join(repo, '.cursor/rules/acc/line-endings.mdc'))).toBe(true);
    setDisabled(id, false);
    await expect(syncRepo(repo, { accRoot: process.cwd() })).resolves.toMatchObject({ workspaceId: id });
  });

  it('delete removes ACC files, keeps the owner parts, hides the data and undelete brings it back', async () => {
    const { home, repo, id } = setup();
    // Owner content that must survive: an MCP server, notes around ACC's AGENTS.md region and an edited ACC rule.
    mkdirSync(path.join(repo, '.cursor'), { recursive: true });
    writeFileSync(path.join(repo, '.cursor/mcp.json'), `${JSON.stringify({ mcpServers: { mine: { command: 'x' } } })}\n`);
    await syncRepo(repo, { accRoot: process.cwd() });
    // The file is a link into `.acc/`; replace the link itself so the edit is the owner's own file.
    rmSync(path.join(repo, '.kiro/steering/acc-line-endings.md'));
    writeFileSync(path.join(repo, '.kiro/steering/acc-line-endings.md'), 'my own edit\n');
    const agents = path.join(repo, 'AGENTS.md');
    const hasAgents = existsSync(agents);
    if (hasAgents) writeFileSync(agents, `# Team notes\n\nKeep this.\n\n${readFileSync(agents, 'utf8')}`);
    const db = openDatabase(path.join(home, 'acc.db'));
    db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, started_at, last_event_at, status, turns, tool_calls, tool_failures, file_edits, mcp_calls, locked_edits, managed_edits, subagents) VALUES ('s1', 'kiro', 'n1', 0, 'ide', ?, 'm', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', 'ended', 1, 0, 0, 0, 0, 0, 0, 0)"
      )
      .run(id);
    db.$sqlite
      .prepare("INSERT INTO agent_events (id, session_id, seq, ts, type, native) VALUES ('e1', 's1', 1, '2026-12-01T00:00:00Z', 'turn.start', 'Stop')")
      .run();
    closeDatabase(db);

    const result = deleteWorkspace(id, new Date('2026-12-01T10:00:00Z'));
    expect(result.repoFound).toBe(true);
    if (hasAgents) expect(readFileSync(agents, 'utf8')).toBe('# Team notes\n\nKeep this.\n');
    expect(JSON.parse(readFileSync(path.join(repo, '.cursor/mcp.json'), 'utf8'))).toEqual({ mcpServers: { mine: { command: 'x' } } });
    expect(existsSync(path.join(repo, '.cursor/rules/acc'))).toBe(false);
    expect(readFileSync(path.join(repo, '.kiro/steering/acc-line-endings.md'), 'utf8')).toBe('my own edit\n');
    expect(result.files.find((file) => file.path === '.kiro/steering/acc-line-endings.md')?.result).toBe('kept-modified');
    expect(readFileSync(path.join(repo, '.git/info/exclude'), 'utf8')).not.toContain('agent-control-center');
    expect(existsSync(path.join(repo, '.cursor/hooks.json'))).toBe(false);

    // Hidden: nothing in acc.db points at the workspace.
    expect(readWorkspace(id)).toBeNull();
    expect(count(home, 'SELECT COUNT(*) AS n FROM agent_sessions WHERE workspace_id = ?', id)).toBe(0);
    expect(count(home, "SELECT COUNT(*) AS n FROM agent_events WHERE session_id = 's1'")).toBe(0);
    expect(count(home, 'SELECT COUNT(*) AS n FROM managed_files WHERE workspace_id = ?', id)).toBe(0);
    expect(trashedAt(home, path.join(repo, 'src'))?.id).toBe(id);
    expect(readTrash(home)[0]).toMatchObject({ id, sessions: 1, purgeAfter: '2026-12-31T10:00:00.000Z' });

    restoreDeletedWorkspace(id);
    expect(readWorkspace(id)?.path).toBe(repo);
    expect(count(home, "SELECT COUNT(*) AS n FROM agent_events WHERE session_id = 's1'")).toBe(1);
    expect(readTrash(home)).toEqual([]);
    expect(readdirSync(path.join(home, 'trash')).filter((name) => name.endsWith('.db'))).toEqual([]);
  });

  it('deletes a workspace whose folder is gone, and purges the trash after 30 days', () => {
    const { home } = setup();
    const db = openDatabase(path.join(home, 'acc.db'));
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('gone', '/tmp/acc-no-such-dir', NULL, 'local', 'hybrid', 'x')"
      )
      .run();
    closeDatabase(db);
    const result = deleteWorkspace('gone', new Date('2026-12-01T00:00:00Z'));
    expect(result).toMatchObject({ repoFound: false, files: [] });
    expect(purgeTrash(home, new Date('2026-12-30T00:00:00Z'))).toEqual([]);
    expect(purgeTrash(home, new Date('2026-12-31T00:00:01Z'))).toEqual(['gone']);
    expect(readTrash(home)).toEqual([]);
    expect(readdirSync(path.join(home, 'trash')).filter((name) => name !== 'index.json')).toEqual([]);
  });
});
