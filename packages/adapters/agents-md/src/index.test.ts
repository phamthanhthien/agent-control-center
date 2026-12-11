import { describe, expect, it } from 'vitest';
import { mergeAccRegion } from './index.js';

describe('mergeAccRegion', () => {
  it('appends a block, then replaces it in place', () => {
    const first = mergeAccRegion('# Mine\n\n\n', 'one');
    expect(first).toBe('# Mine\n\n<!-- acc:begin -->\none\n<!-- acc:end -->\n');
    expect(mergeAccRegion(`${first}tail\n`, 'two')).toBe('# Mine\n\n<!-- acc:begin -->\ntwo\n<!-- acc:end -->\ntail\n');
  });

  it('is linear on long blanks and many unclosed begin markers', () => {
    const started = performance.now();
    mergeAccRegion(`${' '.repeat(200_000)}x`, 'one');
    mergeAccRegion('<!-- acc:begin -->'.repeat(50_000), 'one');
    expect(performance.now() - started).toBeLessThan(500);
  });
});
