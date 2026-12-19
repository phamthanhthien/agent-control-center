import type { MessageKey } from '@/configs/i18n';

/** Words for how a workspace matched its manifest (`matched_by` of `workspace_homes`), shared by Settings > Homes and the workspace page. */
const MATCHED_BY = new Map<string, MessageKey>([
  ['remote', 'v.hm_by_remote'],
  ['folder', 'v.hm_by_folder'],
  ['manual', 'v.hm_by_manual'],
]);

/** The message key for a way of matching, or null for a value this version does not know (the caller shows it as it is). */
export function matchedByLabel(matchedBy: string): MessageKey | null {
  return MATCHED_BY.get(matchedBy) ?? null;
}
