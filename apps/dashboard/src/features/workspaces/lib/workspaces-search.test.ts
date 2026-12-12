import { describe, expect, it } from 'vitest';
import { REPO_TABS } from '../components/repo-tabs';
import { repoSearchSchema } from './workspaces-search';

describe('workspace page search', () => {
  it('accepts every tab of the page and nothing else', () => {
    for (const tab of REPO_TABS) expect(repoSearchSchema.parse({ tab: tab.id })).toEqual({ tab: tab.id });
    expect(repoSearchSchema.parse({ tab: 'runs' })).toEqual({});
  });
});
