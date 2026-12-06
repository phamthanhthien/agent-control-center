import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import { addMemory, recordRecalls } from '../memory/index.js';
import { attributeMcpRecalls, logMcpCall } from './mcp.js';

let db: AccDatabase;

beforeEach(() => {
  db = openDatabase(':memory:');
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('eshop', '/tmp/eshop', NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run();
});

afterEach(() => closeDatabase(db));

const T = Date.parse('2026-12-04T10:00:00Z');

function memory(text: string) {
  return addMemory(db, { type: 'fix', scope: 'repo', workspace: 'eshop', text }).memory;
}

function pair(callId: string, sessionId: string) {
  db.$sqlite.prepare('UPDATE mcp_calls SET session_id = ? WHERE id = ?').run(sessionId, callId);
}

function sessionsOf(): (string | null)[] {
  return (db.$sqlite.prepare('SELECT session_id AS s FROM memory_recalls ORDER BY id').all() as { s: string | null }[]).map((row) => row.s);
}

describe('attributeMcpRecalls', () => {
  it('gives the rows logged during a paired call its session, per path', () => {
    const a = memory('Wrap the Apollo provider to fix the hydration mismatch');
    const b = memory('The checkout form validates the phone number on the client');
    const call = logMcpCall(db, { tool: 'resume_context', clientName: 'Q DEV CLI', workspaceId: 'eshop', durationMs: 1200, ts: T });
    pair(call, 'SESSION-A');
    recordRecalls(
      db,
      [
        { memoryId: a.id, path: 'resume_context' },
        { memoryId: b.id, path: 'resume_context' },
      ],
      T + 900
    );
    // Another path in the same second, and a row long after the call: neither belongs to it.
    recordRecalls(db, [{ memoryId: a.id, path: 'mcp-search' }], T + 1000);
    recordRecalls(db, [{ memoryId: b.id, path: 'resume_context' }], T + 60_000);
    expect(attributeMcpRecalls(db)).toBe(2);
    expect(sessionsOf()).toEqual(['SESSION-A', 'SESSION-A', null, null]);
    // A second pass has nothing left to do.
    expect(attributeMcpRecalls(db)).toBe(0);
  });

  it('leaves rows alone when the call has no session, or two sessions called at the same time', () => {
    const a = memory('Wrap the Apollo provider to fix the hydration mismatch');
    const lone = logMcpCall(db, { tool: 'memory_search', workspaceId: 'eshop', durationMs: 300, ts: T });
    recordRecalls(db, [{ memoryId: a.id, path: 'mcp-search' }], T + 200);
    expect(attributeMcpRecalls(db)).toBe(0);
    pair(lone, 'SESSION-A');
    const other = logMcpCall(db, { tool: 'memory_search', workspaceId: 'eshop', durationMs: 300, ts: T + 100 });
    pair(other, 'SESSION-B');
    expect(attributeMcpRecalls(db)).toBe(0);
    expect(sessionsOf()).toEqual([null]);
  });
});
