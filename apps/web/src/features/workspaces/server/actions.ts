'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { deleteWorkspace, setDisabled } from '@acc/cli';
import { assertLocalRequest } from '@/lib/server/local';
import { addWorkspace, readAddOptions, readRegistered, type AddOptions, type AddResult } from './add';
import { listFolder, type BrowseResult } from './browse';

const addSchema = z.object({
  path: z.string().min(1).max(4096),
  delivery: z.enum(['local', 'commit']),
  profile: z.string().min(1).max(120).nullable(),
});

/** One level of the folder browser. Names only; limited to the home folder. */
export async function browseFolders(folder: string | null, showHidden: boolean): Promise<BrowseResult> {
  try {
    await assertLocalRequest();
    return listFolder(folder, { showHidden: showHidden === true, registered: readRegistered() });
  } catch (error) {
    return { ok: false, code: 'invalid', message: error instanceof Error ? error.message : 'Could not list the folder' };
  }
}

/** Profiles, default delivery and the adapters the dialog shows. */
export async function loadAddOptions(): Promise<{ ok: true; options: AddOptions } | { ok: false; message: string }> {
  try {
    await assertLocalRequest();
    return { ok: true, options: readAddOptions() };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not read the options' };
  }
}

/** Register the repo and run the same sync as `acc sync <repo>`. */
export async function addWorkspaceAction(input: { path: string; delivery: 'local' | 'commit'; profile: string | null }): Promise<AddResult> {
  try {
    await assertLocalRequest();
    const parsed = addSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: 'invalid-path', message: 'The request is not valid' };
    const result = await addWorkspace(parsed.data);
    if (result.ok) {
      for (const page of ['/', '/workspaces']) revalidatePath(page);
    }
    return result;
  } catch (error) {
    return { ok: false, code: 'sync-failed', message: error instanceof Error ? error.message : 'Could not add the workspace' };
  }
}

const idSchema = z.string().regex(/^[\w.@-]{1,120}$/);

function refresh(id: string): void {
  for (const page of ['/', '/workspaces', '/sessions', '/memory', `/workspaces/${id}`]) revalidatePath(page);
}

/** Turn a workspace off (sync skips it, its files stay) or on again. */
export async function setWorkspaceEnabledAction(id: string, enabled: boolean): Promise<{ ok: boolean; message: string }> {
  try {
    await assertLocalRequest();
    const workspaceId = idSchema.parse(id);
    setDisabled(workspaceId, enabled !== true);
    refresh(workspaceId);
    return { ok: true, message: enabled ? `Enabled ${workspaceId}` : `Disabled ${workspaceId}` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not change the workspace' };
  }
}

/** Remove ACC's files from the repo, take it out of the hooks and move its data to the trash for 30 days. */
export async function deleteWorkspaceAction(id: string): Promise<{ ok: boolean; message: string }> {
  try {
    await assertLocalRequest();
    const workspaceId = idSchema.parse(id);
    const result = deleteWorkspace(workspaceId);
    refresh(workspaceId);
    const removed = result.files.filter((file) => file.result === 'deleted' || file.result === 'cleaned').length;
    const kept = result.files.filter((file) => file.result === 'kept-modified').length;
    return {
      ok: true,
      message: `Deleted ${workspaceId}: ${removed} files cleaned${kept ? `, ${kept} edited by hand kept` : ''}. Data hidden until ${result.trash.purgeAfter.slice(0, 10)}.`,
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not delete the workspace' };
  }
}
