import { describe, expect, it } from 'vitest';
import { stripTags } from './tip-text';

describe('stripTags', () => {
  it('removes tags and keeps the text', () => {
    expect(stripTags('Open <b>the</b> <a href="x">page</a>')).toBe('Open the page');
    expect(stripTags('a < b')).toBe('a ');
  });

  it('leaves no tag behind when tags are nested in each other', () => {
    expect(stripTags('<<b>script>alert(1)<</b>/script>')).not.toContain('<');
  });

  it('finishes fast on a long run of openers', () => {
    const started = performance.now();
    stripTags('<'.repeat(200_000));
    stripTags('<a'.repeat(200_000));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
