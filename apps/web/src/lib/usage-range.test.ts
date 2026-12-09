import { describe, expect, it } from 'vitest';
import { formatTokens, resolveUsageRange, usageRangeQuery } from './usage-range';

// Local noon, so the local calendar day is the same one in any time zone.
const NOW = new Date(2026, 11, 8, 12, 0, 0);

describe('resolveUsageRange', () => {
  it('defaults to the last 30 days ending today', () => {
    expect(resolveUsageRange({}, NOW)).toEqual({ preset: '30', from: '2026-11-09', to: '2026-12-08' });
  });

  it('knows the 7 and 90 day presets and counts today as one of the days', () => {
    expect(resolveUsageRange({ range: '7' }, NOW)).toMatchObject({ preset: '7', from: '2026-12-02', to: '2026-12-08' });
    expect(resolveUsageRange({ range: '90' }, NOW)).toMatchObject({ preset: '90', from: '2026-09-10', to: '2026-12-08' });
    expect(resolveUsageRange({ range: 'today' }, NOW)).toMatchObject({ preset: 'today', from: '2026-12-08', to: '2026-12-08' });
  });

  it('takes a custom range, swaps a reversed one and stops at today', () => {
    expect(resolveUsageRange({ from: '2026-11-01', to: '2026-11-10' }, NOW)).toEqual({ preset: 'custom', from: '2026-11-01', to: '2026-11-10' });
    expect(resolveUsageRange({ from: '2026-11-10', to: '2026-11-01' }, NOW)).toMatchObject({ from: '2026-11-01', to: '2026-11-10' });
    expect(resolveUsageRange({ from: '2026-12-01', to: '2027-02-01' }, NOW)).toMatchObject({ from: '2026-12-01', to: '2026-12-08' });
  });

  it('limits a custom range to a year', () => {
    const range = resolveUsageRange({ from: '2020-01-01', to: '2026-12-08' }, NOW);
    expect(range.to).toBe('2026-12-08');
    expect(range.from).toBe('2025-12-08');
  });

  it('falls back to the default for text that is not a day', () => {
    expect(resolveUsageRange({ from: 'x', to: '2026-12-01' }, NOW)).toMatchObject({ preset: '30', to: '2026-12-08' });
    expect(resolveUsageRange({ from: '2026-02-30', to: '2026-03-01' }, NOW)).toMatchObject({ preset: '30' });
    expect(resolveUsageRange({ range: '5' }, NOW)).toMatchObject({ preset: '30' });
  });
});

describe('usageRangeQuery', () => {
  it('writes the query string of a range, omitting the default', () => {
    expect(usageRangeQuery({ preset: '30', from: 'a', to: 'b' })).toBe('');
    expect(usageRangeQuery({ preset: '7', from: 'a', to: 'b' })).toBe('range=7');
    expect(usageRangeQuery({ preset: 'custom', from: '2026-11-01', to: '2026-11-10' })).toBe('from=2026-11-01&to=2026-11-10');
  });
});

describe('formatTokens', () => {
  it('shortens large numbers and writes null as nothing to show', () => {
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(999)).toBe('999');
    expect(formatTokens(1234)).toBe('1.2K');
    expect(formatTokens(15_400)).toBe('15K');
    expect(formatTokens(2_500_000)).toBe('2.5M');
    expect(formatTokens(null)).toBeNull();
  });
});
