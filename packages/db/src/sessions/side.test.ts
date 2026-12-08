import { mkdtempSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AcpRecorder,
  closeDatabase,
  deleteSideSession,
  getResumableAcpSession,
  getSideSession,
  lastTurnSummaries,
  listSideSessions,
  openDatabase,
  readSessionContent,
  readSideThread,
} from '../index.js';

const NOW = Date.parse('2026-12-01T05:00:00.000Z');

function setup() {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-side-db-'));
  const file = path.join(home, 'acc.db');
  const db = openDatabase(file);
  return { home, file, db };
}

type Db = ReturnType<typeof openDatabase>;

function main(db: Db, home: string) {
  return AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId: 'native-main', cwd: '/work/app', now: NOW });
}

function side(db: Db, home: string, parentSessionId: string, nativeId = 'native-side') {
  return AcpRecorder.start(db, home, {
    workspaceId: 'app',
    machineId: 'm1',
    target: 'kiro',
    nativeId,
    cwd: '/work/app',
    kind: 'side',
    parentSessionId,
    now: NOW + 1000,
  });
}

describe('side chat columns (migration)', () => {
  it('adds them to a database made before they existed and reads old rows as main', () => {
    const { file, db } = setup();
    db.$sqlite.exec(
      "INSERT INTO agent_sessions (id, target_id, workspace_id, machine_id, started_at, last_event_at, status, source) VALUES ('old', 'kiro', 'app', 'm', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'ended', 'acp')"
    );
    db.$sqlite.exec('ALTER TABLE agent_sessions DROP COLUMN kind');
    db.$sqlite.exec('ALTER TABLE agent_sessions DROP COLUMN parent_session_id');
    closeDatabase(db);
    const raw = new DatabaseSync(file);
    const before = (raw.prepare('PRAGMA table_info(agent_sessions)').all() as { name: string }[]).map((c) => c.name);
    raw.close();
    expect(before).not.toContain('kind');

    const again = openDatabase(file);
    try {
      const names = (again.$sqlite.prepare('PRAGMA table_info(agent_sessions)').all() as { name: string }[]).map((c) => c.name);
      expect(names).toEqual(expect.arrayContaining(['kind', 'parent_session_id']));
      expect(again.$sqlite.prepare("SELECT kind, parent_session_id AS parent FROM agent_sessions WHERE id = 'old'").get()).toMatchObject({
        kind: 'main',
        parent: null,
      });
      expect(() => again.$sqlite.exec("UPDATE agent_sessions SET kind = 'weird' WHERE id = 'old'")).toThrow(/CHECK/);
    } finally {
      closeDatabase(again);
    }
  });
});

describe('side sessions', () => {
  it('records kind and parent, and lists the chats of one parent only', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const other = AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId: 'native-other', cwd: '/work/app', now: NOW });
    const a = side(db, home, parent.id, 'side-a');
    a.prompt('what does foo do?', NOW + 2000);
    a.reply('It adds.', NOW + 3000);
    a.stop('end_turn', NOW + 4000);
    side(db, home, other.id, 'side-b');

    expect(db.$sqlite.prepare('SELECT kind, parent_session_id AS parent FROM agent_sessions WHERE id = ?').get(parent.id)).toMatchObject({
      kind: 'main',
      parent: null,
    });
    const list = listSideSessions(db, parent.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: a.id, agent: 'kiro', title: 'what does foo do?' });
    expect(getSideSession(db, a.id)).toMatchObject({ id: a.id, parentId: parent.id, agent: 'kiro', workspaceId: 'app', cwd: '/work/app' });
    expect(getSideSession(db, parent.id)).toBeNull();
  });

  it('reads the thread as user and agent messages, joining the replies of one turn', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const s = side(db, home, parent.id);
    s.prompt('first?', NOW + 2000);
    s.reply('part one', NOW + 3000);
    s.reply('part two', NOW + 3100);
    s.stop('end_turn', NOW + 4000);
    s.prompt('second?', NOW + 5000);
    s.reply('answer two', NOW + 6000);
    expect(readSideThread(db, home, s.id).map((m) => [m.role, m.text])).toEqual([
      ['user', 'first?'],
      ['agent', 'part one\n\npart two'],
      ['user', 'second?'],
      ['agent', 'answer two'],
    ]);
  });

  it('reuse points the row at a new agent session, keeps the thread and clears the end', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const s = side(db, home, parent.id, 'side-old');
    s.prompt('q1', NOW + 2000);
    s.reply('a1', NOW + 3000);
    s.stop('end_turn', NOW + 4000);
    s.end('idle', NOW + 5000);
    expect(getSideSession(db, s.id)).toMatchObject({ status: 'ended' });

    const again = AcpRecorder.reuse(db, home, s.id, 'side-new', NOW + 6000);
    expect(again?.id).toBe(s.id);
    again!.prompt('q2', NOW + 7000);
    again!.reply('a2', NOW + 8000);
    again!.stop('end_turn', NOW + 9000);
    expect(
      db.$sqlite.prepare('SELECT native_id AS nativeId, status, ended_at AS endedAt, end_reason AS endReason FROM agent_sessions WHERE id = ?').get(s.id)
    ).toMatchObject({
      nativeId: 'side-new',
      status: 'idle',
      endedAt: null,
      endReason: null,
    });
    expect(readSideThread(db, home, s.id).map((m) => m.text)).toEqual(['q1', 'a1', 'q2', 'a2']);
    // A main session is never reused this way.
    expect(AcpRecorder.reuse(db, home, parent.id, 'x', NOW)).toBeNull();
  });

  it('never offers a side chat for resume, even after a server stop', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    const s = side(db, home, parent.id);
    s.end('server-stop', NOW + 5000);
    expect(getResumableAcpSession(db, s.id)).toBeNull();
  });

  it('deletes a side chat with its events, content and cards, and refuses a main session', () => {
    const { home, db } = setup();
    const parent = main(db, home);
    parent.prompt('main work', NOW + 1500);
    parent.reply('done', NOW + 1600);
    const s = side(db, home, parent.id);
    s.prompt('q', NOW + 2000);
    s.reply('a', NOW + 3000);
    s.stop('end_turn', NOW + 4000);
    expect(readSessionContent(db, home, s.id).length).toBeGreaterThan(0);

    expect(deleteSideSession(db, home, parent.id)).toBe(false);
    expect(deleteSideSession(db, home, s.id)).toBe(true);
    expect(deleteSideSession(db, home, s.id)).toBe(false);
    for (const table of ['agent_sessions', 'agent_events', 'agent_content', 'acp_permissions', 'agent_session_files']) {
      const column = table === 'agent_sessions' ? 'id' : 'session_id';
      expect((db.$sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(s.id) as { n: number }).n).toBe(0);
    }
    expect(readSessionContent(db, home, parent.id).length).toBeGreaterThan(0);
  });
});

describe('lastTurnSummaries', () => {
  it('returns the last turns, each with its prompt and the reply', () => {
    const { home, db } = setup();
    const m = main(db, home);
    for (let i = 1; i <= 5; i += 1) {
      m.prompt(`question ${i}`, NOW + i * 1000);
      m.reply(`answer ${i}`, NOW + i * 1000 + 100);
      m.stop('end_turn', NOW + i * 1000 + 200);
    }
    const turns = lastTurnSummaries(db, home, m.id, 3);
    expect(turns).toEqual([
      { turn: 3, prompt: 'question 3', reply: 'answer 3' },
      { turn: 4, prompt: 'question 4', reply: 'answer 4' },
      { turn: 5, prompt: 'question 5', reply: 'answer 5' },
    ]);
  });

  it('keeps a turn that has no reply yet (the agent is mid-turn)', () => {
    const { home, db } = setup();
    const m = main(db, home);
    m.prompt('first', NOW + 1000);
    m.reply('one', NOW + 1100);
    m.stop('end_turn', NOW + 1200);
    m.prompt('still working', NOW + 2000);
    expect(lastTurnSummaries(db, home, m.id, 3)).toEqual([
      { turn: 1, prompt: 'first', reply: 'one' },
      { turn: 2, prompt: 'still working', reply: '' },
    ]);
  });
});
