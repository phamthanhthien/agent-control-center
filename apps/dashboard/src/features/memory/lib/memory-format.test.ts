import { describe, expect, it } from 'vitest';
import { memoryStatusKind, memoryTabCount, shortMemoryId, usagePercent } from './memory-format';

const counts = { all: 9, active: 4, pending: 2, archived: 1, superseded: 1, forgotten: 1, review: 3, pairs: 0 };

describe('memory format helpers', () => {
  it('colours a status', () => {
    expect(memoryStatusKind('active')).toBe('synced');
    expect(memoryStatusKind('pending')).toBe('drift');
    expect(memoryStatusKind('forgotten')).toBe('error');
    expect(memoryStatusKind('superseded')).toBe('disabled');
  });

  it('counts what each tab lists', () => {
    expect(memoryTabCount(counts, 'all')).toBe(6);
    expect(memoryTabCount(counts, 'review')).toBe(3);
    expect(memoryTabCount(counts, 'archive')).toBe(3);
    expect(memoryTabCount(counts, 'recalls')).toBeNull();
  });

  it('shortens an id', () => {
    expect(shortMemoryId('0123456789abcdef')).toBe('01234567');
  });

  it('computes the share of a limit', () => {
    expect(usagePercent(5, 20)).toBe(25);
    expect(usagePercent(30, 20)).toBe(100);
    expect(usagePercent(0, 0)).toBe(0);
    expect(usagePercent(1, 0)).toBe(100);
  });
});
