import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface SearchDoc {
  id: string;
  kind: string;
  title: string;
  body: string;
}

export interface SearchHit {
  id: string;
  kind: string;
  title: string;
}

function open(file: string): DatabaseSync {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new DatabaseSync(file);
  sqlite.exec('CREATE VIRTUAL TABLE IF NOT EXISTS registry_fts USING fts5(id, kind, title, body)');
  return sqlite;
}

export function replaceRegistryIndex(file: string, docs: SearchDoc[]): void {
  const sqlite = open(file);
  sqlite.exec('DELETE FROM registry_fts');
  const insert = sqlite.prepare('INSERT INTO registry_fts (id, kind, title, body) VALUES (?, ?, ?, ?)');
  for (const doc of docs) insert.run(doc.id, doc.kind, doc.title, doc.body);
  sqlite.close();
}

export function searchRegistryIndex(file: string, query: string): SearchHit[] {
  const terms = query.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  if (terms.length === 0) return [];
  const match = terms.map((term) => `"${term}"*`).join(' ');
  const sqlite = open(file);
  const rows = sqlite.prepare('SELECT id, kind, title FROM registry_fts WHERE registry_fts MATCH ? LIMIT 20').all(match) as unknown as SearchHit[];
  sqlite.close();
  return rows;
}
