'use server';

import { assertLocalRequest } from '@/lib/server/local';
import { readRepoDetails, type RepoDetails } from './repos';

/** The state of one registered repository, for the new-session form. Null for an unknown id or when the request is not local. */
export async function loadRepoDetails(workspaceId: string): Promise<RepoDetails | null> {
  try {
    await assertLocalRequest();
    if (typeof workspaceId !== 'string' || workspaceId.length === 0 || workspaceId.length > 120) return null;
    return await readRepoDetails(workspaceId);
  } catch {
    return null;
  }
}
