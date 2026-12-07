import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentEvent } from '@acc/core';
import { closeDatabase, openDatabase } from '@acc/db';
import { initAcc } from '../commands/engine.js';
import { run } from '../index.js';
import { parseSince, sessionDetail, sessionsCommand, sessionsList } from './sessionsView.js';
import { workflowCommand, workflowStatus } from '../commands/workflow.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME };

function setup(): { acc: string; repo: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-sessions-'));
  const acc = path.join(root, 'acc-home');
  const repo = path.join(root, 'repo');
  mkdirSync(path.join(root, 'home'), { recursive: true });
  mkdirSync(repo, { recursive: true });
  process.env.ACC_HOME = acc;
  process.env.HOME = path.join(root, 'home');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(process.cwd());
  const db = openDatabase(path.join(acc, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  closeDatabase(db);
  return { acc, repo };
}

function ev(repo: string, partial: Partial<AgentEvent> & Pick<AgentEvent, 'type' | 'ts'>): AgentEvent {
  return { v: 1, target: 'cursor', surface: 'unknown', native: 'x', sessionKey: 'conv-1', root: repo, ...partial } as AgentEvent;
}

function spool(acc: string, events: AgentEvent[], name: string): void {
  mkdirSync(path.join(acc, 'spool'), { recursive: true });
  writeFileSync(path.join(acc, 'spool', name), `${events.map((event) => JSON.stringify(event)).join('\n')}\n`);
}

function capture(): { out: () => string; restore: () => void } {
  const original = process.stdout.write.bind(process.stdout);
  let text = '';
  process.stdout.write = ((chunk: string | Uint8Array) => {
    text += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  return { out: () => text, restore: () => void (process.stdout.write = original) };
}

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

function seed(): { acc: string; repo: string } {
  const env = setup();
  const t = Date.now() - 60_000;
  spool(
    env.acc,
    [
      ev(env.repo, { type: 'session.start', ts: t, native: 'sessionStart' }),
      ev(env.repo, { type: 'tool.call', ts: t + 1000, native: 'postToolUse', tool: { name: 'Read', category: 'read', useId: 'u1', ok: true } }),
      ev(env.repo, { type: 'file.edit', ts: t + 2000, native: 'afterFileEdit', file: { path: 'src/a.ts', op: 'edit', added: 2, removed: 1 } }),
    ],
    '20261125-cursor.ndjson'
  );
  spool(env.acc, [ev(env.repo, { type: 'session.start', ts: t + 500, target: 'kiro', native: 'AgentSpawn', sessionKey: 'k-1' })], '20261125-kiro.ndjson');
  return env;
}

describe('parseSince', () => {
  it('reads relative durations and ISO dates', () => {
    const now = Date.parse('2026-11-25T10:00:00.000Z');
    expect(parseSince('7d', now)).toBe('2026-11-18T10:00:00.000Z');
    expect(parseSince('12h', now)).toBe('2026-11-24T22:00:00.000Z');
    expect(parseSince('2026-11-01', now)).toBe('2026-11-01T00:00:00.000Z');
    expect(() => parseSince('soon', now)).toThrow(/--since/);
  });
});

describe('acc sessions', () => {
  it('lists sessions from the spool and filters them', async () => {
    seed();
    const all = await sessionsList();
    expect(all.map((row) => row.targetId).sort()).toEqual(['cursor', 'kiro']);
    expect((await sessionsList({ target: 'kiro' })).map((row) => row.targetId)).toEqual(['kiro']);
    expect(await sessionsList({ ws: 'other' })).toEqual([]);
    expect(await sessionsList({ locked: true })).toEqual([]);
    expect(await sessionsList({ noRules: true })).toHaveLength(2);
    expect(await sessionsList({ since: '1h' })).toHaveLength(2);
    expect(await sessionsList({ since: '2026-12-31' })).toEqual([]);
  });

  it('prints a table and JSON through the CLI entry', async () => {
    seed();
    const cap = capture();
    try {
      await run(['sessions', '--target', 'cursor']);
      await run(['sessions', '--json', '--ws', 'app']);
    } finally {
      cap.restore();
    }
    expect(cap.out()).toContain('TARGET');
    expect(cap.out()).toContain('cursor');
    expect(cap.out()).toContain('"workspaceId": "app"');
  });

  it('shows the timeline, files and accepts an id suffix', async () => {
    seed();
    const cursor = (await sessionsList({ target: 'cursor' }))[0]!;
    const detail = await sessionDetail(cursor.id);
    expect(detail?.events.map((event) => event.type)).toEqual(['session.start', 'tool.call', 'file.edit']);
    expect(detail?.files).toEqual([expect.objectContaining({ path: 'src/a.ts', edits: 1 })]);
    const text = await sessionsCommand(['show', cursor.id]);
    expect(text).toContain('Timeline');
    expect(text).toContain('src/a.ts');
    expect(JSON.parse(await sessionsCommand(['show', cursor.id, '--json'])).session.id).toBe(cursor.id);
    await expect(sessionsCommand(['show', 'nope'])).rejects.toThrow(/no session/);
  });

  it('shows tokens, hides sub-agent runs from the list until asked, and links them to the parent', async () => {
    const env = seed();
    const parent = (await sessionsList({ target: 'cursor' }))[0]!;
    const db = openDatabase(path.join(env.acc, 'acc.db'));
    try {
      db.$sqlite
        .prepare('UPDATE agent_sessions SET native_id = ?, tokens_input = 1200, tokens_output = 300, tokens_cache_read = 5000 WHERE id = ?')
        .run('native-parent', parent.id);
      db.$sqlite
        .prepare(
          `INSERT INTO agent_sessions (id, target_id, native_id, surface, workspace_id, machine_id, started_at, last_event_at, status, source, parent_native_id, subagent_label, tokens_input)
           SELECT 'sub-1', target_id, 'native-parent:a1', surface, workspace_id, machine_id, started_at, last_event_at, 'ended', 'import', 'native-parent', 'Explore: find usages', 7 FROM agent_sessions WHERE id = ?`
        )
        .run(parent.id);
    } finally {
      closeDatabase(db);
    }
    expect((await sessionsList({ target: 'cursor' })).map((row) => row.id)).toEqual([parent.id]);
    expect((await sessionsList({ target: 'cursor', subagents: true })).map((row) => row.id).sort()).toEqual([parent.id, 'sub-1'].sort());
    const text = await sessionsCommand(['show', parent.id]);
    expect(text).toContain('tokens in 1,200  out 300  cache read 5,000');
    expect(text).toContain('Sub-agents');
    expect(text).toContain('Explore: find usages');
    const child = await sessionsCommand(['show', 'sub-1']);
    expect(child).toContain('sub-agent: Explore: find usages');
    expect(child).toContain(`of ${parent.id}`);
    expect(child).toContain('tokens in 7');
    expect(await sessionsCommand(['show', parent.id, '--json'])).toContain('"subagents"');
    expect(await sessionsCommand(['--target', 'cursor'])).not.toContain('sub-1'.slice(-10));
  });

  it('shows the program and subcommand of shell events, not the tool name', async () => {
    const env = setup();
    const t = Date.now() - 60_000;
    spool(
      env.acc,
      [
        ev(env.repo, { type: 'session.start', ts: t, native: 'sessionStart' }),
        ev(env.repo, {
          type: 'shell.exec',
          ts: t + 1000,
          native: 'postToolUse',
          tool: { name: 'execute_bash', category: 'shell' },
          shell: { program: 'git', sub: 'commit' },
        }),
        ev(env.repo, { type: 'shell.exec', ts: t + 2000, native: 'postToolUse', tool: { name: 'execute_bash', category: 'shell' } }),
      ],
      '20261125-cursor.ndjson'
    );
    const cursor = (await sessionsList({ target: 'cursor' }))[0]!;
    const text = await sessionsCommand(['show', cursor.id]);
    expect(text).toMatch(/shell\.exec\s+git commit/);
    expect(text).toMatch(/shell\.exec\s+execute_bash/);
  });

  it('says so when there is no database', async () => {
    process.env.ACC_HOME = path.join(mkdtempSync(path.join(tmpdir(), 'acc-empty-')), 'none');
    expect(await sessionsCommand([])).toBe('no sessions');
  });
});

describe('acc workflow status', () => {
  it('reports feature stages for a registered workspace and for the current directory', async () => {
    const { repo } = setup();
    const feature = path.join(repo, 'specs', '005-account-address');
    mkdirSync(feature, { recursive: true });
    writeFileSync(path.join(feature, 'spec.md'), '# Feature Specification: Account address\n');
    writeFileSync(path.join(feature, 'tasks.md'), '- [x] T001 a\n- [ ] T002 b\n');
    const byName = await workflowStatus('app');
    expect(byName[0]?.features[0]).toMatchObject({ featureId: '005-account-address', stage: 'implement', tasksDone: 1, tasksTotal: 2 });
    expect((await workflowStatus(undefined, path.join(repo, 'src')))[0]?.workspaceId).toBe('app');
    expect(await workflowCommand(['status', 'app'])).toContain('implement');
    expect(JSON.parse(await workflowCommand(['status', 'app', '--json']))[0].features).toHaveLength(1);
    await expect(workflowCommand(['nope'])).rejects.toThrow(/Usage/);
  });
});
