import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DOC_LANG_DIRS, docsDir, readDocPages } from '@/features/docs/server/docs';
import { docsNav } from '@/features/docs/server/nav';

const dirs: string[] = [];
function fixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-docs-'));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, 'en'));
  fs.mkdirSync(path.join(dir, 'vi'));
  const page = (title: string, order: number) => `---\ntitle: ${title}\norder: ${order}\nsummary: s\n---\n\n# ${title}\n\n## Một\n\ntext\n`;
  fs.writeFileSync(path.join(dir, 'vi', 'index.md'), page('Tổng quan', 1));
  fs.writeFileSync(path.join(dir, 'vi', 'a.md'), page('Trang A', 2));
  fs.writeFileSync(path.join(dir, 'vi', 'b.md'), page('Trang B', 3));
  fs.writeFileSync(path.join(dir, 'en', 'index.md'), page('Overview', 1));
  fs.writeFileSync(path.join(dir, 'en', 'a.md'), page('Page A', 2));
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('readDocPages by language', () => {
  it('maps each language to its own folder', () => {
    expect(DOC_LANG_DIRS).toEqual({ vi: 'vi', en: 'en' });
  });

  it('resolves every language of the repo docs to its own folder', () => {
    const dir = docsDir();
    expect(dir).not.toBeNull();
    const files = (lang: 'vi' | 'en') => fs.readdirSync(path.join(dir!, DOC_LANG_DIRS[lang])).filter((f) => f.endsWith('.md'));
    expect(readDocPages('vi', dir).map((p) => p.locale)).toEqual(Array(files('vi').length).fill('vi'));
    expect(readDocPages('en', dir).map((p) => p.locale)).toEqual(Array(files('vi').length).fill('en'));
  });

  it('ignores markdown files left directly in the docs folder', () => {
    const dir = fixture();
    fs.writeFileSync(path.join(dir, 'stray.md'), '# Stray\n');
    expect(readDocPages('vi', dir).map((p) => p.slug)).toEqual(['index', 'a', 'b']);
  });

  it('returns no pages when the language folder is missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-docs-'));
    dirs.push(dir);
    expect(readDocPages('en', dir)).toEqual([]);
  });

  it('reads the Vietnamese files by default', () => {
    const pages = readDocPages('vi', fixture());
    expect(pages.map((p) => [p.slug, p.locale, p.title])).toEqual([
      ['index', 'vi', 'Tổng quan'],
      ['a', 'vi', 'Trang A'],
      ['b', 'vi', 'Trang B'],
    ]);
  });

  it('reads en/ for English and falls back to Vietnamese for a page with no English file', () => {
    const pages = readDocPages('en', fixture());
    expect(pages.map((p) => [p.slug, p.locale, p.title])).toEqual([
      ['index', 'en', 'Overview'],
      ['a', 'en', 'Page A'],
      ['b', 'vi', 'Trang B'],
    ]);
  });

  it('labels the overview entry in the language of the page', () => {
    const labels = (locale: 'en' | 'vi') => docsNav(readDocPages(locale, fixture())).groups[0]?.items.map((item) => item.label);
    expect(labels('en')).toEqual(['Overview', 'Page A', 'Trang B']);
    expect(labels('vi')).toEqual(['Tổng quan', 'Trang A', 'Trang B']);
  });
});
