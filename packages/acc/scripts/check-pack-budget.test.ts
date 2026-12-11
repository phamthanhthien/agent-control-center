import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The budget rules are plain ESM JavaScript shared with the check-pack script.
import { findBudgetProblems, pickBaseline } from './check-pack-budget.mjs';

const budget = JSON.parse(readFileSync(new URL('./pack-budget.json', import.meta.url), 'utf8')) as Record<
  string,
  { packedBytes: number; unpackedBytes: number }
> & { tolerancePercent: number };
const small = { files: ['dist/bin.js'], size: 0, unpackedSize: 0 };
const withDashboard = ['dist/bin.js', 'dashboard/apps/web/server.js'];

describe('check-pack budget', () => {
  it('picks the baseline by whether the dashboard is packed', () => {
    expect(pickBaseline(['dist/bin.js'], budget)).toBe(budget.withoutDashboard);
    expect(pickBaseline(withDashboard, budget)).toBe(budget.withDashboard);
  });

  it('accepts the recorded baseline itself', () => {
    const { packedBytes, unpackedBytes } = budget.withDashboard;
    expect(findBudgetProblems({ files: withDashboard, size: packedBytes, unpackedSize: unpackedBytes }, budget)).toEqual([]);
    const bare = budget.withoutDashboard;
    expect(findBudgetProblems({ ...small, size: bare.packedBytes, unpackedSize: bare.unpackedBytes }, budget)).toEqual([]);
  });

  it('accepts growth up to the tolerance and rejects more', () => {
    const base = budget.withoutDashboard;
    const limit = (value: number): number => Math.floor(value * (1 + budget.tolerancePercent / 100));
    expect(findBudgetProblems({ ...small, size: limit(base.packedBytes), unpackedSize: limit(base.unpackedBytes) }, budget)).toEqual([]);
    const over = findBudgetProblems({ ...small, size: limit(base.packedBytes) + 1, unpackedSize: limit(base.unpackedBytes) + 1 }, budget);
    expect(over).toHaveLength(2);
    expect(over[0]).toContain('packed size');
    expect(over[1]).toContain('unpacked size');
  });
});
