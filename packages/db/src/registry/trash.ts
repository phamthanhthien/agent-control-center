import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AccDatabase } from '../client.js';
import { reindexMemory } from '../memory/store.js';
import { trimTrailingSlashes } from '@acc/core';

/*
 * Deleted workspaces. Deleting moves every row that belongs to the workspace (sessions and their events and content,
 * sync history, drift, switches, handoffs, memory settings, repo memories with their versions, sources and graph rows)
 * out of acc.db into `<ACC_HOME>/trash/<id>@<stamp>.db`, and the session content files next to it. Nothing in acc.db
 * points at the workspace any more, so every page, the MCP tools and memory recall stop showing it without a filter of
 * their own. Undelete copies the rows back. After TRASH_DAYS the trash entry is removed for good.
 */

export const TRASH_DAYS = 30;
const INDEX = 'index.json';

export interface TrashEntry {
  id: string;
  path: string;
  deletedAt: string;
  purgeAfter: string;
  /** File name of the archive inside the trash folder. */
  file: string;
  sessions: number;
  memories: number;
}

export function trashDir(accHome: string): string {
  return path.join(accHome, 'trash');
}

export function readTrash(accHome: string): TrashEntry[] {
  try {
    const parsed = JSON.parse(readFileSync(path.join(trashDir(accHome), INDEX), 'utf8')) as { entries?: TrashEntry[] };
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

function writeTrash(accHome: string, entries: TrashEntry[]): void {
  mkdirSync(trashDir(accHome), { recursive: true, mode: 0o700 });
  writeFileSync(path.join(trashDir(accHome), INDEX), `${JSON.stringify({ entries }, null, 1)}\n`, { mode: 0o600 });
}

function fold(value: string): string {
  const posix = trimTrailingSlashes(path.resolve(value).replace(/\\/g, '/'));
  return process.platform === 'win32' || process.platform === 'darwin' ? posix.toLowerCase() : posix;
}

/** The trash entry for a folder inside a deleted workspace, so ingest and the MCP server do not register it again. */
export function trashedAt(accHome: string, folder: string): TrashEntry | undefined {
  const target = fold(folder);
  return readTrash(accHome).find((entry) => {
    const base = fold(entry.path);
    return target === base || target.startsWith(`${base}/`);
  });
}

type Sqlite = AccDatabase['$sqlite'];

function tables(sqlite: Sqlite): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const rows = sqlite.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as {
    name: string;
    sql: string | null;
  }[];
  for (const row of rows) {
    // Virtual tables (FTS, sqlite-vec) and their shadow tables are rebuilt from the real rows.
    if (/^CREATE VIRTUAL/i.test(row.sql ?? '') || /^(memory_fts|memory_vec|registry_fts)/.test(row.name)) continue;
    const columns = (sqlite.prepare(`PRAGMA table_info("${row.name}")`).all() as { name: string }[]).map((column) => column.name);
    out.set(row.name, columns);
  }
  return out;
}

const q = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** Which rows of each table belong to the workspace, as WHERE clauses over temp id lists. */
function selectors(all: Map<string, string[]>): { table: string; where: string }[] {
  const out: { table: string; where: string }[] = [];
  for (const [table, columns] of all) {
    if (table === 'data_migrations') continue;
    if (table === 'workspaces') out.push({ table, where: 'id = $ws' });
    else if (table === 'memories') out.push({ table, where: 'id IN (SELECT id FROM temp.trash_memories)' });
    else if (table === 'memory_entities') out.push({ table, where: 'id IN (SELECT id FROM temp.trash_entities)' });
    else if (table === 'memory_edges') out.push({ table, where: 'src IN (SELECT id FROM temp.trash_entities) OR dst IN (SELECT id FROM temp.trash_entities)' });
    else if (table === 'memory_conflicts')
      out.push({ table, where: 'new_id IN (SELECT id FROM temp.trash_memories) OR old_id IN (SELECT id FROM temp.trash_memories)' });
    else if (table === 'memory_entity_links')
      out.push({ table, where: 'memory_id IN (SELECT id FROM temp.trash_memories) OR entity_id IN (SELECT id FROM temp.trash_entities)' });
    else if (table === 'project_profiles') out.push({ table, where: 'workspace = $ws' });
    else if (columns.includes('memory_id')) out.push({ table, where: 'memory_id IN (SELECT id FROM temp.trash_memories)' });
    else if (columns.includes('workspace_id')) out.push({ table, where: 'workspace_id = $ws' });
    else if (columns.includes('session_id')) out.push({ table, where: 'session_id IN (SELECT id FROM temp.trash_sessions)' });
  }
  return out;
}

function contentDirs(accHome: string, sessions: string[]): { from: string; rel: string }[] {
  const root = path.join(accHome, 'content');
  if (!existsSync(root) || sessions.length === 0) return [];
  const wanted = new Set(sessions);
  const out: { from: string; rel: string }[] = [];
  for (const month of readdirSync(root)) {
    const dir = path.join(root, month);
    try {
      if (!statSync(dir).isDirectory()) continue;
      for (const name of readdirSync(dir)) if (wanted.has(name)) out.push({ from: path.join(dir, name), rel: path.join(month, name) });
    } catch {
      // A folder that vanished meanwhile.
    }
  }
  return out;
}

/** Move the workspace out of acc.db into the trash. Returns the entry. */
export function archiveWorkspace(db: AccDatabase, accHome: string, id: string, now: Date = new Date()): TrashEntry {
  const sqlite = db.$sqlite;
  const row = sqlite.prepare('SELECT id, path FROM workspaces WHERE id = ?').get(id) as { id: string; path: string } | undefined;
  if (!row) throw new Error(`Unknown workspace: ${id}`);
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const file = `${id.replace(/[^\w.-]/g, '_')}@${stamp}.db`;
  const dir = trashDir(accHome);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const archive = path.join(dir, file);
  const all = tables(sqlite);
  sqlite.exec('DROP TABLE IF EXISTS temp.trash_sessions; DROP TABLE IF EXISTS temp.trash_memories; DROP TABLE IF EXISTS temp.trash_entities;');
  sqlite.prepare('CREATE TEMP TABLE trash_sessions AS SELECT id FROM agent_sessions WHERE workspace_id = ?').run(id);
  sqlite.prepare("CREATE TEMP TABLE trash_memories AS SELECT id, rowid AS rid FROM memories WHERE scope = 'repo' AND origin_workspace = ?").run(id);
  sqlite.prepare('CREATE TEMP TABLE trash_entities AS SELECT id FROM memory_entities WHERE workspace = ?').run(id);
  const sessions = (sqlite.prepare('SELECT id FROM temp.trash_sessions').all() as { id: string }[]).map((item) => item.id);
  const memoryCount = (sqlite.prepare('SELECT COUNT(*) AS n FROM temp.trash_memories').get() as { n: number }).n;
  sqlite.prepare('ATTACH DATABASE ? AS trash').run(archive);
  try {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      for (const { table, where } of selectors(all)) {
        const bind = (sql: string): void => {
          const statement = sqlite.prepare(sql);
          if (where.includes('$ws')) statement.run({ $ws: id });
          else statement.run();
        };
        // Memories keep their rowid: the FTS and vector rows are keyed by it.
        const columns = table === 'memories' ? 'rowid AS __rowid, *' : '*';
        bind(`CREATE TABLE trash.${q(table)} AS SELECT ${columns} FROM main.${q(table)} WHERE ${where}`);
        bind(`DELETE FROM main.${q(table)} WHERE ${where}`);
      }
      sqlite.exec('DELETE FROM memory_fts WHERE rowid IN (SELECT rid FROM temp.trash_memories)');
      try {
        sqlite.exec('DELETE FROM memory_vec WHERE rowid IN (SELECT rid FROM temp.trash_memories)');
      } catch {
        // No vector extension on this connection: the embeddings were moved, vectors are rebuilt from them.
      }
      sqlite.exec('CREATE TABLE trash.trash_meta (key text PRIMARY KEY, value text)');
      sqlite.prepare("INSERT INTO trash.trash_meta VALUES ('workspace', ?), ('deleted_at', ?)").run(id, now.toISOString());
      sqlite.exec('COMMIT');
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  } finally {
    sqlite.exec('DETACH DATABASE trash');
    sqlite.exec('DROP TABLE IF EXISTS temp.trash_sessions; DROP TABLE IF EXISTS temp.trash_memories; DROP TABLE IF EXISTS temp.trash_entities;');
  }
  const contentTarget = path.join(dir, `${file}.content`);
  for (const item of contentDirs(accHome, sessions)) {
    mkdirSync(path.dirname(path.join(contentTarget, item.rel)), { recursive: true, mode: 0o700 });
    renameSync(item.from, path.join(contentTarget, item.rel));
  }
  const entry: TrashEntry = {
    id,
    path: row.path,
    deletedAt: now.toISOString(),
    purgeAfter: new Date(now.getTime() + TRASH_DAYS * 86_400_000).toISOString(),
    file,
    sessions: sessions.length,
    memories: memoryCount,
  };
  writeTrash(accHome, [...readTrash(accHome).filter((item) => item.id !== id), entry]);
  return entry;
}

/** Copy a deleted workspace back into acc.db. Fails when the id or the folder is registered again meanwhile. */
export function undeleteWorkspace(db: AccDatabase, accHome: string, id: string): TrashEntry {
  const entries = readTrash(accHome);
  const entry = entries.find((item) => item.id === id);
  if (!entry) throw new Error(`No deleted workspace called ${id}`);
  const sqlite = db.$sqlite;
  const taken = sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[];
  if (taken.some((item) => item.id === id)) throw new Error(`A workspace called ${id} is registered again; remove it first`);
  const clash = taken.find((item) => fold(item.path) === fold(entry.path));
  if (clash) throw new Error(`${entry.path} is registered again as ${clash.id}; remove that one first`);
  const archive = path.join(trashDir(accHome), entry.file);
  if (!existsSync(archive)) throw new Error(`The trash file for ${id} is missing`);
  const live = tables(sqlite);
  sqlite.prepare('ATTACH DATABASE ? AS trash').run(archive);
  let memoryIds: string[] = [];
  try {
    const stored = (sqlite.prepare("SELECT name FROM trash.sqlite_master WHERE type = 'table' AND name != 'trash_meta'").all() as { name: string }[]).map(
      (item) => item.name
    );
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      for (const table of stored) {
        const target = live.get(table);
        if (!target) continue;
        const saved = (sqlite.prepare(`PRAGMA trash.table_info(${q(table)})`).all() as { name: string }[]).map((column) => column.name);
        const shared = saved.filter((column) => target.includes(column));
        const list = shared.map(q).join(', ');
        if (table === 'memories') {
          sqlite.exec(`INSERT OR IGNORE INTO main.memories (rowid, ${list}) SELECT __rowid, ${list} FROM trash.memories`);
          memoryIds = (sqlite.prepare('SELECT id FROM trash.memories').all() as { id: string }[]).map((item) => item.id);
        } else sqlite.exec(`INSERT OR IGNORE INTO main.${q(table)} (${list}) SELECT ${list} FROM trash.${q(table)}`);
      }
      sqlite.exec('COMMIT');
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  } finally {
    sqlite.exec('DETACH DATABASE trash');
  }
  for (const memory of memoryIds) reindexMemory(db, memory);
  const content = path.join(trashDir(accHome), `${entry.file}.content`);
  if (existsSync(content)) {
    for (const month of readdirSync(content)) {
      for (const session of readdirSync(path.join(content, month))) {
        const target = path.join(accHome, 'content', month, session);
        mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        if (!existsSync(target)) renameSync(path.join(content, month, session), target);
      }
    }
  }
  removeEntryFiles(accHome, entry);
  writeTrash(
    accHome,
    entries.filter((item) => item.id !== id)
  );
  return entry;
}

function removeEntryFiles(accHome: string, entry: TrashEntry): void {
  const base = path.join(trashDir(accHome), entry.file);
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${base}${suffix}`, { force: true });
  rmSync(`${base}.content`, { recursive: true, force: true });
}

/** Remove trash entries older than TRASH_DAYS, for good. Returns the ids removed. */
export function purgeTrash(accHome: string, now: Date = new Date()): string[] {
  const entries = readTrash(accHome);
  const expired = entries.filter((entry) => Date.parse(entry.purgeAfter) <= now.getTime());
  if (expired.length === 0) return [];
  for (const entry of expired) removeEntryFiles(accHome, entry);
  writeTrash(
    accHome,
    entries.filter((entry) => !expired.includes(entry))
  );
  return expired.map((entry) => entry.id);
}

/** Turn a workspace off or on. Off: sync skips it and the files on disk stay as they are. */
export function setWorkspaceDisabled(db: AccDatabase, id: string, disabled: boolean, now: Date = new Date()): void {
  const result = db.$sqlite.prepare('UPDATE workspaces SET disabled_at = ? WHERE id = ?').run(disabled ? now.toISOString() : null, id);
  if (result.changes === 0) throw new Error(`Unknown workspace: ${id}`);
}

export function isWorkspaceDisabled(db: AccDatabase, id: string): boolean {
  const row = db.$sqlite.prepare('SELECT disabled_at AS at FROM workspaces WHERE id = ?').get(id) as { at: string | null } | undefined;
  return Boolean(row?.at);
}
