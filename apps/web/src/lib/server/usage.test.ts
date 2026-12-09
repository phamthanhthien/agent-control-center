import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, insertSessionUsage, openDatabase } from '@acc/db';
import { readInsightsCsv, readInsightsPage, readSidebarUsage } from './usage';

// The page reads the spool first; there is none in a temp home, and a real one must never be touched.
vi.mock('@acc/cli', () => ({ ingestNow: () => undefined }));

const originalHome = process.env.ACC_HOME;
let home = '';

function day(offset = 0): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return date.toISOString();
}

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-usage-web-'));
  process.env.ACC_HOME = home;
});

afterEach(() => {
  if (originalHome === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = originalHome;
});

function seed(): void {
  const db = openDatabase(path.join(home, 'acc.db'));
  const insert = db.$sqlite.prepare(
    "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, turns, tool_calls) VALUES (?, ?, ?, 'app', 'm1', ?, ?, 'ended', ?, 2)"
  );
  insert.run('a', 'claude-code', 'a', day(), day(), 4);
  insert.run('b', 'kiro', 'b', day(), day(), 3);
  insert.run('c', 'kiro', 'c', day(-3), day(-3), 5);
  insertSessionUsage(db, [
    {
      sessionId: 'a',
      agentId: 'claude-code',
      model: null,
      turnSeq: null,
      inputTokens: 100,
      outputTokens: 20,
      cachedTokens: 30,
      ts: day(),
      source: 'import:session',
    },
  ]);
  closeDatabase(db);
}

describe('readSidebarUsage', () => {
  it('is empty when there is no database', async () => {
    expect(await readSidebarUsage()).toEqual({ agents: [], turns: 0, tokens: null });
  });

  it('gives today only, with null tokens for a tool that reported none', async () => {
    seed();
    const usage = await readSidebarUsage();
    expect(usage.turns).toBe(7);
    expect(usage.tokens).toBe(150);
    expect(usage.agents.find((row) => row.id === 'claude-code')).toMatchObject({ turns: 4, tokens: 150 });
    expect(usage.agents.find((row) => row.id === 'kiro')).toMatchObject({ turns: 3, tokens: null });
  });
});

describe('readSidebarUsage for a tool that reports no tokens', () => {
  it('carries turns, tool failure rate and peak context from what ACC records itself', async () => {
    seed();
    const db = openDatabase(path.join(home, 'acc.db'));
    db.$sqlite.prepare("UPDATE agent_sessions SET tool_failures = 1, context_peak_pct = 64 WHERE id = 'b'").run();
    closeDatabase(db);
    const usage = await readSidebarUsage();
    expect(usage.agents.find((row) => row.id === 'kiro')).toEqual({
      id: 'kiro',
      sessions: 1,
      turns: 3,
      tokens: null,
      toolCalls: 2,
      failureRate: 0.5,
      peakContextPct: 64,
    });
    // No failures recorded and no context report: the rate is 0 and the peak stays null (never invented).
    expect(usage.agents.find((row) => row.id === 'claude-code')).toMatchObject({ toolCalls: 2, failureRate: 0, peakContextPct: null });
  });
});

describe('readInsightsPage', () => {
  it('reads the 30 day range by default and says empty without a database', async () => {
    const empty = await readInsightsPage({});
    expect(empty).toMatchObject({ state: 'empty', insights: null, range: { preset: '30' } });
    seed();
    const page = await readInsightsPage({});
    expect(page.state).toBe('data');
    expect(page.insights?.totals).toMatchObject({ sessions: 3, turns: 12, tokens: 150 });
  });

  it('narrows to the range of the request', async () => {
    seed();
    const page = await readInsightsPage({ range: 'today' });
    expect(page.insights?.totals).toMatchObject({ sessions: 2, turns: 7 });
  });
});

describe('readInsightsCsv', () => {
  it('is all zero without a database, so the export is a header and no rows', async () => {
    const insights = await readInsightsCsv({ range: '7' });
    expect(insights.totals.sessions).toBe(0);
    expect(insights.byAgent).toEqual([]);
  });
});
