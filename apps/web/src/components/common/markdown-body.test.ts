import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarkdownBody } from './markdown-body';

const html = (text: string, streaming = false) => renderToStaticMarkup(createElement(MarkdownBody, { text, streaming }));

describe('MarkdownBody', () => {
  it('renders a GFM table as a table, not as pipe text', () => {
    const out = html('| name | size |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n');
    expect(out).toContain('<table');
    expect(out).toContain('<th');
    expect(out).not.toContain('| a | 1 |');
  });

  it('renders lists, task lists, headings and inline code', () => {
    const out = html('# Title\n\n- one\n- [x] done\n- [ ] todo\n\nuse `pnpm test`\n');
    expect(out).toContain('<h1');
    expect(out).toContain('<li');
    expect(out).toContain('type="checkbox"');
    expect(out).toContain('pnpm test');
  });

  it('keeps an open code fence in one block while the reply streams', () => {
    const out = html('Run this:\n\n```ts\nconst a = 1;\nconst b = ', true);
    expect(out).toContain('const a = 1;');
    expect(out).not.toContain('```');
    // The unfinished fence is one code block, so the layout does not jump between chunks.
    expect(out.match(/data-streamdown="code-block"/g)?.length ?? 0).toBe(1);
  });

  it('does not break on a half-written table', () => {
    const out = html('| a | b |\n| --- | --- |\n| 1 |', true);
    expect(out).not.toContain('undefined');
    expect(out).toContain('1');
  });

  it('never renders a javascript: link as a link', () => {
    const out = html('[click](javascript:alert(1)) and [ok](https://example.com) and <a href="javascript:alert(2)">raw</a>');
    expect(out).not.toMatch(/href="javascript:/i);
    expect(out).toMatch(/href="https:\/\/example\.com\/?"/);
  });

  it('opens links in a new tab without an opener', () => {
    const out = html('[ok](https://example.com)');
    expect(out).toContain('target="_blank"');
    expect(out).toMatch(/rel="[^"]*noopener[^"]*noreferrer[^"]*"/);
  });

  it('keeps mailto links and drops data: and file: links', () => {
    const out = html('[m](mailto:a@b.co) [d](data:text/html,x) [f](file:///etc/passwd)');
    expect(out).toContain('href="mailto:a@b.co"');
    expect(out).not.toMatch(/href="(data|file):/i);
  });

  it('shows raw HTML as text instead of markup', () => {
    const out = html('<script>alert(1)</script><img src=x onerror=alert(1)><b>bold</b>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<b>');
    expect(out).toContain('&lt;script&gt;');
  });

  it('does not load remote images', () => {
    expect(html('![x](https://evil.example/p.png)')).not.toContain('<img');
  });
});
