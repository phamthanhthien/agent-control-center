import { describe, expect, it } from 'vitest';
import { overviewKeys } from '../overview/query-keys';
import { sessionsKeys } from './query-keys';

describe('query keys', () => {
  it('nest under their domain, so one invalidation reaches them all', () => {
    const list = sessionsKeys.list({ repo: 'a' });
    expect(list.slice(0, 2)).toEqual([...sessionsKeys.lists()]);
    expect(list[0]).toBe(sessionsKeys.all[0]);
    expect(sessionsKeys.stamp()[0]).toBe('sessions');
    expect(sessionsKeys.hookHealth()[0]).toBe('sessions');
    expect(overviewKeys.report()[0]).toBe(overviewKeys.all[0]);
  });

  it('differ by the exact query', () => {
    expect(sessionsKeys.list({ repo: 'a' })).not.toEqual(sessionsKeys.list({ repo: 'b' }));
  });
});
