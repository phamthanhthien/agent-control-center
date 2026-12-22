import { sessionGraph } from '@acc/db';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  buildStreamRows,
  closeDatabase,
  getSession,
  listSessionEventsBySeq,
  liveStamp,
  openDatabase,
  readSessionEventsPage,
  sessionMaxSeq,
  sessionsWatermark,
  type AccDatabase,
  type SessionStatus,
} from '@acc/db';
import type { LiveSource } from './hub.js';

/**
 * The hub's data source: indexed lookups against `<home>/acc.db`, read-only and without migrating. No ingest here:
 * the server ingester owns it and calls `hub.notify()` after a commit.
 */
export function createLiveSource(home: string): LiveSource {
  const file = path.join(home, 'acc.db');
  async function withDb<T>(fn: (db: AccDatabase) => T | Promise<T>, fallback: T): Promise<T> {
    if (!existsSync(file)) return fallback;
    const db = openDatabase(file, { migrate: false, readOnly: true });
    try {
      return await fn(db);
    } catch {
      return fallback;
    } finally {
      closeDatabase(db);
    }
  }
  return {
    treeMark: (id) => withDb((db) => sessionGraph(db, id)?.stamp ?? null, null),
    listMark: () => withDb((db) => sessionsWatermark(db), null),
    sessionMark: (id) =>
      withDb(async (db) => {
        const row = await getSession(db, id);
        if (!row) return null;
        const status = (['running', 'idle', 'ended', 'error'].includes(row.status) ? row.status : 'ended') as SessionStatus;
        return {
          stamp: liveStamp([row]),
          status,
          endedAt: row.endedAt,
          lastEventAt: row.lastEventAt,
          maxSeq: sessionMaxSeq(db, id),
          counters: {
            turns: row.turns,
            calls: row.toolCalls,
            fail: row.toolFailures,
            files: row.fileEdits,
            mcp: row.mcpCalls,
            sub: row.subagents,
            ctx: row.contextPeakPct,
          },
        };
      }, null),
    rows: (id, after) =>
      withDb(
        async (db) => {
          const page = await readSessionEventsPage(db, home, id, after, 500);
          return { rows: page.rows, last: page.last };
        },
        { rows: [], last: after }
      ),
    rowsBySeq: (id, seqs) => withDb(async (db) => buildStreamRows(db, home, id, await listSessionEventsBySeq(db, id, seqs)), []),
  };
}
