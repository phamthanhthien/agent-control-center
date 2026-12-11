'use server';

import { homedir } from 'node:os';
import path from 'node:path';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { applyBudgetChange, budgetReport, previewBudgetChange, type BudgetPreview } from '@acc/cli';
import { THRESHOLD_KEYS, type BudgetThresholds } from '@acc/core';
import { closeDatabase, openDatabase, resetBudgetThresholds, setBudgetThreshold } from '@acc/db';
import { assertLocalRequest } from '@/lib/server/local';
import { writeViaServer } from '@/lib/server/write-mode';

const idSchema = z.string().regex(/^[\w.@-]{1,120}$/);
const changeSchema = z.object({
  action: z.enum(['on-demand', 'restore', 'disable']),
  kind: z.enum(['rule', 'skill']),
  id: z.string().regex(/^[\w.-]{1,120}$/),
});

export type ActionOutcome<T = unknown> = ({ ok: true } & T) | { ok: false; message: string };

function dbPath(): string {
  return path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
}

function refresh(workspaceId: string): void {
  for (const page of ['/', '/workspaces', `/workspaces/${workspaceId}`]) revalidatePath(page);
}

/** Recompute the budget now, ignoring the cache. */
export async function recomputeBudgetAction(workspaceId: string): Promise<ActionOutcome> {
  try {
    await assertLocalRequest();
    const id = idSchema.parse(workspaceId);
    await budgetReport(id, { fresh: true });
    refresh(id);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not compute the budget' };
  }
}

/** What a change would do: tokens per agent and the files the sync removes. Writes nothing. */
export async function previewBudgetChangeAction(workspaceId: string, change: z.infer<typeof changeSchema>): Promise<ActionOutcome<{ preview: BudgetPreview }>> {
  try {
    await assertLocalRequest();
    const preview = await previewBudgetChange(idSchema.parse(workspaceId), changeSchema.parse(change));
    return { ok: true, preview };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not preview the change' };
  }
}

/** Store the change and sync the workspace. The dialog calls this only after the owner confirmed the preview. */
export async function applyBudgetChangeAction(workspaceId: string, change: z.infer<typeof changeSchema>): Promise<ActionOutcome<{ message: string }>> {
  try {
    await assertLocalRequest();
    const id = idSchema.parse(workspaceId);
    const applied = await applyBudgetChange(id, changeSchema.parse(change));
    refresh(id);
    return { ok: true, message: applied.message };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not apply the change' };
  }
}

const limitsSchema = z.object({
  rules: z.number().int().min(0).max(10_000_000),
  skills: z.number().int().min(0).max(10_000_000),
  total: z.number().int().min(0).max(10_000_000),
  bundleSkills: z.number().int().min(0).max(10_000_000),
});

function saveLimitsDirect(limits: BudgetThresholds): void {
  const db = openDatabase(dbPath());
  try {
    for (const key of THRESHOLD_KEYS) setBudgetThreshold(db, key, limits[key]);
  } finally {
    closeDatabase(db);
  }
}

function resetLimitsDirect(): void {
  const db = openDatabase(dbPath());
  try {
    resetBudgetThresholds(db);
  } finally {
    closeDatabase(db);
  }
}

/** Save the limits (Settings, Context budget). Goes through the local server in ACC_WRITE_MODE=server, else writes directly. */
export async function saveBudgetLimitsAction(limits: BudgetThresholds): Promise<ActionOutcome> {
  try {
    await assertLocalRequest();
    const parsed = limitsSchema.parse(limits);
    if (!(await writeViaServer((client) => client.api.v1.budget.thresholds.$put({ json: parsed })))) saveLimitsDirect(parsed);
    revalidatePath('/settings/budget');
    revalidatePath('/workspaces');
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not save the limits' };
  }
}

/** Put the limits back to the defaults. */
export async function resetBudgetLimitsAction(): Promise<ActionOutcome> {
  try {
    await assertLocalRequest();
    if (!(await writeViaServer((client) => client.api.v1.budget.thresholds.$delete()))) resetLimitsDirect();
    revalidatePath('/settings/budget');
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not reset the limits' };
  }
}
