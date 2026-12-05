import { describe, expect, it } from 'vitest';
import { isSubItemActive } from './subnav';
import { LIBRARY_NAV, routeMeta } from './nav';

describe('isSubItemActive', () => {
  it('matches the item and its sub-pages', () => {
    expect(isSubItemActive('rules', 'rules')).toBe(true);
    expect(isSubItemActive('rules/some-rule', 'rules')).toBe(true);
    expect(isSubItemActive('skills', 'rules')).toBe(false);
  });

  it('keeps Preset lit on a spec page', () => {
    expect(isSubItemActive('speckit/specs/demo/001-login', 'speckit/preset')).toBe(true);
    expect(isSubItemActive('speckit/specs/demo/001-login', 'speckit/extensions')).toBe(false);
  });

  it('agrees with the breadcrumb, which also says Preset', () => {
    const meta = routeMeta('/library/speckit/specs/demo/001-login');
    expect(meta.trail.at(-1)?.[0]).toBe('lib_preset');
    const slugs = LIBRARY_NAV.flatMap((g) => g.items).filter((item) => isSubItemActive('speckit/specs/demo/001-login', item.slug));
    expect(slugs.map((item) => item.slug)).toEqual(['speckit/preset']);
  });
});
