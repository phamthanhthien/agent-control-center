import { z } from 'zod';

/** The workspace page URL: `?tab=` (the tabs of apps/web, `rules` when it is left out or unknown). */
export const repoSearchSchema = z.object({
  tab: z.enum(['rules', 'tools', 'drift', 'sessions', 'memory', 'budget', 'speckit']).optional().catch(undefined),
});

export type RepoSearch = z.output<typeof repoSearchSchema>;
