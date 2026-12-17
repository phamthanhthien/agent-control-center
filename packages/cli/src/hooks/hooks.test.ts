import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { initAcc } from '../commands/engine.js';
import { hooksStatus, installHooks, planInstall, probeCommand, uninstallHooks, type WorkspaceRef } from './hooks.js';
import { run } from '../index.js';
import { readTelemetryConfig } from './telemetry.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME };

// Taken from the d2c repo layout: three hooks the owner wrote, which ACC must never lose.
const D2C_CURSOR_HOOKS = `{
  "version": 1,
  "hooks": {
    "sessionStart": [{ "command": "./.cursor/hooks/session-start.sh" }],
    "beforeSubmitPrompt": [{ "command": "./.cursor/hooks/before-submit.sh" }],
    "preToolUse": [{ "command": "./.cursor/hooks/allowlist.sh", "matcher": "Shell" }]
  }
}
`;

interface Env {
  acc: string;
  home: string;
  repo: string;
  workspace: WorkspaceRef;
}

function setup(): Env {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-hooks-'));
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
  return { acc, home, repo, workspace: { id: 'd2c', path: repo, delivery: 'local' } };
}

const read = (file: string) => readFileSync(file, 'utf8');

beforeEach(() => {
  delete process.env.ACC_HOME;
});

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('acc hooks install', () => {
  it('appends to the owner hooks, is idempotent and uninstall gives back the original bytes', () => {
    const env = setup();
    const file = path.join(env.repo, '.cursor', 'hooks.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, D2C_CURSOR_HOOKS);
    const options = { workspaces: [env.workspace], home: env.home, node: 'node' };

    const dry = installHooks({ ...options, dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(read(file)).toBe(D2C_CURSOR_HOOKS);
    expect(existsSync(path.join(env.acc, 'bin', 'acc-hook.mjs'))).toBe(false);

    const first = installHooks(options);
    expect(first.items.map((item) => `${item.target}:${item.action}`).sort()).toEqual(['cursor:update', 'kiro:create', 'kiro:create']);
    const hooks = (JSON.parse(read(file)) as { version: number; hooks: Record<string, { command: string }[]> }).hooks;
    expect(JSON.parse(read(file)).version).toBe(1);
    expect(hooks.sessionStart?.[0]).toEqual({ command: './.cursor/hooks/session-start.sh' });
    expect(hooks.sessionStart?.slice(1).map((entry) => entry.command.includes('resync.js') || entry.command.includes('acc-hook.mjs'))).toEqual([true, true]);
    expect(hooks.beforeSubmitPrompt?.[0]).toEqual({ command: './.cursor/hooks/before-submit.sh' });
    expect(hooks.beforeSubmitPrompt?.[1]?.command).toContain('cursor beforeSubmitPrompt');
    expect(hooks.preToolUse).toEqual([{ command: './.cursor/hooks/allowlist.sh', matcher: 'Shell' }]);
    expect(existsSync(path.join(env.acc, 'bin', 'acc-hook.mjs'))).toBe(true);
    expect(existsSync(path.join(env.repo, '.kiro', 'hooks', 'acc-telemetry.json'))).toBe(true);
    expect(read(path.join(env.repo, '.git', 'info', 'exclude'))).toContain('.cursor/hooks.json');
    expect(readTelemetryConfig().enabled).toBe(true);

    const snapshot = read(file);
    const again = installHooks(options);
    expect(again.items.every((item) => item.action === 'unchanged')).toBe(true);
    expect(read(file)).toBe(snapshot);

    const actions = uninstallHooks({ workspaces: [env.workspace] });
    expect(actions.map((action) => action.result).sort()).toEqual(['deleted', 'deleted', 'restored']);
    expect(read(file)).toBe(D2C_CURSOR_HOOKS);
    expect(existsSync(path.join(env.repo, '.kiro', 'hooks', 'acc-telemetry.json'))).toBe(false);
    expect(readTelemetryConfig().enabled).toBe(false);
  });

  it('leaves a git-tracked hook file alone and installs that tool at user level only', () => {
    const env = setup();
    const file = path.join(env.repo, '.cursor', 'hooks.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, D2C_CURSOR_HOOKS);
    execFileSync('git', ['add', '.cursor/hooks.json'], { cwd: env.repo });
    const options = { workspaces: [env.workspace], home: env.home, node: 'node' };
    const plan = planInstall(options);
    const cursor = plan.find((item) => item.target === 'cursor')!;
    expect(cursor).toMatchObject({ scope: 'user', dest: path.join(env.home, '.cursor', 'hooks.json') });
    expect(cursor.reason).toContain('tracked by git');
    expect(plan.find((item) => item.target === 'kiro')?.scope).toBe('workspace');

    installHooks(options);
    expect(read(file)).toBe(D2C_CURSOR_HOOKS);
    const userFile = JSON.parse(read(path.join(env.home, '.cursor', 'hooks.json'))) as { version: number; hooks: Record<string, { command: string }[]> };
    expect(userFile.version).toBe(1);
    // A user-level re-sync hook would run `acc sync` in any folder, so only telemetry goes there.
    expect(JSON.stringify(userFile)).not.toContain('resync.js');
    expect(Object.keys(userFile.hooks)).toContain('afterFileEdit');

    uninstallHooks({ workspaces: [env.workspace] });
    expect(existsSync(path.join(env.home, '.cursor', 'hooks.json'))).toBe(false);
    expect(read(file)).toBe(D2C_CURSOR_HOOKS);
  });

  it('warns when the same ACC hooks sit at user and repo level for Kiro', async () => {
    const env = setup();
    installHooks({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['kiro'], scope: 'user' });
    const userFile = path.join(env.home, '.kiro', 'hooks', 'acc-telemetry.json');
    expect(existsSync(userFile)).toBe(true);
    const plan = planInstall({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['kiro'] });
    const repoItem = plan.find((item) => item.scope === 'workspace' && item.relPath === '.kiro/hooks/acc-telemetry.json')!;
    expect(repoItem.reason).toContain('installed twice');
    expect(repoItem.reason).toContain(userFile);
    installHooks({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['kiro'] });
    const status = await hooksStatus({ workspaces: [env.workspace], home: env.home });
    const ide = status.rows.find((row) => row.target === 'kiro' && row.surface === 'ide')!;
    expect(ide.actions.join(' ')).toContain('installed twice');
  });
  it('keeps other user-level hooks when two workspaces share one user file, until the last one is uninstalled', () => {
    const env = setup();
    const second = path.join(path.dirname(env.repo), 'repo2');
    mkdirSync(second, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: second });
    const db = openDatabase(path.join(env.acc, 'acc.db'));
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('two', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run(second);
    closeDatabase(db);
    const mine = '{"version":1,"hooks":{"stop":[{"command":"mine"}]}}\n';
    mkdirSync(path.join(env.home, '.cursor'), { recursive: true });
    writeFileSync(path.join(env.home, '.cursor', 'hooks.json'), mine);
    const both: WorkspaceRef[] = [env.workspace, { id: 'two', path: second, delivery: 'local' }];
    installHooks({ workspaces: both, home: env.home, node: 'node', scope: 'user', targets: ['cursor'] });
    uninstallHooks({ workspaces: [env.workspace], targets: ['cursor'] });
    expect(read(path.join(env.home, '.cursor', 'hooks.json'))).toContain('acc-hook.mjs');
    uninstallHooks({ workspaces: [both[1]!], targets: ['cursor'] });
    expect(read(path.join(env.home, '.cursor', 'hooks.json'))).toBe(mine);
  });

  it('merges Claude and Codex files only when asked for them, in matcher-group format', () => {
    const env = setup();
    mkdirSync(path.join(env.repo, '.claude'), { recursive: true });
    const mine = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] }, permissions: { allow: ['Bash(ls)'] } };
    writeFileSync(path.join(env.repo, '.claude', 'settings.local.json'), JSON.stringify(mine));
    expect(planInstall({ workspaces: [env.workspace], home: env.home }).map((item) => item.target)).not.toContain('claude-code');
    installHooks({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['claude-code', 'codex'] });
    const claude = JSON.parse(read(path.join(env.repo, '.claude', 'settings.local.json'))) as {
      hooks: Record<string, { hooks: { command: string }[] }[]>;
      permissions: unknown;
    };
    expect(claude.permissions).toEqual(mine.permissions);
    expect(claude.hooks.Stop?.[0]).toEqual(mine.hooks.Stop[0]);
    expect(claude.hooks.Stop).toHaveLength(2);
    expect(claude.hooks.SessionStart?.[0]?.hooks[0]).toMatchObject({ type: 'command' });
    const codex = JSON.parse(read(path.join(env.repo, '.codex', 'hooks.json'))) as { hooks: Record<string, unknown> };
    expect(Object.keys(codex.hooks).sort()).toEqual([
      'PostToolUse',
      'PreCompact',
      'PreToolUse',
      'SessionEnd',
      'SessionStart',
      'Stop',
      'SubagentStart',
      'SubagentStop',
      'UserPromptSubmit',
    ]);
    // The loop guard is the one blocking hook: a short matcher, a 2 s timeout, and the failure hook runs sync.
    const guardEntry = (claude.hooks.PreToolUse?.[0] ?? {}) as { matcher?: string; hooks?: { timeout?: number; async?: boolean }[] };
    expect(guardEntry.matcher).toBe('Bash|PowerShell|Edit|MultiEdit|Write|NotebookEdit|WebFetch|mcp__.*');
    expect(guardEntry.hooks?.[0]).toMatchObject({ timeout: 2 });
    expect(guardEntry.hooks?.[0]?.async).toBeUndefined();
    expect((claude.hooks.PostToolUseFailure?.[0]?.hooks[0] as { async?: boolean; timeout?: number }).async).toBeUndefined();
    expect((codex.hooks.PreToolUse as { matcher?: string }[])[0]?.matcher).toBe('Bash');
    uninstallHooks({ workspaces: [env.workspace] });
    expect(JSON.parse(read(path.join(env.repo, '.claude', 'settings.local.json')))).toEqual(mine);
    expect(existsSync(path.join(env.repo, '.codex', 'hooks.json'))).toBe(false);
  });

  it('uses an absolute node path when asked, and `acc sync` keeps telemetry entries it did not render', async () => {
    const env = setup();
    installHooks({ workspaces: [env.workspace], home: env.home, node: '/opt/n/bin/node', targets: ['cursor'] });
    expect(read(path.join(env.repo, '.cursor', 'hooks.json'))).toContain('\\"/opt/n/bin/node\\" ');
    const before = (JSON.parse(read(path.join(env.repo, '.cursor', 'hooks.json'))) as { hooks: Record<string, unknown[]> }).hooks.afterFileEdit?.length;
    expect(before).toBe(1);
    const { syncRepo } = await import('../commands/engine.js');
    await syncRepo(env.repo, { accRoot: process.cwd() });
    const after = (JSON.parse(read(path.join(env.repo, '.cursor', 'hooks.json'))) as { hooks: Record<string, unknown[]> }).hooks;
    expect(after.afterFileEdit).toHaveLength(1);
    expect(after.sessionStart).toHaveLength(2);
  });
});

describe('acc hooks status, probe and sessions commands', () => {
  it('reports what to do next and shows events after ingest', async () => {
    const env = setup();
    const cold = await hooksStatus({ workspaces: [env.workspace], home: env.home });
    expect(cold.rows.find((row) => row.target === 'cursor')).toMatchObject({ installed: false });
    expect(cold.rows[0]?.actions[0]).toContain('acc hooks install');

    installHooks({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['cursor', 'codex'] });
    const warm = await hooksStatus({ workspaces: [env.workspace], home: env.home });
    const cursor = warm.rows.find((row) => row.target === 'cursor')!;
    expect(cursor).toMatchObject({ installed: true, scope: 'workspace', entries: 13, expected: 13, lastSeenAt: null });
    expect(cursor.actions.join(' ')).toContain('trust the workspace');
    expect(warm.rows.find((row) => row.target === 'codex')?.actions.join(' ')).toContain('open /hooks and trust 8 ACC hooks');

    // A real hook run through the installed shim, then status ingests the spool.
    execFileSync(process.execPath, [path.join(env.acc, 'bin', 'acc-hook.mjs'), 'cursor', 'sessionStart'], {
      input: JSON.stringify({ conversation_id: 'c1', workspace_roots: [env.repo] }),
      env: { ...process.env, ACC_HOME: env.acc },
    });
    const live = await hooksStatus({ workspaces: [env.workspace], home: env.home });
    const seen = live.rows.find((row) => row.target === 'cursor')!;
    expect(seen.lastSeenAt).not.toBeNull();
    expect(seen.events).toBe(1);
    expect(seen.actions.join(' ')).not.toContain('trust the workspace');
  });

  it('probe on records key names only and probe off lists them', async () => {
    const env = setup();
    installHooks({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['kiro'] });
    expect(await probeCommand('on')).toContain('24 hours');
    execFileSync(process.execPath, [path.join(env.acc, 'bin', 'acc-hook.mjs'), 'kiro', 'PostFileSave'], {
      input: JSON.stringify({ cwd: env.repo, session_id: 's1', file_path: `${env.repo}/a.ts`, prompt: 'ACC_SECRET_SENTINEL' }),
      env: { ...process.env, ACC_HOME: env.acc },
    });
    const report = await probeCommand('off');
    expect(report).toContain('kiro PostFileSave: cwd, file_path, prompt, session_id');
    expect(report).not.toContain('ACC_SECRET_SENTINEL');
    expect(existsSync(path.join(env.acc, 'probe.on'))).toBe(false);
  });

  it('runs `acc sessions ingest` and `acc sessions prune` through the CLI entry', async () => {
    const env = setup();
    installHooks({ workspaces: [env.workspace], home: env.home, node: 'node', targets: ['cursor'] });
    execFileSync(process.execPath, [path.join(env.acc, 'bin', 'acc-hook.mjs'), 'cursor', 'afterFileEdit'], {
      input: JSON.stringify({
        conversation_id: 'c2',
        workspace_roots: [env.repo],
        file_path: `${env.repo}/src/a.ts`,
        edits: [{ old_string: 'a', new_string: 'b' }],
      }),
      env: { ...process.env, ACC_HOME: env.acc },
    });
    const out: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      await run(['sessions', 'ingest']);
      await run(['sessions', 'prune']);
      await run(['telemetry', 'off']);
      await run(['telemetry', 'status']);
      await run(['telemetry', 'on']);
      await run(['telemetry']);
      await run(['telemetry', 'off']);
    } finally {
      process.stdout.write = write;
    }
    expect(out.join('')).toContain('telemetry off\ntelemetry off\ntelemetry on\ntelemetry on\ntelemetry off\n');
    expect(out.join('')).toContain('ingested 1 events, 1 new sessions');
    expect(out.join('')).toContain('pruned 0 sessions');
    expect(readTelemetryConfig().enabled).toBe(false);
  });
});
