import { describe, expect, it } from 'vitest';
import { formatCost, formatTokens, isDay, resolveUsageRange, usageRangeSearch } from './usage-range';

const NOW = new Date(2026, 4, 20, 12, 0, 0);

describe('resolveUsageRange', () => {
  it('defaults to the last 30 days, both ends inclusive', () => {
    expect(resolveUsageRange({}, NOW)).toEqual({ preset: '30', from: '2026-04-21', to: '2026-05-20' });
  });

  it('reads the presets', () => {
    expect(resolveUsageRange({ range: 'today' }, NOW)).toEqual({ preset: 'today', from: '2026-05-20', to: '2026-05-20' });
    expect(resolveUsageRange({ range: '7' }, NOW).from).toBe('2026-05-14');
    expect(resolveUsageRange({ range: '90' }, NOW).from).toBe('2026-02-20');
  });

  it('falls back to the default for an unknown preset', () => {
    expect(resolveUsageRange({ range: 'forever' }, NOW).preset).toBe('30');
  });

  it('keeps a custom range, swaps reversed ends and stops at today', () => {
    expect(resolveUsageRange({ from: '2026-05-01', to: '2026-05-10' }, NOW)).toEqual({ preset: 'custom', from: '2026-05-01', to: '2026-05-10' });
    expect(resolveUsageRange({ from: '2026-05-10', to: '2026-05-01' }, NOW)).toMatchObject({ from: '2026-05-01', to: '2026-05-10' });
    expect(resolveUsageRange({ from: '2026-05-10', to: '2027-01-01' }, NOW)).toMatchObject({ to: '2026-05-20' });
    expect(resolveUsageRange({ from: '2030-01-01', to: '2030-02-01' }, NOW)).toMatchObject({ from: '2026-05-20', to: '2026-05-20' });
  });

  it('caps a custom range at 366 days', () => {
    const range = resolveUsageRange({ from: '2020-01-01', to: '2026-05-20' }, NOW);
    expect(range.to).toBe('2026-05-20');
    expect(range.from).toBe('2025-05-20');
  });

  it('ignores a bad day', () => {
    expect(resolveUsageRange({ from: '2026-02-31', to: '2026-03-01' }, NOW).preset).toBe('30');
    expect(isDay('2026-13-01')).toBe(false);
    expect(isDay('2026-05-20')).toBe(true);
  });
});

describe('usageRangeSearch', () => {
  it('leaves out the default and round-trips the rest', () => {
    expect(usageRangeSearch(resolveUsageRange({}, NOW))).toEqual({});
    expect(usageRangeSearch(resolveUsageRange({ range: '7' }, NOW))).toEqual({ range: '7' });
    expect(usageRangeSearch(resolveUsageRange({ from: '2026-05-01', to: '2026-05-10' }, NOW))).toEqual({ from: '2026-05-01', to: '2026-05-10' });
  });
});

describe('formatters', () => {
  it('formats tokens and keeps "not reported" null', () => {
    expect(formatTokens(null)).toBeNull();
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(999)).toBe('999');
    expect(formatTokens(1234)).toBe('1.2K');
    expect(formatTokens(25_000)).toBe('25K');
    expect(formatTokens(2_500_000)).toBe('2.5M');
  });

  it('formats cost per currency', () => {
    expect(formatCost([{ amount: 1.256, currency: 'USD' }])).toBe('1.26 USD');
    expect(
      formatCost([
        { amount: 0.0123, currency: 'USD' },
        { amount: 4, currency: 'EUR' },
      ])
    ).toBe('0.0123 USD + 4.00 EUR');
  });
});
