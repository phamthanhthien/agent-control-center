import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, toPlain, type AccDatabase } from '../index.js';
import { addMemory, getMemoryDetail, readGraph, readGraphMap, scanAndStoreGraph } from './index.js';

const fixtures = path.join(import.meta.dirname, '..', '..', '..', 'core', 'src', 'memory', 'graph', '__fixtures__');
let dir: string;
let db: AccDatabase;

function register(id: string, folder: string): void {
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-27T00:00:00Z')")
    .run(id, folder);
}

/** Walk a value and assert every nested object carries Object.prototype (what RSC serialization requires). */
function expectPlain(value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) expectPlain(item);
    return;
  }
  expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
  for (const key of Object.keys(value as Record<string, unknown>)) expectPlain((value as Record<string, unknown>)[key]);
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-plain-'));
  db = openDatabase(path.join(dir, 'acc.db'));
  cpSync(path.join(fixtures, 'turborepo'), path.join(dir, 'turborepo'), { recursive: true });
  cpSync(path.join(fixtures, 'pnpm-workspace'), path.join(dir, 'pnpm-workspace'), { recursive: true });
  register('turborepo', path.join(dir, 'turborepo'));
  register('pnpm-workspace', path.join(dir, 'pnpm-workspace'));
});

afterEach(() => {
  closeDatabase(db);
  rmSync(dir, { recursive: true, force: true });
});

describe('toPlain', () => {
  it('rebuilds a null-prototype object with Object.prototype', () => {
    const raw = Object.create(null) as Record<string, unknown>;
    raw.id = 'x';
    raw.kind = 'package';
    expect(Object.getPrototypeOf(raw)).toBeNull();
    const plain = toPlain(raw);
    expect(Object.getPrototypeOf(plain)).toBe(Object.prototype);
    expect(plain).toEqual({ id: 'x', kind: 'package' });
  });

  it('is recursive over nested objects and arrays', () => {
    const child = Object.create(null) as Record<string, unknown>;
    child.name = 'web';
    const parent = Object.create(null) as Record<string, unknown>;
    parent.child = child;
    parent.list = [child];
    const plain = toPlain(parent) as { child: object; list: object[] };
    expect(Object.getPrototypeOf(plain.child)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(plain.list[0])).toBe(Object.prototype);
  });

  it('leaves primitives and null untouched', () => {
    expect(toPlain(null)).toBeNull();
    expect(toPlain(3)).toBe(3);
    expect(toPlain('a')).toBe('a');
  });
});

describe('reader outputs are plain objects (RSC-safe)', () => {
  it('readGraphMap returns nodes and links with Object.prototype', () => {
    scanAndStoreGraph(db);
    const pkg = db.$sqlite.prepare("SELECT name FROM memory_entities WHERE kind = 'package' AND workspace = 'turborepo' LIMIT 1").get() as { name: string };
    addMemory(db, { text: `The ${pkg.name} package owns the shared config`, type: 'fact', scope: 'repo', workspace: 'turborepo', method: 'user' });
    scanAndStoreGraph(db);
    const map = readGraphMap(db);
    expect(map.nodes.length).toBeGreaterThan(0);
    for (const node of map.nodes) expect(Object.getPrototypeOf(node)).toBe(Object.prototype);
    for (const link of map.links) expect(Object.getPrototypeOf(link)).toBe(Object.prototype);
    expectPlain(map);
  });

  it('readGraph returns entities and edges with Object.prototype', () => {
    scanAndStoreGraph(db);
    const graph = readGraph(db, 'turborepo');
    expect(graph.entities.length).toBeGreaterThan(0);
    for (const entity of graph.entities) expect(Object.getPrototypeOf(entity)).toBe(Object.prototype);
    expectPlain(graph);
  });

  it('getMemoryDetail returns entities with Object.prototype (the /memory/[id] crash)', () => {
    scanAndStoreGraph(db);
    const pkg = db.$sqlite.prepare("SELECT name FROM memory_entities WHERE kind = 'package' AND workspace = 'turborepo' LIMIT 1").get() as { name: string };
    const memory = addMemory(db, {
      text: `The ${pkg.name} package owns the shared config`,
      type: 'fact',
      scope: 'repo',
      workspace: 'turborepo',
      method: 'user',
    }).memory;
    const detail = getMemoryDetail(db, memory.id)!;
    expect(detail.entities.length).toBeGreaterThan(0);
    for (const entity of detail.entities) expect(Object.getPrototypeOf(entity)).toBe(Object.prototype);
    expectPlain(detail.entities);
  });
});
