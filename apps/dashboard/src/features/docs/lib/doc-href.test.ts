import { describe, expect, it } from 'vitest';
import { safeDocsHref } from './doc-href';

describe('safeDocsHref', () => {
  it('keeps docs links', () => {
    expect(safeDocsHref('/docs')).toBe('/docs');
    expect(safeDocsHref('/docs/getting-started')).toBe('/docs/getting-started');
    expect(safeDocsHref(`/docs/${encodeURIComponent('a b')}`)).toBe('/docs/a%20b');
  });

  it('falls back to the docs index for anything else', () => {
    for (const bad of ['javascript:alert(1)', '//evil.test/x', 'https://evil.test', '/docs/../x', '/docs/a/b', '/other', '/docs/<x>', '']) {
      expect(safeDocsHref(bad)).toBe('/docs');
    }
  });
});
