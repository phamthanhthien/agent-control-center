import { matchEntities, type GraphEntity } from '@acc/core';
import { diffWords } from 'diff';
import type { AccDatabase } from '../client.js';
import { ulid } from '../ids.js';
import { plainRows } from '../plain.js';
import { dropVector } from './vector/vec.js';
import { cleanMemoryText, foldText, ftsQuery, isNegative, normalizeForMatch, similarity, tokenize } from './text.js';
import {
  FORGET_RETENTION_DAYS,
  MemoryError,
  RECALL_RETENTION_DAYS,
  isMemoryScope,
  isMemoryStatus,
  isMemoryType,
  type ChangedBy,
  type MemoryEntityRow,
  type MemoryMethod,
  type MemoryRecallRow,
  type MemoryRow,
  type MemoryScope,
  type MemorySourceRow,
  type MemoryStatus,
  type MemoryType,
  type MemoryVersionRow,
} from './types.js';

/** Two memories of one type that share at least this share of their words are the same memory (spec §4.4, lexical only). */
export const DUPLICATE_SIMILARITY = 0.8;
const CANDIDATES = 20;
const CONFIDENCE_BY_METHOD: Record<MemoryMethod, number> = { user: 1, agent: 0.9, 'auto-rule': 0.85, llm: 0.7, import: 0.8, home: 0.85 };
const CONFIDENCE_CAP = 0.95;
const LLM_CONFIDENCE_CAP = 0.7;

/** The `changed_by` of the first version of a memory made by `method` (a home memory counts as an import). */
function changedByOf(method: MemoryMethod): ChangedBy {
  return method === 'auto-rule' ? 'rule' : method === 'home' ? 'import' : method;
}

/* ------------------------------------------------------------------ plumbing */

let savepoint = 0;

/** Run `fn` in a transaction; nested calls become savepoints, so a failure rolls back only its own part. */
export function inTransaction<T>(db: AccDatabase, fn: () => T): T {
  const sqlite = db.$sqlite;
  if (sqlite.isTransaction) {
    savepoint += 1;
    const name = `acc_memory_${savepoint}`;
    sqlite.exec(`SAVEPOINT ${name}`);
    try {
      const result = fn();
      sqlite.exec(`RELEASE ${name}`);
      return result;
    } catch (error) {
      sqlite.exec(`ROLLBACK TO ${name}`);
      sqlite.exec(`RELEASE ${name}`);
      throw error;
    }
  }
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    sqlite.exec('COMMIT');
    return result;
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

interface RawMemory {
  id: string;
  text: string;
  text_norm: string;
  type: string;
  scope: string;
  origin_workspace: string | null;
  status: string;
  confidence: number;
  strength: number;
  count: number;
  pinned: number;
  stale: number;
  conflict: number;
  version: number;
  origin_method: string;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
  superseded_by: string | null;
  forgotten_at: string | null;
  delete_proposed_at: string | null;
}

export function toMemory(row: RawMemory): MemoryRow {
  return {
    id: row.id,
    text: row.text,
    type: row.type as MemoryType,
    scope: row.scope as MemoryScope,
    originWorkspace: row.origin_workspace,
    status: row.status as MemoryStatus,
    confidence: row.confidence,
    strength: row.strength,
    count: row.count,
    pinned: row.pinned === 1,
    stale: row.stale === 1,
    conflict: row.conflict === 1,
    version: row.version,
    originMethod: row.origin_method as MemoryMethod,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    supersededBy: row.superseded_by,
    forgottenAt: row.forgotten_at,
    deleteProposedAt: row.delete_proposed_at,
  };
}

export function getMemory(db: AccDatabase, id: string): MemoryRow | null {
  const row = db.$sqlite.prepare('SELECT * FROM memories WHERE id = ?').get(id) as RawMemory | undefined;
  return row ? toMemory(row) : null;
}

function mustGet(db: AccDatabase, id: string): MemoryRow {
  const row = getMemory(db, id);
  if (!row) throw new MemoryError('not_found', `No memory ${id}.`);
  return row;
}

/** Resolve a full id, or a unique prefix of one (ULIDs share their first characters, so a prefix needs about 8 characters). */
export function resolveMemoryId(db: AccDatabase, idOrPrefix: string): string {
  const exact = db.$sqlite.prepare('SELECT id FROM memories WHERE id = ?').get(idOrPrefix) as { id: string } | undefined;
  if (exact) return exact.id;
  const like = db.$sqlite.prepare("SELECT id FROM memories WHERE id LIKE ? ESCAPE '\\' LIMIT 3").all(`${idOrPrefix.replace(/[\\%_]/g, '\\$&')}%`) as {
    id: string;
  }[];
  if (like.length === 1) return like[0]!.id;
  if (like.length > 1) throw new MemoryError('invalid', `The id ${idOrPrefix} matches more than one memory. Use more characters.`);
  throw new MemoryError('not_found', `No memory ${idOrPrefix}.`);
}

/* ------------------------------------------------------------------ index (FTS, entities) */

function entityNames(db: AccDatabase, id: string): string[] {
  return (
    db.$sqlite
      .prepare('SELECT e.name FROM memory_entity_links l JOIN memory_entities e ON e.id = l.entity_id WHERE l.memory_id = ? ORDER BY e.name')
      .all(id) as { name: string }[]
  ).map((row) => row.name);
}

/** Rebuild the full-text row of one memory. Forgotten memories are not indexed, so they never show up in a search. */
export function reindexMemory(db: AccDatabase, id: string): void {
  const sqlite = db.$sqlite;
  const row = sqlite.prepare('SELECT rowid AS rid, text, status FROM memories WHERE id = ?').get(id) as
    { rid: number; text: string; status: string } | undefined;
  if (!row) return;
  sqlite.prepare('DELETE FROM memory_fts WHERE rowid = ?').run(row.rid);
  if (row.status === 'forgotten') return;
  sqlite.prepare('INSERT INTO memory_fts (rowid, text, entities) VALUES (?, ?, ?)').run(row.rid, foldText(row.text), foldText(entityNames(db, id).join(' ')));
}

/** Rebuild every full-text row (after an import or a graph scan). */
export function reindexAllMemories(db: AccDatabase): number {
  const ids = (db.$sqlite.prepare("SELECT id FROM memories WHERE status != 'forgotten'").all() as { id: string }[]).map((row) => row.id);
  inTransaction(db, () => {
    db.$sqlite.exec('DELETE FROM memory_fts');
    for (const id of ids) reindexMemory(db, id);
  });
  return ids.length;
}

function entitiesOfWorkspace(db: AccDatabase, workspace: string): GraphEntity[] {
  const rows = db.$sqlite.prepare('SELECT id, kind, name, workspace, meta_json FROM memory_entities WHERE workspace = ?').all(workspace) as {
    id: string;
    kind: string;
    name: string;
    workspace: string;
    meta_json: string | null;
  }[];
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind as GraphEntity['kind'],
    name: row.name,
    workspace: row.workspace,
    meta: row.meta_json ? (JSON.parse(row.meta_json) as Record<string, unknown>) : undefined,
  }));
}

/**
 * Link a memory to the entities (package, module, lib, file) its text mentions in its origin repo, plus any named entities
 * the caller passed. Deterministic, no LLM. Replaces the earlier links of the memory unless `replace` is false.
 */
export function linkMemoryEntities(db: AccDatabase, id: string, extraNames: string[] = [], options: { replace?: boolean } = {}): number {
  const memory = mustGet(db, id);
  const ids = new Set<string>();
  if (memory.originWorkspace) {
    const entities = entitiesOfWorkspace(db, memory.originWorkspace);
    if (entities.length) for (const hit of matchEntities(memory.text, { workspace: memory.originWorkspace, root: '', entities, edges: [] })) ids.add(hit);
  }
  const find = db.$sqlite.prepare('SELECT id FROM memory_entities WHERE name = ? COLLATE NOCASE ORDER BY (workspace = ?) DESC LIMIT 1');
  for (const name of extraNames) {
    const hit = find.get(name, memory.originWorkspace ?? '') as { id: string } | undefined;
    if (hit) ids.add(hit.id);
  }
  inTransaction(db, () => {
    if (options.replace !== false) db.$sqlite.prepare('DELETE FROM memory_entity_links WHERE memory_id = ?').run(id);
    const insert = db.$sqlite.prepare('INSERT OR IGNORE INTO memory_entity_links (memory_id, entity_id) VALUES (?, ?)');
    for (const entityId of ids) insert.run(id, entityId);
    reindexMemory(db, id);
  });
  return ids.size;
}

export function memoryEntities(db: AccDatabase, id: string): MemoryEntityRow[] {
  const rows = db.$sqlite
    .prepare(
      'SELECT e.id, e.kind, e.name, e.workspace FROM memory_entity_links l JOIN memory_entities e ON e.id = l.entity_id WHERE l.memory_id = ? ORDER BY e.kind, e.name'
    )
    .all(id) as unknown as MemoryEntityRow[];
  return plainRows(rows);
}

/* ------------------------------------------------------------------ versions and sources */

function writeVersion(db: AccDatabase, memory: MemoryRow, by: ChangedBy, reason: string | null, now: string): void {
  db.$sqlite
    .prepare('INSERT INTO memory_versions (memory_id, version, text, type, scope, changed_by, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(memory.id, memory.version, memory.text, memory.type, memory.scope, by, reason, now);
}

export function listVersions(db: AccDatabase, id: string): MemoryVersionRow[] {
  const rows = db.$sqlite.prepare('SELECT * FROM memory_versions WHERE memory_id = ? ORDER BY version DESC').all(id) as {
    memory_id: string;
    version: number;
    text: string;
    type: string;
    scope: string;
    changed_by: string;
    reason: string | null;
    created_at: string;
  }[];
  return rows.map((row) => ({
    memoryId: row.memory_id,
    version: row.version,
    text: row.text,
    type: row.type as MemoryType,
    scope: row.scope as MemoryScope,
    changedBy: row.changed_by as ChangedBy,
    reason: row.reason,
    createdAt: row.created_at,
  }));
}

export interface MemorySourceInput {
  sessionId?: string | null;
  turnIndex?: number | null;
  eventId?: string | null;
  method?: string;
}

function insertSource(db: AccDatabase, memoryId: string, source: MemorySourceInput, method: string, now: string): void {
  db.$sqlite
    .prepare('INSERT INTO memory_sources (memory_id, session_id, turn_index, event_id, method, expired, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
    .run(memoryId, source.sessionId ?? null, source.turnIndex ?? null, source.eventId ?? null, source.method ?? method, now);
}

export function listSources(db: AccDatabase, id: string): MemorySourceRow[] {
  const rows = db.$sqlite
    .prepare(
      `SELECT s.id, s.memory_id, s.session_id, s.turn_index, s.event_id, s.method, s.expired, s.created_at,
              a.target_id AS a_target, a.workspace_id AS a_workspace, a.started_at AS a_started
         FROM memory_sources s LEFT JOIN agent_sessions a ON a.id = s.session_id
        WHERE s.memory_id = ? ORDER BY s.id`
    )
    .all(id) as {
    id: number;
    memory_id: string;
    session_id: string | null;
    turn_index: number | null;
    event_id: string | null;
    method: string;
    expired: number;
    created_at: string;
    a_target: string | null;
    a_workspace: string | null;
    a_started: string | null;
  }[];
  return rows.map((row) => ({
    id: row.id,
    memoryId: row.memory_id,
    sessionId: row.session_id,
    turnIndex: row.turn_index,
    eventId: row.event_id,
    method: row.method,
    // A session that is gone (pruned after 30 days of content, 180 of telemetry) leaves the source row and loses the link.
    expired: row.expired === 1 || (row.session_id !== null && row.a_target === null),
    createdAt: row.created_at,
    session: row.a_target ? { targetId: row.a_target, workspaceId: row.a_workspace ?? '', startedAt: row.a_started ?? '' } : null,
  }));
}

/* ------------------------------------------------------------------ add (with lexical duplicate check) */

export interface AddMemoryInput {
  text: string;
  type: MemoryType;
  scope: MemoryScope;
  /** Repo the memory came from. Required for scope `repo`. */
  workspace?: string | null;
  method?: MemoryMethod;
  status?: Exclude<MemoryStatus, 'forgotten' | 'superseded'>;
  confidence?: number;
  pinned?: boolean;
  source?: MemorySourceInput;
  entities?: string[];
  /** Cut an over-long text instead of rejecting it (imports). */
  truncate?: boolean;
  /** Skip the duplicate check (restoring an exported database keeps what it had). */
  dedup?: boolean;
  reason?: string;
  now?: number;
}

export interface AddMemoryResult {
  action: 'created' | 'merged';
  memory: MemoryRow;
  /** True when the text was cut to 300 characters. */
  truncated: boolean;
}

function checkFields(input: { type: unknown; scope: unknown; workspace?: string | null }): void {
  if (!isMemoryType(input.type)) throw new MemoryError('invalid', `Unknown type ${String(input.type)}. Use decision, fix, convention, lesson or fact.`);
  if (!isMemoryScope(input.scope)) throw new MemoryError('invalid', `Unknown scope ${String(input.scope)}. Use global or repo.`);
  if (input.scope === 'repo' && !input.workspace) throw new MemoryError('invalid', 'A repo memory needs the repo it belongs to.');
}

/** A duplicate must be visible from where the new memory lives: a repo memory only merges into the same repo or a global one. */
function sameReach(existing: MemoryRow, scope: MemoryScope, workspace: string | null): boolean {
  if (existing.scope === 'global') return true;
  return scope === 'repo' && existing.originWorkspace === workspace;
}

export function findDuplicate(db: AccDatabase, text: string, type: MemoryType, scope: MemoryScope, workspace: string | null): MemoryRow | null {
  const sqlite = db.$sqlite;
  const norm = normalizeForMatch(text);
  const live = "status IN ('active', 'pending', 'archived')";
  const exact = sqlite
    .prepare(`SELECT * FROM memories WHERE text_norm = ? AND type = ? AND ${live} ORDER BY created_at LIMIT 10`)
    .all(norm, type) as unknown as RawMemory[];
  for (const row of exact) {
    const memory = toMemory(row);
    if (sameReach(memory, scope, workspace)) return memory;
  }
  const query = ftsQuery(
    [...new Set(tokenize(text).filter((word) => word.length > 2))]
      .sort((a, b) => b.length - a.length)
      .slice(0, 12)
      .join(' ')
  );
  if (!query) return null;
  const rows = sqlite
    .prepare(
      `SELECT m.* FROM memory_fts JOIN memories m ON m.rowid = memory_fts.rowid
        WHERE memory_fts MATCH ? AND m.type = ? AND m.status IN ('active', 'pending', 'archived')
        ORDER BY bm25(memory_fts, 1.0, 0.5) LIMIT ${CANDIDATES}`
    )
    .all(query, type) as unknown as RawMemory[];
  let best: { memory: MemoryRow; score: number } | null = null;
  for (const row of rows) {
    const memory = toMemory(row);
    if (!sameReach(memory, scope, workspace)) continue;
    const score = similarity(text, memory.text);
    // "Use X" and "Do not use X" share almost every word and say opposite things.
    if (isNegative(text) !== isNegative(memory.text)) continue;
    if (score >= DUPLICATE_SIMILARITY && (!best || score > best.score)) best = { memory, score };
  }
  return best?.memory ?? null;
}

function clampConfidence(method: MemoryMethod, value: number | undefined): number {
  const base = value ?? CONFIDENCE_BY_METHOD[method];
  const bounded = method === 'llm' ? Math.min(base, LLM_CONFIDENCE_CAP) : base;
  return Math.max(0, Math.min(1, bounded));
}

/**
 * Add a memory. A near-identical memory of the same type is not duplicated: the new source is attached to the old one,
 * its `count` goes up and its `strength` is topped up (spec §4.4). A later, different session lifts confidence by 0.1,
 * up to 0.95 unless the memory is the user's own.
 */
export function addMemory(db: AccDatabase, input: AddMemoryInput): AddMemoryResult {
  const method = input.method ?? 'user';
  const workspace = input.workspace ?? null;
  checkFields({ type: input.type, scope: input.scope, workspace });
  const { text, truncated } = cleanMemoryText(input.text, { truncate: input.truncate });
  const now = new Date(input.now ?? Date.now()).toISOString();
  return inTransaction(db, () => {
    const existing = input.dedup === false ? null : findDuplicate(db, text, input.type, input.scope, workspace);
    if (existing) return { action: 'merged' as const, memory: foldInto(db, existing, input, method, now), truncated };
    const id = ulid(input.now ?? Date.now());
    const status = input.status ?? 'active';
    db.$sqlite
      .prepare(
        `INSERT INTO memories (id, text, text_norm, type, scope, origin_workspace, status, confidence, strength, count, pinned, stale, conflict, version,
           origin_method, last_used_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, 0, 0, 1, ?, NULL, ?, ?)`
      )
      .run(
        id,
        text,
        normalizeForMatch(text),
        input.type,
        input.scope,
        workspace,
        status,
        clampConfidence(method, input.confidence),
        input.pinned ? 1 : 0,
        method,
        now,
        now
      );
    const memory = mustGet(db, id);
    writeVersion(db, memory, changedByOf(method), input.reason ?? 'created', now);
    if (input.source || method !== 'user') insertSource(db, id, input.source ?? {}, method, now);
    linkMemoryEntities(db, id, input.entities ?? []);
    return { action: 'created' as const, memory: mustGet(db, id), truncated };
  });
}

function foldInto(db: AccDatabase, existing: MemoryRow, input: AddMemoryInput, method: MemoryMethod, now: string): MemoryRow {
  const sessionId = input.source?.sessionId ?? null;
  // The same evidence seen twice (an extraction run again over the same events) changes nothing.
  if (sessionId && input.source?.eventId) {
    const seen = db.$sqlite
      .prepare('SELECT 1 AS hit FROM memory_sources WHERE memory_id = ? AND session_id = ? AND event_id = ? LIMIT 1')
      .get(existing.id, sessionId, input.source.eventId);
    if (seen) return existing;
  }
  const known = new Set(
    (
      db.$sqlite.prepare('SELECT session_id FROM memory_sources WHERE memory_id = ? AND session_id IS NOT NULL').all(existing.id) as { session_id: string }[]
    ).map((row) => row.session_id)
  );
  const newSession = Boolean(sessionId) && !known.has(sessionId!);
  let confidence = existing.confidence;
  if (newSession && existing.originMethod !== 'user') confidence = Math.min(CONFIDENCE_CAP, Math.max(existing.confidence, existing.confidence + 0.1));
  // A person or an agent saying it again brings an archived memory back.
  const revive = existing.status === 'archived' && (method === 'user' || method === 'agent');
  // Seen in two different sessions: the memory has earned its place (spec §5.1). A conflicting memory still waits for a person.
  const confirmed = existing.status === 'pending' && !existing.conflict && newSession && known.size >= 1;
  const status = revive || confirmed ? 'active' : existing.status;
  db.$sqlite
    .prepare(
      'UPDATE memories SET count = count + 1, strength = MIN(1, strength + 0.1), confidence = ?, last_used_at = ?, updated_at = ?, status = ? WHERE id = ?'
    )
    .run(confidence, now, now, status, existing.id);
  if (input.source || method !== 'user') insertSource(db, existing.id, input.source ?? {}, method, now);
  if (input.entities?.length) linkMemoryEntities(db, existing.id, input.entities);
  if (status !== existing.status) reindexMemory(db, existing.id);
  return mustGet(db, existing.id);
}

/* ------------------------------------------------------------------ edit, restore a version */

export interface EditMemoryPatch {
  text?: string;
  type?: MemoryType;
  scope?: MemoryScope;
  /** Repo to attach when a global memory becomes a repo memory. */
  workspace?: string;
}

export interface ChangeOptions {
  by?: ChangedBy;
  reason?: string;
  now?: number;
}

function requireEditable(memory: MemoryRow): void {
  if (memory.status === 'forgotten' || memory.status === 'superseded') {
    throw new MemoryError('state', `This memory is ${memory.status}. Restore it before editing.`);
  }
}

/** Change text, type or scope. Every change that alters one of them writes a new version; nothing changes silently. */
export function editMemory(db: AccDatabase, idOrPrefix: string, patch: EditMemoryPatch, options: ChangeOptions = {}): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  const now = new Date(options.now ?? Date.now()).toISOString();
  return inTransaction(db, () => {
    const memory = mustGet(db, id);
    requireEditable(memory);
    const type = patch.type ?? memory.type;
    const scope = patch.scope ?? memory.scope;
    const workspace = patch.workspace ?? memory.originWorkspace;
    checkFields({ type, scope, workspace });
    const text = patch.text === undefined ? memory.text : cleanMemoryText(patch.text).text;
    if (text === memory.text && type === memory.type && scope === memory.scope && workspace === memory.originWorkspace) return memory;
    if (text !== memory.text || type !== memory.type) {
      const norm = normalizeForMatch(text);
      const clash = db.$sqlite
        .prepare("SELECT id FROM memories WHERE text_norm = ? AND type = ? AND id != ? AND status IN ('active', 'pending', 'archived') LIMIT 1")
        .get(norm, type, id) as { id: string } | undefined;
      if (clash) throw new MemoryError('duplicate', `Another memory already says this (${clash.id}). Merge them instead.`, clash.id);
    }
    const version = memory.version + 1;
    db.$sqlite
      .prepare('UPDATE memories SET text = ?, text_norm = ?, type = ?, scope = ?, origin_workspace = ?, version = ?, updated_at = ? WHERE id = ?')
      .run(text, normalizeForMatch(text), type, scope, workspace, version, now, id);
    writeVersion(db, mustGet(db, id), options.by ?? 'user', options.reason ?? null, now);
    if (text !== memory.text) linkMemoryEntities(db, id);
    else reindexMemory(db, id);
    return mustGet(db, id);
  });
}

/** Bring back an earlier version as a new one. History is never rewritten. */
export function restoreVersion(db: AccDatabase, idOrPrefix: string, version: number, options: ChangeOptions = {}): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  const old = listVersions(db, id).find((row) => row.version === version);
  if (!old) throw new MemoryError('not_found', `Memory ${id} has no version ${version}.`);
  return editMemory(
    db,
    id,
    { text: old.text, type: old.type, scope: old.scope },
    { by: options.by ?? 'user', reason: options.reason ?? `restored version ${version}`, now: options.now }
  );
}

export interface DiffPart {
  value: string;
  added?: boolean;
  removed?: boolean;
}

/** Word diff between two versions of a memory (`from` older, `to` newer). */
export function diffVersions(db: AccDatabase, idOrPrefix: string, from: number, to: number): DiffPart[] {
  const id = resolveMemoryId(db, idOrPrefix);
  const versions = listVersions(db, id);
  const left = versions.find((row) => row.version === from);
  const right = versions.find((row) => row.version === to);
  if (!left || !right) throw new MemoryError('not_found', `Memory ${id} has no version ${!left ? from : to}.`);
  return diffWords(left.text, right.text).map((part) => ({
    value: part.value,
    ...(part.added ? { added: true } : {}),
    ...(part.removed ? { removed: true } : {}),
  }));
}

/* ------------------------------------------------------------------ state changes */

function setStatus(db: AccDatabase, id: string, status: MemoryStatus, now: string, extra = ''): void {
  db.$sqlite.prepare(`UPDATE memories SET status = ?, updated_at = ?${extra} WHERE id = ?`).run(status, now, id);
}

/** Approve a pending memory: it becomes active and its confidence rises to at least 0.9 (spec §5.2). */
export function approveMemory(db: AccDatabase, idOrPrefix: string, options: ChangeOptions = {}): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  const now = new Date(options.now ?? Date.now()).toISOString();
  return inTransaction(db, () => {
    const memory = mustGet(db, id);
    if (memory.status === 'forgotten' || memory.status === 'superseded') throw new MemoryError('state', `This memory is ${memory.status}. Restore it first.`);
    db.$sqlite
      .prepare(
        "UPDATE memories SET status = 'active', confidence = MAX(confidence, 0.9), conflict = 0, stale = 0, stale_ack_at = ?, updated_at = ?, last_used_at = COALESCE(last_used_at, ?) WHERE id = ?"
      )
      .run(now, now, now, id);
    supersedeConflicts(db, id, now, options.by ?? 'user');
    reindexMemory(db, id);
    return mustGet(db, id);
  });
}

/**
 * A person approved a memory that replaces or contradicts older ones: each older memory of an open conflict becomes
 * `superseded` and points at the new one (the version chain stays). Nothing is overwritten before this point (spec §4.4).
 * `review` pairs only need a look and are left to the person to merge or keep apart.
 */
function supersedeConflicts(db: AccDatabase, newId: string, now: string, by: ChangedBy): void {
  const sqlite = db.$sqlite;
  const open = sqlite
    .prepare("SELECT id, old_id FROM memory_conflicts WHERE new_id = ? AND status = 'open' AND kind IN ('contradiction', 'replace')")
    .all(newId) as {
    id: number;
    old_id: string;
  }[];
  for (const row of open) {
    const old = getMemory(db, row.old_id);
    if (old && (old.status === 'active' || old.status === 'pending' || old.status === 'archived')) {
      sqlite
        .prepare("UPDATE memories SET status = 'superseded', superseded_by = ?, pinned = 0, version = version + 1, updated_at = ? WHERE id = ?")
        .run(newId, now, old.id);
      writeVersion(db, mustGet(db, old.id), by, `replaced by ${newId}`, now);
      reindexMemory(db, old.id);
    }
    sqlite.prepare("UPDATE memory_conflicts SET status = 'resolved', verdict = COALESCE(verdict, 'replace'), resolved_at = ? WHERE id = ?").run(now, row.id);
  }
}

/** A person says a memory flagged as stale is still true. The daily check leaves it alone until the text is edited. */
export function acknowledgeStale(db: AccDatabase, idOrPrefix: string, options: ChangeOptions = {}): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  mustGet(db, id);
  const now = new Date(options.now ?? Date.now()).toISOString();
  db.$sqlite.prepare('UPDATE memories SET stale = 0, stale_ack_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
  return mustGet(db, id);
}

/** Reject a pending memory. It is archived, not deleted, so it can come back. */
export function rejectMemory(db: AccDatabase, idOrPrefix: string, options: ChangeOptions = {}): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  const memory = mustGet(db, id);
  if (memory.status !== 'pending') throw new MemoryError('state', 'Only a pending memory can be rejected.');
  return archiveMemory(db, id, options);
}

export function pinMemory(db: AccDatabase, idOrPrefix: string, pinned: boolean, options: ChangeOptions = {}): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  const memory = mustGet(db, id);
  if (memory.status === 'forgotten') throw new MemoryError('state', 'A forgotten memory cannot be pinned.');
  db.$sqlite.prepare('UPDATE memories SET pinned = ?, updated_at = ? WHERE id = ?').run(pinned ? 1 : 0, new Date(options.now ?? Date.now()).toISOString(), id);
  return mustGet(db, id);
}

export function archiveMemory(db: AccDatabase, idOrPrefix: string, options: ChangeOptions = {}): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  const memory = mustGet(db, id);
  if (memory.status === 'forgotten' || memory.status === 'superseded') throw new MemoryError('state', `This memory is ${memory.status}.`);
  setStatus(db, id, 'archived', new Date(options.now ?? Date.now()).toISOString());
  return mustGet(db, id);
}

/** Bring an archived, superseded or forgotten (not yet purged) memory back to active. */
export function restoreMemory(db: AccDatabase, idOrPrefix: string, options: ChangeOptions = {}): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  const now = new Date(options.now ?? Date.now()).toISOString();
  return inTransaction(db, () => {
    const memory = mustGet(db, id);
    if (memory.status === 'active' || memory.status === 'pending') return memory;
    db.$sqlite
      .prepare("UPDATE memories SET status = 'active', superseded_by = NULL, forgotten_at = NULL, delete_proposed_at = NULL, updated_at = ? WHERE id = ?")
      .run(now, id);
    reindexMemory(db, id);
    return mustGet(db, id);
  });
}

/** Soft delete. The memory leaves search, inject and export now, and is purged after 30 days. `restoreMemory` undoes it until then. */
export function forgetMemory(db: AccDatabase, idOrPrefix: string, options: ChangeOptions = {}): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  const now = new Date(options.now ?? Date.now()).toISOString();
  return inTransaction(db, () => {
    const memory = mustGet(db, id);
    if (memory.status === 'forgotten') return memory;
    setStatus(db, id, 'forgotten', now, `, forgotten_at = '${now}', pinned = 0`);
    reindexMemory(db, id);
    return mustGet(db, id);
  });
}

/** Mark a memory the agent did not create as one it wants removed. The person decides (spec §8.7). */
export function proposeDeletion(db: AccDatabase, idOrPrefix: string, options: ChangeOptions = {}): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  mustGet(db, id);
  db.$sqlite.prepare('UPDATE memories SET delete_proposed_at = ? WHERE id = ?').run(new Date(options.now ?? Date.now()).toISOString(), id);
  return mustGet(db, id);
}

export function clearDeletionProposal(db: AccDatabase, idOrPrefix: string): MemoryRow {
  const id = resolveMemoryId(db, idOrPrefix);
  mustGet(db, id);
  db.$sqlite.prepare('UPDATE memories SET delete_proposed_at = NULL WHERE id = ?').run(id);
  return mustGet(db, id);
}

function removeRows(db: AccDatabase, id: string): void {
  const sqlite = db.$sqlite;
  const row = sqlite.prepare('SELECT rowid AS rid FROM memories WHERE id = ?').get(id) as { rid: number } | undefined;
  if (row) sqlite.prepare('DELETE FROM memory_fts WHERE rowid = ?').run(row.rid);
  dropVector(db, id, row?.rid ?? null);
  for (const table of ['memory_versions', 'memory_sources', 'memory_recalls', 'memory_entity_links', 'memory_llm_review'])
    sqlite.prepare(`DELETE FROM ${table} WHERE memory_id = ?`).run(id);
  sqlite.prepare('UPDATE memories SET superseded_by = NULL WHERE superseded_by = ?').run(id);
  sqlite.prepare('DELETE FROM memories WHERE id = ?').run(id);
}

/** Delete now, for good: the memory, its versions, sources, entity links and recall log. Not undoable. */
export function deleteMemory(db: AccDatabase, idOrPrefix: string): void {
  const id = resolveMemoryId(db, idOrPrefix);
  inTransaction(db, () => removeRows(db, id));
}

export interface PurgeResult {
  memories: number;
  recalls: number;
}

/** Purge memories forgotten more than 30 days ago and recall rows older than 90 days. */
export function purgeForgotten(db: AccDatabase, now: number = Date.now()): PurgeResult {
  const memoryCutoff = new Date(now - FORGET_RETENTION_DAYS * 86_400_000).toISOString();
  const recallCutoff = new Date(now - RECALL_RETENTION_DAYS * 86_400_000).toISOString();
  return inTransaction(db, () => {
    const ids = (db.$sqlite.prepare("SELECT id FROM memories WHERE status = 'forgotten' AND forgotten_at < ?").all(memoryCutoff) as { id: string }[]).map(
      (row) => row.id
    );
    for (const id of ids) removeRows(db, id);
    const recalls = Number(db.$sqlite.prepare('DELETE FROM memory_recalls WHERE created_at < ?').run(recallCutoff).changes);
    return { memories: ids.length, recalls };
  });
}

/* ------------------------------------------------------------------ merge */

export interface MergeOptions extends ChangeOptions {
  /** Text of the kept memory. Defaults to its own text. */
  text?: string;
}

/**
 * Fold `dropId` into `keepId`: sources, entity links and counts move over, the dropped memory becomes `superseded` and
 * points at the kept one. The kept memory gets a `merge` version. Both ends are shown to the person first (dashboard).
 */
export function mergeMemories(db: AccDatabase, keepIdOrPrefix: string, dropIdOrPrefix: string, options: MergeOptions = {}): MemoryRow {
  const keepId = resolveMemoryId(db, keepIdOrPrefix);
  const dropId = resolveMemoryId(db, dropIdOrPrefix);
  if (keepId === dropId) throw new MemoryError('invalid', 'Pick two different memories to merge.');
  const now = new Date(options.now ?? Date.now()).toISOString();
  return inTransaction(db, () => {
    const keep = mustGet(db, keepId);
    const drop = mustGet(db, dropId);
    requireEditable(keep);
    if (drop.status === 'forgotten' || drop.status === 'superseded') throw new MemoryError('state', `The memory to fold in is ${drop.status}.`);
    const text = options.text === undefined ? keep.text : cleanMemoryText(options.text).text;
    const sqlite = db.$sqlite;
    sqlite.prepare('UPDATE memory_sources SET memory_id = ? WHERE memory_id = ?').run(keepId, dropId);
    sqlite.prepare('UPDATE memory_recalls SET memory_id = ? WHERE memory_id = ?').run(keepId, dropId);
    sqlite
      .prepare('INSERT OR IGNORE INTO memory_entity_links (memory_id, entity_id) SELECT ?, entity_id FROM memory_entity_links WHERE memory_id = ?')
      .run(keepId, dropId);
    sqlite.prepare('DELETE FROM memory_entity_links WHERE memory_id = ?').run(dropId);
    const confidence = Math.max(keep.confidence, drop.confidence);
    const status = keep.status === 'active' || drop.status === 'active' ? 'active' : keep.status;
    // A merge keeps the stronger claim: pinned and conflict flags follow the union, a stale flag only survives when both are stale.
    sqlite
      .prepare(
        `UPDATE memories SET text = ?, text_norm = ?, count = count + ?, strength = MIN(1, MAX(strength, ?)), confidence = ?, status = ?,
                pinned = MAX(pinned, ?), stale = MIN(stale, ?), conflict = MAX(conflict, ?), version = version + 1, updated_at = ?,
                last_used_at = CASE WHEN ? IS NOT NULL AND (last_used_at IS NULL OR ? > last_used_at) THEN ? ELSE last_used_at END WHERE id = ?`
      )
      .run(
        text,
        normalizeForMatch(text),
        drop.count,
        drop.strength,
        confidence,
        status,
        drop.pinned ? 1 : 0,
        drop.stale ? 1 : 0,
        drop.conflict ? 1 : 0,
        now,
        drop.lastUsedAt,
        drop.lastUsedAt,
        drop.lastUsedAt,
        keepId
      );
    writeVersion(db, mustGet(db, keepId), options.by ?? 'merge', options.reason ?? `merged ${dropId}`, now);
    sqlite.prepare("UPDATE memories SET status = 'superseded', superseded_by = ?, pinned = 0, updated_at = ? WHERE id = ?").run(keepId, now, dropId);
    reindexMemory(db, dropId);
    reindexMemory(db, keepId);
    return mustGet(db, keepId);
  });
}

/* ------------------------------------------------------------------ recalls */

export interface RecallInput {
  memoryId: string;
  sessionId?: string | null;
  path: 'hook-start' | 'hook-prompt' | 'mcp-search' | 'resume_context';
  rank?: number | null;
  score?: number | null;
}

/**
 * Log that memories were handed to a session and refresh their `last_used_at` (it drives fading, spec §5.3). A pending memory
 * that two different sessions were handed and used becomes active (the M2 auto-approve path, spec §5.1).
 */
export function recordRecalls(db: AccDatabase, recalls: RecallInput[], now: number = Date.now()): void {
  if (recalls.length === 0) return;
  const at = new Date(now).toISOString();
  inTransaction(db, () => {
    const insert = db.$sqlite.prepare('INSERT INTO memory_recalls (memory_id, session_id, path, rank, score, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const touch = db.$sqlite.prepare('UPDATE memories SET last_used_at = ? WHERE id = ?');
    for (const recall of recalls) {
      insert.run(recall.memoryId, recall.sessionId ?? null, recall.path, recall.rank ?? null, recall.score ?? null, at);
      touch.run(at, recall.memoryId);
    }
    for (const id of new Set(recalls.filter((recall) => recall.sessionId).map((recall) => recall.memoryId))) confirmRecalled(db, id, at);
  });
}

/** Sessions that were handed this memory and went on to work (two turns or more), or asked for it themselves. */
export function recalledSessions(db: AccDatabase, memoryId: string): number {
  return (
    db.$sqlite
      .prepare(
        `SELECT COUNT(DISTINCT r.session_id) AS n FROM memory_recalls r JOIN agent_sessions s ON s.id = r.session_id
          WHERE r.memory_id = ? AND r.session_id IS NOT NULL AND (r.path IN ('mcp-search', 'resume_context') OR s.turns >= 2)`
      )
      .get(memoryId) as { n: number }
  ).n;
}

function confirmRecalled(db: AccDatabase, id: string, at: string): void {
  const memory = getMemory(db, id);
  if (!memory || memory.status !== 'pending' || memory.conflict) return;
  if (recalledSessions(db, id) < 2) return;
  db.$sqlite
    .prepare("UPDATE memories SET status = 'active', confidence = MIN(0.95, confidence + 0.1), version = version + 1, updated_at = ? WHERE id = ?")
    .run(at, id);
  writeVersion(db, mustGet(db, id), 'rule', 'recalled and used in two sessions', at);
  reindexMemory(db, id);
}

export function listRecalls(db: AccDatabase, memoryId: string, limit = 50): MemoryRecallRow[] {
  const rows = db.$sqlite.prepare('SELECT * FROM memory_recalls WHERE memory_id = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(memoryId, limit) as {
    id: number;
    memory_id: string;
    session_id: string | null;
    path: string;
    rank: number | null;
    score: number | null;
    created_at: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    memoryId: row.memory_id,
    sessionId: row.session_id,
    path: row.path,
    rank: row.rank,
    score: row.score,
    createdAt: row.created_at,
  }));
}

export function isStatusFilter(value: unknown): value is MemoryStatus {
  return isMemoryStatus(value);
}
