import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listFolder, resolveInHome } from './browse';

let base = '';
let home = '';
let outside = '';

function git(dir: string): void {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir });
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-browse-')));
  home = path.join(base, 'home');
  outside = path.join(base, 'outside');
  mkdirSync(home);
  mkdirSync(path.join(outside, 'secret'), { recursive: true });
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('listFolder', () => {
  it('lists sub-folders only, sorted, and starts at home', () => {
    mkdirSync(path.join(home, 'b'));
    mkdirSync(path.join(home, 'a'));
    writeFileSync(path.join(home, 'file.txt'), 'x');
    const res = listFolder(null, { home });
    expect(res.ok && res.entries.map((e) => e.name)).toEqual(['a', 'b']);
    expect(res.ok && res.parent).toBeNull();
    expect(res.ok && res.crumbs).toEqual([{ name: '~', path: home }]);
  });

  it('hides dot folders unless asked, and never lists .git', () => {
    git(path.join(home, 'repo'));
    mkdirSync(path.join(home, 'repo', 'src'));
    mkdirSync(path.join(home, '.config'));
    expect(listFolder(null, { home }).ok && (listFolder(null, { home }) as { entries: { name: string }[] }).entries.map((e) => e.name)).toEqual(['repo']);
    const shown = listFolder(null, { home, showHidden: true });
    expect(shown.ok && shown.entries.map((e) => e.name)).toEqual(['.config', 'repo']);
    const inRepo = listFolder(path.join(home, 'repo'), { home, showHidden: true });
    expect(inRepo.ok && inRepo.entries.map((e) => e.name)).toEqual(['src']);
  });

  it('flags git repos and registered repos', () => {
    git(path.join(home, 'repo'));
    mkdirSync(path.join(home, 'plain'));
    const res = listFolder(null, { home, registered: [{ id: 'repo', path: path.join(home, 'repo') }] });
    if (!res.ok) throw new Error('expected a listing');
    const byName = Object.fromEntries(res.entries.map((e) => [e.name, e]));
    expect(byName.repo).toMatchObject({ isRepoRoot: true, registeredId: 'repo' });
    expect(byName.plain).toMatchObject({ isRepoRoot: false, gitRoot: null, registeredId: null });
  });

  it('resolves a folder inside a repo to the repo root', () => {
    git(path.join(home, 'repo'));
    mkdirSync(path.join(home, 'repo', 'packages', 'x'), { recursive: true });
    const res = listFolder(path.join(home, 'repo', 'packages', 'x'), { home });
    if (!res.ok) throw new Error('expected a listing');
    expect(res.current).toMatchObject({ root: path.join(home, 'repo'), id: 'repo', problem: null });
    expect(res.crumbs.map((c) => c.name)).toEqual(['~', 'repo', 'packages', 'x']);
  });

  it('refuses a non-git folder, a registered repo and a taken id', () => {
    mkdirSync(path.join(home, 'plain'));
    git(path.join(home, 'one', 'app'));
    git(path.join(home, 'two', 'app'));
    const registered = [{ id: 'app', path: path.join(home, 'one', 'app') }];
    expect(
      listFolder(path.join(home, 'plain'), { home, registered }).ok &&
        (listFolder(path.join(home, 'plain'), { home, registered }) as { current: object }).current
    ).toMatchObject({
      problem: 'not-git',
    });
    const same = listFolder(path.join(home, 'one', 'app'), { home, registered });
    expect(same.ok && same.current).toMatchObject({ problem: 'registered', otherId: 'app' });
    const taken = listFolder(path.join(home, 'two', 'app'), { home, registered });
    expect(taken.ok && taken.current).toMatchObject({ problem: 'id-taken', id: 'app', otherId: 'app' });
  });

  it('rejects a folder name that cannot be a workspace id', () => {
    git(path.join(home, 'my repo'));
    const res = listFolder(path.join(home, 'my repo'), { home });
    expect(res.ok && res.current.problem).toBe('bad-id');
  });

  it('rejects paths outside home, including via .. and a pasted path', () => {
    for (const bad of [outside, path.join(home, '..'), path.join(home, '..', 'outside', 'secret'), '/']) {
      const res = listFolder(bad, { home });
      expect(res).toMatchObject({ ok: false, code: 'outside-home' });
    }
  });

  it('rejects a symlink that leads out of home, and drops it from listings', () => {
    symlinkSync(path.join(outside, 'secret'), path.join(home, 'escape'));
    mkdirSync(path.join(home, 'real'));
    symlinkSync(path.join(home, 'real'), path.join(home, 'link'));
    expect(listFolder(path.join(home, 'escape'), { home })).toMatchObject({ ok: false, code: 'outside-home' });
    const res = listFolder(null, { home });
    expect(res.ok && res.entries.map((e) => e.name)).toEqual(['link', 'real']);
    // A link inside home resolves to its target.
    expect(res.ok && res.entries.find((e) => e.name === 'link')?.path).toBe(path.join(home, 'real'));
  });

  it('reports invalid, missing and file paths', () => {
    writeFileSync(path.join(home, 'f.txt'), 'x');
    expect(listFolder('relative/dir', { home })).toMatchObject({ ok: false, code: 'invalid' });
    expect(listFolder('a\0b', { home })).toMatchObject({ ok: false, code: 'invalid' });
    expect(listFolder(path.join(home, 'nope'), { home })).toMatchObject({ ok: false, code: 'not-found' });
    expect(listFolder(path.join(home, 'f.txt'), { home })).toMatchObject({ ok: false, code: 'not-dir' });
  });

  it('treats ~ as the home folder', () => {
    mkdirSync(path.join(home, 'sub'));
    expect(resolveInHome('~', home)).toEqual({ ok: true, path: home });
    expect(resolveInHome('~/sub', home)).toEqual({ ok: true, path: path.join(home, 'sub') });
  });

  it('never makes the home folder itself a repository', () => {
    git(home);
    mkdirSync(path.join(home, 'plain'));
    const res = listFolder(path.join(home, 'plain'), { home });
    expect(res.ok && res.current.problem).toBe('not-git');
  });
});
