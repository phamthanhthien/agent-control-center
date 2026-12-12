import { describe, expect, it } from 'vitest';
import { toSearchDocs } from './search-docs';

describe('toSearchDocs', () => {
  it('keeps the registry and workspace entries and splits meta into tags', () => {
    const docs = toSearchDocs([
      { group: 'k_page', icon: 'home', label: 'nav_overview', href: '/', meta: '' },
      { group: 'k_rule', icon: 'book', label: 'core/x', href: '/library/rules/core%2Fx', meta: 'always · locked' },
      { group: 'k_ws', icon: 'folder', label: 'repo', href: '/workspaces/repo', meta: 'synced' },
    ]);
    expect(docs.map((d) => d.kind)).toEqual(['rule', 'workspace']);
    expect(docs[0]?.tags).toEqual(['always', 'locked']);
    expect(docs[0]?.icon).toBe('book');
  });
});
