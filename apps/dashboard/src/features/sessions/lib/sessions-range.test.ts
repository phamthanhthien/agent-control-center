import { describe, expect, it } from 'vitest';
import { inRange, isToday } from './sessions-range';

describe('session day range', () => {
  it('keeps a running chat from an earlier day in Today and in every range', () => {
    const row = { d: 0, status: 'running' };
    expect(isToday(row)).toBe(true);
    expect(inRange(row, 0)).toBe(true);
  });

  it('keeps live sessions even when their last activity is older than the range', () => {
    expect(inRange({ d: 40, status: 'idle' }, 7)).toBe(true);
    expect(isToday({ d: 40, status: 'running' })).toBe(true);
  });

  it('filters finished sessions by the day of the last activity', () => {
    expect(inRange({ d: 3, status: 'ended' }, 0)).toBe(false);
    expect(inRange({ d: 3, status: 'ended' }, 7)).toBe(true);
    expect(isToday({ d: 1, status: 'error' })).toBe(false);
    expect(isToday({ d: 0, status: 'ended' })).toBe(true);
  });
});
