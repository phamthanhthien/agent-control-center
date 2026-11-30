import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { accBinFor } from './command.js';
import { bundleHook, hotDir } from './bundle.js';

const sourceHot = path.join(path.dirname(fileURLToPath(import.meta.url)), 'hot');

/** The layout `npm pack` ships: `dist/index.js`, `bin/acc.js` and `pack/hot/*.ts` (no tests). */
function packedLayout(): { dist: string; hot: string; bin: string } {
  const pkg = mkdtempSync(path.join(tmpdir(), 'acc-bundle-'));
  const hot = path.join(pkg, 'pack', 'hot');
  mkdirSync(hot, { recursive: true });
  mkdirSync(path.join(pkg, 'dist'));
  mkdirSync(path.join(pkg, 'bin'));
  writeFileSync(path.join(pkg, 'bin', 'acc.js'), '');
  for (const name of readdirSync(sourceHot))
    if (name.endsWith('.ts') && !name.endsWith('.test.ts')) copyFileSync(path.join(sourceHot, name), path.join(hot, name));
  return { dist: pathToFileURL(path.join(pkg, 'dist', 'index.js')).href, hot, bin: path.join(pkg, 'bin', 'acc.js') };
}

describe('hook sources in the packed layout', () => {
  it('finds pack/hot from the bundle in dist/', () => {
    const { dist, hot } = packedLayout();
    expect(hotDir(dist)).toBe(hot);
  });

  it('builds the same shim from pack/hot as from the repository sources', () => {
    const { dist } = packedLayout();
    expect(bundleHook(hotDir(dist))).toBe(bundleHook());
  });

  it('prefers the repository layout when running from src/', () => {
    expect(hotDir()).toBe(sourceHot);
  });

  it('fails with a clear message when no hot sources exist', () => {
    const lonely = pathToFileURL(path.join(mkdtempSync(path.join(tmpdir(), 'acc-bundle-')), 'dist', 'index.js')).href;
    expect(() => hotDir(lonely)).toThrow(/hook sources not found/);
  });
});

describe('accBinFor', () => {
  it('uses bin/acc.js of the published package', () => {
    const { dist, bin } = packedLayout();
    expect(accBinFor(dist)).toBe(bin);
  });

  it('uses the sibling @acc/cli in the monorepo', () => {
    expect(accBinFor().endsWith(path.join('packages', 'cli', 'bin', 'acc.js'))).toBe(true);
  });
});
