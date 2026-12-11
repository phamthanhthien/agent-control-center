import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PathEscapeError, isInside, joinInside, resolveInside } from './safe-path.js';

function sandbox(): { root: string; outside: string } {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-safe-path-')));
  const root = path.join(base, 'root');
  const outside = path.join(base, 'outside');
  mkdirSync(root);
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'secret.txt'), 'x');
  return { root, outside };
}

describe('resolveInside', () => {
  it('accepts the root itself and paths below it, existing or not', () => {
    const { root } = sandbox();
    expect(resolveInside(root, '.')).toBe(root);
    expect(resolveInside(root, 'a/b/c.txt')).toBe(path.join(root, 'a', 'b', 'c.txt'));
    expect(resolveInside(root, path.join(root, 'x'))).toBe(path.join(root, 'x'));
    expect(resolveInside(root, 'a/../b')).toBe(path.join(root, 'b'));
  });

  it('refuses ".." that climbs out, an absolute path elsewhere and a sibling with the same prefix', () => {
    const { root, outside } = sandbox();
    expect(() => resolveInside(root, '../outside/secret.txt')).toThrow(PathEscapeError);
    expect(() => resolveInside(root, 'a/../../outside')).toThrow(PathEscapeError);
    expect(() => resolveInside(root, outside)).toThrow(PathEscapeError);
    expect(() => resolveInside(root, `${root}-sibling/x`)).toThrow(PathEscapeError);
    expect(() => resolveInside(root, 'a\0b')).toThrow(PathEscapeError);
  });

  it('refuses a symbolic link that leads out of the root', () => {
    const { root, outside } = sandbox();
    try {
      symlinkSync(outside, path.join(root, 'link'), 'dir');
    } catch {
      return; // No privilege to make links on this machine.
    }
    expect(() => resolveInside(root, 'link/secret.txt')).toThrow(PathEscapeError);
    expect(() => resolveInside(root, 'link/new-file.txt')).toThrow(PathEscapeError);
    expect(isInside(root, 'link')).toBe(false);
  });

  it('judges only the folder of a link leaf, so a managed link that points out is accepted', () => {
    const { root, outside } = sandbox();
    try {
      symlinkSync(outside, path.join(root, 'managed'), 'dir');
    } catch {
      return;
    }
    expect(isInside(root, 'managed')).toBe(false);
    expect(isInside(root, 'managed', { linkLeaf: true })).toBe(true);
    expect(isInside(root, 'managed/secret.txt', { linkLeaf: true })).toBe(false);
  });

  it('accepts a symbolic link that stays inside the root', () => {
    const { root } = sandbox();
    mkdirSync(path.join(root, 'real'));
    try {
      symlinkSync(path.join(root, 'real'), path.join(root, 'alias'), 'dir');
    } catch {
      return;
    }
    expect(isInside(root, 'alias/file.txt')).toBe(true);
  });
});

describe('Windows-style paths', () => {
  const win = { platform: 'win32' as const };

  it('accepts a path below the root, whatever the case or slash', () => {
    expect(resolveInside('C:\\repo', 'src\\a.ts', win)).toBe('C:\\repo\\src\\a.ts');
    expect(resolveInside('C:\\repo', 'src/a.ts', win)).toBe('C:\\repo\\src\\a.ts');
    expect(isInside('C:\\Repo', 'c:\\repo\\SRC', win)).toBe(true);
  });

  it('refuses another drive, a UNC share, a rooted path and a climb out', () => {
    expect(isInside('C:\\repo', 'D:\\repo\\a', win)).toBe(false);
    expect(isInside('C:\\repo', '\\\\server\\share\\a', win)).toBe(false);
    expect(isInside('C:\\repo', '\\Windows\\system32', win)).toBe(false);
    expect(isInside('C:\\repo', '..\\repo-other\\a', win)).toBe(false);
    expect(isInside('C:\\repo', 'a\\..\\..\\b', win)).toBe(false);
    expect(isInside('C:\\repo', 'C:\\repository\\a', win)).toBe(false);
    expect(isInside('\\\\host\\share\\repo', '\\\\host\\share\\repo\\a', win)).toBe(true);
    expect(isInside('\\\\host\\share\\repo', '\\\\host\\share\\other\\a', win)).toBe(false);
  });
});

describe('joinInside', () => {
  it('joins a repo-relative path written with slashes', () => {
    const { root } = sandbox();
    expect(joinInside(root, '.acc/rules/x.md')).toBe(path.join(root, '.acc', 'rules', 'x.md'));
  });

  it('refuses absolute, drive, UNC and climbing paths on either system', () => {
    const { root } = sandbox();
    for (const bad of ['/etc/passwd', '../x', 'a/../../x', 'C:\\Windows\\x', '\\\\host\\share\\x']) {
      expect(() => joinInside(root, bad)).toThrow(PathEscapeError);
    }
    expect(() => joinInside('C:\\repo', 'C:other', { platform: 'win32' })).toThrow(PathEscapeError);
    expect(() => joinInside('C:\\repo', '..\\x', { platform: 'win32' })).toThrow(PathEscapeError);
    expect(joinInside('C:\\repo', '.acc/rules/x.md', { platform: 'win32' })).toBe('C:\\repo\\.acc\\rules\\x.md');
  });
});
