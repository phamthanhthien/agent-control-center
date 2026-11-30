import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../../index.js';
import { pathToFileURL } from 'node:url';
import { nativeRequire, publishedPackageJson, vecStatus } from './vec.js';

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

  it('finds sqlite-vec from an installed @phamthanhthien/acc package and ignores other packages', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'acc-vec-pkg-'));
    const pkg = path.join(dir, 'node_modules', '@phamthanhthien', 'acc');
    mkdirSync(path.join(pkg, 'dist'), { recursive: true });
    mkdirSync(path.join(dir, 'node_modules', 'sqlite-vec'), { recursive: true });
    writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@phamthanhthien/acc' }));
    writeFileSync(path.join(dir, 'node_modules', 'sqlite-vec', 'package.json'), JSON.stringify({ name: 'sqlite-vec', main: 'index.js' }));
    writeFileSync(path.join(dir, 'node_modules', 'sqlite-vec', 'index.js'), "module.exports = { marker: 'fake-vec' };\n");
    const bundle = path.join(pkg, 'dist', 'index.js');
    expect(publishedPackageJson(bundle)).toBe(path.join(pkg, 'package.json'));
    expect(publishedPackageJson(path.join(dir, 'elsewhere.js'))).toBeNull();
    const resolve = nativeRequire(pathToFileURL(bundle).href) as unknown as (id: string) => { marker: string };
    expect(resolve('sqlite-vec').marker).toBe('fake-vec');
  });
});
