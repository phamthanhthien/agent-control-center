import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { AccDatabase } from '../client.js';
import { recordRecalls, type RecallInput } from './store.js';

/*
 * Recall log from the hooks (docs/spec-memory.md §6.4). The hook cannot open SQLite, so when it prints a memory block it appends a
 * line to `~/.acc/recall-spool/`. `acc` reads those lines on ingest and writes `memory_recalls` rows: one per memory, with the
 * session, the path (`hook-start` or `hook-prompt`) and the rank in the block. Each row also refreshes `last_used_at`.
 */

export const RECALL_SPOOL_DIR = 'recall-spool';
/** A line whose session is not known yet (the hook's own events are not ingested) waits this long, then is logged without a session. */
export const RECALL_WAIT_MS = 15 * 60_000;

interface SpoolNote {
  ts: number;
  target: string;
  sessionKey: string | null;
  root: string | null;
  path: 'hook-start' | 'hook-prompt';
  ids: string[];
}

export interface RecallIngestResult {
  notes: number;
  recalls: number;
  waiting: number;
}

function parseNote(line: string): SpoolNote | null {
  try {
    const raw = JSON.parse(line) as Partial<SpoolNote>;
    if (typeof raw.ts !== 'number' || typeof raw.target !== 'string' || !Array.isArray(raw.ids)) return null;
    if (raw.path !== 'hook-start' && raw.path !== 'hook-prompt') return null;
    const ids = raw.ids.filter((id): id is string => typeof id === 'string' && /^[0-9A-Za-z]{6,26}$/.test(id));
    return {
      ts: raw.ts,
      target: raw.target,
      sessionKey: typeof raw.sessionKey === 'string' ? raw.sessionKey : null,
      root: typeof raw.root === 'string' ? raw.root : null,
      path: raw.path,
      ids,
    };
  } catch {
    return null;
  }
}

/** Full id of the memory a printed prefix names, or null when it is unknown or ambiguous. */
function resolvePrefix(db: AccDatabase, prefix: string): string | null {
  const rows = db.$sqlite
    .prepare("SELECT id FROM memories WHERE id LIKE ? ESCAPE '\\' AND status != 'forgotten' LIMIT 2")
    .all(`${prefix.replace(/[\\%_]/g, '\\$&')}%`) as { id: string }[];
  return rows.length === 1 ? (rows[0]?.id ?? null) : null;
}

/**
 * Move the hook's notes into `memory_recalls`. A spool file is renamed to `.done` before it is read and removed afterwards, so
 * a hook appending at the same time is not lost. Notes of a session ACC has not seen yet are put back for the next round.
 */
export function ingestRecallSpool(db: AccDatabase, accHome: string, options: { machineId: string; now?: number }): RecallIngestResult {
  const result: RecallIngestResult = { notes: 0, recalls: 0, waiting: 0 };
  const dir = path.join(accHome, RECALL_SPOOL_DIR);
  if (!existsSync(dir)) return result;
  const now = options.now ?? Date.now();
  const claimed: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.ndjson')) {
      const done = path.join(dir, `${name}.${process.pid}.done`);
      try {
        renameSync(path.join(dir, name), done);
        claimed.push(done);
      } catch {
        // Another process took it.
      }
    } else if (name.endsWith('.done')) {
      claimed.push(path.join(dir, name));
    }
  }
  const sessionOf = db.$sqlite.prepare('SELECT id FROM agent_sessions WHERE target_id = ? AND machine_id = ? AND native_id = ?');
  const later: string[] = [];
  for (const file of claimed) {
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const note = parseNote(line);
      if (!note) continue;
      const session = note.sessionKey ? (sessionOf.get(note.target, options.machineId, note.sessionKey) as { id: string } | undefined) : undefined;
      if (note.sessionKey && !session && now - note.ts < RECALL_WAIT_MS) {
        later.push(line);
        result.waiting += 1;
        continue;
      }
      const recalls: RecallInput[] = [];
      note.ids.forEach((prefix, index) => {
        const memoryId = resolvePrefix(db, prefix);
        if (memoryId) recalls.push({ memoryId, sessionId: session?.id ?? null, path: note.path, rank: index + 1 });
      });
      recordRecalls(db, recalls, note.ts);
      result.notes += 1;
      result.recalls += recalls.length;
    }
  }
  for (const file of claimed) rmSync(file, { force: true });
  if (later.length > 0) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    appendFileSync(path.join(dir, `retry-${now}.ndjson`), `${later.join('\n')}\n`, { mode: 0o600 });
  }
  return result;
}
