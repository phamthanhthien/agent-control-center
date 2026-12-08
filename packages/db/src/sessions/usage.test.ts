import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase, runDataMigrations, type AccDatabase } from '../index.js';
import { DATA_MIGRATIONS } from '../migrations.js';
import { pruneTelemetry } from './prune.js';
import { insertSessionUsage, readUsageInsights, readUsageSummary, replaceSessionUsage, usageCsv, usageRowsFor } from './usage.js';

/* Usage and Insights: every number is checked against a plain SQL query on a fixture database (fake data only). */

const RANGE = { from: '2026-12-01', to: '2026-12-03' };

interface Seed {
  id: string;
  target: string;
  repo: string;
  day: string;
  turns?: number;
  calls?: number;
  fails?: number;
  edits?: number;
  peak?: number | null;
  subagent?: string | null;
  tokens?: { input: number; output: number; cached?: number | null } | null;
}

function seed(db: AccDatabase, item: Seed): void {
  const at = `${item.day}T05:00:00.000Z`;
  db.$sqlite
    .prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, turns, tool_calls, tool_failures,
         file_edits, context_peak_pct, subagent_label, model) VALUES (?, ?, ?, ?, 'm1', ?, ?, 'ended', ?, ?, ?, ?, ?, ?, 'model-x')`
    )
    .run(
      item.id,
      item.target,
      item.id,
      item.repo,
      at,
      at,
      item.turns ?? 1,
      item.calls ?? 0,
      item.fails ?? 0,
      item.edits ?? 0,
      item.peak ?? null,
      item.subagent ?? null
    );
  if (item.tokens) {
    insertSessionUsage(db, [
      {
        sessionId: item.id,
        agentId: item.target,
        model: 'model-x',
        turnSeq: 1,
        inputTokens: item.tokens.input,
        outputTokens: item.tokens.output,
        cachedTokens: item.tokens.cached ?? null,
        ts: at,
        source: 'import:turn',
      },
    ]);
  }
}

function event(
  db: AccDatabase,
  sessionId: string,
  seq: number,
  day: string,
  type: string,
  tool: string | null,
  extra: { ok?: boolean; ms?: number; meta?: object } = {}
): void {
  db.$sqlite
    .prepare('INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool, ok, duration_ms, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(
      `${sessionId}-${seq}`,
      sessionId,
      seq,
      `${day}T05:00:0${seq % 10}.000Z`,
      type,
      'test',
      tool,
      extra.ok === undefined ? null : extra.ok ? 1 : 0,
      extra.ms ?? null,
      extra.meta ? JSON.stringify(extra.meta) : null
    );
}

function fixture(): AccDatabase {
  const db = openDatabase(':memory:');
  seed(db, {
    id: 's1',
    target: 'claude-code',
    repo: 'app',
    day: '2026-12-01',
    turns: 3,
    calls: 10,
    fails: 2,
    edits: 4,
    peak: 40,
    tokens: { input: 1000, output: 200, cached: 5000 },
  });
  seed(db, {
    id: 's2',
    target: 'claude-code',
    repo: 'app',
    day: '2026-12-02',
    turns: 2,
    calls: 5,
    fails: 0,
    edits: 1,
    peak: 70,
    tokens: { input: 300, output: 100 },
  });
  seed(db, { id: 's3', target: 'kiro', repo: 'app', day: '2026-12-02', turns: 4, calls: 8, fails: 1, edits: 2, peak: 20 });
  seed(db, { id: 's4', target: 'kiro', repo: 'api', day: '2026-12-03', turns: 1, calls: 0, fails: 0, edits: 0 });
  seed(db, {
    id: 'sub',
    target: 'claude-code',
    repo: 'api',
    day: '2026-12-03',
    turns: 2,
    calls: 3,
    fails: 0,
    edits: 0,
    subagent: 'explorer',
    tokens: { input: 50, output: 10 },
  });
  // Outside the range on both sides.
  seed(db, { id: 'old', target: 'claude-code', repo: 'app', day: '2026-11-20', turns: 9, calls: 9, tokens: { input: 9999, output: 9999 } });
  seed(db, { id: 'new', target: 'kiro', repo: 'app', day: '2026-12-09', turns: 9, calls: 9 });
  db.$sqlite
    .prepare(
      "INSERT INTO agent_session_files (session_id, path, edits, first_at, last_at) VALUES ('s1', 'src/a.ts', 3, 'x', 'x'), ('s2', 'src/a.ts', 1, 'x', 'x'), ('s3', 'src/b.ts', 2, 'x', 'x'), ('old', 'src/z.ts', 50, 'x', 'x')"
    )
    .run();
  event(db, 's1', 1, '2026-12-01', 'tool.call', 'Read', { ms: 100 });
  event(db, 's1', 2, '2026-12-01', 'tool.call', 'Read', { ms: 300 });
  event(db, 's1', 3, '2026-12-01', 'tool.call', 'Bash', { ms: 5000 });
  event(db, 's1', 4, '2026-12-01', 'tool.failed', 'Bash', { ok: false });
  event(db, 's2', 1, '2026-12-02', 'mcp.call', 'get_rules', { ms: 20 });
  event(db, 's3', 1, '2026-12-02', 'tool.call', 'Read');
  event(db, 'old', 1, '2026-11-20', 'tool.call', 'Read', { ms: 99999 });
  return db;
}

const one = <T>(db: AccDatabase, sql: string, ...params: unknown[]): T => db.$sqlite.prepare(sql).get(...(params as never[])) as T;

describe('usageRowsFor', () => {
  it('sums the usage of the events of each turn and puts what the total holds beyond them in one remainder row', () => {
    const rows = usageRowsFor({
      sessionId: 's',
      agentId: 'claude-code',
      model: 'm',
      at: '2026-12-01T00:00:00.000Z',
      turns: [
        { turn: 1, ts: '2026-12-01T00:00:01.000Z', usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 7 } },
        { turn: 1, ts: '2026-12-01T00:00:02.000Z', usage: { input: 1, output: 1 } },
        { turn: 2, ts: '2026-12-01T00:00:03.000Z', usage: { input: 2, output: 2 } },
      ],
      total: { input: 20, output: 10, cacheRead: 100, cacheWrite: 7 },
    });
    expect(rows.map((row) => [row.turnSeq, row.inputTokens, row.outputTokens, row.cachedTokens, row.source])).toEqual([
      [1, 11, 6, 107, 'import:turn'],
      [2, 2, 2, null, 'import:turn'],
      [null, 7, 2, 0, 'import:remainder'],
    ]);
  });

  it('writes one session row when only a total is known, and nothing when there is no usage', () => {
    const base = { sessionId: 's', agentId: 'codex', model: null, at: '2026-12-01T00:00:00.000Z', turns: [] };
    expect(usageRowsFor({ ...base, total: { input: 8, output: 3, cacheRead: 2 } })).toMatchObject([
      { turnSeq: null, inputTokens: 8, outputTokens: 3, cachedTokens: 2, source: 'import:session' },
    ]);
    expect(usageRowsFor({ ...base, total: undefined })).toEqual([]);
    expect(usageRowsFor({ ...base, total: {} })).toEqual([]);
  });
});

describe('readUsageInsights', () => {
  it('matches plain SQL for the totals of each agent, repo and day', () => {
    const db = fixture();
    const result = readUsageInsights(db, RANGE);
    const agent = (key: string) => result.byAgent.find((row) => row.key === key);

    // claude-code: s1 + s2 are sessions, `sub` adds its turns and tokens but is not a session of its own.
    const raw = one<{ sessions: number; turns: number; calls: number; fails: number; edits: number }>(
      db,
      `SELECT SUM(subagent_label IS NULL) AS sessions, SUM(turns) AS turns, SUM(tool_calls) AS calls, SUM(tool_failures) AS fails, SUM(file_edits) AS edits
       FROM agent_sessions WHERE target_id = 'claude-code' AND last_event_at >= '2026-11-30' AND substr(last_event_at, 1, 10) BETWEEN ? AND ?`,
      RANGE.from,
      RANGE.to
    );
    expect(agent('claude-code')).toMatchObject({ sessions: raw.sessions, turns: raw.turns, toolCalls: raw.calls, toolFailures: raw.fails, edits: raw.edits });
    expect(agent('claude-code')).toMatchObject({ sessions: 2, turns: 7, toolCalls: 18, toolFailures: 2, edits: 5, peakContextPct: 70 });
    expect(agent('claude-code')?.failureRate).toBeCloseTo(2 / 18, 6);

    const tokens = one<{ n: number }>(
      db,
      "SELECT SUM(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0) + COALESCE(cached_tokens, 0)) AS n FROM session_usage WHERE agent_id = 'claude-code' AND substr(ts, 1, 10) BETWEEN ? AND ?",
      RANGE.from,
      RANGE.to
    );
    expect(tokens.n).toBe(1000 + 200 + 5000 + 300 + 100 + 50 + 10);
    expect(agent('claude-code')?.tokens).toBe(tokens.n);
    expect(agent('claude-code')).toMatchObject({ inputTokens: 1350, outputTokens: 310, cachedTokens: 5000 });

    expect(result.byRepo.map((row) => [row.key, row.sessions, row.turns])).toEqual([
      ['app', 3, 9],
      ['api', 1, 3],
    ]);
    expect(result.byDay.map((row) => [row.key, row.sessions, row.turns])).toEqual([
      ['2026-12-01', 1, 3],
      ['2026-12-02', 2, 6],
      ['2026-12-03', 1, 3],
    ]);
    expect(result.byDay.map((row) => row.tokens)).toEqual([6200, 400, 60]);
    expect(result.totals).toMatchObject({ sessions: 4, turns: 12, toolCalls: 26, toolFailures: 3, edits: 7 });
    expect(result.totals.tokens).toBe(6660);
  });

  it('fills every day of the range, so an empty day shows as zero sessions', () => {
    const db = fixture();
    const result = readUsageInsights(db, { from: '2026-12-01', to: '2026-12-05' });
    expect(result.byDay.map((row) => row.key)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
    expect(result.byDay[4]).toMatchObject({ sessions: 0, turns: 0, tokens: null });
  });

  it('reports "not reported" (null tokens) for an adapter that sent no usage, never zero', () => {
    const db = fixture();
    const result = readUsageInsights(db, RANGE);
    const kiro = result.byAgent.find((row) => row.key === 'kiro');
    expect(kiro).toMatchObject({ sessions: 2, turns: 5 });
    expect(kiro?.tokens).toBeNull();
    expect(kiro?.inputTokens).toBeNull();
    expect(result.byRepo.find((row) => row.key === 'api')?.tokens).toBe(60);
    const summary = readUsageSummary(db, RANGE);
    expect(summary.byAgent.find((row) => row.key === 'kiro')?.tokens).toBeNull();
  });

  it('lists the top tools, the slowest tools and the most-edited files within the range', () => {
    const db = fixture();
    const result = readUsageInsights(db, RANGE);
    expect(result.topTools.map((row) => [row.tool, row.calls, row.failures])).toEqual([
      ['Read', 3, 0],
      ['Bash', 1, 1],
      ['get_rules', 1, 0],
    ]);
    // The `old` Read (99999 ms) is outside the range. Tools with no timing are left out.
    expect(result.slowTools.map((row) => [row.tool, row.avgMs, row.maxMs, row.timed])).toEqual([
      ['Bash', 5000, 5000, 1],
      ['Read', 200, 300, 2],
      ['get_rules', 20, 20, 1],
    ]);
    expect(result.topFiles.map((row) => [row.repo, row.path, row.edits])).toEqual([
      ['app', 'src/a.ts', 4],
      ['app', 'src/b.ts', 2],
    ]);
  });

  it('degrades the per-agent turn share when no turn names its agent', () => {
    const db = fixture();
    event(db, 's1', 20, '2026-12-01', 'turn.start', null);
    event(db, 's3', 20, '2026-12-02', 'turn.start', null);
    const result = readUsageInsights(db, RANGE);
    expect(result.multiAgent.attributed).toBe(false);
    expect(result.multiAgent.sessions).toBe(0);
    expect(result.multiAgent.shares).toEqual([]);
  });

  it('shares the turns of a session between the agents that took them', () => {
    const db = fixture();
    event(db, 's1', 20, '2026-12-01', 'turn.start', null, { meta: { agentId: 'claude-code' } });
    event(db, 's1', 21, '2026-12-01', 'turn.start', null, { meta: { agentId: 'kiro' } });
    event(db, 's1', 22, '2026-12-01', 'turn.start', null, { meta: { agentId: 'kiro' } });
    event(db, 's3', 20, '2026-12-02', 'turn.start', null);
    const result = readUsageInsights(db, RANGE);
    expect(result.multiAgent).toMatchObject({ attributed: true, sessions: 1 });
    expect(result.multiAgent.shares.map((row) => [row.agent, row.turns])).toEqual([
      ['kiro', 2],
      ['claude-code', 1],
    ]);
    expect(result.multiAgent.shares[0]?.share).toBeCloseTo(2 / 3, 6);
  });

  it('hides ghost sessions (opened and closed in under 2 s with nothing between)', () => {
    const db = fixture();
    seed(db, { id: 'ghost', target: 'cursor', repo: 'app', day: '2026-12-02', turns: 0 });
    db.$sqlite.prepare("UPDATE agent_sessions SET ended_at = started_at WHERE id = 'ghost'").run();
    const result = readUsageInsights(db, RANGE);
    expect(result.byAgent.find((row) => row.key === 'cursor')).toBeUndefined();
    expect(result.totals.sessions).toBe(4);
  });

  it('reads an empty database as zero everywhere', () => {
    const empty = readUsageInsights(openDatabase(':memory:'), RANGE);
    expect(empty.totals).toMatchObject({ sessions: 0, turns: 0, tokens: null, failureRate: null });
    expect(empty.byAgent).toEqual([]);
    expect(empty.topTools).toEqual([]);
  });
});

describe('usageCsv', () => {
  it('writes a header, one row per group, and quotes what needs quoting; "not reported" is an empty cell', () => {
    const db = fixture();
    const result = readUsageInsights(db, RANGE);
    const lines = usageCsv(result, 'agent').trimEnd().split('\n');
    expect(lines[0]).toBe('agent,sessions,turns,tool_calls,tool_failures,failure_rate,edits,tokens,input_tokens,output_tokens,cached_tokens,peak_context_pct');
    expect(lines.find((line) => line.startsWith('kiro,'))).toBe('kiro,2,5,8,1,0.125,2,,,,,20');
    expect(lines.find((line) => line.startsWith('claude-code,'))).toMatch(/^claude-code,2,7,18,2,0\.1111/);
    expect(usageCsv(result, 'file').split('\n')[0]).toBe('repo,path,edits');
    const risky = { ...result, topFiles: [{ repo: 'a,b', path: 'x"y.ts', edits: 1 }] };
    expect(usageCsv(risky, 'file')).toContain('"a,b","x""y.ts",1');
    // A cell that starts like a formula is not left to a spreadsheet to run.
    expect(usageCsv({ ...result, topFiles: [{ repo: 'app', path: '=HYPERLINK("x")', edits: 1 }] }, 'file')).toContain('"\'=HYPERLINK(""x"")"');
  });
});

describe('storage', () => {
  it('replaceSessionUsage swaps the rows of one session', () => {
    const db = fixture();
    replaceSessionUsage(db, 's1', [
      {
        sessionId: 's1',
        agentId: 'claude-code',
        model: null,
        turnSeq: null,
        inputTokens: 1,
        outputTokens: 2,
        cachedTokens: null,
        ts: '2026-12-01T05:00:00.000Z',
        source: 'import:session',
      },
    ]);
    expect(one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM session_usage WHERE session_id = 's1'").n).toBe(1);
    expect(one<{ n: number }>(db, "SELECT COUNT(*) AS n FROM session_usage WHERE session_id = 's2'").n).toBe(1);
  });

  it('pruning a session removes its usage rows', () => {
    const db = fixture();
    pruneTelemetry(db, { all: true });
    expect(one<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM session_usage').n).toBe(0);
  });
});

describe('backfill migration', () => {
  it('gives a session with totals and no rows one row, and does it once', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-usage-mig-'));
    const db = openDatabase(path.join(dir, 'acc.db'));
    db.$sqlite
      .prepare(
        `INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write, model)
         VALUES ('c1', 'codex', 'n1', 'app', 'm1', '2026-12-01T01:00:00.000Z', '2026-12-01T02:00:00.000Z', 'ended', 10, 4, 6, 1, 'gpt-x'),
                ('k1', 'kiro', 'n2', 'app', 'm1', '2026-12-01T01:00:00.000Z', '2026-12-01T02:00:00.000Z', 'ended', NULL, NULL, NULL, NULL, NULL)`
      )
      .run();
    db.$sqlite.prepare("DELETE FROM data_migrations WHERE id = '20261209-backfill-session-usage'").run();
    const first = runDataMigrations(db.$sqlite, DATA_MIGRATIONS);
    expect(first.applied.map((item) => item.id)).toContain('20261209-backfill-session-usage');
    const rows = db.$sqlite.prepare('SELECT * FROM session_usage').all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      session_id: 'c1',
      agent_id: 'codex',
      model: 'gpt-x',
      turn_seq: null,
      input_tokens: 10,
      output_tokens: 4,
      cached_tokens: 7,
      source: 'backfill:session',
    });
    expect(runDataMigrations(db.$sqlite, DATA_MIGRATIONS).applied).toEqual([]);
    expect(db.$sqlite.prepare('SELECT COUNT(*) AS n FROM session_usage').get()).toEqual({ n: 1 });
  });
});

describe('performance', () => {
  it('builds the insights of 10 000 sessions in under a second', () => {
    const db = openDatabase(':memory:');
    const sqlite = db.$sqlite;
    const targets = ['claude-code', 'kiro', 'cursor', 'codex'];
    const insertSession = sqlite.prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, turns, tool_calls, tool_failures, file_edits)
       VALUES (?, ?, ?, ?, 'm1', ?, ?, 'ended', 5, 20, 2, 3)`
    );
    const insertEvent = sqlite.prepare('INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const insertUsage = sqlite.prepare(
      "INSERT INTO session_usage (session_id, agent_id, model, turn_seq, input_tokens, output_tokens, cached_tokens, ts, source) VALUES (?, ?, 'm', 1, 100, 50, 10, ?, 'import:turn')"
    );
    const insertFile = sqlite.prepare("INSERT INTO agent_session_files (session_id, path, edits, first_at, last_at) VALUES (?, ?, 2, 'x', 'x')");
    sqlite.exec('BEGIN');
    for (let i = 0; i < 10_000; i += 1) {
      const day = String(1 + (i % 28)).padStart(2, '0');
      const at = `2026-12-${day}T05:00:00.000Z`;
      const target = targets[i % targets.length] as string;
      insertSession.run(`s${i}`, target, `n${i}`, `repo${i % 25}`, at, at);
      for (let seq = 1; seq <= 5; seq += 1) insertEvent.run(`e${i}-${seq}`, `s${i}`, seq, at, 'tool.call', 'test', `tool${seq}`, seq * 10);
      insertFile.run(`s${i}`, `src/file${i % 300}.ts`);
      if (target === 'claude-code') insertUsage.run(`s${i}`, target, at);
    }
    sqlite.exec('COMMIT');
    const start = performance.now();
    const result = readUsageInsights(db, { from: '2026-12-01', to: '2026-12-28' });
    const ms = performance.now() - start;
    expect(result.totals.sessions).toBe(10_000);
    expect(result.byDay).toHaveLength(28);
    expect(ms).toBeLessThan(1000);
  });
});
