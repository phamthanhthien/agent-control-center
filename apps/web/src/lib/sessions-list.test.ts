import { describe, expect, it } from 'vitest';
import { SESSIONS_PAGE_SIZE, SESSIONS_PAGE_SIZES, compactTokens, sessionsPageSize } from './sessions-list';

describe('compactTokens', () => {
  it('keeps small counts as they are', () => {
    expect(compactTokens(0)).toBe('0');
    expect(compactTokens(7)).toBe('7');
    expect(compactTokens(999)).toBe('999');
  });

  it('shows one decimal below 100 of a unit and drops a trailing .0', () => {
    expect(compactTokens(1000)).toBe('1K');
    expect(compactTokens(12_870)).toBe('12.9K');
    expect(compactTokens(98_213)).toBe('98.2K');
    expect(compactTokens(4_388_714)).toBe('4.4M');
    expect(compactTokens(2_000_000)).toBe('2M');
  });

  it('shows whole numbers from 100 of a unit', () => {
    expect(compactTokens(632_410)).toBe('632K');
    expect(compactTokens(150_400_000)).toBe('150M');
  });

  it('moves to the next unit when rounding reaches 1000', () => {
    expect(compactTokens(999_960)).toBe('1M');
    expect(compactTokens(999_600_000)).toBe('1B');
  });

  it('treats bad input as zero', () => {
    expect(compactTokens(-5)).toBe('0');
    expect(compactTokens(Number.NaN)).toBe('0');
  });
});

describe('sessionsPageSize', () => {
  it('defaults to 25 rows', () => {
    expect(SESSIONS_PAGE_SIZE).toBe(25);
    expect(sessionsPageSize(undefined)).toBe(25);
    expect(sessionsPageSize('')).toBe(25);
  });

  it('accepts only the offered sizes', () => {
    expect(SESSIONS_PAGE_SIZES).toEqual([25, 50, 100]);
    expect(sessionsPageSize('50')).toBe(50);
    expect(sessionsPageSize('100')).toBe(100);
    expect(sessionsPageSize('10')).toBe(25);
    expect(sessionsPageSize('1000')).toBe(25);
    expect(sessionsPageSize('abc')).toBe(25);
  });
});
