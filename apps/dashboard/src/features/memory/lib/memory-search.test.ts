import { describe, expect, it } from 'vitest';
import { memorySearchSchema, toMemoryQuery } from './memory-search';

describe('memory search params', () => {
  it('falls back to the default for a bad value', () => {
    expect(memorySearchSchema.parse({ tab: 'nope', type: 'nope', page: 0, pinned: 2 })).toEqual({});
  });

  it('keeps the graph tab and the review tag', () => {
    expect(memorySearchSchema.parse({ tab: 'graph', rtag: 'keep' })).toEqual({ tab: 'graph', rtag: 'keep' });
  });

  it('keeps text filters as text even when the router parsed a number', () => {
    expect(memorySearchSchema.parse({ q: 404, repo: 'a' })).toEqual({ q: '404', repo: 'a' });
  });

  it('builds the server query from the values that are set', () => {
    expect(toMemoryQuery({ tab: 'review', repo: 'a', pinned: 1, page: 2 })).toEqual({ tab: 'review', repo: 'a', pinned: '1', page: '2' });
    expect(toMemoryQuery({})).toEqual({});
  });
});
