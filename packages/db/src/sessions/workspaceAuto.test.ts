import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '../client.js';
import { ensureWorkspace, repoRootOf } from './workspaceAuto.js';

function tempDir(): string {
  return realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-auto-')));
}

describe('repoRootOf', () => {
  it('finds the git top folder from a subfolder and returns null outside a repo', () => {
    const repo = tempDir();
    mkdirSync(path.join(repo, '.git'));
    mkdirSync(path.join(repo, 'src', 'deep'), { recursive: true });
    expect(repoRootOf(path.join(repo, 'src', 'deep'), '/nowhere')).toBe(repo);
    expect(repoRootOf(tempDir(), '/nowhere')).toBeNull();
  });

  it('resolves a linked worktree to the main checkout and never treats the home folder as a repo', () => {
    const main = tempDir();
    mkdirSync(path.join(main, '.git', 'worktrees', 'wt'), { recursive: true });
    const tree = tempDir();
    writeFileSync(path.join(tree, '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'wt')}\n`);
    expect(repoRootOf(tree, '/nowhere')).toBe(path.resolve(main));
    const home = tempDir();
    mkdirSync(path.join(home, '.git'));
    expect(repoRootOf(path.join(home, 'x'), home)).toBeNull();
  });

  it('reads a real git repository', () => {
    const repo = tempDir();
    execFileSync('git', ['init', '-q'], { cwd: repo });
    expect(repoRootOf(repo, '/nowhere')).toBe(repo);
  });
});

describe('ensureWorkspace', () => {
  it('registers once, keeps ids unique for same-named folders, and matches paths with Windows separators', () => {
    const db = openDatabase(path.join(tempDir(), 'acc.db'));
    const a = path.join(tempDir(), 'app');
    const b = path.join(tempDir(), 'app');
    const first = ensureWorkspace(db, a);
    expect(first).toMatchObject({ id: 'app', created: true });
    expect(ensureWorkspace(db, a)).toMatchObject({ id: 'app', created: false });
    const other = ensureWorkspace(db, b);
    expect(other.created).toBe(true);
    expect(other.id).toMatch(/^app-[0-9a-f]{6}$/);
    if (process.platform === 'win32') expect(ensureWorkspace(db, a.replace(/\\/g, '/'))).toMatchObject({ created: false });
    closeDatabase(db);
  });
});
