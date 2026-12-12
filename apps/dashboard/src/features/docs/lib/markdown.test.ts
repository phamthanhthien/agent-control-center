import { describe, expect, it } from 'vitest';
import { inlineText, parseDoc, parseInline, resolveDocHref, slugify, splitFrontMatter } from './markdown';

describe('docs markdown', () => {
  it('reads front matter', () => {
    const { meta, body } = splitFrontMatter('---\ntitle: Memory\norder: 7\nsummary: One line.\n---\n\n# Memory\n');
    expect(meta).toEqual({ title: 'Memory', order: 7, summary: 'One line.' });
    expect(body.trim()).toBe('# Memory');
  });

  it('makes ascii anchors from Vietnamese headings and keeps repeated ones unique', () => {
    expect(slugify('Phiên làm việc & Đồng bộ')).toBe('phien-lam-viec-dong-bo');
    const doc = parseDoc('## `acc sync`\n\n## `acc sync`\n');
    expect(doc.headings.map((h) => h.id)).toEqual(['acc-sync', 'acc-sync-2']);
  });

  it('parses inline marks and nests them', () => {
    const nodes = parseInline('Run `acc sync` for **the [repo](/workspaces)** and *more*');
    expect(nodes.map((n) => n.k)).toEqual(['text', 'code', 'text', 'strong', 'text', 'em']);
    expect(inlineText(nodes)).toBe('Run acc sync for the repo and more');
  });

  it('parses lists, nested lists and code fences', () => {
    const doc = parseDoc('- one\n  - nested\n- two\n\n```sh\nacc doctor\n\nacc lint\n```\n');
    const [list, code] = doc.blocks;
    expect(list?.t).toBe('list');
    if (list?.t === 'list') {
      expect(list.items).toHaveLength(2);
      expect(list.items[0]?.children[0]?.t).toBe('list');
    }
    expect(code).toEqual({ t: 'code', lang: 'sh', text: 'acc doctor\n\nacc lint' });
  });

  it('parses tables and does not split on pipes inside code or escaped pipes', () => {
    const doc = parseDoc('| Lệnh | Mô tả |\n| --- | --- |\n| `acc rule on\\|off` | bật hoặc tắt |\n| `a|b` | x |\n');
    const table = doc.blocks[0];
    expect(table?.t).toBe('table');
    if (table?.t === 'table') {
      expect(table.rows).toHaveLength(2);
      expect(inlineText(table.rows[0]?.[0] ?? [])).toBe('acc rule on|off');
      expect(table.rows[1]).toHaveLength(2);
    }
  });

  it('resolves links between docs, app routes and external urls', () => {
    expect(resolveDocHref('./memory.md#types')).toEqual({ href: '/docs/memory#types', external: false });
    expect(resolveDocHref('/sessions')).toEqual({ href: '/sessions', external: false });
    expect(resolveDocHref('https://kiro.dev')).toEqual({ href: 'https://kiro.dev', external: true });
  });

  it('never emits html: markup in text stays text', () => {
    const doc = parseDoc('<script>alert(1)</script> and `<b>`');
    expect(doc.blocks[0]).toMatchObject({ t: 'p' });
    expect(JSON.stringify(doc.blocks)).toContain('<script>');
  });
});
