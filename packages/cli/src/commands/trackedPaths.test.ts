import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isTracked, trackedPaths } from './engine.js';

// `[1]` is a glob character that is also a legal Windows file name (`*` and `?` are not).
function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'acc-tracked-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  mkdirSync(path.join(dir, '.cursor', 'rules'), { recursive: true });
  writeFileSync(path.join(dir, '.cursor', 'rules', 'a.mdc'), 'a');
  writeFileSync(path.join(dir, '.cursor', 'rules', 'b.mdc'), 'b');
  writeFileSync(path.join(dir, 'star[1].md'), 'x');
  writeFileSync(path.join(dir, 'star1.md'), 'x');
  execFileSync('git', ['--literal-pathspecs', 'add', '--', '.cursor/rules/a.mdc', 'star[1].md'], { cwd: dir });
  return dir;
}

describe('trackedPaths', () => {
  it('returns only the tracked files, the same answer as isTracked for each', () => {
    const dir = repo();
    const paths = ['.cursor/rules/a.mdc', '.cursor/rules/b.mdc', 'missing.md', 'star[1].md', 'star1.md'];
    const tracked = trackedPaths(dir, paths);
    expect([...tracked].sort()).toEqual(['.cursor/rules/a.mdc', 'star[1].md']);
    for (const file of paths) expect(tracked.has(file)).toBe(isTracked(dir, file));
  });

  it('handles many paths in chunks and an empty list', () => {
    const dir = repo();
    const many = Array.from({ length: 450 }, (_, i) => `gen/file-${i}.md`);
    expect(trackedPaths(dir, [...many, '.cursor/rules/a.mdc'])).toEqual(new Set(['.cursor/rules/a.mdc']));
    expect(trackedPaths(dir, [])).toEqual(new Set());
  });

  it('reports nothing for a folder that is not a git repository', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-notgit-'));
    expect(trackedPaths(dir, ['a.md'])).toEqual(new Set());
  });
});
