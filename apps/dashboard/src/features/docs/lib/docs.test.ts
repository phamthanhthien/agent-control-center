import { describe, expect, it } from 'vitest';
import { buildDocPages, docHits, docsNav } from './docs';

const files = [
  { slug: 'index', locale: 'vi' as const, raw: '---\ntitle: Tổng quan\norder: 1\n---\n# Tổng quan\n' },
  { slug: 'index', locale: 'en' as const, raw: '---\ntitle: Overview\norder: 1\n---\n# Overview\n' },
  { slug: 'sessions', locale: 'vi' as const, raw: '---\ntitle: Phiên\norder: 2\n---\n# Phiên\n## Danh sách\n### Lọc\n## Chưa có\n' },
];

describe('docs pages from the server files', () => {
  it('reads the English file when there is one and falls back to Vietnamese', () => {
    const pages = buildDocPages(files, 'en');
    expect(pages.map((page) => [page.slug, page.locale, page.title])).toEqual([
      ['index', 'en', 'Overview'],
      ['sessions', 'vi', 'Phiên'],
    ]);
    expect(buildDocPages(files, 'vi')[0]?.locale).toBe('vi');
  });

  it('lists headings of level 2 and 3 as search hits and counts features without the closing list', () => {
    const pages = buildDocPages(files, 'vi');
    expect(
      docHits(pages)
        .filter((hit) => hit.slug === 'sessions')
        .map((hit) => hit.heading)
    ).toEqual(['Phiên', 'Danh sách', 'Lọc', 'Chưa có']);
    const nav = docsNav(pages);
    expect(nav.counts).toEqual({ sessions: 1 });
    expect(nav.groups[0]?.items.map((item) => item.href)).toEqual(['/docs', '/docs/sessions']);
  });

  it('is empty without files', () => {
    expect(buildDocPages([], 'en')).toEqual([]);
  });
});
