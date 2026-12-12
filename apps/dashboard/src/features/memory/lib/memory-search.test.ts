import { describe, expect, it } from 'vitest';
import { activeMemoryFilters, memorySearchSchema, toMemoryQuery, withMemoryFilter, withMemoryPage, withMemoryTab } from './memory-search';

describe('memory search params', () => {
  it('falls back to the default for a bad value', () => {
    expect(memorySearchSchema.parse({ tab: 'graph', type: 'nope', page: 0, pinned: 2 })).toEqual({});
  });

  it('keeps text filters as text even when the router parsed a number', () => {
    expect(memorySearchSchema.parse({ q: 404, repo: 'a' })).toEqual({ q: '404', repo: 'a' });
  });

  it('builds the server query from the values that are set', () => {
    expect(toMemoryQuery({ tab: 'review', repo: 'a', pinned: 1, page: 2 })).toEqual({ tab: 'review', repo: 'a', pinned: '1', page: '2' });
    expect(toMemoryQuery({})).toEqual({});
  });

  it('goes back to page 1 when a filter changes, and removes an emptied filter', () => {
    expect(withMemoryFilter({ page: 3, repo: 'a' }, 'type', 'fix')).toEqual({ repo: 'a', type: 'fix' });
    expect(withMemoryFilter({ repo: 'a', type: 'fix' }, 'type', '')).toEqual({ repo: 'a' });
    expect(withMemoryFilter({}, 'pinned', 1)).toEqual({ pinned: 1 });
  });

  it('leaves the tab out for the default one and resets the page', () => {
    expect(withMemoryTab({ page: 2, repo: 'a' }, 'archive')).toEqual({ repo: 'a', tab: 'archive' });
    expect(withMemoryTab({ tab: 'archive' }, 'all')).toEqual({});
  });

  it('leaves page 1 out', () => {
    expect(withMemoryPage({ repo: 'a' }, 1)).toEqual({ repo: 'a' });
    expect(withMemoryPage({ repo: 'a' }, 3)).toEqual({ repo: 'a', page: 3 });
  });

  it('counts filters, not the tab or the page', () => {
    expect(activeMemoryFilters({ tab: 'review', page: 2 })).toBe(0);
    expect(activeMemoryFilters({ repo: 'a', q: 'x' })).toBe(2);
  });
});
