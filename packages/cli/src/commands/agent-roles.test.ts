import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { closeDatabase, driftEvents, managedFiles, openDatabase } from '@acc/db';
import {
  joinInside,
  renderClaudeAgent,
  resolveRoles,
  loadRegistry,
  mergeTiers,
  rolesFilePath,
  setRoleFields,
  setWorkspaceExport,
  type OutputFile,
} from '@acc/core';
import { decideOwned, ownedRemovable, scanUnmanagedAgents } from './agent-files.js';
import { initAcc, restoreRepo, statusRepo, syncRepo } from './engine.js';

const previousHome = process.env.ACC_HOME;
const repoRoot = process.cwd();
let accRoot: string;
let home: string;
let repo: string;

beforeAll(() => {
  accRoot = mkdtempSync(path.join(tmpdir(), 'acc-roles-root-'));
  cpSync(path.join(repoRoot, 'registry'), path.join(accRoot, 'registry'), { recursive: true });
  const config = readFileSync(path.join(repoRoot, 'acc.config.yaml'), 'utf8').replace(
    'id: claude-code, use: builtin:claude-code, enabled: false',
    'id: claude-code, use: builtin:claude-code, enabled: true'
  );
  writeFileSync(path.join(accRoot, 'acc.config.yaml'), config);
});

afterAll(() => {
  rmSync(accRoot, { recursive: true, force: true });
});

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-roles-home-'));
  repo = mkdtempSync(path.join(tmpdir(), 'acc-roles-repo-'));
  process.env.ACC_HOME = home;
  process.env.ACC_ROOT = accRoot;
  // Nothing in these tests may touch the real home folder.
  expect(home.startsWith(tmpdir()) || home.startsWith(path.resolve(tmpdir()))).toBe(true);
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(repoRoot);
});

afterEach(() => {
  delete process.env.ACC_ROOT;
  if (previousHome === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

const ROLES = ['advisor', 'explorer', 'planner', 'researcher', 'reviewer', 'worker'];
const agentPath = (name: string): string => path.join(repo, '.claude', 'agents', `${name}.md`);
const sync = (options: { dryRun?: boolean; forceAgents?: boolean } = {}) => syncRepo(repo, { accRoot, skipTools: true, ...options });
const statusOf = (result: Awaited<ReturnType<typeof sync>>, name: string): string | undefined =>
  result.files.find((file) => file.path === `.claude/agents/${name}.md`)?.status;
const enable = (only?: string[]) => setWorkspaceExport(path.basename(repo), true, only);

async function dbState(): Promise<{ drift: string[]; rows: Record<string, string> }> {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    const drift = (await db.select().from(driftEvents)).filter((row) => row.path.startsWith('.claude/agents/')).map((row) => `${row.path}:${row.detectedBy}`);
    const rows = Object.fromEntries(
      (
        await db
          .select()
          .from(managedFiles)
          .where(eq(managedFiles.workspaceId, path.basename(repo)))
      )
        .filter((row) => row.path.startsWith('.claude/agents/'))
        .map((row) => [row.path, row.status])
    );
    return { drift, rows };
  } finally {
    closeDatabase(db);
  }
}

async function forgetRows(): Promise<void> {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    db.$sqlite.prepare("DELETE FROM managed_files WHERE path LIKE '.claude/agents/%'").run();
  } finally {
    closeDatabase(db);
  }
}

describe('agent export through acc sync', () => {
  it('writes nothing until the workspace opts in', async () => {
    const result = await sync();
    expect(result.files.some((file) => file.path.startsWith('.claude/agents/'))).toBe(false);
    expect(existsSync(path.join(repo, '.claude', 'agents'))).toBe(false);
  });

  it('writes the six registry roles, excludes them from git and records no drift', async () => {
    enable();
    const result = await sync();
    for (const name of ROLES) {
      expect(statusOf(result, name)).toBe('managed');
      expect(readFileSync(agentPath(name), 'utf8')).toContain('# Managed by agent-control-center');
    }
    expect(readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8')).toContain('.claude/agents/planner.md');
    expect(lstatSync(agentPath('planner')).isSymbolicLink()).toBe(false);
    const status = await statusRepo(repo);
    expect(status.filter((row) => row.path.startsWith('.claude/agents/')).every((row) => row.status === 'managed')).toBe(true);
    expect((await dbState()).drift).toEqual([]);
  });

  it('is idempotent: a second sync changes no bytes and adds no drift rows', async () => {
    enable();
    await sync();
    const before = ROLES.map((name) => readFileSync(agentPath(name), 'utf8'));
    const result = await sync();
    expect(ROLES.every((name) => statusOf(result, name) === 'managed')).toBe(true);
    expect(ROLES.map((name) => readFileSync(agentPath(name), 'utf8'))).toEqual(before);
    expect((await dbState()).drift).toEqual([]);
  });

  it('updates an intact file when the role changes, without drift', async () => {
    enable();
    await sync();
    setRoleFields('worker', { effort: 'high' });
    const result = await sync();
    expect(statusOf(result, 'worker')).toBe('managed');
    expect(readFileSync(agentPath('worker'), 'utf8')).toContain('effort: high');
    expect((await dbState()).drift).toEqual([]);
  });

  it('keeps a hand-edited file, records drift as detected only, and restores it only with --force-agents', async () => {
    enable();
    await sync();
    writeFileSync(agentPath('worker'), `${readFileSync(agentPath('worker'), 'utf8')}my note\n`);
    const edited = readFileSync(agentPath('worker'), 'utf8');
    setRoleFields('worker', { effort: 'high' });
    const result = await sync();
    expect(statusOf(result, 'worker')).toBe('kept-modified');
    expect(readFileSync(agentPath('worker'), 'utf8')).toBe(edited);
    expect((await dbState()).drift).toEqual(['.claude/agents/worker.md:detected']);
    expect((await dbState()).rows['.claude/agents/worker.md']).toBe('drift');
    expect((await statusRepo(repo)).find((row) => row.path === '.claude/agents/worker.md')?.status).toBe('drift');

    const restored = await restoreRepo(repo);
    expect(statusOf(restored, 'worker')).toBe('kept-modified');
    expect(readFileSync(agentPath('worker'), 'utf8')).toBe(edited);

    const forced = await syncRepo(repo, { accRoot, skipTools: true, forceAgents: true });
    expect(statusOf(forced, 'worker')).toBe('managed');
    expect(readFileSync(agentPath('worker'), 'utf8')).toContain('effort: high');
    expect(readFileSync(agentPath('worker'), 'utf8')).not.toContain('my note');
    expect((await dbState()).drift).toContain('.claude/agents/worker.md:restored');
  });

  it('reverting a hand edit heals the file on the next sync', async () => {
    enable();
    await sync();
    const original = readFileSync(agentPath('planner'), 'utf8');
    writeFileSync(agentPath('planner'), `${original}x\n`);
    expect(statusOf(await sync(), 'planner')).toBe('kept-modified');
    writeFileSync(agentPath('planner'), original);
    expect(statusOf(await sync(), 'planner')).toBe('managed');
  });

  it('never overwrites a file the user wrote, with or without the marker flag', async () => {
    mkdirSync(path.dirname(agentPath('x')), { recursive: true });
    mkdirSync(path.join(repo, '.claude', 'agents', 'custom'), { recursive: true });
    const mine = '---\nname: planner\ndescription: mine\n---\nmy planner\n';
    const other = '---\nname: worker\ndescription: other\n---\nmy worker in a folder\n';
    writeFileSync(agentPath('planner'), mine);
    writeFileSync(path.join(repo, '.claude', 'agents', 'custom', 'x.md'), other);
    const files = [agentPath('planner'), path.join(repo, '.claude', 'agents', 'custom', 'x.md')];
    const snapshot = (): string[] => files.map((file) => readFileSync(file, 'utf8'));

    enable();
    const first = await sync();
    expect(statusOf(first, 'planner')).toBe('kept-unmanaged');
    expect(statusOf(first, 'worker')).toBe('name-conflict');
    expect(statusOf(first, 'explorer')).toBe('managed');
    expect(existsSync(agentPath('worker'))).toBe(false);
    expect(snapshot()).toEqual([mine, other]);

    await restoreRepo(repo, { forceAgents: true });
    expect(snapshot()).toEqual([mine, other]);
    await syncRepo(repo, { accRoot, skipTools: true, forceAgents: true });
    expect(snapshot()).toEqual([mine, other]);
    setWorkspaceExport(path.basename(repo), false, undefined);
    await sync();
    expect(snapshot()).toEqual([mine, other]);
    expect(existsSync(agentPath('explorer'))).toBe(false);
    const rows = (await dbState()).rows;
    expect(rows['.claude/agents/planner.md']).toBeUndefined();
    expect(rows['.claude/agents/worker.md']).toBeUndefined();
  });

  it('adopts an intact file after the rows are lost, and keeps a changed one', async () => {
    enable();
    await sync();
    writeFileSync(agentPath('worker'), `${readFileSync(agentPath('worker'), 'utf8')}edit\n`);
    await forgetRows();
    const result = await sync();
    expect(statusOf(result, 'planner')).toBe('managed');
    expect(statusOf(result, 'worker')).toBe('kept-modified');
    expect(readFileSync(agentPath('worker'), 'utf8')).toContain('edit');
    expect((await dbState()).rows['.claude/agents/planner.md']).toBe('managed');
  });

  it('skips a file that git tracks', async () => {
    mkdirSync(path.dirname(agentPath('x')), { recursive: true });
    writeFileSync(agentPath('planner'), 'tracked\n');
    execFileSync('git', ['add', '.claude/agents/planner.md'], { cwd: repo });
    enable();
    const result = await sync();
    expect(statusOf(result, 'planner')).toBe('tracked-skipped');
    expect(readFileSync(agentPath('planner'), 'utf8')).toBe('tracked\n');
    expect((await dbState()).rows['.claude/agents/planner.md']).toBeUndefined();
  });

  it('exports only the listed roles, and removes an intact file when a role leaves the list', async () => {
    enable(['planner', 'worker']);
    await sync();
    expect(ROLES.filter((name) => existsSync(agentPath(name)))).toEqual(['planner', 'worker']);
    enable(['planner']);
    const result = await sync();
    expect(statusOf(result, 'worker')).toBe('remove');
    expect(existsSync(agentPath('worker'))).toBe(false);
    expect(existsSync(agentPath('planner'))).toBe(true);
    expect((await dbState()).rows['.claude/agents/worker.md']).toBeUndefined();
  });

  it('turning export off removes intact files only and keeps an edited one with kept-modified', async () => {
    enable();
    await sync();
    writeFileSync(agentPath('explorer'), `${readFileSync(agentPath('explorer'), 'utf8')}edit\n`);
    setWorkspaceExport(path.basename(repo), false, undefined);
    const result = await sync();
    expect(statusOf(result, 'explorer')).toBe('kept-modified');
    expect(statusOf(result, 'planner')).toBe('remove');
    expect(existsSync(agentPath('planner'))).toBe(false);
    expect(readFileSync(agentPath('explorer'), 'utf8')).toContain('edit');
    // The row stays, with the hash of what ACC wrote, so the edit keeps showing as drift.
    expect((await dbState()).rows['.claude/agents/explorer.md']).toBeDefined();
    expect((await statusRepo(repo)).find((row) => row.path === '.claude/agents/explorer.md')?.status).toBe('drift');
    expect(existsSync(path.join(repo, '.claude', 'agents'))).toBe(true);
  });

  it('keeps a file whose marker was removed even if the hash row still matches nothing', async () => {
    enable();
    await sync();
    const text = readFileSync(agentPath('advisor'), 'utf8').split('\n');
    writeFileSync(agentPath('advisor'), [text[0], ...text.slice(2)].join('\n'));
    setWorkspaceExport(path.basename(repo), false, undefined);
    expect(statusOf(await sync(), 'advisor')).toBe('kept-modified');
    expect(existsSync(agentPath('advisor'))).toBe(true);
  });

  it('writes nothing on a dry run', async () => {
    enable();
    const result = await sync({ dryRun: true });
    expect(statusOf(result, 'planner')).toBe('managed');
    expect(existsSync(path.join(repo, '.claude', 'agents'))).toBe(false);
    expect((await dbState()).rows).toEqual({});
  });

  it('with an invalid roles.yaml it writes and removes no agent files and warns once', async () => {
    enable();
    await sync();
    writeFileSync(rolesFilePath(), 'schemaVersion: 1\nroles:\n  worker: { effort: turbo }\n');
    const result = await sync();
    expect(result.files.some((file) => file.path.startsWith('.claude/agents/'))).toBe(false);
    expect(result.warnings?.filter((line) => line.startsWith('roles.yaml is invalid'))).toHaveLength(1);
    expect(ROLES.every((name) => existsSync(agentPath(name)))).toBe(true);
  });
});

describe('decideOwned', () => {
  const file = (content: string, name = 'planner'): OutputFile => ({
    path: `.claude/agents/${name}.md`,
    scope: 'workspace',
    targetId: 'claude-code',
    ownership: 'marker',
    content,
  });
  const roles = resolveRoles(loadRegistry(repoRoot).agents, null).roles;
  const planner = renderClaudeAgent(
    roles.find((role) => role.name === 'planner')!,
    mergeTiers()
  );
  const context = { priorHash: undefined, tracked: false, force: false, unmanaged: [] };

  it('refuses a .claude folder that is a symlink pointing outside the repository', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'acc-roles-outside-'));
    try {
      symlinkSync(outside, path.join(repo, '.claude'), 'dir');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
      throw error;
    }
    const decision = decideOwned(repo, file(planner), context);
    expect(decision.status).toBe('kept-unmanaged');
    expect(scanUnmanagedAgents(repo)).toEqual([]);
    expect(existsSync(path.join(outside, 'agents'))).toBe(false);
    rmSync(outside, { recursive: true, force: true });
  });

  it('refuses a target that is a symlink or a folder', () => {
    mkdirSync(path.join(repo, '.claude', 'agents', 'planner.md'), { recursive: true });
    expect(decideOwned(repo, file(planner), context).status).toBe('kept-unmanaged');
    expect(ownedRemovable(path.join(repo, '.claude', 'agents', 'planner.md'), 'x')).toBe(false);
    const target = path.join(repo, 'real.md');
    writeFileSync(target, planner);
    rmSync(path.join(repo, '.claude', 'agents', 'planner.md'), { recursive: true });
    try {
      symlinkSync(target, path.join(repo, '.claude', 'agents', 'planner.md'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
      throw error;
    }
    expect(decideOwned(repo, file(planner), context).status).toBe('kept-unmanaged');
    expect(readFileSync(target, 'utf8')).toBe(planner);
  });

  it('compares after CRLF to LF, so a Windows checkout with autocrlf is not an edit', async () => {
    enable();
    await sync();
    writeFileSync(agentPath('planner'), readFileSync(agentPath('planner'), 'utf8').replace(/\n/g, '\r\n'));
    expect(statusOf(await sync(), 'planner')).toBe('managed');
    expect((await dbState()).drift).toEqual([]);
  });

  it('scans at most the .md files outside symlinked folders and ignores files with the marker', () => {
    mkdirSync(path.join(repo, '.claude', 'agents', 'sub'), { recursive: true });
    writeFileSync(agentPath('mine'), '---\nname: mine\ndescription: d\n---\n');
    writeFileSync(path.join(repo, '.claude', 'agents', 'sub', 'q.md'), '---\nname: "quoted"\n---\n');
    writeFileSync(path.join(repo, '.claude', 'agents', 'notes.txt'), '---\nname: txt\n---\n');
    writeFileSync(agentPath('ours'), planner);
    expect(scanUnmanagedAgents(repo).map((item) => `${item.path}=${item.name}`)).toEqual(['.claude/agents/mine.md=mine', '.claude/agents/sub/q.md=quoted']);
  });
});

describe('Windows path safety', () => {
  it('only produces agent paths that stay inside a Windows repository', () => {
    const roles = resolveRoles(loadRegistry(repoRoot).agents, null).roles;
    const named = roles.map((role) => (role.name === 'explorer' ? { ...role, overrides: { 'claude-code': { name: 'Explore' } } } : role));
    for (const role of named) {
      const relative = `.claude/agents/${role.overrides['claude-code']?.name ?? role.name}.md`;
      expect(relative).toMatch(/^\.claude\/agents\/[A-Za-z0-9_-]+\.md$/);
      expect(joinInside('C:\\work\\repo', relative, { platform: 'win32', followLinks: false })).toBe(path.win32.join('C:\\work\\repo', ...relative.split('/')));
    }
    expect(() => joinInside('C:\\work\\repo', '.claude\\agents\\..\\..\\..\\x.md', { platform: 'win32', followLinks: false })).toThrow();
    expect(() => joinInside('C:\\work\\repo', 'C:\\x.md', { platform: 'win32', followLinks: false })).toThrow();
  });

  it('matches a name conflict when the planned path uses backslashes', () => {
    const decision = decideOwned(
      repo,
      { path: '.claude\\agents\\planner.md', scope: 'workspace', targetId: 'claude-code', ownership: 'marker', content: '---\nname: planner\n---\n' },
      {
        priorHash: undefined,
        tracked: false,
        force: false,
        unmanaged: [{ path: '.claude/agents/mine.md', name: 'planner' }],
      }
    );
    expect(decision.status).toBe('name-conflict');
  });
});
