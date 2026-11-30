import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../../index.js';
import { nativeRequire, vecStatus } from './vec.js';

let dir: string | null = null;
let db: AccDatabase | null = null;

afterEach(() => {
  if (db) closeDatabase(db);
  db = null;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe('sqlite-vec loader', () => {
  it('loads on a database in a temporary directory', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'acc-vec-'));
    db = openDatabase(path.join(dir, 'acc.db'));
    expect(vecStatus(db)).toMatchObject({ ready: true, error: null });
  });

  it('resolves the package when a bundler rewrote import.meta.url to a path that is not on disk', () => {
    const resolve = nativeRequire('file:///turbopack-virtual/packages/db/dist/memory/vector/vec.js') as unknown as (id: string) => { load: unknown };
    expect(typeof resolve('sqlite-vec').load).toBe('function');
  });

  it('does not use a createRequire call that Turbopack could replace', () => {
    // Turbopack turns `createRequire(...)(dynamicName)` into a stub that throws "too dynamic"; process.getBuiltinModule is not rewritten.
    expect(nativeRequire.toString()).toContain('getBuiltinModule');
  });
});
