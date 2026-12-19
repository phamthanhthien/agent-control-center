import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createTwoFilesPatch } from 'diff';
import { CONTENT_RETENTION_DAYS, type ContentEdit, type ContentRecord, type StoredContent } from '@acc/core';
import { capText, redactText } from '@acc/hooks-runtime';
import type { AccDatabase } from '../client.js';
import { mapWorkspace } from './ingest.js';
import { plainRows } from '../plain.js';

/*
 * Session content store.
 *
 * Layout: `<ACC_HOME>/content/<yyyy-mm>/<session-id>/content.ndjson.gz`. Each ingest run appends one gzip member with
 * that session's new records, one JSON object per line. `agent_content` keeps the byte offset and length of the member
 * and the line inside it, so reading one record decompresses one member, not the whole session.
 *
 * Why gzip and one file per session: gzip is in every supported Node (zstd needs 22.15+, we support 22.13), members can
 * be appended without rewriting earlier data, and a session folder is the unit we delete (retention, purge, prune).
 *
 * PRIVACY: content never leaves this machine. Nothing in ACC may upload, sync or send it; Team Center sync (Phase 2)
 * must exclude `content/` and `agent_content`. Records arrive already redacted from the hot path; ingest redacts again
 * whatever it adds (transcript text, diffs).
 */

export const CONTENT_DIR = 'content';
export const CONTENT_SPOOL_DIR = 'content-spool';
const MAX_DIFF_CHARS = 200_000;

export interface ContentIngestOptions {
  accHome: string;
  machineId: string;
  now?: number;
}

export interface ContentIngestResult {
  records: number;
  sessions: number;
  bytes: number;
  /** Records for a workspace that is not registered, has content off, or a session we could not find. */
  dropped: number;
}

function contentRoot(accHome: string): string {
  return path.join(accHome, CONTENT_DIR);
}

/** Workspaces with content off. No row means on. */
export function contentOffWorkspaces(db: AccDatabase): Set<string> {
  const rows = db.$sqlite.prepare("SELECT workspace_id AS id FROM workspace_content WHERE state = 'off'").all() as { id: string }[];
  return new Set(rows.map((row) => row.id));
}

export function contentStateOf(db: AccDatabase, workspaceId: string): 'on' | 'off' {
  return contentOffWorkspaces(db).has(workspaceId) ? 'off' : 'on';
}

export function setContentState(db: AccDatabase, workspaceId: string, state: 'on' | 'off', now = Date.now()): void {
  db.$sqlite
    .prepare(
      'INSERT INTO workspace_content (workspace_id, state, updated_at) VALUES (?, ?, ?) ON CONFLICT (workspace_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at'
    )
    .run(workspaceId, state, new Date(now).toISOString());
}

/**
 * Write `<ACC_HOME>/content.json` with the roots of registered workspaces whose content is on. The hot path reads only
 * this file, never the database. Written atomically.
 */
export function writeContentRoots(db: AccDatabase, accHome: string): string[] {
  const off = contentOffWorkspaces(db);
  const rows = db.$sqlite.prepare('SELECT id, path FROM workspaces ORDER BY id').all() as { id: string; path: string }[];
  const roots = rows.filter((row) => !off.has(row.id) && row.path).map((row) => row.path);
  mkdirSync(accHome, { recursive: true, mode: 0o700 });
  const file = path.join(accHome, 'content.json');
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ roots }, null, 1)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
  return roots;
}

/* ----------------------------------------------------------------- diffs */

function stripCut(text: string | undefined): string {
  return (text ?? '').replace(/\n\[truncated \d+ characters\]$/, '');
}

/** Old and new text of a Codex patch section (`-` lines old, `+` lines new, context in both). */
function patchSides(patch: string): { old: string; next: string } {
  const old: string[] = [];
  const next: string[] = [];
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) continue;
    if (line.startsWith('-')) old.push(line.slice(1));
    else if (line.startsWith('+')) next.push(line.slice(1));
    else {
      const body = line.startsWith(' ') ? line.slice(1) : line;
      old.push(body);
      next.push(body);
    }
  }
  return { old: old.join('\n'), next: next.join('\n') };
}

function countDiff(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) removed += 1;
  }
  return { added, removed };
}

/**
 * Unified diff (git style, so `react-diff-view` can parse it) for one edit. Snippet edits (`str_replace`, Cursor
 * `edits[]`) only know the replaced text, so hunk line numbers count from the start of the snippet, not the file.
 */
export function editDiff(edit: ContentEdit): { path: string; op: ContentEdit['op']; added: number; removed: number; diff?: string; redacted?: boolean } {
  if (edit.redacted) return { path: edit.path, op: edit.op, added: 0, removed: 0, redacted: true };
  let oldText = stripCut(edit.old);
  let newText = stripCut(edit.new);
  if (edit.patch !== undefined) {
    const sides = patchSides(stripCut(edit.patch));
    oldText = sides.old;
    newText = sides.next;
  }
  if (edit.op === 'delete') newText = '';
  const withNewline = (text: string): string => (text && !text.endsWith('\n') ? `${text}\n` : text);
  const oldName = edit.op === 'create' ? '/dev/null' : `a/${edit.path}`;
  const newName = edit.op === 'delete' ? '/dev/null' : `b/${edit.path}`;
  const patch = createTwoFilesPatch(oldName, newName, withNewline(oldText), withNewline(newText), undefined, undefined, { context: 3 });
  // `createTwoFilesPatch` starts with an `Index:`/`===` banner; react-diff-view wants a `diff --git` header.
  const body = patch.split('\n').filter((line) => !line.startsWith('Index:') && !/^=+$/.test(line));
  const diff = capText(redactText([`diff --git a/${edit.path} b/${edit.path}`, ...body].join('\n')), MAX_DIFF_CHARS);
  return { path: edit.path, op: edit.op, ...countDiff(diff), diff };
}

/* ------------------------------------------------------------ transcripts */

function textBlocks(content: unknown, types: string[]): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) =>
      block && typeof block === 'object' && types.includes(String((block as { type?: unknown }).type)) ? String((block as { text?: unknown }).text ?? '') : ''
    )
    .filter(Boolean)
    .join('\n');
}

/**
 * Last assistant text of a Claude Code (`{type:"assistant",message:{content:[{type:"text"}]}}`) or Codex
 * (`{type:"response_item",payload:{type:"message",role:"assistant",content:[{type:"output_text"}]}}`) transcript.
 * Read at ingest, after the turn, so the agent is never blocked. Only the tail of the file is read.
 */
export function lastAssistantText(file: string): string | undefined {
  let raw: string;
  try {
    const size = statSync(file).size;
    const take = Math.min(size, 4 << 20);
    const buffer = Buffer.alloc(take);
    const fd = openSync(file, 'r');
    try {
      readSync(fd, buffer, 0, take, size - take);
    } finally {
      closeSync(fd);
    }
    raw = buffer.toString('utf8');
  } catch {
    return undefined;
  }
  const lines = raw.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]?.trim();
    if (!line) continue;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const message = entry.message as { role?: unknown; content?: unknown } | undefined;
    if (entry.type === 'assistant' && message) {
      const text = textBlocks(message.content, ['text']);
      if (text) return text;
    }
    const payload = entry.payload as { type?: unknown; role?: unknown; content?: unknown } | undefined;
    if (entry.type === 'response_item' && payload?.type === 'message' && payload.role === 'assistant') {
      const text = textBlocks(payload.content, ['output_text', 'text']);
      if (text) return text;
    }
  }
  return undefined;
}

/** Kiro sessions live in `<kiro home>/sessions/<workspace hash>/<sess_id>/messages.jsonl`. */
function kiroMessagesFile(sessionKey: string, kiroHome: string): string | undefined {
  if (!/^sess_[\w-]{8,80}$/.test(sessionKey)) return undefined;
  const root = path.join(kiroHome, 'sessions');
  let dirs: string[];
  try {
    dirs = readdirSync(root);
  } catch {
    return undefined;
  }
  for (const dir of dirs) {
    const file = path.join(root, dir, sessionKey, 'messages.jsonl');
    if (existsSync(file)) return file;
  }
  return undefined;
}

/**
 * The reply of the Kiro turn that ended at `stopTs`: every `assistant` / `Say` text after the last `user` message before
 * the stop. `.kiro/hooks` Stop payloads carry no reply, so ingest reads it from the session file. Only the tail is read.
 */
export function kiroTurnReply(sessionKey: string, stopTs: number, kiroHome: string = path.join(homedir(), '.kiro')): string | undefined {
  const file = kiroMessagesFile(sessionKey, kiroHome);
  if (!file) return undefined;
  let raw: string;
  try {
    const size = statSync(file).size;
    const take = Math.min(size, 8 << 20);
    const buffer = Buffer.alloc(take);
    const fd = openSync(file, 'r');
    try {
      readSync(fd, buffer, 0, take, size - take);
    } finally {
      closeSync(fd);
    }
    raw = buffer.toString('utf8');
  } catch {
    return undefined;
  }
  // A Say can be written a moment after the Stop hook starts.
  const until = stopTs + 5000;
  let says: string[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let entry: { timestamp?: unknown; payload?: { type?: unknown; operationType?: unknown; content?: unknown } };
    try {
      entry = JSON.parse(line) as typeof entry;
    } catch {
      continue;
    }
    const at = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : Number.NaN;
    if (Number.isNaN(at) || at > until) continue;
    const p = entry.payload;
    if (!p) continue;
    if (p.type === 'user' && at <= stopTs) says = [];
    else if (p.type === 'assistant' && p.operationType === 'Say' && typeof p.content === 'string' && p.content.trim()) says.push(p.content);
  }
  return says.length ? says.join('\n\n') : undefined;
}

/* ---------------------------------------------------------------- ingest */

function readSpool(dir: string): { files: string[]; records: ContentRecord[] } {
  const files: string[] = [];
  const records: ContentRecord[] = [];
  if (!existsSync(dir)) return { files, records };
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    let claimed = full;
    if (name.endsWith('.ndjson')) {
      try {
        renameSync(full, `${full}.done`);
        claimed = `${full}.done`;
      } catch {
        continue;
      }
    } else if (!name.endsWith('.done')) continue;
    files.push(claimed);
    let text = '';
    try {
      text = readFileSync(/* turbopackIgnore: true */ claimed, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line) as ContentRecord;
        if (record && record.v === 1 && typeof record.cid === 'string' && typeof record.kind === 'string' && typeof record.ts === 'number')
          records.push(record);
      } catch {
        // A torn line from a crashed hook. Dropped.
      }
    }
  }
  return { files, records };
}

function monthOf(iso: string): string {
  return iso.slice(0, 7);
}

/** Turn a spool record into what is stored. The transcript path is read here and then forgotten. */
export function toStored(record: ContentRecord, eventId: string | null): StoredContent {
  const stored: StoredContent = { eid: eventId, ts: record.ts, kind: record.kind };
  let text = record.text;
  if (!text && record.transcript) {
    const found = lastAssistantText(record.transcript);
    if (found) text = capText(redactText(found));
  }
  if (!text && record.kind === 'reply' && record.target === 'kiro' && record.sessionKey) {
    const found = kiroTurnReply(record.sessionKey, record.ts, process.env.ACC_KIRO_HOME);
    if (found) text = capText(redactText(found));
  }
  if (text) stored.text = text;
  for (const key of ['tool', 'useId', 'input', 'output', 'command'] as const) if (record[key] !== undefined) stored[key] = record[key];
  if (record.ok !== undefined) stored.ok = record.ok;
  if (record.durationMs !== undefined) stored.durationMs = record.durationMs;
  if (record.edits && record.edits.length > 0) stored.files = record.edits.map(editDiff);
  return stored;
}

export interface ContentItem {
  /** Row id in `agent_content`, `<session id>:<cid>`. */
  id: string;
  record: ContentRecord;
  stored: StoredContent;
}

/**
 * Append records of one session to its content file as one gzip member and index them. The caller owns the transaction.
 * Used by the spool ingest and by `acc sessions import`. Returns the bytes written.
 */
export function storeSessionContent(db: AccDatabase, accHome: string, session: { id: string; started: string }, items: ContentItem[]): number {
  const insert = db.$sqlite.prepare(
    'INSERT INTO agent_content (id, session_id, event_id, ts, kind, file, member_offset, member_length, line, size, tool, use_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const relDir = path.posix.join(monthOf(session.started), session.id);
  const relFile = path.posix.join(relDir, 'content.ndjson.gz');
  const absDir = path.join(contentRoot(accHome), ...relDir.split('/'));
  mkdirSync(absDir, { recursive: true, mode: 0o700 });
  const absFile = path.join(absDir, 'content.ndjson.gz');
  const lines = items.map((item) => JSON.stringify(item.stored));
  const member = gzipSync(Buffer.from(`${lines.join('\n')}\n`, 'utf8'));
  const offset = existsSync(absFile) ? statSync(absFile).size : 0;
  appendFileSync(absFile, member, { mode: 0o600 });
  items.forEach((item, line) => {
    insert.run(
      item.id,
      session.id,
      item.stored.eid,
      new Date(item.record.ts).toISOString(),
      item.record.kind,
      relFile,
      offset,
      member.length,
      line,
      Buffer.byteLength(lines[line] ?? ''),
      item.record.tool ?? null,
      item.record.useId ?? null
    );
  });
  return member.length;
}

/**
 * Move the content spool into `<ACC_HOME>/content/` and index it. Runs after the metadata ingest, so every session the
 * records belong to already exists. Records of a workspace with content off are dropped here too (the hot path already
 * skips them; this covers a switch flipped while a record sat in the spool).
 */
export function ingestContent(db: AccDatabase, options: ContentIngestOptions): ContentIngestResult {
  const sqlite = db.$sqlite;
  const result: ContentIngestResult = { records: 0, sessions: 0, bytes: 0, dropped: 0 };
  const spool = path.join(options.accHome, CONTENT_SPOOL_DIR);
  const { files, records } = readSpool(spool);
  if (records.length === 0) {
    for (const file of files) rmSync(file, { force: true });
    return result;
  }
  const workspaces = (sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[]).map((row) => ({ id: row.id, path: row.path }));
  const off = contentOffWorkspaces(db);
  const sessionByKey = sqlite.prepare(
    'SELECT id, workspace_id AS ws, started_at AS started FROM agent_sessions WHERE target_id = ? AND machine_id = ? AND native_id = ?'
  );
  const sessionInferred = sqlite.prepare(
    'SELECT id, workspace_id AS ws, started_at AS started FROM agent_sessions WHERE target_id = ? AND workspace_id = ? AND machine_id = ? AND started_at <= ? ORDER BY started_at DESC LIMIT 1'
  );
  const eventByCid = sqlite.prepare("SELECT id FROM agent_events WHERE session_id = ? AND json_extract(meta_json, '$.cid') = ? LIMIT 1");
  const seen = sqlite.prepare('SELECT 1 AS hit FROM agent_content WHERE id = ? LIMIT 1');

  const bySession = new Map<string, { session: { id: string; started: string }; items: { id: string; record: ContentRecord; stored: StoredContent }[] }>();
  for (const record of records.sort((a, b) => a.ts - b.ts)) {
    const mapped = record.root ? mapWorkspace(record.root, workspaces) : null;
    if (!mapped || off.has(mapped.workspace.id)) {
      result.dropped += 1;
      continue;
    }
    const session = (
      record.sessionKey
        ? sessionByKey.get(record.target, options.machineId, record.sessionKey)
        : sessionInferred.get(record.target, mapped.workspace.id, options.machineId, new Date(record.ts + 1000).toISOString())
    ) as { id: string; ws: string; started: string } | undefined;
    if (!session) {
      result.dropped += 1;
      continue;
    }
    // The cid is unique per hook call, so replaying a `.done` file after a crash does not duplicate records.
    const id = `${session.id}:${record.cid}`;
    if (seen.get(id)) continue;
    const event = eventByCid.get(session.id, record.cid) as { id: string } | undefined;
    const entry = bySession.get(session.id) ?? { session: { id: session.id, started: session.started }, items: [] };
    entry.items.push({ id, record, stored: toStored(record, event?.id ?? null) });
    bySession.set(session.id, entry);
  }

  sqlite.exec('BEGIN IMMEDIATE');
  try {
    for (const { session, items } of bySession.values()) {
      const bytes = storeSessionContent(db, options.accHome, session, items);
      result.records += items.length;
      result.sessions += 1;
      result.bytes += bytes;
    }
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
  for (const file of files) {
    try {
      unlinkSync(file);
    } catch {
      // Replaying it next time is safe (ids are stable).
    }
  }
  return result;
}

/* ------------------------------------------------------------------ read */

export interface ContentIndexRow {
  id: string;
  eventId: string | null;
  ts: string;
  kind: string;
  file: string;
  offset: number;
  length: number;
  line: number;
  size: number;
}

export function contentIndex(db: AccDatabase, sessionId: string): ContentIndexRow[] {
  return plainRows(
    db.$sqlite
      .prepare(
        'SELECT id, event_id AS eventId, ts, kind, file, member_offset AS offset, member_length AS length, line, size FROM agent_content WHERE session_id = ? ORDER BY ts, file, member_offset, line'
      )
      .all(sessionId) as unknown as ContentIndexRow[]
  );
}

/** Every stored record of a session, in time order. Members are decompressed once each. */
export function readSessionContent(
  db: AccDatabase,
  accHome: string,
  sessionId: string,
  options: { eventIds?: ReadonlySet<string> } = {}
): (StoredContent & { id: string })[] {
  const all = contentIndex(db, sessionId);
  // `eventIds` limits the read to the records of those events, so the live stream does not decompress the whole session.
  const rows = options.eventIds ? all.filter((row) => row.eventId !== null && options.eventIds!.has(row.eventId)) : all;
  const members = new Map<string, string[]>();
  const out: (StoredContent & { id: string })[] = [];
  for (const row of rows) {
    const key = `${row.file}@${row.offset}`;
    let lines = members.get(key);
    if (!lines) {
      try {
        const abs = path.join(contentRoot(accHome), ...row.file.split(/[\\/]/));
        const fd = openSync(abs, 'r');
        const buffer = Buffer.alloc(row.length);
        try {
          readSync(fd, buffer, 0, row.length, row.offset);
        } finally {
          closeSync(fd);
        }
        lines = gunzipSync(buffer).toString('utf8').split('\n');
      } catch {
        lines = [];
      }
      members.set(key, lines);
    }
    const line = lines[row.line];
    if (!line) continue;
    try {
      out.push({ id: row.id, ...(JSON.parse(line) as StoredContent) });
    } catch {
      // Corrupt line: skipped.
    }
  }
  return out;
}

export interface ContentSummary {
  sessions: number;
  records: number;
  bytes: number;
  oldest: string | null;
}

/** Totals for `acc content status` and the dashboard. Bytes are on disk (compressed). */
export function contentSummary(db: AccDatabase, accHome: string, workspaceId?: string): ContentSummary {
  const where = workspaceId ? 'WHERE s.workspace_id = ?' : '';
  const row = db.$sqlite
    .prepare(
      `SELECT COUNT(DISTINCT c.session_id) AS sessions, COUNT(*) AS records, MIN(c.ts) AS oldest FROM agent_content c JOIN agent_sessions s ON s.id = c.session_id ${where}`
    )
    .get(...(workspaceId ? [workspaceId] : [])) as { sessions: number; records: number; oldest: string | null };
  const files = db.$sqlite
    .prepare(`SELECT DISTINCT c.file AS file FROM agent_content c JOIN agent_sessions s ON s.id = c.session_id ${where}`)
    .all(...(workspaceId ? [workspaceId] : [])) as { file: string }[];
  let bytes = 0;
  for (const file of files) {
    try {
      bytes += statSync(path.join(contentRoot(accHome), ...file.file.split(/[\\/]/))).size;
    } catch {
      // Already deleted.
    }
  }
  return { sessions: Number(row.sessions ?? 0), records: Number(row.records ?? 0), bytes, oldest: row.oldest ?? null };
}

/* ----------------------------------------------------------------- purge */

export interface PurgeOptions {
  workspaceId?: string;
  /** Delete content of sessions whose last event is before this instant. */
  before?: string;
  /** Session ids to purge (prune of metadata passes the sessions it deletes). */
  sessionIds?: string[];
}

export interface PurgeResult {
  sessions: number;
  records: number;
}

/** Delete content folders and their index rows. Metadata stays. */
export function purgeContent(db: AccDatabase, accHome: string, options: PurgeOptions = {}): PurgeResult {
  const sqlite = db.$sqlite;
  const where: string[] = [];
  const args: string[] = [];
  if (options.workspaceId) {
    where.push('s.workspace_id = ?');
    args.push(options.workspaceId);
  }
  if (options.before) {
    where.push("s.last_event_at < ? AND COALESCE(s.imported_at, '') < ?");
    args.push(options.before, options.before);
  }
  if (options.sessionIds) {
    where.push('c.session_id IN (SELECT value FROM json_each(?))');
    args.push(JSON.stringify(options.sessionIds));
  }
  // Audit rows also exist for sessions with content recording switched off.
  const auditFilter = where.length ? 'WHERE ' + where.join(' AND ') : '';
  sqlite
    .prepare(`DELETE FROM gateway_calls WHERE id IN (SELECT c.id FROM gateway_calls c JOIN agent_sessions s ON s.id=c.session_id ${auditFilter})`)
    .run(...args);
  // Index rows whose session is already gone (metadata pruned) are always removed.
  const orphan = options.sessionIds ? '' : ' OR s.id IS NULL';
  const filter = where.length > 0 ? `WHERE (${where.join(' AND ')})${orphan}` : '';
  const rows = sqlite
    .prepare(
      `SELECT c.session_id AS session, c.file AS file, COUNT(*) AS n FROM agent_content c LEFT JOIN agent_sessions s ON s.id = c.session_id ${filter} GROUP BY c.session_id, c.file`
    )
    .all(...args) as { session: string; file: string; n: number }[];
  const result: PurgeResult = { sessions: 0, records: 0 };
  const sessions = new Set<string>();
  const remove = sqlite.prepare('DELETE FROM agent_content WHERE session_id = ?');
  for (const row of rows) {
    const dir = path.dirname(path.join(contentRoot(accHome), ...row.file.split(/[\\/]/)));
    rmSync(dir, { recursive: true, force: true });
    result.records += Number(row.n);
    if (!sessions.has(row.session)) {
      sessions.add(row.session);
      remove.run(row.session);
    }
  }
  result.sessions = sessions.size;
  // Empty month folders.
  const root = contentRoot(accHome);
  if (existsSync(root)) {
    for (const month of readdirSync(root)) {
      const dir = path.join(root, month);
      try {
        if (statSync(dir).isDirectory() && readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true });
      } catch {
        // Raced with another purge.
      }
    }
  }
  return result;
}

/** Content retention (owner decision 5): 30 days after the session's last event. */
export function pruneContent(db: AccDatabase, accHome: string, options: { days?: number; now?: number; all?: boolean } = {}): PurgeResult {
  if (options.all) return purgeContent(db, accHome, {});
  const cutoff = new Date((options.now ?? Date.now()) - (options.days ?? CONTENT_RETENTION_DAYS) * 86_400_000).toISOString();
  return purgeContent(db, accHome, { before: cutoff });
}

/** True when the session's content is past retention or was never recorded. */
export function contentExpired(lastEventAt: string, now = Date.now(), days = CONTENT_RETENTION_DAYS): boolean {
  return now - Date.parse(lastEventAt) > days * 86_400_000;
}
