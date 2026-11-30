import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import { addMemory, getMemoryDetail, memoryRecallSessions, memoryUsage, recordRecalls, usedByAgents } from './index.js';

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

function session(id: string): string {
  db.$sqlite
    .prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status, turns)
       VALUES (?, 'kiro', ?, 0, 'cli', 'eshop', 'm1', 'me', '2026-11-27T09:00:00Z', '2026-11-27T09:30:00Z', 'running', 3)`
    )
    .run(id, `native-${id}`);
  return id;
}

const add = (text: string, status: 'active' | 'pending' = 'active') => addMemory(db, { type: 'fix', scope: 'repo', workspace: 'eshop', text, status }).memory;

describe('memory usage', () => {
  it('counts recalls, distinct sessions, last time and the path breakdown', () => {
    const memory = add('Wrapping the Apollo provider fixes the hydration mismatch');
    const a = session('SESSION000001');
    const b = session('SESSION000002');
    recordRecalls(db, [{ memoryId: memory.id, sessionId: a, path: 'hook-start' }], Date.parse('2026-11-28T00:00:00Z'));
    recordRecalls(db, [{ memoryId: memory.id, sessionId: a, path: 'mcp-search' }], Date.parse('2026-11-29T00:00:00Z'));
    recordRecalls(db, [{ memoryId: memory.id, sessionId: b, path: 'resume_context' }], Date.parse('2026-11-30T00:00:00Z'));
    recordRecalls(db, [{ memoryId: memory.id, sessionId: null, path: 'hook-start' }], Date.parse('2026-11-26T00:00:00Z'));
    const usage = memoryUsage(db, [memory.id]).get(memory.id)!;
    expect(usage).toMatchObject({ total: 4, sessions: 2, lastAt: '2026-11-30T00:00:00.000Z' });
    expect(usage.byPath).toEqual({ 'hook-start': 2, 'hook-prompt': 0, 'mcp-search': 1, resume_context: 1 });
    const sessions = memoryRecallSessions(db, memory.id);
    expect(sessions.map((row) => row.sessionId)).toEqual([b, a]);
    expect(sessions[1]).toMatchObject({ count: 2 });
    expect(sessions[1]!.paths.sort()).toEqual(['hook-start', 'mcp-search']);
    const detail = getMemoryDetail(db, memory.id)!;
    expect(detail.usage.total).toBe(4);
    expect(detail.recallSessions).toHaveLength(2);
  });

  it('gives a zero row to a memory nobody recalled', () => {
    const memory = add('Never handed to anyone');
    expect(memoryUsage(db, [memory.id]).get(memory.id)).toMatchObject({ total: 0, sessions: 0, lastAt: null });
  });

  it('splits active memories into recalled (most first) and never recalled, and ignores pending ones', () => {
    const often = add('Use pnpm for every command');
    const once = add('Keep the checkout form uncontrolled');
    const never = add('Archive candidate nobody asked for');
    const pending = add('Still unconfirmed memory', 'pending');
    const s = session('SESSION000003');
    for (let i = 0; i < 3; i += 1) recordRecalls(db, [{ memoryId: often.id, sessionId: s, path: 'hook-start' }]);
    recordRecalls(db, [{ memoryId: once.id, sessionId: s, path: 'hook-prompt' }]);
    const view = usedByAgents(db, { workspace: 'eshop' });
    expect(view.recalled.map((row) => row.memory.id)).toEqual([often.id, once.id]);
    expect(view.neverRecalled.map((row) => row.memory.id)).toEqual([never.id]);
    expect([...view.recalled, ...view.neverRecalled].some((row) => row.memory.id === pending.id)).toBe(false);
  });
});
