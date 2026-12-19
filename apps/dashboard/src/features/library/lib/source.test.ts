import { describe, expect, it } from 'vitest';
import { homeIdOf, homeIdsIn, inSource, sourceOf, SOURCE_ALL, SOURCE_REGISTRY } from './source';

describe('library item sources', () => {
  it('names the home of a home: source path and nothing else', () => {
    expect(homeIdOf('home:acme-web/registry/rules/x.md')).toBe('acme-web');
    expect(homeIdOf('registry/rules/x.md')).toBeNull();
    expect(homeIdOf('home:acme')).toBeNull();
    expect(homeIdOf('')).toBeNull();
  });

  it('files every other path under the registry', () => {
    expect(sourceOf('home:acme/registry/skills/s/SKILL.md')).toBe('home:acme');
    expect(sourceOf('registry/rules/x.md')).toBe(SOURCE_REGISTRY);
    expect(sourceOf('../library/rules/x.md')).toBe(SOURCE_REGISTRY);
    expect(sourceOf('')).toBe(SOURCE_REGISTRY);
  });

  it('lists each home once, sorted, and none when no item comes from a home', () => {
    expect(homeIdsIn(['home:b/x.md', 'registry/y.md', 'home:a/z.md', 'home:b/w.md'])).toEqual(['a', 'b']);
    expect(homeIdsIn(['registry/y.md'])).toEqual([]);
    expect(homeIdsIn([])).toEqual([]);
  });

  it('filters by all, registry or one home', () => {
    const home = 'home:acme/registry/rules/x.md';
    const own = 'registry/rules/y.md';
    expect(inSource(home, SOURCE_ALL)).toBe(true);
    expect(inSource(own, SOURCE_ALL)).toBe(true);
    expect(inSource(home, SOURCE_REGISTRY)).toBe(false);
    expect(inSource(own, SOURCE_REGISTRY)).toBe(true);
    expect(inSource(home, 'home:acme')).toBe(true);
    expect(inSource(home, 'home:other')).toBe(false);
    expect(inSource(own, 'home:acme')).toBe(false);
  });
});
