import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface SearchDoc {
  id: string;
  /** `rule`, `skill`, `prompt` or `agent`. */
  kind: string;
  title: string;
  /** Front-matter description (or the first line of a rule); trimmed to 200 characters in the hit. */
  description?: string;
  body: string;
  /** Where the item comes from (`registry`, `project`, `speckit:<source>`). Stored with the item, not searched. */
  source?: string;
  /** `native` (the agent already has it in its files) or `gateway` (served by ACC on request). Stored, not searched. */
  delivery?: string;
}

export interface SearchHit {
  id: string;
  kind: string;
  title: string;
  description: string;
  /** Short plain-text excerpt around the match. */
  snippet: string;
  /** Present only when the indexed item had one. */
  source?: string;
  delivery?: string;
}

export interface SearchOptions {
  /** Match any query term instead of requiring all terms. */
  any?: boolean;
  /** Only items of this kind (or of one of these kinds), filtered in SQL. */
  kind?: string | string[];
  /** Hits to return, 1 to 500. Default 20. */
  limit?: number;
  /** Which index to search (`global`, or a workspace id). Default `global`, the one `replaceRegistryIndex` writes by default. */
  scopeKey?: string;
  /** With no usable word in the query, list the items (by title) instead of returning nothing. */
  listWhenEmpty?: boolean;
}

const DESCRIPTION_MAX = 200;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 500;
export const DEFAULT_SCOPE_KEY = 'global';
/** Column of `registry_fts` that holds description + body, the text a snippet is cut from. */
const COLUMN_TEXT = 4;

/** The unicode61 tokenizer folds accents but not `đ`, so it is mapped by hand in the indexed text and the query. */
export function foldStroke(text: string): string {
  return text.replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

/** Query keywords: NFKD, no combining marks, `đ` -> `d`, lowercase, `[a-z0-9]` words only. */
export function keywords(query: string): string[] {
  return (
    foldStroke(query.normalize('NFKD').replace(/\p{M}/gu, ''))
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? []
  );
}

export function trimmed(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > DESCRIPTION_MAX ? `${flat.slice(0, DESCRIPTION_MAX - 1).trimEnd()}…` : flat;
}

function open(file: string): DatabaseSync {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new DatabaseSync(file);
  // Several ACC processes (agents, the dashboard) share acc.db: wait for a writer instead of failing at once.
  sqlite.exec('PRAGMA busy_timeout = 3000');
  return sqlite;
}

const CREATE_INDEX =
  "CREATE VIRTUAL TABLE registry_fts USING fts5(id, kind, title, description, body, title_raw UNINDEXED, description_raw UNINDEXED, source UNINDEXED, delivery UNINDEXED, scope_key UNINDEXED, tokenize = 'unicode61 remove_diacritics 2')";

/** Create the index and its fingerprint table. An index from an older version (no `scope_key` column) is dropped. */
function prepare(sqlite: DatabaseSync): void {
  sqlite.exec(
    'CREATE TABLE IF NOT EXISTS registry_fts_meta (scope_key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, builds INTEGER NOT NULL DEFAULT 0, built_at TEXT NOT NULL)'
  );
  const columns = sqlite.prepare("SELECT name FROM pragma_table_info('registry_fts')").all() as { name: string }[];
  if (columns.some((column) => column.name === 'scope_key')) return;
  if (columns.length > 0) sqlite.exec('DROP TABLE registry_fts');
  sqlite.exec(CREATE_INDEX);
  // A fresh index is empty: a fingerprint left from an earlier one must not claim it is current.
  sqlite.exec('DELETE FROM registry_fts_meta');
}

function writeScope(sqlite: DatabaseSync, docs: SearchDoc[], scopeKey: string, fingerprint: string): void {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    sqlite.prepare('DELETE FROM registry_fts WHERE scope_key = ?').run(scopeKey);
    const insert = sqlite.prepare(
      'INSERT INTO registry_fts (id, kind, title, description, body, title_raw, description_raw, source, delivery, scope_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const doc of docs) {
      const description = trimmed(doc.description ?? '');
      insert.run(
        doc.id,
        doc.kind,
        foldStroke(doc.title),
        foldStroke(description),
        foldStroke(`${description}\n${doc.body}`),
        doc.title,
        description,
        doc.source ?? '',
        doc.delivery ?? '',
        scopeKey
      );
    }
    sqlite
      .prepare(
        'INSERT INTO registry_fts_meta (scope_key, fingerprint, builds, built_at) VALUES (?, ?, 1, ?) ON CONFLICT(scope_key) DO UPDATE SET fingerprint = excluded.fingerprint, builds = builds + 1, built_at = excluded.built_at'
      )
      .run(scopeKey, fingerprint, new Date().toISOString());
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

/** Replace the items of one index (`scopeKey`, default `global`). Other indexes in the same table are left alone. */
export function replaceRegistryIndex(file: string, docs: SearchDoc[], scopeKey: string = DEFAULT_SCOPE_KEY, fingerprint = ''): void {
  const sqlite = open(file);
  try {
    prepare(sqlite);
    writeScope(sqlite, docs, scopeKey, fingerprint);
  } finally {
    sqlite.close();
  }
}

/**
 * Make sure the index of `scopeKey` matches `fingerprint`. When it does, nothing is read or written and the answer is
 * false. Otherwise `build` is called once, the index is replaced and the answer is true. Callers pass a fingerprint
 * that changes whenever the indexed content could have changed (see `stamp` in `@acc/core`).
 */
export function ensureRegistryIndex(file: string, scopeKey: string, fingerprint: string, build: () => SearchDoc[]): boolean {
  const sqlite = open(file);
  try {
    prepare(sqlite);
    const current = sqlite.prepare('SELECT fingerprint FROM registry_fts_meta WHERE scope_key = ?').get(scopeKey) as { fingerprint: string } | undefined;
    if (current?.fingerprint === fingerprint) return false;
    writeScope(sqlite, build(), scopeKey, fingerprint);
    return true;
  } finally {
    sqlite.close();
  }
}

/** How many times the index of one scope was built, and its fingerprint. Null when it was never built. */
export function registryIndexInfo(file: string, scopeKey: string): { fingerprint: string; builds: number; builtAt: string } | null {
  const sqlite = open(file);
  try {
    prepare(sqlite);
    const row = sqlite.prepare('SELECT fingerprint, builds, built_at AS builtAt FROM registry_fts_meta WHERE scope_key = ?').get(scopeKey) as
      { fingerprint: string; builds: number; builtAt: string } | undefined;
    return row ?? null;
  } finally {
    sqlite.close();
  }
}

export function searchRegistryIndex(file: string, query: string, options: SearchOptions = {}): SearchHit[] {
  const terms = keywords(query);
  if (terms.length === 0 && !options.listWhenEmpty) return [];
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? DEFAULT_LIMIT) || DEFAULT_LIMIT, MAX_LIMIT));
  const kinds = options.kind === undefined ? [] : Array.isArray(options.kind) ? options.kind : [options.kind];
  const where = ['scope_key = ?'];
  const params: (string | number)[] = [];
  if (terms.length > 0) {
    where.unshift('registry_fts MATCH ?');
    params.push(terms.map((term) => `"${term}"*`).join(options.any ? ' OR ' : ' '));
  }
  params.push(options.scopeKey ?? DEFAULT_SCOPE_KEY);
  if (kinds.length > 0) {
    where.push(`kind IN (${kinds.map(() => '?').join(', ')})`);
    params.push(...kinds);
  }
  const snippet = terms.length > 0 ? `snippet(registry_fts, ${COLUMN_TEXT}, '', '', '…', 30)` : "''";
  const order = terms.length > 0 ? 'ORDER BY rank' : 'ORDER BY title_raw COLLATE NOCASE, id';
  const sqlite = open(file);
  try {
    const rows = sqlite
      .prepare(
        `SELECT id, kind, title_raw AS title, description_raw AS description, source, delivery, ${snippet} AS snippet FROM registry_fts WHERE ${where.join(' AND ')} ${order} LIMIT ${limit}`
      )
      .all(...params) as unknown as (SearchHit & { source: string; delivery: string })[];
    return rows.map(({ source, delivery, ...row }) => ({
      ...row,
      snippet: row.snippet.replace(/\s+/g, ' ').trim(),
      ...(source ? { source } : {}),
      ...(delivery ? { delivery } : {}),
    }));
  } catch {
    // No table yet: nothing has been indexed.
    return [];
  } finally {
    sqlite.close();
  }
}
