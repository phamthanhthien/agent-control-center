import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  AcpRecorder,
  RESULT_MAX_BYTES,
  BROKER_FRESH_MS,
  cancelRequestsOf,
  cancelSessionRequest,
  capBytes,
  childResult,
  claimSessionRequests,
  closeDatabase,
  countLiveChildren,
  createSessionRequest,
  descendantIds,
  finishSessionRequest,
  getChildSession,
  getSessionRequest,
  listChildSessions,
  openDatabase,
  readBrokerBeat,
  sessionDepth,
  writeBrokerBeat,
} from '../index.js';

const NOW = Date.parse('2026-12-01T05:00:00.000Z');

function setup() {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-children-db-'));
  const file = path.join(home, 'acc.db');
  return { home, file, db: openDatabase(file) };
}

type Db = ReturnType<typeof openDatabase>;

function main(db: Db, home: string, nativeId = 'native-main') {
  return AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId, cwd: '/work/app', now: NOW });
}

let tick = 0;

function child(db: Db, home: string, parentSessionId: string, nativeId: string, depth = 1, id?: string) {
  return AcpRecorder.start(db, home, {
    workspaceId: 'app',
    machineId: 'm1',
    target: 'cursor',
    nativeId,
    cwd: '/work/app',
    kind: 'child',
    parentSessionId,
    depth,
    ...(id ? { id } : {}),
    now: NOW + 1000 + (tick += 10),
  });
}

describe('child session columns', () => {
  it('adds depth to a database made before it existed and reads old rows as depth 0', () => {
    const { file, db } = setup();
    db.$sqlite.exec(
      "INSERT INTO agent_sessions (id, target_id, workspace_id, machine_id, started_at, last_event_at, status, source) VALUES ('old', 'kiro', 'app', 'm', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'ended', 'acp')"
    );
    db.$sqlite.exec('ALTER TABLE agent_sessions DROP COLUMN depth');
    closeDatabase(db);
    const raw = new DatabaseSync(file);
    expect((raw.prepare('PRAGMA table_info(agent_sessions)').all() as { name: string }[]).map((c) => c.name)).not.toContain('depth');
    raw.close();
    const again = openDatabase(file);
    try {
      expect(sessionDepth(again, 'old')).toBe(0);
      expect(sessionDepth(again, 'missing')).toBe(0);
    } finally {
      closeDatabase(again);
    }
  });
});

describe('child sessions', () => {
  it('records kind, parent and depth, and takes a given id', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const kid = child(db, home, parent.id, 'native-kid', 1, 'KIDID000000000000000000001');
    expect(kid.id).toBe('KIDID000000000000000000001');
    expect(db.$sqlite.prepare('SELECT kind, parent_session_id AS parent, depth FROM agent_sessions WHERE id = ?').get(kid.id)).toMatchObject({
      kind: 'child',
      parent: parent.id,
      depth: 1,
    });
    expect(sessionDepth(db, kid.id)).toBe(1);
    expect(sessionDepth(db, parent.id)).toBe(0);
  });

  it('refuses a child without a parent', () => {
    const { home, db } = setup();
    expect(() => AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId: 'n', cwd: '/w', kind: 'child' })).toThrow(
      /needs the session it belongs to/
    );
  });

  it('lists the children of one parent, counts the live ones and walks down the tree', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const other = main(db, home, 'native-other');
    const a = child(db, home, parent.id, 'a');
    const b = child(db, home, parent.id, 'b');
    const deep = child(db, home, a.id, 'deep', 2);
    child(db, home, other.id, 'foreign');
    b.end('user', NOW + 5000);

    expect(listChildSessions(db, parent.id).map((c) => c.id)).toEqual([a.id, b.id]);
    expect(countLiveChildren(db, parent.id)).toBe(1);
    expect(descendantIds(db, parent.id).sort()).toEqual([a.id, b.id, deep.id].sort());
    expect(getChildSession(db, deep.id)).toMatchObject({ parentId: a.id, depth: 2, agent: 'cursor' });
    expect(getChildSession(db, parent.id)).toBeNull();
  });

  it('derives the status from the turns and the cards', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const kid = child(db, home, parent.id, 'k');
    expect(getChildSession(db, kid.id)?.status).toBe('queued');
    kid.prompt('do it', NOW + 2000);
    expect(getChildSession(db, kid.id)?.status).toBe('working');
    db.$sqlite
      .prepare(
        "INSERT INTO acp_permissions (id, session_id, tool_call_id, title, options_json, status, requested_at) VALUES ('p1', ?, 'c', 'Run x', '[]', 'pending', '2026-12-01T05:00:03Z')"
      )
      .run(kid.id);
    expect(getChildSession(db, kid.id)?.status).toBe('waiting_permission');
    db.$sqlite.prepare("UPDATE acp_permissions SET status = 'allowed' WHERE id = 'p1'").run();
    kid.stop('end_turn', NOW + 4000);
    expect(getChildSession(db, kid.id)?.status).toBe('idle');
    kid.end('user', NOW + 5000);
    expect(getChildSession(db, kid.id)).toMatchObject({ status: 'ended', live: false });
  });

  it('marks a child that was started read-only from its request', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const kid = child(db, home, parent.id, 'k');
    const request = createSessionRequest(db, {
      kind: 'start',
      parentId: parent.id,
      payload: { agent: 'cursor', prompt: 'look', workspace: 'shared', readonly: true },
    });
    finishSessionRequest(db, request, { ok: true, result: { id: kid.id }, targetId: kid.id });
    expect(getChildSession(db, kid.id)?.readonly).toBe(true);
  });
});

describe('child result', () => {
  it('is the last assistant message plus the files it changed', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const kid = child(db, home, parent.id, 'k');
    kid.prompt('first task', NOW + 2000);
    kid.reply('early answer', NOW + 3000);
    kid.stop('end_turn', NOW + 4000);
    kid.prompt('second task', NOW + 5000);
    kid.reply('half of ', NOW + 6000);
    kid.reply('the final answer', NOW + 6100);
    db.$sqlite
      .prepare("INSERT INTO agent_session_files (session_id, path, edits, added, removed, first_at, last_at) VALUES (?, 'src/a.ts', 2, 10, 3, 'x', 'y')")
      .run(kid.id);
    const result = childResult(db, home, kid.id);
    expect(result.lastMessage).toBe('half of \n\nthe final answer');
    expect(result.text).toContain('the final answer');
    expect(result.text).not.toContain('early answer');
    expect(result.text).toContain('Changes: 1 file.');
    expect(result.text).toContain('- src/a.ts (+10 -3)');
    expect(result.files).toHaveLength(1);
  });

  it('says so when the agent has not answered, and when nothing changed', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const kid = child(db, home, parent.id, 'k');
    expect(childResult(db, home, kid.id).text).toBe('(the agent has not answered yet)\n\nChanges: none.');
  });

  it('is capped at 4 KB in bytes, keeping the changes summary', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const kid = child(db, home, parent.id, 'k');
    kid.prompt('go', NOW + 2000);
    kid.reply('é'.repeat(5000), NOW + 3000);
    db.$sqlite
      .prepare("INSERT INTO agent_session_files (session_id, path, edits, added, removed, first_at, last_at) VALUES (?, 'src/b.ts', 1, 1, 0, 'x', 'y')")
      .run(kid.id);
    const result = childResult(db, home, kid.id);
    expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(RESULT_MAX_BYTES);
    expect(result.text).toContain('src/b.ts');
    expect(result.truncated).toBe(true);
    expect(result.text).not.toContain('\uFFFD');
  });

  it('capBytes never splits a multi-byte character', () => {
    expect(capBytes('abc', 10)).toBe('abc');
    expect(capBytes('ééé', 3)).toBe('é');
    expect(Buffer.byteLength(capBytes('日本語日本語', 7))).toBeLessThanOrEqual(7);
  });
});

describe('session requests', () => {
  it('takes queued requests once, oldest first, and answers them', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const first = createSessionRequest(db, {
      kind: 'start',
      parentId: parent.id,
      payload: { agent: 'kiro', prompt: 'a', workspace: 'shared', readonly: false },
      now: NOW,
    });
    const second = createSessionRequest(db, { kind: 'send', parentId: parent.id, targetId: 'x', payload: { text: 'hi' }, now: NOW + 5 });
    const taken = claimSessionRequests(db);
    expect(taken.map((r) => r.id)).toEqual([first, second]);
    expect(taken[0]).toMatchObject({ kind: 'start', status: 'handling', payload: { agent: 'kiro' } });
    expect(claimSessionRequests(db)).toEqual([]);

    finishSessionRequest(db, first, { ok: true, result: { id: 'child1' }, targetId: 'child1' });
    finishSessionRequest(db, second, { ok: false, error: 'No such child' });
    expect(getSessionRequest(db, first)).toMatchObject({ status: 'done', targetId: 'child1', result: { id: 'child1' } });
    expect(getSessionRequest(db, second)).toMatchObject({ status: 'error', result: { error: 'No such child' } });
  });

  it('cancels a request nobody took, but not one that is handled', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const a = createSessionRequest(db, { kind: 'send', parentId: parent.id, targetId: 'x', payload: { text: 'a' } });
    expect(cancelSessionRequest(db, a)).toBe(true);
    expect(getSessionRequest(db, a)?.status).toBe('cancelled');
    const b = createSessionRequest(db, { kind: 'send', parentId: parent.id, targetId: 'x', payload: { text: 'b' } });
    claimSessionRequests(db);
    expect(cancelSessionRequest(db, b)).toBe(false);
  });

  it('closes every open request of a stopped parent', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const other = main(db, home, 'o');
    const a = createSessionRequest(db, { kind: 'send', parentId: parent.id, targetId: 'x', payload: { text: 'a' } });
    const b = createSessionRequest(db, { kind: 'send', parentId: other.id, targetId: 'x', payload: { text: 'b' } });
    expect(cancelRequestsOf(db, parent.id)).toBe(1);
    expect(getSessionRequest(db, a)).toMatchObject({ status: 'cancelled' });
    expect(getSessionRequest(db, b)?.status).toBe('queued');
  });

  it('a heartbeat older than the freshness window does not count', () => {
    const { db } = setup();
    expect(readBrokerBeat(db, NOW)).toBeNull();
    writeBrokerBeat(db, { beatAt: NOW, maxHosts: 6, liveHosts: 2, pid: 42 });
    expect(readBrokerBeat(db, NOW + 1000)).toMatchObject({ maxHosts: 6, liveHosts: 2, pid: 42 });
    writeBrokerBeat(db, { beatAt: NOW, maxHosts: 4, liveHosts: 3, pid: 43 });
    expect(readBrokerBeat(db, NOW)).toMatchObject({ maxHosts: 4, pid: 43 });
    expect(readBrokerBeat(db, NOW + BROKER_FRESH_MS + 1)).toBeNull();
  });
});
