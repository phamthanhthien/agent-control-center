'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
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
