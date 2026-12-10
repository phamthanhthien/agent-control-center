import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@acc/core';
import {
  AcpRecorder,
  cancelAcpPermissions,
  closeDatabase,
  createAcpPermission,
  decideAcpPermission,
  getAcpPermission,
  getSession,
  ingestSpool,
  listAcpPermissions,
  listOpenAcpSessions,
  listSessionEvents,
  listSessionFiles,
  normalizeDiff,
  openDatabase,
  pendingAcpPermissionCount,
  readSessionContent,
  toolPending,
} from '../index.js';

const NOW = Date.parse('2026-12-01T05:00:00.000Z');
const OPTIONS = [
  { optionId: 'allow_once', name: 'Yes', kind: 'allow_once' },
  { optionId: 'reject_once', name: 'No', kind: 'reject_once' },
];

function setup() {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-acp-db-'));
  const file = path.join(home, 'acc.db');
  const db = openDatabase(file);
  return { home, file, db };
}

function start(db: ReturnType<typeof openDatabase>, home: string) {
  return AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId: 'native-1', cwd: '/work/app', now: NOW });
}

describe('acp_permissions table (migration)', () => {
  it('exists on a new database and is created again on one that lacks it', () => {
    const { file, db } = setup();
    const columns = (d: typeof db) => (d.$sqlite.prepare('PRAGMA table_info(acp_permissions)').all() as { name: string }[]).map((c) => c.name);
    expect(columns(db)).toEqual(expect.arrayContaining(['id', 'session_id', 'tool_call_id', 'status', 'decision', 'options_json']));
    db.$sqlite.exec('DROP TABLE acp_permissions');
    closeDatabase(db);
    const again = openDatabase(file);
    expect(columns(again).length).toBeGreaterThan(5);
    // Opening it a third time changes nothing.
    closeDatabase(again);
    const third = openDatabase(file);
    expect(columns(third).length).toBeGreaterThan(5);
    closeDatabase(third);
  });

  it('only accepts known statuses and decisions', () => {
    const { db } = setup();
    const insert = (status: string, decision: string | null) =>
      db.$sqlite
        .prepare(
          "INSERT INTO acp_permissions (id, session_id, tool_call_id, title, options_json, status, decision, requested_at) VALUES (?, 's', 't', 'x', '[]', ?, ?, 'now')"
        )
        .run(`${status}${decision}`, status, decision);
    expect(() => insert('pending', null)).not.toThrow();
    expect(() => insert('maybe', null)).toThrow();
    expect(() => insert('allowed', 'always')).toThrow();
    closeDatabase(db);
  });
});

describe('AcpRecorder', () => {
  it('writes a session that the Sessions list reads: prompt, tool call with diff, reply, stop', async () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.prompt('Create hello.txt with hi', NOW + 1000);
    rec.tool(
      { id: 'tc1', name: 'write', kind: 'edit', ok: true, diffs: [{ path: '/work/app/hello.txt', oldText: null, newText: 'hi' }], durationMs: 40 },
      NOW + 2000
    );
    rec.reply('Created hello.txt.', NOW + 3000);
    rec.stop('end_turn', NOW + 4000);

    const session = await getSession(db, rec.id);
    expect(session).toMatchObject({
      source: 'acp',
      targetId: 'kiro',
      nativeId: 'native-1',
      surface: 'cli',
      turns: 1,
      toolCalls: 1,
      fileEdits: 1,
      toolFailures: 0,
      status: 'idle',
    });
    expect(session?.title).toBe('Create hello.txt with hi');

    const events = await listSessionEvents(db, rec.id);
    expect(events.map((e) => e.type)).toEqual(['session.start', 'turn.start', 'tool.call', 'file.edit', 'agent.reply', 'turn.stop']);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6]);
    const edit = events.find((e) => e.type === 'file.edit');
    expect(edit?.path).toBe('hello.txt');
    expect(JSON.parse(edit?.metaJson ?? '{}')).toMatchObject({ op: 'create', added: 1, removed: 0, useId: 'tc1', turn: 'a1' });

    const files = await listSessionFiles(db, rec.id);
    expect(files.map((f) => [f.path, f.edits, f.added])).toEqual([['hello.txt', 1, 1]]);

    const content = readSessionContent(db, home, rec.id);
    expect(content.map((c) => c.kind)).toEqual(['prompt', 'edit', 'reply']);
    expect(content[0]?.text).toBe('Create hello.txt with hi');
    expect(content[1]?.files?.[0]).toMatchObject({ path: 'hello.txt', op: 'create' });
    closeDatabase(db);
  });

  it('records a shell call with its program and a failed call as tool.failed', async () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.prompt('run it', NOW + 1000);
    rec.tool(
      {
        id: 'tc2',
        name: 'shell',
        kind: 'execute',
        ok: false,
        command: 'git status --short',
        input: { command: 'git status --short' },
        output: 'exit status: 1\nfatal',
      },
      NOW + 2000
    );
    const events = await listSessionEvents(db, rec.id);
    expect(events.map((e) => e.type)).toEqual(['session.start', 'turn.start', 'tool.call', 'shell.exec', 'tool.failed']);
    expect(JSON.parse(events[3]?.metaJson ?? '{}')).toMatchObject({ program: 'git', sub: 'status' });
    expect((await getSession(db, rec.id))?.toolFailures).toBe(1);
    expect(readSessionContent(db, home, rec.id).find((c) => c.kind === 'shell')?.command).toBe('git status --short');
    closeDatabase(db);
  });

  it('redacts secrets before anything is stored', () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.prompt('use token ghp_abcdefghijklmnopqrstuvwxyz0123456789ab', NOW + 1000);
    const text = readSessionContent(db, home, rec.id)[0]?.text ?? '';
    expect(text).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789ab');
    closeDatabase(db);
  });

  it('ends a session once, closes an open turn first and keeps the reason', async () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.prompt('hello', NOW + 1000);
    rec.end('user', NOW + 2000);
    const events = await listSessionEvents(db, rec.id);
    expect(events.map((e) => e.type)).toEqual(['session.start', 'turn.start', 'turn.stop', 'session.end']);
    const session = await getSession(db, rec.id);
    expect(session).toMatchObject({ status: 'ended', endReason: 'user' });
    expect(session?.endedAt).toBe(new Date(NOW + 2000).toISOString());
    expect(listOpenAcpSessions(db)).toEqual([]);
    closeDatabase(db);
  });

  it('marks a failed turn as error', async () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.prompt('boom', NOW + 1000);
    rec.error('agent exited with code 1', NOW + 2000);
    expect((await getSession(db, rec.id))?.status).toBe('error');
    expect((await listSessionEvents(db, rec.id)).at(-1)?.type).toBe('turn.error');
    closeDatabase(db);
  });

  it('lists open ACP sessions only', () => {
    const { home, db } = setup();
    const rec = start(db, home);
    db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, workspace_id, machine_id, started_at, last_event_at, status) VALUES ('hook-1', 'kiro', 'app', 'm1', 'a', 'a', 'running')"
      )
      .run();
    expect(listOpenAcpSessions(db).map((s) => s.id)).toEqual([rec.id]);
    closeDatabase(db);
  });
});

describe('toolPending', () => {
  it('maps the ACP kind to a category and keeps one file.edit per diff', () => {
    const rows = toolPending(
      {
        id: 'x',
        name: 'write',
        kind: 'edit',
        ok: true,
        diffs: [
          { path: '/work/app/a.ts', oldText: 'one\n', newText: 'one\ntwo\n' },
          { path: '/work/app/b.ts', oldText: null, newText: 'b' },
        ],
      },
      '/work/app',
      'a1'
    );
    expect(rows.map((r) => [r.type, r.path ?? null, r.category])).toEqual([
      ['tool.call', null, 'write'],
      ['file.edit', 'a.ts', 'write'],
      ['file.edit', 'b.ts', 'write'],
    ]);
    expect(rows[1]?.meta).toMatchObject({ op: 'edit', added: 2, removed: 1 });
    expect(rows[2]?.meta).toMatchObject({ op: 'create' });
  });

  it('keeps only the path of a key file', () => {
    const rows = toolPending(
      { id: 'k', name: 'write', kind: 'edit', ok: true, diffs: [{ path: '/work/app/.env', oldText: null, newText: 'SECRET=1' }] },
      '/work/app',
      'a1'
    );
    expect(rows[1]?.content?.edits?.[0]).toEqual({ path: '.env', op: 'create', redacted: true });
  });

  it('shows a path outside the folder without its directory', () => {
    const rows = toolPending(
      { id: 'o', name: 'write', kind: 'edit', ok: true, diffs: [{ path: '/etc/hosts', oldText: 'a', newText: 'b' }] },
      '/work/app',
      'a1'
    );
    expect(rows[1]?.path).toBe('<outside>/hosts');
  });
});

describe('normalizeDiff', () => {
  it('reads a Kiro diff as is', () => {
    expect(normalizeDiff({ oldText: null, newText: 'hi' })).toEqual({ new: 'hi', created: true });
    expect(normalizeDiff({ oldText: 'a', newText: 'b' })).toEqual({ old: 'a', new: 'b', created: false });
  });

  it('strips the header lines Cursor puts into a created file', () => {
    expect(normalizeDiff({ oldText: '-- /dev/null', newText: '++ b//tmp/x/hello.txt\nhi' })).toEqual({ new: 'hi', created: true });
  });
});

describe('permissions', () => {
  it('stores a request, answers it once and counts the pending ones', () => {
    const { home, db } = setup();
    const rec = start(db, home);
    const id = createAcpPermission(db, {
      sessionId: rec.id,
      toolCallId: 'tc1',
      title: 'Creating hello.txt',
      kind: 'edit',
      detail: 'hello.txt',
      options: OPTIONS,
      now: NOW,
    });
    expect(pendingAcpPermissionCount(db)).toBe(1);
    expect(getAcpPermission(db, id)).toMatchObject({ status: 'pending', decision: null, options: OPTIONS });

    expect(decideAcpPermission(db, id, 'allow_once', 'web', NOW + 1000)).toBe(true);
    // A second tab (or the CLI) answering later does not overwrite the first answer.
    expect(decideAcpPermission(db, id, 'reject', 'cli', NOW + 2000)).toBe(false);
    expect(getAcpPermission(db, id)).toMatchObject({ status: 'allowed', decision: 'allow_once', decidedBy: 'web' });
    expect(pendingAcpPermissionCount(db)).toBe(0);
    closeDatabase(db);
  });

  it('records a request the policy answered at once and keeps it out of the pending count', () => {
    const { home, db } = setup();
    const rec = start(db, home);
    createAcpPermission(db, {
      sessionId: rec.id,
      toolCallId: 'tc1',
      title: 'Read a.ts',
      kind: 'read',
      options: OPTIONS,
      decided: { decision: 'allow_once', by: 'policy' },
    });
    expect(pendingAcpPermissionCount(db)).toBe(0);
    expect(listAcpPermissions(db, { sessionId: rec.id })[0]).toMatchObject({ status: 'allowed', decidedBy: 'policy' });
    closeDatabase(db);
  });

  it('cancels the open requests of a stopped session and leaves other sessions alone', () => {
    const { home, db } = setup();
    const rec = start(db, home);
    createAcpPermission(db, { sessionId: rec.id, toolCallId: 'a', title: 'a', options: OPTIONS });
    createAcpPermission(db, { sessionId: rec.id, toolCallId: 'b', title: 'b', options: OPTIONS });
    createAcpPermission(db, { sessionId: 'other', toolCallId: 'c', title: 'c', options: OPTIONS });
    expect(cancelAcpPermissions(db, rec.id, 'stop')).toBe(2);
    expect(listAcpPermissions(db, { status: 'pending' }).map((p) => p.sessionId)).toEqual(['other']);
    expect(listAcpPermissions(db, { status: 'cancelled' })).toHaveLength(2);
    closeDatabase(db);
  });

  it('redacts a secret in the title and detail', () => {
    const { db } = setup();
    const id = createAcpPermission(db, {
      sessionId: 's',
      toolCallId: 't',
      title: 'curl -H "Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789ab"',
      detail: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789ab',
      options: OPTIONS,
    });
    const row = getAcpPermission(db, id);
    expect(`${row?.title} ${row?.detail}`).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789ab');
    closeDatabase(db);
  });
});

describe('running tool calls', () => {
  it('updates the running row in place when the call ends', async () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.prompt('go', NOW + 1);
    rec.toolStart({ id: 't1', name: 'bash', kind: 'execute' }, NOW + 2);
    let events = await listSessionEvents(db, rec.id);
    const running = events.find((e) => e.type === 'tool.call')!;
    expect(running.ok).toBeNull();
    expect(JSON.parse(running.metaJson!)).toMatchObject({ useId: 't1', running: true });
    rec.toolStart({ id: 't1', name: 'bash', kind: 'execute' }, NOW + 3);
    expect((await listSessionEvents(db, rec.id)).filter((e) => e.type === 'tool.call')).toHaveLength(1);
    rec.tool({ id: 't1', name: 'bash', kind: 'execute', ok: true, command: 'ls', output: 'a', durationMs: 40 }, NOW + 50);
    events = await listSessionEvents(db, rec.id);
    const calls = events.filter((e) => e.type === 'tool.call');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ id: running.id, seq: running.seq, ok: true, durationMs: 40 });
    expect(JSON.parse(calls[0]!.metaJson!).running).toBeUndefined();
    expect(events.some((e) => e.type === 'shell.exec')).toBe(true);
    const session = await getSession(db, rec.id);
    expect(session?.toolCalls).toBe(1);
    closeDatabase(db);
  });

  it('a call that failed updates the same row and adds the failure', async () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.prompt('go', NOW + 1);
    rec.toolStart({ id: 't2', name: 'write', kind: 'edit' }, NOW + 2);
    rec.tool({ id: 't2', name: 'write', kind: 'edit', ok: false, output: 'denied' }, NOW + 3);
    const events = await listSessionEvents(db, rec.id);
    expect(events.filter((e) => e.type === 'tool.call')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'tool.failed')).toHaveLength(1);
    expect(events.find((e) => e.type === 'tool.call')?.ok).toBe(false);
    closeDatabase(db);
  });
});

describe('a hook and ACP on the same native id', () => {
  function hookSetup() {
    const { home, db } = setup();
    const repo = path.join(home, 'repo');
    mkdirSync(path.join(repo, '.git'), { recursive: true });
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run(repo);
    const hook = (type: string, ts: number): AgentEvent =>
      ({ v: 1, target: 'kiro', surface: 'cli', native: 'agentSpawn', sessionKey: 'native-1', root: repo, type, ts }) as AgentEvent;
    const send = (events: AgentEvent[], name: string) => {
      const spool = path.join(home, 'spool');
      mkdirSync(spool, { recursive: true });
      writeFileSync(path.join(spool, name), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`);
      ingestSpool(db, { machineId: 'm1', now: NOW + 60_000, autoPrune: false, spoolDir: spool });
    };
    return { home, db, hook, send };
  }

  it('reuses the row a hook created first, marks it acp and continues its events', async () => {
    const { home, db, hook, send } = hookSetup();
    send([hook('session.start', NOW - 1000)], '20261201-kiro.ndjson');
    const before = db.$sqlite.prepare('SELECT id, source FROM agent_sessions').all() as { id: string; source: string | null }[];
    expect(before).toHaveLength(1);
    expect(before[0]?.source).toBeNull();
    const lastSeq = (db.$sqlite.prepare('SELECT MAX(seq) AS m FROM agent_events').get() as { m: number }).m;

    const rec = start(db, home);
    expect(rec.id).toBe(before[0]?.id);
    rec.prompt('hello', NOW + 1000);
    rec.reply('hi', NOW + 2000);
    rec.stop('end_turn', NOW + 3000);

    const rows = db.$sqlite.prepare('SELECT id, source, origin_path AS origin FROM agent_sessions').all() as { source: string; origin: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'acp', origin: '/work/app' });
    const events = await listSessionEvents(db, rec.id);
    const seqs = events.map((e) => e.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(Math.min(...events.filter((e) => e.type === 'turn.start').map((e) => e.seq))).toBeGreaterThan(lastSeq);
    closeDatabase(db);
  });

  it('keeps source acp when the hook arrives after ACP inserted the row', () => {
    const { home, db, hook, send } = hookSetup();
    const rec = start(db, home);
    rec.prompt('hello', NOW + 1000);
    send([hook('prompt.submit', NOW + 2000), hook('turn.stop', NOW + 3000)], '20261201-kiro.ndjson');
    const rows = db.$sqlite.prepare('SELECT source FROM agent_sessions').all() as { source: string | null }[];
    expect(rows).toEqual([{ source: 'acp' }]);
    closeDatabase(db);
  });

  it('shows a prompt once when kiro-cli also fires its userPromptSubmit hook for the same chat', async () => {
    const { home, db, hook, send } = hookSetup();
    const rec = start(db, home);
    rec.prompt('check status', NOW + 1000);
    rec.toolStart({ id: 't1', name: 'shell', kind: 'execute' }, NOW + 1500);
    send(
      [hook('turn.start', NOW + 1060), { ...hook('tool.call', NOW + 1600), tool: { name: 'shell', category: 'shell', ok: true } } as AgentEvent],
      '20261201-kiro.ndjson'
    );
    rec.prompt('second', NOW + 5000);
    const events = await listSessionEvents(db, rec.id);
    expect(events.filter((e) => e.type === 'turn.start')).toHaveLength(2);
    expect(events.filter((e) => e.type === 'tool.call')).toHaveLength(1);
    const seqs = events.map((e) => e.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect((await getSession(db, rec.id))?.turns).toBe(2);
    closeDatabase(db);
  });
});

describe('AcpRecorder.usage', () => {
  const row = (db: ReturnType<typeof openDatabase>, id: string) =>
    db.$sqlite.prepare('SELECT context_peak_pct AS peak, cost_amount AS amount, cost_currency AS currency FROM agent_sessions WHERE id = ?').get(id);

  it('keeps the highest context fill and the latest reported cost', () => {
    const { home, db } = setup();
    const rec = start(db, home);
    expect(row(db, rec.id)).toEqual({ peak: null, amount: null, currency: null });
    rec.usage({ used: 500, size: 1000, cost: { amount: 0.1, currency: 'usd' } });
    rec.usage({ used: 200, size: 1000, cost: { amount: 0.25, currency: 'USD' } });
    expect(row(db, rec.id)).toEqual({ peak: 50, amount: 0.25, currency: 'USD' });
    closeDatabase(db);
  });

  it('stores no cost when the agent reports none or a bad one (never zero)', () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.usage({ used: 100, size: 1000 });
    rec.usage({ used: 100, size: 1000, cost: { amount: Number.NaN, currency: 'USD' } });
    rec.usage({ used: 100, size: 0, cost: { amount: 1, currency: ' ' } });
    expect(row(db, rec.id)).toEqual({ peak: 10, amount: null, currency: null });
    closeDatabase(db);
  });

  it('reaches Insights only where reported', async () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.usage({ used: 1, size: 10, cost: { amount: 1.5, currency: 'USD' } });
    const { readUsageInsights } = await import('./usage.js');
    const insights = readUsageInsights(db, { from: '2026-11-30', to: '2026-12-02' });
    expect(insights.totals.cost).toEqual([{ amount: 1.5, currency: 'USD' }]);
    expect(insights.byAgent.find((g) => g.key === 'kiro')?.cost).toEqual([{ amount: 1.5, currency: 'USD' }]);
    expect(insights.byDay.filter((d) => d.cost !== null)).toHaveLength(1);
    closeDatabase(db);
  });
});

describe('AcpRecorder streaming text', () => {
  it('keeps one reply event that grows, and stores the content once when it ends', async () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.prompt('hi', NOW + 1000);
    rec.partial('reply', 'Hel', NOW + 1100);
    rec.partial('reply', 'Hello wor', NOW + 1200);
    const meta = async () => (await listSessionEvents(db, rec.id)).filter((e) => e.type === 'agent.reply').map((e) => JSON.parse(e.metaJson ?? '{}'));
    expect(await meta()).toEqual([expect.objectContaining({ streaming: true, partial: 'Hello wor' })]);
    expect(readSessionContent(db, home, rec.id, {}).filter((c) => c.kind === 'reply')).toEqual([]);
    rec.reply('Hello world', NOW + 1300);
    rec.stop('end_turn', NOW + 1400);
    const after = await meta();
    expect(after).toHaveLength(1);
    expect(after[0].streaming).toBeUndefined();
    expect(
      readSessionContent(db, home, rec.id, {})
        .filter((c) => c.kind === 'reply')
        .map((c) => c.text)
    ).toEqual(['Hello world']);
    closeDatabase(db);
  });

  it('stores the text so far when the turn ends before the final text arrives', async () => {
    const { home, db } = setup();
    const rec = start(db, home);
    rec.prompt('hi', NOW + 1000);
    rec.partial('reply', 'Half an answer', NOW + 1100);
    rec.stop('cancelled', NOW + 1200);
    expect(
      readSessionContent(db, home, rec.id, {})
        .filter((c) => c.kind === 'reply')
        .map((c) => c.text)
    ).toEqual(['Half an answer']);
    closeDatabase(db);
  });
});
