import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../index.js';
import { addMemory, getMemoryDetail, getProjectProfile, profileText, readGraph, scanAndStoreGraph, setManualProfile } from './index.js';

const fixtures = path.join(import.meta.dirname, '..', '..', '..', 'core', 'src', 'memory', 'graph', '__fixtures__');
let dir: string;
let db: AccDatabase;

function register(id: string, folder: string): void {
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-27T00:00:00Z')")
    .run(id, folder);
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-memory-graph-'));
  db = openDatabase(path.join(dir, 'acc.db'));
  cpSync(path.join(fixtures, 'turborepo'), path.join(dir, 'turborepo'), { recursive: true });
  cpSync(path.join(fixtures, 'pnpm-workspace'), path.join(dir, 'pnpm-workspace'), { recursive: true });
  register('turborepo', path.join(dir, 'turborepo'));
  register('pnpm-workspace', path.join(dir, 'pnpm-workspace'));
  register('missing', path.join(dir, 'does-not-exist'));
});

afterEach(() => {
  closeDatabase(db);
  rmSync(dir, { recursive: true, force: true });
});

describe('scanAndStoreGraph', () => {
  it('stores entities, edges and one profile per repo, and skips a repo whose folder is gone', () => {
    const result = scanAndStoreGraph(db);
    expect(result.workspaces.sort()).toEqual(['pnpm-workspace', 'turborepo']);
    expect(result.skipped).toEqual([{ workspace: 'missing', reason: 'folder not found' }]);
    expect(result.entities).toBeGreaterThan(5);
    const graph = readGraph(db, 'turborepo');
    expect(graph.entities.some((entity) => entity.kind === 'package')).toBe(true);
    expect(graph.edges.length).toBeGreaterThan(0);
    const profile = getProjectProfile(db, 'turborepo')!;
    expect(profile.summary).toContain('stack:');
    expect(Buffer.byteLength(profile.summary)).toBeLessThanOrEqual(500);
    expect(profile.auto.workspace).toBe('turborepo');
  });

  it('is repeatable and keeps a hand-written summary', () => {
    scanAndStoreGraph(db);
    const count = (table: string) => (db.$sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    const before = [count('memory_entities'), count('memory_edges')];
    setManualProfile(db, 'turborepo', 'Hand-written: a Turborepo with web and ui');
    scanAndStoreGraph(db);
    expect([count('memory_entities'), count('memory_edges')]).toEqual(before);
    const profile = getProjectProfile(db, 'turborepo')!;
    expect(profile.manualSummary).toBe('Hand-written: a Turborepo with web and ui');
    expect(profileText(profile)).toBe('Hand-written: a Turborepo with web and ui');
    setManualProfile(db, 'turborepo', null);
    expect(profileText(getProjectProfile(db, 'turborepo'))).toContain('stack:');
  });

  it('links memories to the entities their text names, now and on a later scan', () => {
    const early = addMemory(db, {
      type: 'fact',
      scope: 'repo',
      workspace: 'turborepo',
      text: 'The shared buttons live in @fixture/ui and are used by the web app',
    });
    expect(getMemoryDetail(db, early.memory.id)!.entities).toHaveLength(0);
    scanAndStoreGraph(db);
    const linked = getMemoryDetail(db, early.memory.id)!.entities.map((entity) => entity.name);
    expect(linked.length).toBeGreaterThan(0);
    expect(linked.join(' ')).toContain('ui');
    const late = addMemory(db, { type: 'fact', scope: 'repo', workspace: 'turborepo', text: 'Do not edit @fixture/ui without running the web build' });
    expect(getMemoryDetail(db, late.memory.id)!.entities.length).toBeGreaterThan(0);
  });

  it('drops links to entities that vanished from the repo', () => {
    scanAndStoreGraph(db);
    const memory = addMemory(db, {
      type: 'fact',
      scope: 'repo',
      workspace: 'turborepo',
      text: 'The shared buttons live in @fixture/ui and are used by the web app',
    }).memory;
    expect(getMemoryDetail(db, memory.id)!.entities.length).toBeGreaterThan(0);
    writeFileSync(path.join(dir, 'turborepo', 'packages', 'ui', 'package.json'), JSON.stringify({ name: '@fixture/renamed', version: '1.0.0' }));
    scanAndStoreGraph(db);
    expect(getMemoryDetail(db, memory.id)!.entities.map((entity) => entity.name)).not.toContain('@fixture/ui');
  });
});
