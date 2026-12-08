import { describe, expect, it } from 'vitest';
import { budgetFor, judge, percentile, shouldRetry } from './bench-verdict.js';

const budget = { overheadP50Ms: 25, overheadP95Ms: 35, absoluteP95Ms: 300 };
/** 100 timings around `base` ms with a small spread. */
const around = (base: number) => Array.from({ length: 100 }, (_, i) => base + (i % 10));

describe('percentile', () => {
  it('takes the nearest rank', () => {
    expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95)).toBe(10);
    expect(percentile([], 0.5)).toBeNaN();
  });
});

describe('judge', () => {
  it('passes a hook that adds a few ms to a quiet machine', () => {
    const v = judge('cursor', around(45), around(35), budget);
    expect(v.ok).toBe(true);
    expect(v.overheadP50).toBeCloseTo(10, 5);
  });

  it('passes the same hook on a machine that is 3x slower, because the baseline slows too', () => {
    const v = judge('cursor', around(45 + 70), around(35 + 70), budget);
    expect(v.ok).toBe(true);
  });

  it('fails a hook that is 40 ms slower than it should be', () => {
    const v = judge('cursor', around(45 + 40), around(35), budget);
    expect(v.ok).toBe(false);
    expect(v.reasons.join(' ')).toContain('overhead p50');
    expect(v.reasons.join(' ')).toContain('overhead p95');
  });

  it('fails on the absolute sanity cap even when the baseline is just as slow', () => {
    const v = judge('hermes', around(400), around(395), budget);
    expect(v.ok).toBe(false);
    expect(v.reasons.join(' ')).toContain('sanity cap');
  });

  it('does not pass on NaN', () => {
    expect(judge('x', [], [], budget).ok).toBe(false);
  });
});

describe('budgetFor and shouldRetry', () => {
  it('gives Windows a wider budget than the others', () => {
    expect(budgetFor('win32').overheadP95Ms).toBeGreaterThan(budgetFor('darwin').overheadP95Ms);
  });

  it('retries once, only after a failure on a busy machine', () => {
    expect(shouldRetry(true, 1.4, false)).toBe(true);
    expect(shouldRetry(true, 0.1, false)).toBe(false);
    expect(shouldRetry(false, 1.4, false)).toBe(false);
    expect(shouldRetry(true, 1.4, true)).toBe(false);
  });
});
