import { z } from 'zod';
import { SORTS, STATUS_FILTERS } from './workspaces-state';

/** The text filters accept both: the router parses `?q=123` as a number. */
const text = (max: number) => z.union([z.string(), z.number()]).transform(String).pipe(z.string().max(max)).optional().catch(undefined);

/** The Workspaces URL: `?tab=drift&q=&status=&adapter=&sort=`. A bad value falls back to its default. */
export const workspacesSearchSchema = z.object({
  tab: z.enum(['repos', 'drift']).optional().catch(undefined),
  q: text(200),
  status: z.enum(STATUS_FILTERS).optional().catch(undefined),
  adapter: text(50),
  sort: z.enum(SORTS).optional().catch(undefined),
});

export type WorkspacesSearch = z.output<typeof workspacesSearchSchema>;

export const REPO_TABS = ['runs', 'drift', 'budget', 'speckit'] as const;
export type RepoTab = (typeof REPO_TABS)[number];

/** The workspace page URL: `?tab=`. */
export const repoSearchSchema = z.object({ tab: z.enum(REPO_TABS).optional().catch(undefined) });
export type RepoSearch = z.output<typeof repoSearchSchema>;

/** The URL after one filter change; an empty value or the default is left out. */
export function withFilter(search: WorkspacesSearch, key: 'q' | 'status' | 'adapter' | 'sort', value: string): WorkspacesSearch {
  const next: Record<string, unknown> = { ...search };
  if (value === '' || (key === 'status' && value === 'all') || (key === 'sort' && value === 'drift') || (key === 'adapter' && value === 'all'))
    delete next[key];
  else next[key] = value;
  return workspacesSearchSchema.parse(next);
}
