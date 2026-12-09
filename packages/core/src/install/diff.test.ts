import { describe, expect, it } from 'vitest';
import { unifiedDiff } from './diff.js';

describe('unifiedDiff', () => {
  it('is empty for equal text', () => {
    expect(unifiedDiff('a\nb', 'a\nb')).toEqual({ text: '', added: 0, removed: 0, truncated: false });
  });

  it('marks added and removed lines with context', () => {
    const result = unifiedDiff('one\ntwo\nthree', 'one\n2\nthree');
    expect(result.text).toBe(' one\n-two\n+2\n three');
    expect([result.added, result.removed]).toEqual([1, 1]);
  });

  it('separates far hunks and cuts long output', () => {
    const before = Array.from({ length: 30 }, (_, index) => `l${index}`).join('\n');
    const after = before.replace('l2', 'X').replace('l25', 'Y');
    expect(unifiedDiff(before, after).text).toContain('@@');
    expect(unifiedDiff('a', Array.from({ length: 50 }, (_, index) => `n${index}`).join('\n'), { maxLines: 10 }).truncated).toBe(true);
  });
});
