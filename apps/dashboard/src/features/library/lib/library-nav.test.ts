import { describe, expect, it } from 'vitest';
import { LIBRARY_NAV, libraryIdOf } from './library-nav';

describe('library nav', () => {
  it('finds the section of a path', () => {
    expect(libraryIdOf('/library/rules/security')).toBe('rules');
    expect(libraryIdOf('/library')).toBe('rules');
    expect(libraryIdOf('/library/speckit/preset')).toBe('speckit');
    expect(libraryIdOf('/memory')).toBe('');
  });

  it('has one entry per section, each with a path under /library', () => {
    expect(new Set(LIBRARY_NAV.map((item) => item.id)).size).toBe(LIBRARY_NAV.length);
    for (const item of LIBRARY_NAV) expect(item.href.startsWith('/library/')).toBe(true);
  });
});
