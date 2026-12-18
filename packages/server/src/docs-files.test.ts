import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findDocsDir, moduleStartDir, readDocFiles } from './docs-files.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repo(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'acc-docs-'));
  dirs.push(dir);
  mkdirSync(path.join(dir, 'docs', 'features', 'vi'), { recursive: true });
  mkdirSync(path.join(dir, 'docs', 'features', 'en'), { recursive: true });
  mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
  writeFileSync(path.join(dir, 'docs', 'features', 'vi', 'index.md'), '# Chao\n');
  writeFileSync(path.join(dir, 'docs', 'features', 'en', 'index.md'), '# Hello\n');
  writeFileSync(path.join(dir, 'docs', 'features', 'vi', 'note.txt'), 'skip');
  return dir;
}

describe('docs files', () => {
  it('finds the docs folder from a nested start and reads both languages', () => {
    const dir = repo();
    const found = findDocsDir([path.join(dir, 'a', 'b')]);
    expect(found).toBe(path.join(dir, 'docs', 'features'));
    expect(readDocFiles(found)).toEqual([
      { slug: 'index', locale: 'vi', raw: '# Chao\n' },
      { slug: 'index', locale: 'en', raw: '# Hello\n' },
    ]);
  });

  it('answers an empty list without a docs folder', () => {
    expect(readDocFiles(null)).toEqual([]);
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-nodocs-'));
    dirs.push(dir);
    expect(readDocFiles(path.join(dir, 'docs', 'features'))).toEqual([]);
  });

  it('finds the copy bundled in an installed package from the bundle folder', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-pkg-'));
    dirs.push(dir);
    const pkg = path.join(dir, 'lib', 'node_modules', '@ptthien', 'acc');
    mkdirSync(path.join(pkg, 'docs', 'features', 'vi'), { recursive: true });
    mkdirSync(path.join(pkg, 'dist'), { recursive: true });
    writeFileSync(path.join(pkg, 'docs', 'features', 'vi', 'index.md'), '# Goi\n');
    expect(findDocsDir([path.join(pkg, 'dist')])).toBe(path.join(pkg, 'docs', 'features'));
    // The packaged registry folder is a start folder too and resolves to the same copy.
    expect(findDocsDir([path.join(pkg, 'pack')])).toBe(path.join(pkg, 'docs', 'features'));
  });

  it('resolves the module folder to the repository docs when run from a clone', () => {
    const found = findDocsDir([moduleStartDir()]);
    expect(found).not.toBeNull();
    expect(readDocFiles(found).length).toBeGreaterThan(0);
  });
});
