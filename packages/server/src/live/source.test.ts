import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { createContainer } from '../container.js';
import { startServer } from '../lifecycle.js';
import { createLiveHub } from './hub.js';
import { createLiveSource } from './source.js';
import { createLiveStream } from './stream.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-live-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function seed(events: number) {
  const db = openDatabase(path.join(dir, 'acc.db'));
  const at = '2026-11-30T12:00:00.000Z';
  db.$sqlite
    .prepare(
      `INSERT OR IGNORE INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status, turns, tool_calls)
       VALUES ('s1', 'kiro', 's1', 0, 'cli', 'app', 'm1', 'me', ?, ?, 'running', 1, 2)`
    )
    .run(at, at);
  const insert = db.$sqlite.prepare(
    `INSERT OR IGNORE INTO agent_events (id, session_id, seq, ts, type, native, tool) VALUES (?, 's1', ?, ?, 'tool.call', 'n', 'Read')`
  );
  for (let i = 1; i <= events; i++) insert.run(`e${i}`, i, at);
  closeDatabase(db);
}

describe('createLiveSource', () => {
  it('publishes a single tree frame for each child or alert change', async () => {
    seed(1);
    const hub = createLiveHub(createLiveSource(dir), { intervalMs: 60000, fastMs: 60000 });
    const frames: string[] = [];
    const sub = {
      session: 's1',
      after: 1,
      send: (m: import('./hub.js').LiveMessage) => {
        if (m.event === 'tree') frames.push(m.data.stamp);
      },
    };
    const stop = hub.subscribe(sub);
    const db = openDatabase(path.join(dir, 'acc.db'));
    try {
      await expect.poll(() => sub).toMatchObject({ primed: true });
      db.$sqlite.exec(
        "INSERT INTO agent_sessions(id,target_id,workspace_id,machine_id,started_at,last_event_at,status,kind,parent_session_id,source) VALUES('kid','kiro','w','m','1','1','running','child','s1','acp')"
      );
      hub.notify();
      await expect.poll(() => frames.length).toBe(1);
      hub.notify();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(frames).toHaveLength(1);
      db.$sqlite.exec(
        "INSERT INTO session_alerts(id,session_id,kind,reason,severity,evidence_json,opened_at,last_seen_at) VALUES('a','kid','stuck','stuck.open-turn','warn','{}','1','1')"
      );
      hub.notify();
      await expect.poll(() => frames.length).toBe(2);
      expect(new Set(frames).size).toBe(2);
    } finally {
      stop();
      closeDatabase(db);
    }
  });
  it('answers empty before a database exists, then reads marks and rows without writing', async () => {
    const source = createLiveSource(dir);
    expect(await source.listMark()).toBeNull();
    expect(await source.sessionMark('s1')).toBeNull();
    expect(await source.rows('s1', 0)).toEqual({ rows: [], last: 0 });
    seed(3);
    expect(await source.listMark()).toMatch(/^1:/);
    expect(await source.sessionMark('s1')).toMatchObject({ status: 'running', maxSeq: 3, counters: { turns: 1, calls: 2 } });
    const page = await source.rows('s1', 1);
    expect(page.rows.map((r) => r.seq)).toEqual([2, 3]);
    expect(page.last).toBe(3);
    expect((await source.rowsBySeq('s1', [2])).map((r) => r.seq)).toEqual([2]);
  });
});

describe('live stream over a real server', () => {
  it('streams the current state and new events to an authenticated client and frees the hub on disconnect', async () => {
    seed(2);
    const hub = createLiveHub(createLiveSource(dir), { intervalMs: 20, fastMs: 20 });
    const running = await startServer(createContainer({ home: dir, schemaVersion: 's', appVersion: 'a' }), { live: createLiveStream(hub, { epoch: 'e1' }) });
    try {
      const url = `http://127.0.0.1:${running.port}/api/v1/live/stream?session=s1&since=1`;
      expect((await fetch(url)).status).toBe(401);
      const controller = new AbortController();
      const response = await fetch(url, { headers: { authorization: `Bearer ${running.token}` }, signal: controller.signal });
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      const reader = response.body!.getReader();
      let text = '';
      const read = async (needle: string) => {
        while (!text.includes(needle)) text += new TextDecoder().decode((await reader.read()).value);
      };
      await read('id: e1:2\nevent: event');
      expect(text).toContain('event: session');
      expect(text).not.toContain('id: e1:1\n');
      seed(3);
      await read('id: e1:3\nevent: event');
      expect(hub.size()).toBe(1);
      controller.abort();
      const end = Date.now() + 2000;
      while (hub.size() > 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
      expect(hub.size()).toBe(0);
    } finally {
      await running.close();
    }
  });
});
