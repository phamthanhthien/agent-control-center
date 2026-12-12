'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  applyProjectOnly,
  applyWorkspaceTools,
  deleteWorkspace,
  previewProjectOnly,
  setDisabled,
  workspaceToolRows,
  type ProjectOnlyPreview,
  type WorkspaceToolRow,
} from '@acc/cli';
import { assertLocalRequest } from '@/lib/server/local';
import { writeViaServer, writeViaServerJson } from '@/lib/server/write-mode';
import { addWorkspace, readAddOptions, readRegistered, type AddOptions, type AddResult } from './add';
import { listFolder, type BrowseResult } from './browse';

const addSchema = z.object({
  path: z.string().min(1).max(4096),
  delivery: z.enum(['local', 'commit']),
  profile: z.string().min(1).max(120).nullable(),
  tools: z
    .array(z.string().regex(/^[a-z0-9-]{1,60}$/))
    .max(50)
    .optional(),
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
export async function addWorkspaceAction(input: { path: string; delivery: 'local' | 'commit'; profile: string | null; tools?: string[] }): Promise<AddResult> {
  try {
    await assertLocalRequest();
    const parsed = addSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: 'invalid-path', message: 'The request is not valid' };
    const served = await writeViaServerJson<{ status: string; result?: AddResult }>((client) => client.api.v1.workspaces.add.$post({ json: parsed.data }));
    const result = served?.status === 'ok' && served.result && typeof served.result.ok === 'boolean' ? served.result : await addWorkspace(parsed.data);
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
    if (!(await writeViaServer((client) => client.api.v1.workspaces.enabled.$put({ json: { id: workspaceId, enabled: enabled === true } })))) {
      setDisabled(workspaceId, enabled !== true);
    }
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
    const served = await writeViaServerJson<{ status: string; removed?: number; kept?: number; purgeAfter?: string; message?: string }>((client) =>
      client.api.v1.workspaces.delete.$post({ json: { id: workspaceId } })
    );
    if (served?.status === 'failed') return { ok: false, message: served.message ?? 'Could not delete the workspace' };
    let removed: number;
    let kept: number;
    let purgeAfter: string;
    if (served?.status === 'ok' && typeof served.removed === 'number' && typeof served.kept === 'number' && typeof served.purgeAfter === 'string') {
      ({ removed, kept, purgeAfter } = { removed: served.removed, kept: served.kept, purgeAfter: served.purgeAfter });
    } else {
      const result = deleteWorkspace(workspaceId);
      removed = result.files.filter((file) => file.result === 'deleted' || file.result === 'cleaned').length;
      kept = result.files.filter((file) => file.result === 'kept-modified').length;
      purgeAfter = result.trash.purgeAfter;
    }
    refresh(workspaceId);
    return {
      ok: true,
      message: `Deleted ${workspaceId}: ${removed} files cleaned${kept ? `, ${kept} edited by hand kept` : ''}. Data hidden until ${purgeAfter.slice(0, 10)}.`,
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not delete the workspace' };
  }
}

const toolsSchema = z.object({
  tools: z.array(z.string().regex(/^[a-z0-9-]{1,60}$/)).max(50),
  /** Tools switched off whose data the owner chose to delete. */
  purge: z.array(z.string().regex(/^[a-z0-9-]{1,60}$/)).max(50),
});

/** Registry tools with their state for one workspace. */
export async function loadWorkspaceToolsAction(id: string): Promise<{ ok: true; tools: WorkspaceToolRow[] } | { ok: false; message: string }> {
  try {
    await assertLocalRequest();
    return { ok: true, tools: workspaceToolRows(idSchema.parse(id)) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not read the tools' };
  }
}

/** Switch tools on or off for a workspace and sync it. Data is deleted only for the ids in `purge`. */
export async function saveWorkspaceToolsAction(
  id: string,
  input: { tools: string[]; purge: string[] }
): Promise<{ ok: true; messages: string[] } | { ok: false; message: string }> {
  try {
    await assertLocalRequest();
    const workspaceId = idSchema.parse(id);
    const parsed = toolsSchema.parse(input);
    const served = await writeViaServerJson<{ status: string; messages?: string[]; message?: string }>((client) =>
      client.api.v1.workspaces.tools.$post({ json: { id: workspaceId, tools: parsed.tools, purge: parsed.purge } })
    );
    if (served?.status === 'failed') return { ok: false, message: served.message ?? 'Could not change the tools' };
    let messages: string[];
    if (served?.status === 'ok' && Array.isArray(served.messages)) {
      messages = served.messages;
    } else {
      const result = await applyWorkspaceTools(workspaceId, parsed.tools, parsed.purge);
      messages = (result.tools ?? []).flatMap((tool) =>
        tool.install && tool.install.status !== 'present' ? [tool.install.message] : tool.setup ? [tool.setup] : []
      );
    }
    refresh(workspaceId);
    return { ok: true, messages };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not change the tools' };
  }
}

const keepSchema = z
  .array(
    z.object({
      kind: z.enum(['rule', 'skill', 'prompt', 'memory']),
      id: z.string().regex(/^[\w.@:-]{1,120}$/),
    })
  )
  .max(500);
const projectOnlySchema = z.object({ on: z.boolean(), keep: keepSchema });

export type ProjectOnlyOutcome<T = unknown> = ({ ok: true } & T) | { ok: false; message: string };

/** What turning project-only mode on or off (or changing the kept items) would do: files per agent and tokens. Writes nothing. */
export async function previewProjectOnlyAction(
  workspaceId: string,
  next: z.infer<typeof projectOnlySchema>
): Promise<ProjectOnlyOutcome<{ preview: ProjectOnlyPreview }>> {
  try {
    await assertLocalRequest();
    const preview = await previewProjectOnly(idSchema.parse(workspaceId), projectOnlySchema.parse(next));
    return { ok: true, preview };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not preview the change' };
  }
}

/** Store the mode and sync the workspace. The dialog calls this only after the owner confirmed the preview. */
export async function applyProjectOnlyAction(workspaceId: string, next: z.infer<typeof projectOnlySchema>): Promise<ProjectOnlyOutcome<{ message: string }>> {
  try {
    await assertLocalRequest();
    const id = idSchema.parse(workspaceId);
    const parsed = projectOnlySchema.parse(next);
    const served = await writeViaServerJson<{ status: string; message?: string }>((client) =>
      client.api.v1.workspaces['project-only'].$post({ json: { id, on: parsed.on, keep: parsed.keep } })
    );
    if (served?.status === 'failed') return { ok: false, message: served.message ?? 'Could not change the mode' };
    const message = served?.status === 'ok' && typeof served.message === 'string' ? served.message : (await applyProjectOnly(id, parsed)).message;
    refresh(id);
    for (const page of ['/library/rules', '/library/skills']) revalidatePath(page);
    return { ok: true, message };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not change the mode' };
  }
}
