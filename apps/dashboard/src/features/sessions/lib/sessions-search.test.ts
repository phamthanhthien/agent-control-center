import { describe, expect, it } from 'vitest';
import { sessionsSearchSchema, toSessionsQuery, withFilter, withPage } from './sessions-search';

describe('sessions search params', () => {
  it('keeps valid values and drops bad ones instead of failing', () => {
    expect(sessionsSearchSchema.parse({ page: 2, range: 7, repo: 'acc', status: 'running', norules: 1 })).toEqual({
      page: 2,
      range: 7,
      repo: 'acc',
      status: 'running',
      norules: 1,
    });
    expect(sessionsSearchSchema.parse({ page: -1, range: 5, status: 'nope', locked: 'yes' })).toEqual({});
  });

  it('keeps a numeric-looking repo name as text', () => {
    expect(sessionsSearchSchema.parse({ repo: 123 })).toEqual({ repo: '123' });
  });

  it('builds the API query from the set values only', () => {
    expect(toSessionsQuery({ page: 3, range: 0, repo: 'acc', norules: 1 })).toEqual({ page: '3', range: '0', repo: 'acc', norules: '1' });
    expect(toSessionsQuery({})).toEqual({});
  });

  it('resets the page on a new filter and leaves the default range out', () => {
    expect(withFilter({ page: 4, repo: 'a' }, 'tool', 'kiro')).toEqual({ repo: 'a', tool: 'kiro' });
    expect(withFilter({ range: 7 }, 'range', '30')).toEqual({});
    expect(withFilter({ range: 7 }, 'range', '0')).toEqual({ range: 0 });
    expect(withFilter({ locked: 1 }, 'locked', null)).toEqual({});
  });

  it('leaves page 1 out of the URL', () => {
    expect(withPage({ page: 3, repo: 'a' }, 1)).toEqual({ repo: 'a' });
    expect(withPage({}, 2)).toEqual({ page: 2 });
  });
});
