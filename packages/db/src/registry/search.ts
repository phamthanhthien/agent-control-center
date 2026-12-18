import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface SearchDoc {
  id: string;
  kind: string;
  title: string;
  /** Front-matter description (or the first line of a rule); trimmed to 200 characters in the hit. */
  description?: string;
  body: string;
}

export interface SearchHit {
  id: string;
  kind: string;
  title: string;
  description: string;
  /** Short plain-text excerpt around the match. */
  snippet: string;
}

const DESCRIPTION_MAX = 200;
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
  return new DatabaseSync(file);
}

export function replaceRegistryIndex(file: string, docs: SearchDoc[]): void {
  const sqlite = open(file);
  // The index is rebuilt on every call, so an older table with another tokenizer is simply replaced.
  sqlite.exec('DROP TABLE IF EXISTS registry_fts');
  sqlite.exec(
    "CREATE VIRTUAL TABLE registry_fts USING fts5(id, kind, title, description, body, title_raw UNINDEXED, description_raw UNINDEXED, tokenize = 'unicode61 remove_diacritics 2')"
  );
  const insert = sqlite.prepare('INSERT INTO registry_fts (id, kind, title, description, body, title_raw, description_raw) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const doc of docs) {
    const description = trimmed(doc.description ?? '');
    insert.run(doc.id, doc.kind, foldStroke(doc.title), foldStroke(description), foldStroke(`${description}\n${doc.body}`), doc.title, description);
  }
  sqlite.close();
}

export function searchRegistryIndex(file: string, query: string): SearchHit[] {
  const terms = keywords(query);
  if (terms.length === 0) return [];
  const match = terms.map((term) => `"${term}"*`).join(' ');
  const sqlite = open(file);
  try {
    const rows = sqlite
      .prepare(
        `SELECT id, kind, title_raw AS title, description_raw AS description, snippet(registry_fts, ${COLUMN_TEXT}, '', '', '…', 30) AS snippet FROM registry_fts WHERE registry_fts MATCH ? ORDER BY rank LIMIT 20`
      )
      .all(match) as unknown as SearchHit[];
    return rows.map((row) => ({ ...row, snippet: row.snippet.replace(/\s+/g, ' ').trim() }));
  } catch {
    // No table yet: nothing has been indexed.
    return [];
  } finally {
    sqlite.close();
  }
}
