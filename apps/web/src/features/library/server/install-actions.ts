'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { applyUpdate, checkUpdates, installPrepared, planUpdate, trashPurge, trashRestore, uninstall, type InstallResult, type UpdatePlan } from '@acc/cli';
import { assertLocalRequest } from '@/lib/server/local';
import { dropStaged, stage, takeStaged } from './install-staging';

export type InstallOutcome<T = unknown> = ({ ok: true } & T) | { ok: false; message: string };

const keySchema = z.string().regex(/^(skill|rule|prompt|mcp):[a-z0-9]+(?:-[a-z0-9]+)*$/);
const tokenSchema = z.string().regex(/^[0-9a-f]{16}$/);
const requestSchema = z.object({
  select: z.array(keySchema).max(500),
  scope: z.union([z.literal('global'), z.array(z.string().min(1).max(120)).min(1).max(200)]),
  loadMode: z.enum(['always', 'on-demand']),
  renames: z.record(keySchema, z.string().max(80)).default({}),
  replace: z.array(keySchema).max(500).default([]),
  confirmReplace: z.boolean().default(false),
});

function fail(error: unknown, fallback: string): { ok: false; message: string } {
  return { ok: false, message: error instanceof Error ? error.message : fallback };
}

function refresh(): void {
  for (const page of ['/library/installed', '/library/trash', '/library/rules', '/library/skills', '/library/prompts', '/library/mcp']) revalidatePath(page);
}

/** Install what the preview with this token read. Needs the confirmation flag when something is replaced. */
export async function installAction(token: string, request: z.input<typeof requestSchema>): Promise<InstallOutcome<{ result: InstallResult }>> {
  try {
    await assertLocalRequest();
    const staged = takeStaged(tokenSchema.parse(token), 'install');
    if (!staged || staged.kind !== 'install') return { ok: false, message: 'The preview expired. Paste the link again.' };
    const result = await installPrepared(staged.prepared, requestSchema.parse(request));
    dropStaged(token);
    refresh();
    return { ok: true, result };
  } catch (error) {
    return fail(error, 'Could not install');
  }
}

/** Ask the sources for newer versions. Without `force` an item is asked at most once a day. */
export async function checkUpdatesAction(force: boolean): Promise<InstallOutcome<{ updates: number }>> {
  try {
    await assertLocalRequest();
    const rows = await checkUpdates({ force: force === true });
    refresh();
    return { ok: true, updates: rows.filter((row) => row.check?.updateAvailable).length };
  } catch (error) {
    return fail(error, 'Could not check for updates');
  }
}

export interface UpdateView {
  token: string;
  key: string;
  from: string;
  to: string;
  modified: boolean;
  files: UpdatePlan['files'];
}

/** The diff of an update. Nothing is written until `applyUpdateAction`. */
export async function planUpdateAction(key: string): Promise<InstallOutcome<{ update: UpdateView }>> {
  try {
    await assertLocalRequest();
    const plan = await planUpdate(keySchema.parse(key));
    const token = plan.prepared.token;
    stage(token, { kind: 'update', plan });
    return { ok: true, update: { token, key: plan.key, from: plan.from, to: plan.to, modified: plan.modified, files: plan.files } };
  } catch (error) {
    return fail(error, 'Could not plan the update');
  }
}

export async function applyUpdateAction(token: string): Promise<InstallOutcome<{ key: string }>> {
  try {
    await assertLocalRequest();
    const staged = takeStaged(tokenSchema.parse(token), 'update');
    if (!staged || staged.kind !== 'update') return { ok: false, message: 'The update preview expired. Open it again.' };
    await applyUpdate(staged.plan);
    dropStaged(token);
    refresh();
    return { ok: true, key: staged.plan.key };
  } catch (error) {
    return fail(error, 'Could not update');
  }
}

/** Move an installed item to the trash. The dialog asks first. */
export async function uninstallAction(key: string): Promise<InstallOutcome<{ key: string }>> {
  try {
    await assertLocalRequest();
    const parsed = keySchema.parse(key);
    uninstall(parsed);
    refresh();
    return { ok: true, key: parsed };
  } catch (error) {
    return fail(error, 'Could not remove');
  }
}

export async function restoreAction(id: string): Promise<InstallOutcome<{ key: string }>> {
  try {
    await assertLocalRequest();
    const entry = trashRestore(
      z
        .string()
        .regex(/^[0-9a-z-]{1,200}$/)
        .parse(id)
    );
    refresh();
    return { ok: true, key: entry.key };
  } catch (error) {
    return fail(error, 'Could not restore');
  }
}

/** Delete the whole library trash for good. The dialog asks first. */
export async function purgeTrashAction(): Promise<InstallOutcome> {
  try {
    await assertLocalRequest();
    trashPurge({}, true);
    refresh();
    return { ok: true };
  } catch (error) {
    return fail(error, 'Could not empty the trash');
  }
}
