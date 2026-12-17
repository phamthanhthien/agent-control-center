import { describe, expect, it } from 'vitest';
// The sort keys of the URL schema, which mirror @acc/db SESSION_SORT_KEYS (the server's).
import { SESSION_SORT_KEYS } from '../features/sessions/lib/sessions-search';
import {
  SESSIONS_PAGE_SIZE,
  SESSIONS_PAGE_SIZES,
  SESSIONS_SORT_KEYS,
  compactTokens,
  fullDuration,
  sessionsPageSize,
  sessionsSort,
  sortOf,
  sortingOf,
} from './sessions-list';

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

describe('sessionsSort', () => {
  it('offers the same columns the database can order by', () => {
    expect([...SESSIONS_SORT_KEYS]).toEqual([...SESSION_SORT_KEYS]);
  });

  it('reads ?sort= and ?dir=, descending by default', () => {
    expect(sessionsSort('tokens', undefined)).toEqual({ key: 'tokens', desc: true });
    expect(sessionsSort('duration', 'asc')).toEqual({ key: 'duration', desc: false });
    expect(sessionsSort('started', 'desc')).toEqual({ key: 'started', desc: true });
    expect(sessionsSort('turns', 'sideways')).toEqual({ key: 'turns', desc: true });
  });

  it('ignores a missing or unknown column', () => {
    expect(sessionsSort(undefined, 'asc')).toBeNull();
    expect(sessionsSort('', undefined)).toBeNull();
    expect(sessionsSort('repo', 'asc')).toBeNull();
    expect(sessionsSort('status; DROP TABLE x', undefined)).toBeNull();
  });

  it('round-trips through the table sorting state', () => {
    expect(sortingOf(null)).toEqual([]);
    expect(sortingOf({ key: 'calls', desc: false })).toEqual([{ id: 'calls', desc: false }]);
    expect(sortOf([{ id: 'files', desc: true }])).toEqual({ key: 'files', desc: true });
    expect(sortOf([])).toBeNull();
    expect(sortOf([{ id: 'mode', desc: true }])).toBeNull();
  });
});

describe('fullDuration', () => {
  it('shows seconds, minutes and hours in full', () => {
    expect(fullDuration(0)).toBe('0s');
    expect(fullDuration(45_000)).toBe('45s');
    expect(fullDuration(14 * 60_000 + 32_000)).toBe('14m 32s');
    expect(fullDuration(2 * 3_600_000 + 4 * 60_000 + 12_000)).toBe('2h 04m 12s');
  });

  it('treats bad input as zero', () => {
    expect(fullDuration(-5)).toBe('0s');
    expect(fullDuration(Number.NaN)).toBe('0s');
  });
});
