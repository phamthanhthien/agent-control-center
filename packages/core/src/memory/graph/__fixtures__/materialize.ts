import { mkdirSync, mkdtempSync, readdirSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/*
 * Fixture manifests are stored as `package.fixture.json` so GitHub's dependency graph does not read
 * test data as real dependencies. This helper copies a fixture folder into a temp dir and restores
 * the real `package.json` name, so the scanners see an ordinary repo.
 */

const FIXTURE_MANIFEST = 'package.fixture.json';
const REAL_MANIFEST = 'package.json';

/** Absolute path of the graph fixtures folder. */
export const graphFixturesDir = import.meta.dirname;

function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    if (entry.isDirectory()) copyTree(src, path.join(to, entry.name));
    else copyFileSync(src, path.join(to, entry.name === FIXTURE_MANIFEST ? REAL_MANIFEST : entry.name));
  }
}

/** Copy one named fixture into `dest` with real manifest names. Returns `dest`. */
export function materializeFixture(name: string, dest: string): string {
  copyTree(path.join(graphFixturesDir, name), dest);
  return dest;
}

/** Copy the named fixtures into a fresh temp dir (one sub-folder each). `cleanup` removes it. */
export function materializeFixtures(names: string[]): { root: string; dir: (name: string) => string; cleanup: () => void } {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-fixtures-'));
  for (const name of names) materializeFixture(name, path.join(root, name));
  return {
    root,
    dir: (name) => path.join(root, name),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}
