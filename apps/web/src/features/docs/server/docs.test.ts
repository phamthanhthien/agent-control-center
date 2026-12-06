import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readDocPages } from '@/features/docs/server/docs';
import { docsNav } from '@/features/docs/server/nav';

const dirs: string[] = [];
function fixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-docs-'));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, 'en'));
  const page = (title: string, order: number) => `---\ntitle: ${title}\norder: ${order}\nsummary: s\n---\n\n# ${title}\n\n## Một\n\ntext\n`;
  fs.writeFileSync(path.join(dir, 'index.md'), page('Tổng quan', 1));
  fs.writeFileSync(path.join(dir, 'a.md'), page('Trang A', 2));
  fs.writeFileSync(path.join(dir, 'b.md'), page('Trang B', 3));
  fs.writeFileSync(path.join(dir, 'en', 'index.md'), page('Overview', 1));
  fs.writeFileSync(path.join(dir, 'en', 'a.md'), page('Page A', 2));
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('readDocPages by language', () => {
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
