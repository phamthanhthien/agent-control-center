import { queryOptions, useQuery } from '@tanstack/react-query';
import { getAudit, getCorrections } from '@/services/api/library';
import { libraryKeys } from './query-keys';

/** The findings the last audit of a workspace stored (
ull: the global audit), for all rules or one. Reading runs nothing. */
export const auditQueryOptions = (workspace: string | null, rule?: string) =>
  queryOptions({
    queryKey: libraryKeys.audit(workspace, rule),
    queryFn: ({ signal }) => getAudit(workspace, rule, signal),
    meta: { ignoreError: true },
  });

export function useAuditQuery(workspace: string | null, rule?: string) {
  return useQuery(auditQueryOptions(workspace, rule));
}

/** Corrections of a workspace and rule, newest first. */
export function useCorrectionsQuery(workspace: string | null, rule?: string) {
  return useQuery({
    queryKey: libraryKeys.corrections(workspace, rule),
    queryFn: ({ signal }) => getCorrections(workspace, rule, signal),
    meta: { ignoreError: true },
  });
}
