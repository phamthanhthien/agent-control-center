import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import { logMcpCall } from '../sessions/mcp.js';
import { backfillMemorySources } from './sourcesBackfill.js';
import { addMemory } from './store.js';

let db: AccDatabase;
const T = Date.parse('2026-12-04T10:00:00Z');

beforeEach(() => {
  db = openDatabase(':memory:');
});

afterEach(() => closeDatabase(db));

function saved(text: string, at: number): string {
  const memory = addMemory(db, { type: 'fix', scope: 'repo', workspace: 'eshop', text, method: 'agent', source: { method: 'agent' }, now: at }).memory;
  return memory.id;
}

function pair(callId: string, sessionId: string): void {
  db.$sqlite.prepare('UPDATE mcp_calls SET session_id = ? WHERE id = ?').run(sessionId, callId);
}

function sessionsOf(): (string | null)[] {
  return (db.$sqlite.prepare("SELECT session_id AS s FROM memory_sources WHERE method = 'agent' ORDER BY id").all() as { s: string | null }[]).map(
    (row) => row.s
  );
}

describe('backfillMemorySources', () => {
  it('gives a source the session of the memory_save call that wrote it, and does nothing the second time', () => {
    saved('Wrap the Apollo provider to fix the hydration mismatch', T + 120);
    saved('The checkout form validates the phone number on the client', T + 60_000 + 80);
    pair(logMcpCall(db, { tool: 'memory_save', clientName: 'Q DEV CLI', durationMs: 150, ts: T }), 'SESSION-A');
    pair(logMcpCall(db, { tool: 'memory_save', clientName: 'kiro', durationMs: 100, ts: T + 60_000 }), 'SESSION-B');
    const result = backfillMemorySources(db);
    expect(result).toMatchObject({ candidates: 2, matched: 2, skipped: 0, updated: 2 });
    expect(sessionsOf()).toEqual(['SESSION-A', 'SESSION-B']);
    expect(backfillMemorySources(db)).toMatchObject({ candidates: 0, matched: 0, updated: 0 });
  });

  it('writes nothing with dryRun, but reports the plan', () => {
    saved('Wrap the Apollo provider to fix the hydration mismatch', T + 120);
    pair(logMcpCall(db, { tool: 'memory_save', durationMs: 150, ts: T }), 'SESSION-A');
    const result = backfillMemorySources(db, { dryRun: true });
    expect(result).toMatchObject({ matched: 1, updated: 0 });
    expect(result.plan[0]?.sessionId).toBe('SESSION-A');
    expect(sessionsOf()).toEqual([null]);
  });

  it('skips a source with no call, a call with no session, and overlapping calls of two sessions', () => {
    saved('A source with no call near it at all in the log', T - 3_600_000);
    saved('A call that no hook event was paired with yet', T + 10_000_000);
    logMcpCall(db, { tool: 'memory_save', durationMs: 100, ts: T + 10_000_000 - 20 });
    saved('Two sessions saved at the same moment so the row is ambiguous', T + 20_000_000);
    pair(logMcpCall(db, { tool: 'memory_save', durationMs: 100, ts: T + 20_000_000 - 50 }), 'SESSION-A');
    pair(logMcpCall(db, { tool: 'memory_save', durationMs: 100, ts: T + 20_000_000 - 10 }), 'SESSION-B');
    const result = backfillMemorySources(db);
    expect(result).toMatchObject({ candidates: 3, matched: 0, skipped: 3, updated: 0 });
    expect(sessionsOf()).toEqual([null, null, null]);
  });
});
