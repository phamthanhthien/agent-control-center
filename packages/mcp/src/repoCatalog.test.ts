import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { findRepos } from './repoCatalog.js';

let home: string;
let before: string | undefined;

function register(id: string, repoPath: string, disabledAt: string | null = null): void {
  const db = openDatabase(path.join(home, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at, disabled_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z', ?)"
    )
    .run(id, repoPath, disabledAt);
  closeDatabase(db);
}

function repoDir(name: string, index?: string): string {
  const dir = path.join(home, 'repos', name);
  mkdirSync(dir, { recursive: true });
  if (index) {
    mkdirSync(path.dirname(path.join(dir, index)), { recursive: true });
    writeFileSync(path.join(dir, index), 'not a real database');
  }
  return dir;
}

beforeEach(() => {
  before = process.env.ACC_HOME;
  home = mkdtempSync(path.join(tmpdir(), 'acc-catalog-'));
  process.env.ACC_HOME = home;
});

afterEach(() => {
  if (before === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = before;
  rmSync(home, { recursive: true, force: true });
});

describe('findRepos', () => {
  it('returns an empty list when acc.db does not exist', () => {
    expect(findRepos()).toEqual({ repos: [] });
  });

  it('lists every workspace ordered by id', () => {
    register('b-repo', repoDir('b'));
    register('a-repo', repoDir('a'));
    expect(findRepos().repos.map((repo) => repo.id)).toEqual(['a-repo', 'b-repo']);
  });

  it('filters by a case-insensitive part of the id', () => {
    register('example-repo', repoDir('one'));
    register('example-repo', repoDir('two'));
    register('family-expense', repoDir('three'));
    expect(findRepos('SELLER').repos.map((repo) => repo.id)).toEqual(['example-repo']);
    expect(findRepos('vnm').repos).toHaveLength(2);
    expect(findRepos('nothing').repos).toEqual([]);
  });

  it('reports a present index in .codegraph', () => {
    const dir = repoDir('present', path.join('.codegraph', 'codegraph.db'));
    register('present', dir);
    expect(findRepos().repos[0]).toEqual({
      id: 'present',
      path: dir,
      disabled: false,
      codegraph: { status: 'present', indexPath: path.join(dir, '.codegraph', 'codegraph.db'), projectPath: dir },
    });
  });

  it('falls back to .acc/codegraph', () => {
    const dir = repoDir('moved', path.join('.acc', 'codegraph', 'codegraph.db'));
    register('moved', dir);
    expect(findRepos().repos[0]?.codegraph).toEqual({
      status: 'present',
      indexPath: path.join(dir, '.acc', 'codegraph', 'codegraph.db'),
      projectPath: dir,
    });
  });

  it('reports missing when the repo has no index', () => {
    const dir = repoDir('bare');
    mkdirSync(path.join(dir, '.codegraph'));
    register('bare', dir);
    expect(findRepos().repos[0]?.codegraph).toEqual({ status: 'missing', indexPath: null, projectPath: dir });
  });

  it('reports repo-missing when the directory is gone', () => {
    register('gone', path.join(home, 'repos', 'gone'));
    expect(findRepos().repos[0]?.codegraph).toEqual({ status: 'repo-missing', indexPath: null, projectPath: null });
  });

  it('keeps a disabled workspace in the list', () => {
    register('off', repoDir('off'), '2026-11-02T00:00:00Z');
    register('on', repoDir('on'));
    expect(findRepos().repos.map((repo) => [repo.id, repo.disabled])).toEqual([
      ['off', true],
      ['on', false],
    ]);
  });
});
