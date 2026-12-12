'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { MERGE_CATEGORIES, MERGE_CONFLICT_KEYS, type MergePlan } from '@acc/db';
import { applyMerge, listMergeTargets, mergeBackupFolder, readMergePlan, type MergeTarget } from '@acc/cli';
import { assertLocalRequest } from '@/lib/server/local';
import { writeViaServerJson } from '@/lib/server/write-mode';

const idSchema = z.string().regex(/^[\w.@-]{1,120}$/);

const mergeSchema = z.object({
  from: idSchema,
  to: idSchema,
  categories: z.array(z.enum(MERGE_CATEGORIES)).max(MERGE_CATEGORIES.length),
  /** Conflicts settled in favour of the old workspace. */
  useSource: z.array(z.enum(MERGE_CONFLICT_KEYS)).max(MERGE_CONFLICT_KEYS.length),
  disableSource: z.boolean(),
  removeSource: z.boolean(),
});

export type MergeInput = z.infer<typeof mergeSchema>;

export interface MergeSummary {
  moved: Record<string, number>;
  folded: number;
  rewritten: number;
  backup: string | null;
  disabledSource: boolean;
  removed: boolean;
  purgeAfter: string | null;
}

type Fail = { ok: false; message: string };

function failure(error: unknown, fallback: string): Fail {
  return { ok: false, message: error instanceof Error ? error.message : fallback };
}

function refresh(...ids: string[]): void {
  for (const page of ['/', '/workspaces', '/sessions', '/memory', ...ids.map((id) => `/workspaces/${id}`)]) revalidatePath(page);
}

/** Workspaces the old one can be merged into, the likely replacement first. */
export async function loadMergeTargetsAction(from: string): Promise<{ ok: true; targets: MergeTarget[] } | Fail> {
  try {
    await assertLocalRequest();
    return { ok: true, targets: listMergeTargets(idSchema.parse(from)) };
  } catch (error) {
    return failure(error, 'Could not read the workspaces');
  }
}

/** What a merge would move, per category. Changes nothing. */
export async function planMergeAction(from: string, to: string): Promise<{ ok: true; plan: MergePlan; backupFolder: string } | Fail> {
  try {
    await assertLocalRequest();
    return { ok: true, plan: readMergePlan(idSchema.parse(from), idSchema.parse(to)), backupFolder: mergeBackupFolder() };
  } catch (error) {
    return failure(error, 'Could not read the plan');
  }
}

/** Back up the database, then move the picked categories. The same code as `acc workspace merge`. */
export async function mergeWorkspaceAction(input: MergeInput): Promise<{ ok: true; summary: MergeSummary } | Fail> {
  try {
    await assertLocalRequest();
    const parsed = mergeSchema.parse(input);
    if (parsed.categories.length === 0 && !parsed.removeSource) return { ok: false, message: 'Pick at least one category' };
    const served = await writeViaServerJson<{ status: string; summary?: MergeSummary; message?: string }>((client) =>
      client.api.v1.workspaces.merge.$post({ json: parsed })
    );
    if (served?.status === 'failed') return { ok: false, message: served.message ?? 'Could not merge the workspaces' };
    if (served?.status === 'ok' && served.summary) {
      refresh(parsed.from, parsed.to);
      return { ok: true, summary: served.summary };
    }
    const outcome = applyMerge({
      from: parsed.from,
      to: parsed.to,
      categories: parsed.categories,
      useSource: parsed.useSource,
      disableSource: parsed.disableSource,
      removeSource: parsed.removeSource,
    });
    refresh(parsed.from, parsed.to);
    return {
      ok: true,
      summary: {
        moved: outcome.result.moved,
        folded: outcome.result.folded.memories,
        rewritten: outcome.result.rewritten.paths,
        backup: outcome.result.backup,
        disabledSource: outcome.result.disabledSource,
        removed: outcome.removed !== null,
        purgeAfter: outcome.removed?.trash.purgeAfter ?? null,
      },
    };
  } catch (error) {
    return failure(error, 'Could not merge the workspaces');
  }
}
