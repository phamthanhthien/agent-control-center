import path from 'node:path';
import type { AccDatabase } from '../client.js';
import { backupBeforeRewrite } from '../migrations.js';
import { writeMemoryInjectFiles } from '../memory/inject.js';
import { findDuplicate, inTransaction, linkMemoryEntities, mergeMemories, reindexMemory } from '../memory/store.js';
import { writeContentRoots } from '../sessions/content.js';
import { writeHandoffFiles } from '../sessions/handoff.js';
import { trimTrailingSeparators, trimTrailingSlashes } from '@acc/core';

/*
 * Merge one workspace into another. A repo that was moved or cloned again is registered twice: the old row keeps the
 * knowledge and the history, the new one is nearly empty. The merge moves the chosen groups of data from the old id to
 * the new one in a single transaction, after a database backup. Which table moves, is rewritten or is left behind is
 * decided in CATEGORIES and DROPPED below (and justified in the task spec); a test walks the schema so a new table
 * with a workspace column cannot be forgotten.
 */

export const MERGE_CATEGORIES = ['memories', 'profile', 'handoffs', 'sessions', 'drift', 'history', 'switches', 'speckit'] as const;
export type MergeCategory = (typeof MERGE_CATEGORIES)[number];

export const MERGE_CONFLICT_KEYS = ['profile', 'content', 'memory-settings', 'handoff-settings', 'tools', 'switches', 'spec-flow'] as const;
export type MergeConflictKey = (typeof MERGE_CONFLICT_KEYS)[number];
export type ConflictChoice = 'target' | 'source';

/** Tables left on the source workspace, with why. */
export const MERGE_DROPPED: { table: string; reason: string }[] = [
  { table: 'managed_files', reason: 'hashes of files at a path that is gone; the target gets its own at the next sync' },
  { table: 'hook_health', reason: 'health of hook files at the old path' },
  { table: 'speckit_installs', reason: 'index of files on disk, rebuilt by sync' },
  { table: 'speckit_skills', reason: 'index of files on disk, rebuilt by sync' },
  { table: 'memory_entities', reason: 'repo graph: ids embed the workspace id, rebuilt by acc rules scan' },
  { table: 'memory_edges', reason: 'repo graph: rebuilt by acc rules scan' },
  { table: 'context_budget_snapshots', reason: 'derived budget history is not merged' },
  { table: 'context_budget_cache', reason: 'derived budget cache is recomputed for the target' },
  { table: 'rule_audit_findings', reason: 'derived audit results: acc rules audit rebuilds them for the target' },
];
export const MERGE_DROPPED_TABLES = MERGE_DROPPED.map((item) => item.table);

/** How a table is tied to a workspace. */
interface Spec {
  table: string;
  /** Column holding the workspace id. */
  column: string;
  /** Extra condition for the count, for tables reached through another one. */
  via?: 'session' | 'handoff';
}

const SPECS: Record<MergeCategory, { primary: Spec[]; follow: Spec[] }> = {
  memories: {
    primary: [
      { table: 'memories', column: 'origin_workspace' },
      { table: 'memory_settings', column: 'workspace_id' },
    ],
    follow: [
      { table: 'memory_extract_runs', column: 'workspace_id' },
      { table: 'rule_corrections', column: 'workspace_id' },
    ],
  },
  profile: {
    primary: [
      { table: 'project_profiles', column: 'workspace' },
      { table: 'workspace_content', column: 'workspace_id' },
    ],
    follow: [],
  },
  handoffs: {
    primary: [
      { table: 'handoffs', column: 'workspace_id' },
      { table: 'handoff_cleared', column: 'workspace_id' },
      { table: 'handoff_settings', column: 'workspace_id' },
    ],
    follow: [{ table: 'handoff_sessions', column: 'handoff_id', via: 'handoff' }],
  },
  sessions: {
    primary: [{ table: 'agent_sessions', column: 'workspace_id' }],
    follow: [
      { table: 'agent_events', column: 'session_id', via: 'session' },
      { table: 'agent_session_files', column: 'session_id', via: 'session' },
      { table: 'agent_content', column: 'session_id', via: 'session' },
      { table: 'acp_permissions', column: 'session_id', via: 'session' },
    ],
  },
  drift: { primary: [{ table: 'drift_events', column: 'workspace_id' }], follow: [] },
  history: {
    primary: [
      { table: 'sync_runs', column: 'workspace_id' },
      { table: 'mcp_calls', column: 'workspace_id' },
      { table: 'gateway_calls', column: 'workspace_id' },
    ],
    follow: [],
  },
  switches: {
    primary: [
      { table: 'artifact_switches', column: 'workspace_id' },
      { table: 'artifact_switch_changes', column: 'workspace_id' },
      { table: 'workspace_tools', column: 'workspace_id' },
      { table: 'workspace_load_overrides', column: 'workspace_id' },
      { table: 'workspace_homes', column: 'workspace_id' },
    ],
    follow: [],
  },
  speckit: {
    primary: [
      { table: 'spec_features', column: 'workspace_id' },
      { table: 'speckit_flow_overrides', column: 'workspace_id' },
      { table: 'speckit_flow_assignments', column: 'workspace_id' },
    ],
    follow: [],
  },
};

/** Rows that exist on both sides under the same key, per conflict. `keys` identify one row inside a workspace. */
const CONFLICTS: Record<MergeConflictKey, { category: MergeCategory; tables: { table: string; column: string; keys: string[] }[] }> = {
  profile: { category: 'profile', tables: [{ table: 'project_profiles', column: 'workspace', keys: [] }] },
  content: { category: 'profile', tables: [{ table: 'workspace_content', column: 'workspace_id', keys: [] }] },
  'memory-settings': { category: 'memories', tables: [{ table: 'memory_settings', column: 'workspace_id', keys: [] }] },
  'handoff-settings': { category: 'handoffs', tables: [{ table: 'handoff_settings', column: 'workspace_id', keys: [] }] },
  tools: { category: 'switches', tables: [{ table: 'workspace_tools', column: 'workspace_id', keys: ['tool_id'] }] },
  switches: { category: 'switches', tables: [{ table: 'artifact_switches', column: 'workspace_id', keys: ['kind', 'artifact_id'] }] },
  'spec-flow': {
    category: 'speckit',
    tables: [
      { table: 'spec_features', column: 'workspace_id', keys: ['feature_id'] },
      { table: 'speckit_flow_overrides', column: 'workspace_id', keys: ['feature_id', 'node_key'] },
      { table: 'speckit_flow_assignments', column: 'workspace_id', keys: ['feature_id', 'node_key'] },
    ],
  },
};

/* ------------------------------------------------------------------ paths */

const WINDOWS_PATH = /^[a-z]:|^\\\\|^\/\/[^/]/i;

function hostIgnoresCase(): boolean {
  return process.platform === 'win32' || process.platform === 'darwin';
}

/**
 * Rewrite a stored absolute path that is the source folder or lies below it. Separators compare as `/`; case is ignored for
 * Windows paths and on Windows and macOS hosts. The rest keeps the separator style of the target. Anything else is returned as is.
 */
export function rewriteWorkspacePath(value: string, from: string, to: string, caseInsensitive?: boolean): string {
  const head = trimTrailingSlashes(from.replace(/\\/g, '/'));
  if (!head) return value;
  const ignoreCase = caseInsensitive ?? (WINDOWS_PATH.test(from) || hostIgnoresCase());
  const fold = (text: string): string => (ignoreCase ? text.toLowerCase() : text);
  const slashed = value.replace(/\\/g, '/');
  const folded = fold(slashed);
  const base = fold(head);
  if (folded !== base && !folded.startsWith(`${base}/`)) return value;
  const sep = to.includes('\\') && !to.includes('/') ? '\\' : '/';
  const rest = slashed.slice(head.length).replace(/\//g, sep);
  return `${trimTrailingSeparators(to)}${rest}`;
}

/* ------------------------------------------------------------------ plan */

export interface PlanCategory {
  id: MergeCategory;
  /** Rows the person sees as "things": memories, sessions, threads, settings. Link and child rows are in `detail`. */
  count: number;
  /** Every table of the category with the rows of the source workspace. `duplicates` is a part of `memories`. */
  detail: Record<string, number>;
}

export interface PlanConflict {
  key: MergeConflictKey;
  category: MergeCategory;
  /** Rows that exist on both sides. */
  count: number;
}

export interface MergePlan {
  from: string;
  to: string;
  fromPath: string;
  toPath: string;
  categories: PlanCategory[];
  conflicts: PlanConflict[];
  dropped: { table: string; rows: number; reason: string }[];
  pathRewrite: { from: string; to: string };
}

export interface PlanOptions {
  /** Skip the workspace lookups and counts: only the shape (used to check the schema is covered). */
  schemaOnly?: boolean;
}

interface Row {
  id: string;
  path: string;
}

function lookup(db: AccDatabase, id: string): Row {
  const row = db.$sqlite.prepare('SELECT id, path FROM workspaces WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new Error(`Unknown workspace: ${id}`);
  return row;
}

function countOf(db: AccDatabase, spec: Spec, id: string): number {
  const sqlite = db.$sqlite;
  const q = (name: string): string => `"${name}"`;
  let sql: string;
  if (spec.table === 'memories') sql = `SELECT COUNT(*) AS n FROM memories WHERE scope = 'repo' AND origin_workspace = ?`;
  else if (spec.via === 'session')
    sql = `SELECT COUNT(*) AS n FROM ${q(spec.table)} WHERE session_id IN (SELECT id FROM agent_sessions WHERE workspace_id = ?)`;
  else if (spec.via === 'handoff') sql = `SELECT COUNT(*) AS n FROM handoff_sessions WHERE handoff_id IN (SELECT id FROM handoffs WHERE workspace_id = ?)`;
  else sql = `SELECT COUNT(*) AS n FROM ${q(spec.table)} WHERE ${q(spec.column)} = ?`;
  return (sqlite.prepare(sql).get(id) as { n: number }).n;
}

function droppedRows(db: AccDatabase, table: string, id: string): number {
  const sqlite = db.$sqlite;
  if (table === 'memory_edges')
    return (
      sqlite
        .prepare(
          'SELECT COUNT(*) AS n FROM memory_edges WHERE src IN (SELECT id FROM memory_entities WHERE workspace = ?) OR dst IN (SELECT id FROM memory_entities WHERE workspace = ?)'
        )
        .get(id, id) as { n: number }
    ).n;
  const column = table === 'memory_entities' ? 'workspace' : 'workspace_id';
  return (sqlite.prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE ${column} = ?`).get(id) as { n: number }).n;
}

function conflictCount(db: AccDatabase, key: MergeConflictKey, from: string, to: string): number {
  let total = 0;
  for (const item of CONFLICTS[key].tables) {
    const match = item.keys.map((name) => `o."${name}" = t."${name}"`).join(' AND ');
    const sql = `SELECT COUNT(*) AS n FROM "${item.table}" t WHERE t."${item.column}" = ? AND EXISTS (SELECT 1 FROM "${item.table}" o WHERE o."${item.column}" = ?${match ? ` AND ${match}` : ''})`;
    total += (db.$sqlite.prepare(sql).get(from, to) as { n: number }).n;
  }
  return total;
}

/** Live source memories that a memory of the target (or a global one) already says. Read only. */
function duplicateCount(db: AccDatabase, from: string, to: string): number {
  const rows = db.$sqlite
    .prepare("SELECT text, type FROM memories WHERE scope = 'repo' AND origin_workspace = ? AND status IN ('active', 'pending', 'archived')")
    .all(from) as { text: string; type: 'decision' | 'fix' | 'convention' | 'lesson' | 'fact' }[];
  return rows.filter((row) => findDuplicate(db, row.text, row.type, 'repo', to) !== null).length;
}

/** What a merge of `from` into `to` would move, per category. Changes nothing. */
export function planWorkspaceMerge(db: AccDatabase, from: string, to: string, options: PlanOptions = {}): MergePlan {
  const schemaOnly = options.schemaOnly === true;
  if (!schemaOnly) {
    if (from === to) throw new Error('A workspace cannot be merged into itself.');
  }
  const source = schemaOnly ? { id: from, path: '' } : lookup(db, from);
  const target = schemaOnly ? { id: to, path: '' } : lookup(db, to);
  const categories: PlanCategory[] = MERGE_CATEGORIES.map((id) => {
    const detail: Record<string, number> = {};
    let count = 0;
    for (const spec of [...SPECS[id].primary, ...SPECS[id].follow]) detail[spec.table] = schemaOnly ? 0 : countOf(db, spec, from);
    for (const spec of SPECS[id].primary) count += detail[spec.table]!;
    if (id === 'memories') detail.duplicates = schemaOnly ? 0 : duplicateCount(db, from, to);
    return { id, count, detail };
  });
  const conflicts: PlanConflict[] = [];
  if (!schemaOnly)
    for (const key of MERGE_CONFLICT_KEYS) {
      const count = conflictCount(db, key, from, to);
      if (count > 0) conflicts.push({ key, category: CONFLICTS[key].category, count });
    }
  return {
    from: source.id,
    to: target.id,
    fromPath: source.path,
    toPath: target.path,
    categories,
    conflicts,
    dropped: MERGE_DROPPED.map((item) => ({ ...item, rows: schemaOnly ? 0 : droppedRows(db, item.table, from) })),
    pathRewrite: { from: source.path, to: target.path },
  };
}

/* ------------------------------------------------------------------ merge */

export interface MergeOptions {
  /** Categories to move. Default: all. */
  categories?: MergeCategory[];
  /** Per conflict, which side stays. Default: the target. */
  conflicts?: Partial<Record<MergeConflictKey, ConflictChoice>>;
  /** Turn the source workspace off afterwards. Default true. */
  disableSource?: boolean;
  /** ACC_HOME, for the derived files rewritten afterwards. Default: the folder of the database. */
  accHome?: string;
  /** Called before each category runs (progress; a throw rolls the whole merge back). */
  onStep?: (category: MergeCategory) => void;
}

export interface MergeResult {
  /** Copy of the database taken before anything changed. Null when there was nothing to move. */
  backup: string | null;
  /** Rows moved per picked category (the same numbers the plan shows). */
  moved: Record<string, number>;
  folded: { memories: number };
  rewritten: { paths: number };
  disabledSource: boolean;
}

const STATUS_RANK: Record<string, number> = { active: 3, pending: 2, archived: 1 };

interface MemoryRank {
  id: string;
  scope: string;
  status: string;
  confidence: number;
  count: number;
}

/** True when `candidate` is the stronger claim: higher status, then confidence, then how often it was seen. */
function stronger(candidate: MemoryRank, other: MemoryRank): boolean {
  const a = [STATUS_RANK[candidate.status] ?? 0, candidate.confidence, candidate.count];
  const b = [STATUS_RANK[other.status] ?? 0, other.confidence, other.count];
  for (let index = 0; index < a.length; index += 1) if (a[index]! !== b[index]!) return a[index]! > b[index]!;
  return false;
}

function databaseHome(db: AccDatabase): string | null {
  const row = (db.$sqlite.prepare('PRAGMA database_list').all() as { name: string; file: string }[]).find((item) => item.name === 'main');
  return row?.file ? path.dirname(row.file) : null;
}

/** Singleton rows (one per workspace): the picked side stays, the other is dropped, the source row is always consumed. */
function moveSingleton(db: AccDatabase, key: MergeConflictKey, from: string, to: string, choice: ConflictChoice): number {
  let moved = 0;
  for (const item of CONFLICTS[key].tables) {
    const sqlite = db.$sqlite;
    const have = (id: string): boolean => sqlite.prepare(`SELECT 1 AS hit FROM "${item.table}" WHERE "${item.column}" = ?`).get(id) !== undefined;
    if (!have(from)) continue;
    moved += 1;
    if (have(to)) {
      if (choice === 'source') {
        sqlite.prepare(`DELETE FROM "${item.table}" WHERE "${item.column}" = ?`).run(to);
        sqlite.prepare(`UPDATE "${item.table}" SET "${item.column}" = ? WHERE "${item.column}" = ?`).run(to, from);
      } else sqlite.prepare(`DELETE FROM "${item.table}" WHERE "${item.column}" = ?`).run(from);
    } else sqlite.prepare(`UPDATE "${item.table}" SET "${item.column}" = ? WHERE "${item.column}" = ?`).run(to, from);
  }
  return moved;
}

/** Keyed rows: on a key that both sides hold, the picked side stays; every other source row moves. */
function moveKeyed(db: AccDatabase, key: MergeConflictKey, from: string, to: string, choice: ConflictChoice): void {
  const sqlite = db.$sqlite;
  for (const item of CONFLICTS[key].tables) {
    const same = item.keys.map((name) => `o."${name}" = "${item.table}"."${name}"`).join(' AND ');
    // Remove the loser's row where the other side holds the same key, then re-point what is left.
    const dropWhere = `DELETE FROM "${item.table}" WHERE "${item.column}" = ? AND EXISTS (SELECT 1 FROM "${item.table}" o WHERE o."${item.column}" = ? AND ${same})`;
    if (choice === 'source') sqlite.prepare(dropWhere).run(to, from);
    else sqlite.prepare(dropWhere).run(from, to);
    sqlite.prepare(`UPDATE "${item.table}" SET "${item.column}" = ? WHERE "${item.column}" = ?`).run(to, from);
  }
}

function moveMemories(db: AccDatabase, from: string, to: string, choices: Partial<Record<MergeConflictKey, ConflictChoice>>): { folded: number } {
  const sqlite = db.$sqlite;
  const rows = sqlite
    .prepare("SELECT id, text, type, status, confidence, count, scope FROM memories WHERE scope = 'repo' AND origin_workspace = ? ORDER BY created_at, id")
    .all(from) as {
    id: string;
    text: string;
    type: 'decision' | 'fix' | 'convention' | 'lesson' | 'fact';
    status: string;
    confidence: number;
    count: number;
    scope: string;
  }[];
  let folded = 0;
  const kept: string[] = [];
  const live = new Set(['active', 'pending', 'archived']);
  for (const row of rows) {
    const duplicate = live.has(row.status) ? findDuplicate(db, row.text, row.type, 'repo', to) : null;
    // Move first: the memory is then part of the target and `mergeMemories` can keep it.
    sqlite.prepare('UPDATE memories SET origin_workspace = ? WHERE id = ?').run(to, row.id);
    if (!duplicate) {
      kept.push(row.id);
      reindexMemory(db, row.id);
      continue;
    }
    // A global memory stays the keeper: the repo copy folds into it. Between two repo memories the stronger claim stays.
    const keepMoved = duplicate.scope !== 'global' && stronger(row, duplicate);
    const keep = keepMoved ? row.id : duplicate.id;
    const drop = keepMoved ? duplicate.id : row.id;
    mergeMemories(db, keep, drop, { by: 'merge', reason: `workspace merge: ${from} into ${to}` });
    folded += 1;
    if (keepMoved) kept.push(row.id);
  }
  // The source graph is not moved: relink to the target's graph (a scan of the target fills it).
  for (const id of kept) linkMemoryEntities(db, id, []);
  sqlite.prepare('UPDATE memory_extract_runs SET workspace_id = ? WHERE workspace_id = ?').run(to, from);
  sqlite.prepare('UPDATE rule_corrections SET workspace_id = ? WHERE workspace_id = ?').run(to, from);
  moveSingleton(db, 'memory-settings', from, to, choices['memory-settings'] ?? 'target');
  return { folded };
}

function moveHandoffs(db: AccDatabase, from: string, to: string, choices: Partial<Record<MergeConflictKey, ConflictChoice>>): void {
  const sqlite = db.$sqlite;
  const threads = sqlite.prepare('SELECT * FROM handoffs WHERE workspace_id = ? ORDER BY updated_at').all(from) as Record<string, string | null>[];
  for (const thread of threads) {
    const twin = sqlite
      .prepare('SELECT id, updated_at FROM handoffs WHERE workspace_id = ? AND branch = ? AND spec = ?')
      .get(to, thread.branch ?? '', thread.spec ?? '') as { id: string; updated_at: string } | undefined;
    if (!twin) {
      sqlite.prepare('UPDATE handoffs SET workspace_id = ? WHERE id = ?').run(to, thread.id ?? '');
      continue;
    }
    // The same branch (and spec) lives on both sides: the newer thread keeps its content, the session links are joined.
    if ((thread.updated_at ?? '') > twin.updated_at)
      sqlite
        .prepare(
          'UPDATE handoffs SET status = ?, auto_json = ?, narrative_json = ?, narrative_at = ?, updated_at = ?, last_session_id = ?, last_tool = ?, last_surface = ? WHERE id = ?'
        )
        .run(
          thread.status ?? '',
          thread.auto_json ?? '{}',
          thread.narrative_json ?? null,
          thread.narrative_at ?? null,
          thread.updated_at ?? '',
          thread.last_session_id ?? null,
          thread.last_tool ?? null,
          thread.last_surface ?? null,
          twin.id
        );
    sqlite
      .prepare('INSERT OR IGNORE INTO handoff_sessions (handoff_id, session_id) SELECT ?, session_id FROM handoff_sessions WHERE handoff_id = ?')
      .run(twin.id, thread.id ?? '');
    sqlite.prepare('DELETE FROM handoff_sessions WHERE handoff_id = ?').run(thread.id ?? '');
    sqlite.prepare('DELETE FROM handoffs WHERE id = ?').run(thread.id ?? '');
  }
  sqlite
    .prepare(
      `INSERT INTO handoff_cleared (workspace_id, branch, cleared_at) SELECT ?, branch, cleared_at FROM handoff_cleared WHERE workspace_id = ? AND true
       ON CONFLICT (workspace_id, branch) DO UPDATE SET cleared_at = MAX(handoff_cleared.cleared_at, excluded.cleared_at)`
    )
    .run(to, from);
  sqlite.prepare('DELETE FROM handoff_cleared WHERE workspace_id = ?').run(from);
  moveSingleton(db, 'handoff-settings', from, to, choices['handoff-settings'] ?? 'target');
}

function moveSessions(db: AccDatabase, from: string, to: string, fromPath: string, toPath: string): number {
  const sqlite = db.$sqlite;
  const sessions = sqlite
    .prepare('SELECT id, origin_path AS originPath, worktree_path AS worktreePath FROM agent_sessions WHERE workspace_id = ?')
    .all(from) as {
    id: string;
    originPath: string | null;
    worktreePath: string | null;
  }[];
  let rewritten = 0;
  const swap = (value: string | null): string | null => (value === null ? null : rewriteWorkspacePath(value, fromPath, toPath));
  const setSession = sqlite.prepare('UPDATE agent_sessions SET workspace_id = ?, origin_path = ?, worktree_path = ? WHERE id = ?');
  const events = sqlite.prepare('SELECT id, path FROM agent_events WHERE session_id = ? AND path IS NOT NULL');
  const setEvent = sqlite.prepare('UPDATE agent_events SET path = ? WHERE id = ?');
  const files = sqlite.prepare('SELECT path FROM agent_session_files WHERE session_id = ?');
  const setFile = sqlite.prepare('UPDATE agent_session_files SET path = ? WHERE session_id = ? AND path = ?');
  for (const session of sessions) {
    const origin = swap(session.originPath);
    const worktree = swap(session.worktreePath);
    if (origin !== session.originPath) rewritten += 1;
    if (worktree !== session.worktreePath) rewritten += 1;
    setSession.run(to, origin, worktree, session.id);
    for (const event of events.all(session.id) as { id: string; path: string }[]) {
      const next = rewriteWorkspacePath(event.path, fromPath, toPath);
      if (next === event.path) continue;
      setEvent.run(next, event.id);
      rewritten += 1;
    }
    for (const file of files.all(session.id) as { path: string }[]) {
      const next = rewriteWorkspacePath(file.path, fromPath, toPath);
      if (next === file.path) continue;
      setFile.run(next, session.id, file.path);
      rewritten += 1;
    }
  }
  return rewritten;
}

function moveDrift(db: AccDatabase, from: string, to: string, fromPath: string, toPath: string): number {
  const sqlite = db.$sqlite;
  const rows = sqlite.prepare('SELECT id, path FROM drift_events WHERE workspace_id = ?').all(from) as { id: string; path: string }[];
  const set = sqlite.prepare('UPDATE drift_events SET workspace_id = ?, path = ? WHERE id = ?');
  let rewritten = 0;
  for (const row of rows) {
    const next = rewriteWorkspacePath(row.path, fromPath, toPath);
    if (next !== row.path) rewritten += 1;
    set.run(to, next, row.id);
  }
  return rewritten;
}

function move(db: AccDatabase, table: string, column: string, from: string, to: string): void {
  db.$sqlite.prepare(`UPDATE "${table}" SET "${column}" = ? WHERE "${column}" = ?`).run(to, from);
}

/**
 * Move the picked categories of `from` into `to`. A backup is taken first (outside the transaction: `VACUUM INTO` cannot run
 * in one); then everything happens in one transaction, so a failure leaves the database as it was. Safe to run twice: the
 * second run finds nothing left to move. The derived files the hooks read are rewritten afterwards.
 */
export function mergeWorkspace(db: AccDatabase, from: string, to: string, options: MergeOptions = {}): MergeResult {
  const picked = options.categories ?? [...MERGE_CATEGORIES];
  for (const id of picked)
    if (!(MERGE_CATEGORIES as readonly string[]).includes(id)) throw new Error(`Unknown category: ${String(id)}. Use ${MERGE_CATEGORIES.join(', ')}.`);
  const plan = planWorkspaceMerge(db, from, to);
  const choices = options.conflicts ?? {};
  const disableSource = options.disableSource !== false;
  const order = MERGE_CATEGORIES.filter((id) => picked.includes(id));
  const moved = Object.fromEntries(order.map((id) => [id, plan.categories.find((category) => category.id === id)!.count]));
  const work = order.some(
    (id) =>
      plan.categories.find((category) => category.id === id)!.count > 0 ||
      Object.values(plan.categories.find((category) => category.id === id)!.detail).some((n) => n > 0)
  );
  const sourceOn = (db.$sqlite.prepare('SELECT disabled_at AS at FROM workspaces WHERE id = ?').get(from) as { at: string | null }).at === null;
  const backup = work || (disableSource && sourceOn) ? backupBeforeRewrite(db.$sqlite, 'workspace-merge') : null;
  const result: MergeResult = { backup, moved, folded: { memories: 0 }, rewritten: { paths: 0 }, disabledSource: false };
  const choice = (key: MergeConflictKey): ConflictChoice => choices[key] ?? 'target';
  inTransaction(db, () => {
    for (const id of order) {
      options.onStep?.(id);
      if (id === 'memories') result.folded.memories += moveMemories(db, from, to, choices).folded;
      else if (id === 'profile') {
        moveSingleton(db, 'profile', from, to, choice('profile'));
        moveSingleton(db, 'content', from, to, choice('content'));
      } else if (id === 'handoffs') moveHandoffs(db, from, to, choices);
      else if (id === 'sessions') result.rewritten.paths += moveSessions(db, from, to, plan.fromPath, plan.toPath);
      else if (id === 'drift') result.rewritten.paths += moveDrift(db, from, to, plan.fromPath, plan.toPath);
      else if (id === 'history') {
        move(db, 'sync_runs', 'workspace_id', from, to);
        move(db, 'mcp_calls', 'workspace_id', from, to);
        move(db, 'gateway_calls', 'workspace_id', from, to);
      } else if (id === 'switches') {
        moveKeyed(db, 'switches', from, to, choice('switches'));
        moveKeyed(db, 'tools', from, to, choice('tools'));
        db.$sqlite
          .prepare(
            'INSERT OR IGNORE INTO workspace_load_overrides (workspace_id, kind, artifact_id, mode, updated_at) SELECT ?, kind, artifact_id, mode, updated_at FROM workspace_load_overrides WHERE workspace_id = ?'
          )
          .run(to, from);
        db.$sqlite.prepare('DELETE FROM workspace_load_overrides WHERE workspace_id = ?').run(from);
        // The target keeps its own home match; the source's is taken over only when the target has none.
        db.$sqlite
          .prepare(
            'INSERT OR IGNORE INTO workspace_homes (workspace_id, home_id, manifest_id, matched_by, applied_sha, updated_at) SELECT ?, home_id, manifest_id, matched_by, applied_sha, updated_at FROM workspace_homes WHERE workspace_id = ?'
          )
          .run(to, from);
        db.$sqlite.prepare('DELETE FROM workspace_homes WHERE workspace_id = ?').run(from);
        move(db, 'artifact_switch_changes', 'workspace_id', from, to);
      } else if (id === 'speckit') moveKeyed(db, 'spec-flow', from, to, choice('spec-flow'));
    }
    db.$sqlite.prepare('DELETE FROM context_budget_cache WHERE workspace_id = ?').run(to);
    if (disableSource) {
      db.$sqlite.prepare('UPDATE workspaces SET disabled_at = ? WHERE id = ? AND disabled_at IS NULL').run(new Date().toISOString(), from);
      result.disabledSource = true;
    }
  });
  const home = options.accHome ?? databaseHome(db);
  if (home)
    for (const write of [() => writeContentRoots(db, home), () => writeHandoffFiles(db, home), () => writeMemoryInjectFiles(db, home)]) {
      try {
        write();
      } catch {
        // Rewritten by the next ingest.
      }
    }
  return result;
}
