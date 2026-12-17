import { queryOptions, useQuery } from '@tanstack/react-query';
import type { ProjectOnlyView } from '@/features/workspaces/lib/actions';
import { getProjectOnlyView } from '@/services/api/writes';
import { workspacesKeys } from './query-keys';

export const projectOnlyQueryOptions = (id: string) =>
  queryOptions({
    queryKey: workspacesKeys.projectOnly(id),
    queryFn: () => getProjectOnlyView<ProjectOnlyView>(id),
    // The page falls back to the plain mode with an empty picker when the server cannot answer.
    meta: { ignoreError: true },
  });

/** The project-only mode of a workspace and the global items its picker lists. */
export function useProjectOnlyQuery(id: string) {
  return useQuery(projectOnlyQueryOptions(id));
}
