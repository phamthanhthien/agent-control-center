import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { contentHash, listConfigBackups, writeFileSafe, type AgentEvent } from '@acc/core';
import {
  closeDatabase,
  getSession,
  ingestSpool,
  listHookHealth,
  listSessionEvents,
  listSessionEventsAfter,
  listSessionFiles,
  listSessions,
  logMcpCall,
  openDatabase,
  pruneTelemetry,
  sessionKpis,
  sessionMaxSeq,
  sessionsWatermark,
} from '../index.js';
import type { AccDatabase } from '../index.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-25T10:00:00.000Z');

interface Fixture {
  home: string;
  repo: string;
  spool: string;
  db: AccDatabase;
}

function fixture(): Fixture {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-ingest-'));
  const repo = path.join(home, 'repo');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/005-account-address\n');
  mkdirSync(path.join(repo, '.cursor', 'rules', 'acc'), { recursive: true });
  const db = openDatabase(path.join(home, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  db.$sqlite
    .prepare(
      "INSERT INTO sync_runs (id, workspace_id, machine_id, rules_version, content_mode, result, started_at) VALUES ('r1', 'app', 'm1', '1.3.0', 'hybrid', 'ok', '2026-11-01T00:00:00Z')"
    )
    .run();
  return { home, repo, spool: path.join(home, 'spool'), db };
}

function ev(partial: Partial<AgentEvent> & Pick<AgentEvent, 'type' | 'ts'>, repo: string): AgentEvent {
  return { v: 1, target: 'cursor', surface: 'unknown', native: 'x', sessionKey: 'conv-1', root: repo, ...partial } as AgentEvent;
}

function writeSpool(f: Fixture, events: AgentEvent[], name = '20261125-cursor.ndjson'): void {
  mkdirSync(f.spool, { recursive: true });
  writeFileSync(path.join(f.spool, name), `${events.map((event) => JSON.stringify(event)).join('\n')}\n`);
}

const base = { machineId: 'm1', now: NOW, autoPrune: false } as const;

describe('ingestSpool', () => {
  it('prunes old config backups on its daily cadence', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'acc-ingest-config-'));
    const stateDir = path.join(root, '.acc');
    const file = path.join(root, 'settings.json');
    const clock = vi.spyOn(Date, 'now');
    let db: AccDatabase | undefined;
    try {
      const backup = { accHome: stateDir, by: 'test', reason: 'config' };
      for (let i = 0; i < 11; i += 1) {
        clock.mockReturnValue(NOW - 31 * DAY + i);
        writeFileSync(file, `{"before":${i}}`);
        writeFileSafe(file, '{}', { format: 'json', backup });
      }
      db = openDatabase(path.join(stateDir, 'acc.db'));
      writeFileSync(path.join(stateDir, 'prune.stamp'), String(NOW - DAY + 1));
      const options = { ...base, stateDir, spoolDir: path.join(stateDir, 'spool'), autoPrune: true };
      ingestSpool(db, options);
      expect(listConfigBackups(stateDir, file)).toHaveLength(11);
      ingestSpool(db, { ...options, now: NOW + 1 });
      expect(listConfigBackups(stateDir, file)).toHaveLength(10);
      expect(readFileSync(path.join(stateDir, 'prune.stamp'), 'utf8')).toBe(String(NOW + 1));
    } finally {
      clock.mockRestore();
      if (db) closeDatabase(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('groups events into one session and counts them', async () => {
    const f = fixture();
    const t = NOW - 5 * 60_000;
    writeSpool(f, [
      ev({ type: 'session.start', ts: t, native: 'sessionStart', mode: 'agent', model: 'sonnet', turnKey: 'g1' }, f.repo),
      ev({ type: 'tool.call', ts: t + 1000, native: 'postToolUse', turnKey: 'g1', tool: { name: 'Read', category: 'read', useId: 'u1', ok: true } }, f.repo),
      ev({ type: 'tool.call', ts: t + 2000, native: 'postToolUse', turnKey: 'g2', tool: { name: 'Shell', category: 'shell', useId: 'u2', ok: true } }, f.repo),
      ev(
        {
          type: 'tool.failed',
          ts: t + 3000,
          native: 'postToolUseFailure',
          turnKey: 'g2',
          tool: { name: 'Read', category: 'read', useId: 'u3', ok: false, failure: 'timeout' },
        },
        f.repo
      ),
      ev({ type: 'file.edit', ts: t + 4000, native: 'afterFileEdit', turnKey: 'g2', file: { path: 'src/a.ts', op: 'edit', added: 3, removed: 1 } }, f.repo),
      ev({ type: 'file.edit', ts: t + 5000, native: 'afterFileEdit', turnKey: 'g2', file: { path: 'src/a.ts', op: 'edit', added: 2, removed: 0 } }, f.repo),
      ev({ type: 'context.compact', ts: t + 6000, native: 'preCompact', context: { pct: 91 } }, f.repo),
    ]);
    const result = ingestSpool(f.db, { ...base, spoolDir: f.spool });
    expect(result).toMatchObject({ files: 1, events: 7, sessions: 1, duplicates: 0, droppedUnregistered: 0 });
    expect(readdirSync(f.spool)).toEqual([]);
    const [session] = await listSessions(f.db);
    expect(session).toMatchObject({
      targetId: 'cursor',
      nativeId: 'conv-1',
      workspaceId: 'app',
      status: 'running',
      turns: 2,
      toolCalls: 2,
      toolFailures: 1,
      fileEdits: 2,
      model: 'sonnet',
      mode: 'agent',
      contextPeakPct: 91,
      gitBranch: '005-account-address',
      specFeature: '005-account-address',
      rulesVersion: '1.3.0',
      rulesSource: 'none',
      inferred: false,
    });
    const files = await listSessionFiles(f.db, session!.id);
    expect(files).toEqual([expect.objectContaining({ path: 'src/a.ts', edits: 2, added: 5, removed: 1, managed: false })]);
    const events = await listSessionEvents(f.db, session!.id);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const health = await listHookHealth(f.db);
    expect(health.find((row) => row.native === 'afterFileEdit')).toMatchObject({ targetId: 'cursor', workspaceId: 'app', count: 2 });
    closeDatabase(f.db);
  });

  it('exposes cheap change markers for the live stream', async () => {
    const f = fixture();
    const t = NOW - 5 * 60_000;
    const before = sessionsWatermark(f.db);
    writeSpool(f, [
      ev({ type: 'session.start', ts: t, native: 'sessionStart', turnKey: 'g1' }, f.repo),
      ev({ type: 'tool.call', ts: t + 1000, native: 'postToolUse', turnKey: 'g1', tool: { name: 'Read', category: 'read', useId: 'u1', ok: true } }, f.repo),
    ]);
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    const [session] = await listSessions(f.db);
    const mid = sessionsWatermark(f.db);
    expect(mid).not.toBe(before);
    expect(sessionMaxSeq(f.db, session!.id)).toBe(2);
    writeSpool(
      f,
      [
        ev(
          { type: 'tool.call', ts: t + 2000, native: 'postToolUse', turnKey: 'g1', tool: { name: 'Shell', category: 'shell', useId: 'u2', ok: true } },
          f.repo
        ),
      ],
      '20261125-cursor-2.ndjson'
    );
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    expect(sessionsWatermark(f.db)).not.toBe(mid);
    expect(sessionMaxSeq(f.db, session!.id)).toBe(3);
    expect((await listSessionEventsAfter(f.db, session!.id, 2)).map((e) => e.seq)).toEqual([3]);
    expect(await listSessionEventsAfter(f.db, session!.id, 3)).toEqual([]);
  });

  it('drops events from folders that are not registered and stores nothing about them', async () => {
    const f = fixture();
    writeSpool(f, [
      ev({ type: 'file.edit', ts: NOW - 1000, native: 'afterFileEdit', file: { path: 'secret-project/a.ts', op: 'edit' } }, '/somewhere/else/secret-project'),
    ]);
    const result = ingestSpool(f.db, { ...base, spoolDir: f.spool });
    expect(result.droppedUnregistered).toBe(1);
    expect(await listSessions(f.db)).toEqual([]);
    const dump = JSON.stringify(f.db.$sqlite.prepare('SELECT * FROM hook_health').all());
    expect(dump).not.toContain('secret-project');
    closeDatabase(f.db);
  });

  it('registers a git repo that was never synced and records its session once', async () => {
    const f = fixture();
    const fresh = path.join(f.home, 'never-synced');
    mkdirSync(path.join(fresh, '.git'), { recursive: true });
    const t = NOW - 60_000;
    // User-level and workspace-level hook files both fire for one session start and one session end.
    writeSpool(f, [
      ev({ type: 'session.start', ts: t, native: 'sessionStart' }, fresh),
      ev({ type: 'session.start', ts: t + 40, native: 'sessionStart' }, fresh),
      ev({ type: 'session.end', ts: t + 5000, native: 'sessionEnd' }, fresh),
      ev({ type: 'session.end', ts: t + 5030, native: 'sessionEnd' }, fresh),
    ]);
    const result = ingestSpool(f.db, { ...base, spoolDir: f.spool });
    expect(result).toMatchObject({ droppedUnregistered: 0, duplicates: 2, events: 2 });
    const sessions = await listSessions(f.db);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.workspaceId).toBe('never-synced');
    closeDatabase(f.db);
  });

  it('skips duplicates by tool use id and replays of a half-processed spool file', async () => {
    const f = fixture();
    const t = NOW - 60_000;
    const events = [
      ev({ type: 'tool.call', ts: t, native: 'postToolUse', tool: { name: 'Read', category: 'read', useId: 'same' } }, f.repo),
      ev({ type: 'tool.call', ts: t + 10, native: 'postToolUse', tool: { name: 'Read', category: 'read', useId: 'same' } }, f.repo),
      ev({ type: 'turn.stop', ts: t + 20, native: 'stop' }, f.repo),
    ];
    writeSpool(f, events);
    expect(ingestSpool(f.db, { ...base, spoolDir: f.spool })).toMatchObject({ events: 2, duplicates: 1 });
    // A crashed earlier run left the file behind as .done: ingest it again and nothing doubles.
    writeSpool(f, events, '20261125-cursor.ndjson.done');
    const replay = ingestSpool(f.db, { ...base, spoolDir: f.spool });
    expect(replay.events).toBe(0);
    const [session] = await listSessions(f.db);
    expect(session?.toolCalls).toBe(1);
    expect((await listSessionEvents(f.db, session!.id)).length).toBe(2);
    closeDatabase(f.db);
  });

  it('keeps Codex apply_patch edits of the same tool use as separate files', async () => {
    const f = fixture();
    const t = NOW - 60_000;
    const edit = (p: string) =>
      ev({ type: 'file.edit', ts: t, target: 'codex', native: 'PostToolUse', file: { path: p, op: 'edit' }, sessionKey: 'cx' }, f.repo);
    writeSpool(f, [edit('a.ts'), edit('b.ts')]);
    expect(ingestSpool(f.db, { ...base, spoolDir: f.spool }).events).toBe(2);
    closeDatabase(f.db);
  });

  it('counts a Kiro create followed by a save of the same path as one create edit', async () => {
    const f = fixture();
    const t = NOW - 60_000;
    const kiro = (partial: Partial<AgentEvent> & Pick<AgentEvent, 'type' | 'ts'>) => ev({ target: 'kiro', sessionKey: 'k-1', ...partial }, f.repo);
    const file = (op: 'create' | 'edit', p = 'src/a.ts') => ({ path: p, op });
    writeSpool(
      f,
      [
        kiro({ type: 'file.edit', ts: t, native: 'PostFileSave', file: file('edit') }),
        kiro({ type: 'file.edit', ts: t + 50, native: 'PostFileCreate', file: file('create') }),
        kiro({ type: 'file.edit', ts: t + 120, native: 'PostToolUse', file: { ...file('edit'), added: 4, removed: 0 } }),
        kiro({ type: 'file.edit', ts: t + 60_000, native: 'PostFileSave', file: file('edit') }),
        kiro({ type: 'file.edit', ts: t + 60_030, native: 'PostFileSave', file: file('edit', 'src/b.ts') }),
      ],
      '20261125-kiro.ndjson'
    );
    expect(ingestSpool(f.db, { ...base, spoolDir: f.spool })).toMatchObject({ events: 3, duplicates: 2 });
    const [session] = await listSessions(f.db);
    expect(session?.fileEdits).toBe(3);
    const edits = (await listSessionEvents(f.db, session!.id)).filter((event) => event.type === 'file.edit');
    expect(edits.map((event) => [event.path, JSON.parse(event.metaJson ?? '{}').op])).toEqual([
      ['src/a.ts', 'create'],
      ['src/a.ts', 'edit'],
      ['src/b.ts', 'edit'],
    ]);
    expect((await listSessionFiles(f.db, session!.id)).find((row) => row.path === 'src/a.ts')?.edits).toBe(2);
    closeDatabase(f.db);
  });

  it('stores ok and duration of shell events', async () => {
    const f = fixture();
    const t = NOW - 60_000;
    writeSpool(f, [
      ev(
        {
          type: 'shell.exec',
          ts: t,
          native: 'postToolUse',
          shell: { program: 'pnpm', sub: 'test' },
          tool: { name: 'Shell', category: 'shell', ok: false, durationMs: 1500, useId: 'u1' },
        },
        f.repo
      ),
    ]);
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    const [session] = await listSessions(f.db);
    const [row] = (await listSessionEvents(f.db, session!.id)).filter((event) => event.type === 'shell.exec');
    expect(row).toMatchObject({ ok: false, durationMs: 1500 });
    closeDatabase(f.db);
  });

  it('infers sessions from a quiet gap when the tool sends no session id', async () => {
    const f = fixture();
    const t = NOW - 3 * 3600_000;
    const kiro = (ts: number, type: AgentEvent['type']) => ev({ type, ts, target: 'kiro', native: 'PostToolUse', sessionKey: null }, f.repo);
    writeSpool(
      f,
      [kiro(t, 'tool.call'), kiro(t + 5 * 60_000, 'tool.call'), kiro(t + 60 * 60_000, 'tool.call'), kiro(t + 61 * 60_000, 'turn.stop')],
      '20261125-kiro.ndjson'
    );
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    const sessions = await listSessions(f.db);
    expect(sessions).toHaveLength(2);
    expect(sessions.every((s) => s.inferred && s.nativeId === null)).toBe(true);
    // Kiro has no session-end event: an hour of silence closes the session as "ended (no stop event)".
    expect(sessions.every((s) => s.status === 'ended' && s.endReason === 'no-stop-event')).toBe(true);
    expect((await listHookHealth(f.db))[0]?.lastProblem).toBe('missing session_id');
    // A new event 5 minutes later continues the latest inferred session instead of opening a third.
    writeSpool(f, [kiro(t + 66 * 60_000, 'tool.call')], '20261125-kiro.ndjson');
    ingestSpool(f.db, { ...base, spoolDir: f.spool, now: t + 67 * 60_000 });
    const after = await listSessions(f.db);
    expect(after).toHaveLength(2);
    expect(after[0]?.toolCalls).toBe(2);
    expect(after[0]?.status).toBe('running');
    closeDatabase(f.db);
  });

  it('moves a session from running to idle to ended with the clock, and honours session.end and errors', async () => {
    const f = fixture();
    const t = NOW - 31 * 60_000;
    writeSpool(f, [
      ev({ type: 'tool.call', ts: t, sessionKey: 'idle-one' }, f.repo),
      ev({ type: 'tool.call', ts: NOW - 5000, sessionKey: 'done-one' }, f.repo),
      ev({ type: 'session.end', ts: NOW - 1000, sessionKey: 'done-one', end: { reason: 'completed' } }, f.repo),
      ev({ type: 'turn.error', ts: NOW - 2000, sessionKey: 'bad-one' }, f.repo),
    ]);
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    const status = Object.fromEntries((await listSessions(f.db)).map((s) => [s.nativeId, s.status]));
    expect(status).toEqual({ 'idle-one': 'idle', 'done-one': 'ended', 'bad-one': 'error' });
    // Cursor sends sessionEnd on a normal close, so a lost one is assumed only after a day of silence.
    ingestSpool(f.db, { ...base, spoolDir: f.spool, now: NOW + 3 * 3600_000 });
    expect((await listSessions(f.db)).find((s) => s.nativeId === 'idle-one')?.status).toBe('idle');
    ingestSpool(f.db, { ...base, spoolDir: f.spool, now: NOW + 25 * 3600_000 });
    expect((await listSessions(f.db)).find((s) => s.nativeId === 'idle-one')).toMatchObject({ status: 'ended', endReason: 'no-stop-event' });
    closeDatabase(f.db);
  });

  it('creates a session from a lone stop event of an unknown conversation, and clears `error` once a later turn runs', async () => {
    const f = fixture();
    // Yesterday's failed turn is the first thing ACC sees of this conversation.
    writeSpool(f, [ev({ type: 'turn.error', native: 'stop', ts: NOW - DAY, sessionKey: 'resumed' }, f.repo)]);
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    expect(await listSessions(f.db)).toMatchObject([{ nativeId: 'resumed', status: 'error', inferred: false }]);
    // The user reopens the chat: a new prompt and a completed turn land in the same session.
    writeSpool(
      f,
      [
        ev({ type: 'turn.start', native: 'beforeSubmitPrompt', ts: NOW - 4000, sessionKey: 'resumed' }, f.repo),
        ev({ type: 'turn.stop', native: 'stop', ts: NOW - 1000, sessionKey: 'resumed' }, f.repo),
      ],
      '20261125-cursor-2.ndjson'
    );
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    const sessions = await listSessions(f.db);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.status).toBe('running');
    closeDatabase(f.db);
  });

  it('flags managed and locked edits and records agent-session drift with the session id', async () => {
    const f = fixture();
    const rel = '.cursor/rules/acc/line-endings.mdc';
    writeFileSync(path.join(f.repo, rel), 'edited by the agent\n');
    f.db.$sqlite
      .prepare(
        "INSERT INTO managed_files (workspace_id, path, target_id, sync_run_id, scope, hash, status) VALUES ('app', ?, 'cursor', 'r1', 'workspace', ?, 'managed')"
      )
      .run(rel, contentHash('original\n'));
    f.db.$sqlite
      .prepare(
        "INSERT INTO managed_files (workspace_id, path, target_id, sync_run_id, scope, hash, status) VALUES ('app', '.cursor/rules/acc/other.mdc', 'cursor', 'r1', 'workspace', 'h', 'managed')"
      )
      .run();
    const t = NOW - 60_000;
    writeSpool(f, [
      ev({ type: 'file.edit', ts: t, native: 'afterFileEdit', file: { path: rel, op: 'edit', added: 1, removed: 1 } }, f.repo),
      ev({ type: 'file.edit', ts: t + 1000, native: 'afterFileEdit', file: { path: rel, op: 'edit', added: 1, removed: 0 } }, f.repo),
      ev({ type: 'file.edit', ts: t + 2000, native: 'afterFileEdit', file: { path: '.cursor/rules/acc/other.mdc', op: 'edit' } }, f.repo),
    ]);
    ingestSpool(f.db, { ...base, spoolDir: f.spool, isLocked: (_ws, p) => p === rel });
    const [session] = await listSessions(f.db, { locked: true });
    expect(session).toMatchObject({ lockedEdits: 2, managedEdits: 3 });
    const files = await listSessionFiles(f.db, session!.id);
    expect(files.find((file) => file.path === rel)).toMatchObject({ managed: true, locked: true, edits: 2 });
    const drift = f.db.$sqlite.prepare("SELECT * FROM drift_events WHERE detected_by = 'agent-session' ORDER BY path").all() as Record<string, unknown>[];
    expect(drift).toHaveLength(2);
    expect(drift[0]).toMatchObject({
      workspace_id: 'app',
      path: rel,
      session_id: session!.id,
      expected_hash: contentHash('original\n'),
      actual_hash: contentHash('edited by the agent\n'),
      resolved_at: null,
    });
    expect(
      (await listSessionEvents(f.db, session!.id))
        .map((e) => e.type)
        .filter((type) => type.startsWith('policy.'))
        .sort()
    ).toEqual(['policy.locked_edit', 'policy.locked_edit', 'policy.managed_edit', 'policy.managed_edit', 'policy.managed_edit']);
    closeDatabase(f.db);
  });

  it('sets the rules badge: mcp beats files beats none, and pairs mcp_calls with hook events', async () => {
    const f = fixture();
    const t = NOW - 60_000;
    const callId = logMcpCall(f.db, {
      tool: 'get_rules',
      argKeys: ['paths'],
      artifactIds: ['line-endings'],
      clientName: 'cursor-vscode',
      workspaceId: 'app',
      ts: t + 1200,
    });
    const farId = logMcpCall(f.db, { tool: 'get_rules', clientName: 'cursor-vscode', workspaceId: 'app', ts: t + 60_000 });
    writeSpool(f, [
      ev({ type: 'session.start', ts: t, sessionKey: 'with-mcp' }, f.repo),
      ev(
        { type: 'mcp.call', ts: t + 1000, native: 'afterMCPExecution', sessionKey: 'with-mcp', mcp: { server: 'acc', tool: 'get_rules', argKeys: ['paths'] } },
        f.repo
      ),
      ev({ type: 'mcp.call', ts: t + 2000, native: 'afterMCPExecution', sessionKey: 'other-server', mcp: { server: 'figma', tool: 'get_rules' } }, f.repo),
      ev({ type: 'session.start', ts: t, sessionKey: 'plain' }, f.repo),
    ]);
    const result = ingestSpool(f.db, { ...base, spoolDir: f.spool });
    expect(result.matchedMcpCalls).toBe(1);
    const sessions = Object.fromEntries((await listSessions(f.db)).map((s) => [s.nativeId, s]));
    expect(sessions['with-mcp']?.rulesSource).toBe('mcp');
    expect(sessions['with-mcp']?.mcpCalls).toBe(1);
    expect(sessions['plain']?.rulesSource).toBe('none');
    const calls = f.db.$sqlite.prepare('SELECT id, session_id FROM mcp_calls').all() as { id: string; session_id: string | null }[];
    expect(calls.find((c) => c.id === callId)?.session_id).toBe(sessions['with-mcp']!.id);
    expect(calls.find((c) => c.id === farId)?.session_id).toBeNull();
    const fetched = (await listSessionEvents(f.db, sessions['with-mcp']!.id)).find((e) => e.type === 'rules.fetched');
    expect(JSON.parse(fetched!.metaJson!)).toMatchObject({ artifactIds: ['line-endings'] });
    // Rules in repo: a managed file of the same tool lifts "none" to "files".
    f.db.$sqlite
      .prepare(
        "INSERT INTO managed_files (workspace_id, path, target_id, sync_run_id, scope, hash, status) VALUES ('app', 'a', 'cursor', 'r1', 'workspace', 'h', 'managed')"
      )
      .run();
    writeSpool(f, [ev({ type: 'session.start', ts: t + 5000, sessionKey: 'plain-2' }, f.repo)]);
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    expect((await listSessions(f.db)).find((s) => s.nativeId === 'plain-2')?.rulesSource).toBe('files');
    expect(await sessionKpis(f.db, new Date(NOW - DAY))).toMatchObject({ sessions: 4, withRules: 2 });
    closeDatabase(f.db);
  });

  it('maps a git worktree and a subfolder of a workspace onto the registered workspace', async () => {
    const f = fixture();
    const sub = path.join(f.repo, 'apps', 'web');
    const worktree = path.join(f.home, 'wt');
    mkdirSync(path.join(f.repo, '.git', 'worktrees', 'wt'), { recursive: true });
    mkdirSync(worktree, { recursive: true });
    writeFileSync(path.join(worktree, '.git'), `gitdir: ${path.join(f.repo, '.git', 'worktrees', 'wt')}\n`);
    writeSpool(f, [
      ev({ type: 'file.edit', ts: NOW - 3000, native: 'afterFileEdit', sessionKey: 'sub', file: { path: 'src/x.ts', op: 'edit' } }, sub),
      ev({ type: 'tool.call', ts: NOW - 2000, native: 'postToolUse', sessionKey: 'wt' }, worktree),
    ]);
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    const sessions = await listSessions(f.db);
    expect(sessions.map((s) => s.workspaceId)).toEqual(['app', 'app']);
    const sub1 = sessions.find((s) => s.nativeId === 'sub')!;
    expect((await listSessionFiles(f.db, sub1.id))[0]?.path).toBe('apps/web/src/x.ts');
    closeDatabase(f.db);
  });

  it('never stores prompt-like content: only allowlisted columns reach the database', async () => {
    const f = fixture();
    const poisoned = {
      ...ev({ type: 'tool.call', ts: NOW - 1000, tool: { name: 'Read', category: 'read' } }, f.repo),
      prompt: 'ACC_SECRET_SENTINEL',
      tool_input: 'ACC_SECRET_SENTINEL',
    };
    writeSpool(f, [poisoned as AgentEvent]);
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    const dump =
      JSON.stringify(f.db.$sqlite.prepare('SELECT * FROM agent_events').all()) + JSON.stringify(f.db.$sqlite.prepare('SELECT * FROM agent_sessions').all());
    expect(dump).not.toContain('ACC_SECRET_SENTINEL');
    closeDatabase(f.db);
  });

  it('counts malformed lines without failing', async () => {
    const f = fixture();
    mkdirSync(f.spool, { recursive: true });
    writeFileSync(path.join(f.spool, '20261125-cursor.ndjson'), `not json\n${JSON.stringify(ev({ type: 'tool.call', ts: NOW - 1000 }, f.repo))}\n{"v":2}\n`);
    expect(ingestSpool(f.db, { ...base, spoolDir: f.spool })).toMatchObject({ events: 1, malformed: 2 });
    closeDatabase(f.db);
  });

  it('keeps a line a hook appended after the file was read', async () => {
    const f = fixture();
    writeSpool(f, [ev({ type: 'tool.call', ts: NOW - 2000 }, f.repo)]);
    let injected = false;
    const original = f.db.$sqlite.prepare.bind(f.db.$sqlite);
    (f.db.$sqlite as unknown as { prepare: DatabaseSync['prepare'] }).prepare = ((sql: string) => {
      // After the claim (rename) the late hook still writes to the old inode, which is now the .done file.
      if (!injected && sql.startsWith('SELECT id, path FROM workspaces')) {
        injected = true;
        const done = readdirSync(f.spool).find((name) => name.endsWith('.done'))!;
        setTimeout(() => undefined, 0);
        writeFileSync(
          path.join(f.spool, done),
          `${readFileSync(path.join(f.spool, done), 'utf8')}${JSON.stringify(ev({ type: 'tool.call', ts: NOW - 1000 }, f.repo))}\n`
        );
      }
      return original(sql);
    }) as DatabaseSync['prepare'];
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    const [session] = await listSessions(f.db);
    expect(session?.toolCalls).toBe(2);
    expect(existsSync(f.spool) ? readdirSync(f.spool) : []).toEqual([]);
    closeDatabase(f.db);
  });
});

describe('retention', () => {
  it('keeps data at 179 days, removes it at 181 days, and clears drift rows tied to removed sessions', async () => {
    const f = fixture();
    const at = (days: number) => new Date(NOW - days * DAY).toISOString();
    const s = f.db.$sqlite;
    for (const [id, days] of [
      ['young', 179],
      ['old', 181],
    ] as const) {
      s.prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status) VALUES (?, 'cursor', ?, 'app', 'm1', ?, ?, 'ended')"
      ).run(id, id, at(days), at(days));
      s.prepare("INSERT INTO agent_events (id, session_id, seq, ts, type, native) VALUES (?, ?, 1, ?, 'tool.call', 'x')").run(`e-${id}`, id, at(days));
      s.prepare("INSERT INTO agent_session_files (session_id, path, edits, first_at, last_at) VALUES (?, 'a', 1, ?, ?)").run(id, at(days), at(days));
      s.prepare(
        "INSERT INTO drift_events (id, workspace_id, machine_id, path, expected_hash, detected_by, session_id) VALUES (?, 'app', 'm1', 'a', 'h', 'agent-session', ?)"
      ).run(`d-${id}`, id);
      s.prepare("INSERT INTO mcp_calls (id, ts, tool) VALUES (?, ?, 'get_rules')").run(`m-${id}`, at(days));
    }
    s.prepare(
      "INSERT INTO drift_events (id, workspace_id, machine_id, path, expected_hash, detected_by) VALUES ('keep', 'app', 'm1', 'a', 'h', 'detected')"
    ).run();
    s.prepare("INSERT INTO hook_health (target_id, workspace_id, native, count) VALUES ('cursor', 'app', 'stop', 3)").run();
    const result = pruneTelemetry(f.db, { now: NOW });
    expect(result).toEqual({ sessions: 1, events: 1, files: 1, mcpCalls: 1, driftEvents: 1 });
    expect((await listSessions(f.db)).map((x) => x.id)).toEqual(['young']);
    expect((s.prepare('SELECT id FROM drift_events ORDER BY id').all() as { id: string }[]).map((r) => r.id)).toEqual(['d-young', 'keep']);
    expect((s.prepare('SELECT COUNT(*) AS n FROM hook_health').get() as { n: number }).n).toBe(1);
    expect(await getSession(f.db, 'old')).toBeNull();
    closeDatabase(f.db);
  });

  it('deletes in batches of 5000 and frees pages afterwards', () => {
    const f = fixture();
    const s = f.db.$sqlite;
    s.exec(
      "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status) VALUES ('s', 'cursor', 's', 'app', 'm1', '2020-01-01T00:00:00Z', '2020-01-01T00:00:00Z', 'ended')"
    );
    s.exec('BEGIN');
    const insert = s.prepare(
      "INSERT INTO agent_events (id, session_id, seq, ts, type, native, meta_json) VALUES (?, 's', ?, '2020-01-01T00:00:00Z', 'tool.call', 'x', ?)"
    );
    for (let i = 0; i < 12_000; i += 1) insert.run(`e${i}`, i, 'x'.repeat(200));
    s.exec('COMMIT');
    const before = (s.prepare('PRAGMA page_count').get() as { page_count: number }).page_count;
    expect(pruneTelemetry(f.db, { now: NOW }).events).toBe(12_000);
    const after = (s.prepare('PRAGMA page_count').get() as { page_count: number }).page_count;
    expect(after).toBeLessThan(before);
    closeDatabase(f.db);
  });

  it('runs from ingest at most once a day and `all` wipes everything', async () => {
    const f = fixture();
    const old = new Date(NOW - 200 * DAY).toISOString();
    f.db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status) VALUES ('o', 'cursor', 'o', 'app', 'm1', ?, ?, 'ended')"
      )
      .run(old, old);
    const first = ingestSpool(f.db, { spoolDir: f.spool, machineId: 'm1', now: NOW });
    expect(first.pruned?.sessions).toBe(1);
    expect(existsSync(path.join(f.home, 'prune.stamp'))).toBe(true);
    f.db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status) VALUES ('o2', 'cursor', 'o2', 'app', 'm1', ?, ?, 'ended')"
      )
      .run(old, old);
    expect(ingestSpool(f.db, { spoolDir: f.spool, machineId: 'm1', now: NOW + 3600_000 }).pruned).toBeNull();
    expect(ingestSpool(f.db, { spoolDir: f.spool, machineId: 'm1', now: NOW + 25 * 3600_000 }).pruned?.sessions).toBe(1);
    writeSpool(f, [ev({ type: 'tool.call', ts: NOW }, f.repo)]);
    ingestSpool(f.db, { ...base, spoolDir: f.spool });
    expect(pruneTelemetry(f.db, { all: true }).sessions).toBe(1);
    expect(await listSessions(f.db)).toEqual([]);
    closeDatabase(f.db);
  });
});

describe('files changed through the shell', () => {
  it('fills Files touched from git at the end of a turn, marks it edits = 0 and keeps hook rows', async () => {
    const f = fixture();
    const t = NOW - 5 * 60_000;
    const queries: unknown[] = [];
    const gitFiles = (query: unknown) => {
      queries.push(query);
      return [
        { path: '.worktrees/x/a.ts', added: 4, removed: 1, at: t + 3000 },
        { path: 'src/hook.ts', added: 9, removed: 9, at: t + 3000 },
      ];
    };
    writeSpool(f, [
      ev({ type: 'session.start', ts: t, native: 'agentSpawn', target: 'kiro', sessionKey: 'k1' }, f.repo),
      ev(
        {
          type: 'file.edit',
          ts: t + 1000,
          native: 'postToolUse',
          target: 'kiro',
          sessionKey: 'k1',
          file: { path: 'src/hook.ts', op: 'edit', added: 2, removed: 0 },
        },
        f.repo
      ),
      ev({ type: 'shell.exec', ts: t + 2000, native: 'postToolUse', target: 'kiro', sessionKey: 'k1', shell: { program: 'git', sub: 'commit' } }, f.repo),
      ev({ type: 'turn.stop', ts: t + 3000, native: 'stop', target: 'kiro', sessionKey: 'k1' }, f.repo),
    ]);
    ingestSpool(f.db, { ...base, spoolDir: f.spool, gitFiles });
    expect(queries).toEqual([expect.objectContaining({ repo: f.repo, committed: true })]);
    const [session] = await listSessions(f.db);
    const files = await listSessionFiles(f.db, session!.id);
    expect(files.map((x) => [x.path, x.edits, x.added])).toEqual(
      expect.arrayContaining([
        ['.worktrees/x/a.ts', 0, 4],
        ['src/hook.ts', 1, 2],
      ])
    );
    // A later turn that finds fewer files drops the git-only rows that are gone.
    writeSpool(f, [ev({ type: 'turn.stop', ts: t + 20_000, native: 'stop', target: 'kiro', sessionKey: 'k1' }, f.repo)], '20261125-kiro2.ndjson');
    ingestSpool(f.db, { ...base, spoolDir: f.spool, gitFiles: () => [] });
    expect((await listSessionFiles(f.db, session!.id)).map((x) => x.path)).toEqual(['src/hook.ts']);
    closeDatabase(f.db);
  });
});

describe('migration', () => {
  it('adds drift_events.session_id to a database created before Phase 1', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-mig-'));
    const file = path.join(home, 'acc.db');
    const legacy = new DatabaseSync(file);
    legacy.exec(
      'CREATE TABLE drift_events (id text PRIMARY KEY NOT NULL, workspace_id text NOT NULL, machine_id text NOT NULL, path text NOT NULL, expected_hash text NOT NULL, actual_hash text, detected_by text NOT NULL, resolved_at text);'
    );
    legacy.exec("INSERT INTO drift_events VALUES ('d', 'w', 'm', 'p', 'h', NULL, 'detected', NULL)");
    legacy.close();
    const db = openDatabase(file);
    expect(db.$sqlite.prepare('SELECT session_id FROM drift_events').all()).toEqual([{ session_id: null }]);
    expect(db.$sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'agent_sessions'").all()).toHaveLength(1);
    closeDatabase(db);
    closeDatabase(openDatabase(file));
  });
});
