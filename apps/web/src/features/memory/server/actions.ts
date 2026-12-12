'use server';

import { homedir } from 'node:os';
import path from 'node:path';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { assertWorkspaceId, promoteMemory } from '@acc/cli';
import {
  MEMORY_TYPES,
  MemoryError,
  applyMemoryBulk,
  applyMemoryItemOp,
  applyMemoryMaintenanceOp,
  ReviewError,
  applyImport,
  closeDatabase,
  openDatabase,
  planImport,
  refreshMemoryInject,
  registerUnassignedFolder,
  reviewBatch,
  reviewCandidates,
  llmUsage,
  type AutoReviewMode,
  setMemorySetting,
  type AccDatabase,
  type ImportPlanItem,
  type MemoryItemOp,
  type MemoryItemResult,
  type MemoryMaintenanceOp,
  type MemoryMaintenanceResult,
} from '@acc/db';
import { resolveAccRoot } from '@acc/cli';
import { assertLocalRequest } from '@/lib/server/local';
import { writeViaServer, writeViaServerJson } from '@/lib/server/write-mode';
import type { ActionResult } from '@/lib/server/actions';

/* Memory actions of the dashboard. Every one checks the request is local, validates its input, and writes only to ~/.acc/acc.db. */

const IMPORT_MAX = 2 * 1024 * 1024;
const idSchema = z
  .string()
  .min(6)
  .max(40)
  .regex(/^[0-9A-Za-z]+$/, 'Invalid memory id');
const typeSchema = z.enum(MEMORY_TYPES);
const scopeSchema = z.enum(['global', 'repo']);

function withDb<T>(fn: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db'));
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

function refresh(id?: string): void {
  // The block a session start prints follows every change of a memory or a switch.
  try {
    withDb((db) => refreshMemoryInject(db, process.env.ACC_HOME ?? path.join(homedir(), '.acc')));
  } catch {
    // The next tick rewrites it.
  }
  revalidatePath('/memory');
  if (id) revalidatePath(`/memory/${id}`);
  revalidatePath('/workspaces', 'layout');
  revalidatePath('/settings/memory');
}

/** One memory item write: through the local server when asked to, else written here. The server's refusal reads like the database's. */
async function runItem<Op extends MemoryItemOp['op']>(change: MemoryItemOp & { op: Op }): Promise<MemoryItemResult & { op: Op }> {
  const served = await writeViaServerJson<{ status?: string; result?: MemoryItemResult; message?: string }>((client) =>
    client.api.v1.memory.item.$post({ json: change })
  );
  if (served?.status === 'failed') throw new Error(served.message ?? 'Action failed');
  if (served?.status === 'ok' && served.result?.op === change.op) return served.result as MemoryItemResult & { op: Op };
  return withDb((db) => applyMemoryItemOp(db, change)) as MemoryItemResult & { op: Op };
}

/** One database-only maintenance write: through the local server when asked to, else written here. The server's refusal reads like the database's. */
async function runMaintenance<Op extends MemoryMaintenanceOp['op']>(change: MemoryMaintenanceOp & { op: Op }): Promise<MemoryMaintenanceResult & { op: Op }> {
  const served = await writeViaServerJson<{ status?: string; result?: MemoryMaintenanceResult; message?: string }>((client) =>
    client.api.v1.memory.maintenance.$post({ json: change })
  );
  if (served?.status === 'failed') throw new Error(served.message ?? 'Action failed');
  if (served?.status === 'ok' && served.result?.op === change.op) return served.result as MemoryMaintenanceResult & { op: Op };
  return withDb((db) => applyMemoryMaintenanceOp(db, change)) as MemoryMaintenanceResult & { op: Op };
}

async function guard(work: () => ActionResult | Promise<ActionResult>, fallback: string): Promise<ActionResult> {
  try {
    await assertLocalRequest();
    return await work();
  } catch (error) {
    if (error instanceof z.ZodError) return { ok: false, message: error.issues.map((issue) => issue.message).join('; ') };
    if (error instanceof MemoryError || error instanceof ReviewError) return { ok: false, message: error.message };
    return { ok: false, message: error instanceof Error ? error.message : fallback };
  }
}

const addSchema = z.object({
  text: z.string().min(1, 'Write the memory first').max(2000),
  type: typeSchema,
  scope: scopeSchema,
  workspace: z.string().nullable().optional(),
  pending: z.boolean().optional(),
});

export async function addMemoryAction(input: z.input<typeof addSchema>): Promise<ActionResult & { id?: string }> {
  return guard(async () => {
    const parsed = addSchema.parse(input);
    const workspace = parsed.workspace ? assertWorkspaceId(parsed.workspace) : null;
    const result = await runItem({
      op: 'add',
      text: parsed.text,
      type: parsed.type,
      scope: parsed.scope,
      workspace,
      pending: parsed.pending === true,
    });
    refresh();
    const note = result.contradictions
      ? ' It contradicts an active memory, so it waits in To review.'
      : result.review
        ? ' A similar memory exists; compare them in To review.'
        : '';
    return {
      ok: true,
      id: result.id,
      message: `${result.action === 'created' ? 'Memory added.' : 'Already known: merged into the existing memory.'}${note}`,
    };
  }, 'Could not add the memory');
}

const editSchema = z.object({
  text: z.string().max(2000).optional(),
  type: typeSchema.optional(),
  scope: scopeSchema.optional(),
  workspace: z.string().optional(),
  reason: z.string().max(200).optional(),
});

export async function editMemoryAction(id: string, patch: z.input<typeof editSchema>): Promise<ActionResult> {
  return guard(async () => {
    const memoryId = idSchema.parse(id);
    const parsed = editSchema.parse(patch);
    const workspace = parsed.workspace ? assertWorkspaceId(parsed.workspace) : undefined;
    const memory = await runItem({ op: 'edit', id: memoryId, text: parsed.text, type: parsed.type, scope: parsed.scope, workspace, reason: parsed.reason });
    refresh(memoryId);
    return { ok: true, message: `Saved as version ${memory.version}.` };
  }, 'Could not save the memory');
}

export type BulkOp = 'approve' | 'reject' | 'pin' | 'unpin' | 'archive' | 'restore' | 'forget' | 'delete' | 'clear-proposal' | 'still-true';

const bulkSchema = z.object({
  op: z.enum(['approve', 'reject', 'pin', 'unpin', 'archive', 'restore', 'forget', 'delete', 'clear-proposal', 'still-true']),
  ids: z.array(idSchema).min(1, 'Pick at least one memory').max(200, 'Too many at once'),
});

/** One action on one or many memories. Stops at the first failure and tells which one; earlier ones stay done. */
export async function memoryBulkAction(op: BulkOp, ids: string[]): Promise<ActionResult> {
  return guard(async () => {
    const parsed = bulkSchema.parse({ op, ids });
    const served = await writeViaServerJson<{ status?: string; count?: number; message?: string }>((client) =>
      client.api.v1.memory.bulk.$post({ json: parsed })
    );
    if (served?.status === 'failed') return { ok: false, message: served.message ?? 'Action failed' };
    const done = served?.status === 'ok' && typeof served.count === 'number' ? served.count : withDb((db) => applyMemoryBulk(db, parsed.op, parsed.ids));
    refresh(parsed.ids.length === 1 ? parsed.ids[0] : undefined);
    const verb: Record<BulkOp, string> = {
      approve: 'Approved',
      reject: 'Rejected',
      pin: 'Pinned',
      unpin: 'Unpinned',
      archive: 'Archived',
      restore: 'Restored',
      forget: 'Forgot',
      delete: 'Deleted for good',
      'clear-proposal': 'Kept',
      'still-true': 'Confirmed',
    };
    return { ok: true, message: `${verb[parsed.op]} ${done} ${done === 1 ? 'memory' : 'memories'}.` };
  }, 'Action failed');
}

export async function mergeMemoryAction(keepId: string, foldId: string): Promise<ActionResult> {
  return guard(async () => {
    const keep = idSchema.parse(keepId);
    const fold = idSchema.parse(foldId);
    await runItem({ op: 'merge', keep, fold });
    refresh(keep);
    revalidatePath(`/memory/${fold}`);
    return { ok: true, message: 'Merged. The other memory is kept as superseded.' };
  }, 'Could not merge');
}

export async function restoreVersionAction(id: string, version: number): Promise<ActionResult> {
  return guard(async () => {
    const memoryId = idSchema.parse(id);
    const memory = await runItem({ op: 'restore-version', id: memoryId, version: z.number().int().min(1).parse(version) });
    refresh(memoryId);
    return { ok: true, message: `Version ${version} restored as version ${memory.version}.` };
  }, 'Could not restore the version');
}

const importSchema = z.object({
  content: z.string().max(IMPORT_MAX, 'The file is larger than 2 MB'),
  fileName: z.string().max(200).optional(),
  format: z.enum(['markdown', 'acc-json', 'agentmemory', 'repo']).optional(),
  scope: scopeSchema.optional(),
  type: typeSchema.optional(),
  workspace: z.string().optional(),
});

export type ImportInput = z.input<typeof importSchema>;

export interface ImportPreview {
  format: string;
  counts: { create: number; merge: number; skip: number };
  warnings: string[];
  items: Omit<ImportPlanItem, 'record'>[];
  shown: number;
}

const SHOWN = 100;

function repoPathOf(db: AccDatabase, workspace: string): string {
  const row = db.$sqlite.prepare('SELECT path FROM workspaces WHERE id = ?').get(workspace) as { path: string } | undefined;
  if (!row) throw new Error(`Unknown repo ${workspace}`);
  return row.path;
}

/** What an import would do. Writes nothing. `format: repo` reads AGENTS.md, rules and steering of the chosen repo. */
export async function previewImportAction(input: ImportInput): Promise<ActionResult & { preview?: ImportPreview }> {
  return guard(() => {
    const parsed = importSchema.parse(input);
    const workspace = parsed.workspace ? assertWorkspaceId(parsed.workspace) : undefined;
    const preview = withDb((db) => {
      const plan = planImport(db, parsed.content, {
        ...parsed,
        workspace,
        repoPath: parsed.format === 'repo' && workspace ? repoPathOf(db, workspace) : undefined,
      });
      return {
        format: plan.format,
        counts: plan.counts,
        warnings: plan.warnings,
        items: plan.items.slice(0, SHOWN).map((item) => ({
          text: item.text,
          type: item.type,
          scope: item.scope,
          workspace: item.workspace,
          from: item.from,
          truncated: item.truncated,
          action: item.action,
          reason: item.reason,
          existingId: item.existingId,
          existingText: item.existingText,
        })),
        shown: Math.min(SHOWN, plan.items.length),
      };
    });
    return { ok: true, message: `${preview.counts.create} to add, ${preview.counts.merge} already known, ${preview.counts.skip} skipped.`, preview };
  }, 'Could not read the file');
}

/** Write an import. The file is read again and planned again, so what is written is what the database looks like now. */
export async function commitImportAction(input: ImportInput): Promise<ActionResult> {
  return guard(() => {
    const parsed = importSchema.parse(input);
    const workspace = parsed.workspace ? assertWorkspaceId(parsed.workspace) : undefined;
    const result = withDb((db) => {
      const plan = planImport(db, parsed.content, {
        ...parsed,
        workspace,
        repoPath: parsed.format === 'repo' && workspace ? repoPathOf(db, workspace) : undefined,
      });
      return applyImport(db, plan, { label: parsed.fileName });
    });
    refresh();
    return { ok: true, message: `Imported: ${result.created} added, ${result.merged} merged into existing, ${result.skipped} skipped.` };
  }, 'Import failed');
}

export async function scanGraphAction(): Promise<ActionResult> {
  return guard(async () => {
    const result = await runMaintenance({ op: 'scan-graph' });
    refresh();
    return {
      ok: true,
      message: `Scanned ${result.workspaces} repos: ${result.entities} entities, ${result.edges} edges, ${result.links} new memory links.`,
    };
  }, 'Scan failed');
}

export async function setProfileAction(workspace: string, text: string | null): Promise<ActionResult> {
  return guard(async () => {
    const id = assertWorkspaceId(workspace);
    await runItem({ op: 'profile', workspace: id, text: text === null ? null : z.string().max(2000).parse(text) });
    refresh();
    return { ok: true, message: text?.trim() ? 'Profile saved. It stays through later scans.' : 'Hand-written profile removed.' };
  }, 'Could not save the profile');
}

/** Memory switches of one repo (`*` is every repo). */
export async function setMemorySwitchAction(workspace: string, key: 'enabled' | 'inject', on: boolean): Promise<ActionResult> {
  return guard(async () => {
    const target = workspace === '*' ? '*' : assertWorkspaceId(workspace);
    if (!(await writeViaServer((client) => client.api.v1.memory.switch.$put({ json: { workspace: target, key, on } })))) {
      withDb((db) => setMemorySetting(db, target, key, on ? 'on' : 'off'));
    }
    refresh();
    return { ok: true, message: `Memory ${key === 'inject' ? 'inject ' : ''}is ${on ? 'on' : 'off'} for ${target === '*' ? 'every repo' : target}.` };
  }, 'Could not change the switch');
}

/** "Only inject confirmed memories": one switch for every repo. Rewrites the session-start blocks right away. */
export async function setConfirmedOnlyAction(on: boolean): Promise<ActionResult> {
  return guard(async () => {
    if (!(await writeViaServer((client) => client.api.v1.memory.switch.$put({ json: { workspace: '*', key: 'confirmed_only', on } })))) {
      withDb((db) => setMemorySetting(db, '*', 'confirmed_only', on ? 'on' : 'off'));
    }
    withDb((db) => refreshMemoryInject(db, process.env.ACC_HOME ?? path.join(homedir(), '.acc')));
    refresh();
    return {
      ok: true,
      message: on
        ? 'Session start and memory_search now use confirmed memories only.'
        : 'Session start and memory_search also use memories nobody confirmed yet.',
    };
  }, 'Could not change the switch');
}

/** Hybrid (vector) search switch. Global. */
export async function setVectorsAction(on: boolean): Promise<ActionResult> {
  return guard(async () => {
    if (!(await writeViaServer((client) => client.api.v1.memory.switch.$put({ json: { workspace: '*', key: 'vectors', on } })))) {
      withDb((db) => setMemorySetting(db, '*', 'vectors', on ? 'on' : 'off'));
    }
    refresh();
    return { ok: true, message: on ? 'Hybrid search is on. Memories are embedded in the background.' : 'Hybrid search is off. Search uses words only.' };
  }, 'Could not change the switch');
}

export async function purgeMemoryAction(): Promise<ActionResult> {
  return guard(async () => {
    const result = await runMaintenance({ op: 'purge' });
    refresh();
    return { ok: true, message: `Purged ${result.memories} forgotten memories and ${result.recalls} old recall rows.` };
  }, 'Purge failed');
}

const resolutionSchema = z.enum(['replace', 'keep-both', 'keep-old', 'merge']);

/** Settle one pair in To review: the newer replaces the older, both stay, the older stays, or the newer is folded into it. */
export async function resolveConflictAction(conflictId: number, resolution: z.input<typeof resolutionSchema>): Promise<ActionResult> {
  return guard(async () => {
    const id = z.number().int().positive().parse(conflictId);
    const choice = resolutionSchema.parse(resolution);
    await runItem({ op: 'resolve-conflict', conflictId: id, resolution: choice });
    refresh();
    const message: Record<typeof choice, string> = {
      replace: 'Approved the new memory. The old one is kept as superseded.',
      'keep-both': 'Kept both memories.',
      'keep-old': 'Kept the old memory and archived the new one.',
      merge: 'Merged the new memory into the old one.',
    };
    return { ok: true, message: message[choice] };
  }, 'Could not settle the pair');
}

/** One extraction or review setting: through the local server when asked to, else written here. */
async function setValue(
  workspace: string,
  key: 'llm_provider' | 'daily_llm_limit' | 'auto_review' | 'review_daily_limit',
  value: string | number | null
): Promise<void> {
  if (await writeViaServer((client) => client.api.v1.memory.setting.$put({ json: { workspace, key, value } }))) return;
  withDb((db) => setMemorySetting(db, workspace, key, value));
}

/** Which CLI extracts memories for a repo (`*` is every repo): the tool of each session (`auto`), Kiro, Cursor or none. */
export async function setMemoryLlmAction(workspace: string, provider: 'auto' | 'kiro' | 'cursor' | 'off'): Promise<ActionResult> {
  return guard(async () => {
    const target = workspace === '*' ? '*' : assertWorkspaceId(workspace);
    const value = z.enum(['auto', 'kiro', 'cursor', 'off']).parse(provider);
    await setValue(target, 'llm_provider', value === 'auto' ? null : value);
    revalidatePath('/settings/memory');
    return {
      ok: true,
      message: `Extraction for ${target === '*' ? 'every repo' : target}: ${value === 'auto' ? 'the tool of each session' : value === 'off' ? 'rules only' : value}.`,
    };
  }, 'Could not change the setting');
}

/** How many LLM extraction calls each tool may make per day (`null` goes back to the default of 20). */
export async function setMemoryLimitAction(workspace: string, limit: number | null): Promise<ActionResult> {
  return guard(async () => {
    const target = workspace === '*' ? '*' : assertWorkspaceId(workspace);
    const value = limit === null ? null : z.number().int().min(0).max(500).parse(limit);
    await setValue(target, 'daily_llm_limit', value);
    revalidatePath('/settings/memory');
    return { ok: true, message: value === null ? 'Back to the default limit.' : `Up to ${value} LLM calls per tool per day.` };
  }, 'Could not change the limit');
}

/** Automatic review of the pending queue for a repo (`*` is every repo): off, tag only, or tag and apply. `inherit` follows the global row. */
export async function setAutoReviewAction(workspace: string, mode: 'inherit' | AutoReviewMode): Promise<ActionResult> {
  return guard(async () => {
    const target = workspace === '*' ? '*' : assertWorkspaceId(workspace);
    const value = z.enum(['inherit', 'off', 'tag', 'apply']).parse(mode);
    await setValue(target, 'auto_review', value === 'inherit' ? null : value);
    revalidatePath('/settings/memory');
    const where = target === '*' ? 'every repo' : target;
    const text: Record<typeof value, string> = {
      inherit: 'follows the setting for all repos',
      off: 'is off',
      tag: 'tags pending memories and leaves them for you',
      apply: 'tags pending memories and applies the tags (approve, archive, rewrite, merge)',
    };
    return { ok: true, message: `Automatic review for ${where} ${text[value]}.` };
  }, 'Could not change the setting');
}

/** How many review calls each tool may make per day in the background (`null` goes back to the default of 20). */
export async function setReviewLimitAction(workspace: string, limit: number | null): Promise<ActionResult> {
  return guard(async () => {
    const target = workspace === '*' ? '*' : assertWorkspaceId(workspace);
    const value = limit === null ? null : z.number().int().min(0).max(500).parse(limit);
    await setValue(target, 'review_daily_limit', value);
    revalidatePath('/settings/memory');
    return { ok: true, message: value === null ? 'Back to the default review limit.' : `Up to ${value} automatic review calls per tool per day.` };
  }, 'Could not change the limit');
}

/**
 * Write a rule or skill draft from a memory seen in several sessions. The draft is switched off; the memory is archived and linked to it.
 * The registry is the ACC checkout this dashboard runs from.
 */
export async function promoteMemoryAction(id: string, kind: 'rule' | 'skill'): Promise<ActionResult & { path?: string }> {
  return guard(() => {
    const memoryId = idSchema.parse(id);
    const choice = z.enum(['rule', 'skill']).parse(kind);
    const root = resolveAccRoot(process.cwd());
    const result = withDb((db) => promoteMemory(db, memoryId, choice, { root }));
    refresh(memoryId);
    revalidatePath('/library', 'layout');
    return {
      ok: true,
      path: result.path,
      message: `Wrote ${result.path}. It is switched off: review it, then turn it on in the Library. The memory stays active until you turn it on, then it is archived and linked to it.`,
    };
  }, 'Could not write the draft');
}

/** "Not now" on a promotion suggestion: it is not suggested again. The memory stays as it is. */
export async function dismissPromotionAction(id: string): Promise<ActionResult> {
  return guard(async () => {
    const memoryId = idSchema.parse(id);
    await runMaintenance({ op: 'dismiss-promotion', id: memoryId });
    refresh(memoryId);
    return { ok: true, message: 'Not suggested again.' };
  }, 'Could not dismiss the suggestion');
}

/**
 * Register the repo around a folder that imported sessions ran in, give it those sessions, and read them with the rule tier now.
 * The LLM tier waits for the normal tick and its daily limits. Nothing is written inside the folder.
 */
export async function registerUnassignedAction(folder: string): Promise<ActionResult> {
  return guard(() => {
    const target = z.string().min(1).max(1000).parse(folder);
    const home = process.env.ACC_HOME ?? path.join(homedir(), '.acc');
    const result = withDb((db) => registerUnassignedFolder(db, target, { accHome: home }));
    refresh();
    revalidatePath('/sessions');
    revalidatePath('/workspaces', 'layout');
    return {
      ok: true,
      message: `${result.created ? 'Registered' : 'Added to'} ${result.workspace}: ${result.assigned} sessions assigned. The rules read ${result.extracted?.sessions ?? 0} now (${result.extracted?.created ?? 0} new memories); the LLM pass is queued.`,
    };
  }, 'Could not register the folder');
}

export interface ReviewStep extends ActionResult {
  /** `ok`: a call was made. `done`: nothing was left. Anything else is why it stopped. */
  status?: string;
  reviewed?: number;
  dropped?: number;
  tags?: Record<'keep' | 'merge' | 'rewrite' | 'reject', number>;
  /** Pending memories still unreviewed after this call. */
  remaining?: number;
  /** Memories this run started with, so the client can show progress. */
  total?: number;
  usage?: { provider: string; used: number; limit: number }[];
}

const reviewSchema = z.object({
  workspace: z.string().optional(),
  again: z.boolean().optional(),
  startedAt: z.string().datetime().optional(),
});

/**
 * One LLM call of the review (up to 25 pending memories). The page calls it again until `remaining` is 0, which gives it
 * progress to show and a way to stop. The LLM only tags: no status changes here. Counts against the daily LLM limit.
 */
export async function reviewStepAction(input: z.input<typeof reviewSchema>): Promise<ReviewStep> {
  return guard(() => {
    const parsed = reviewSchema.parse(input);
    const workspace = parsed.workspace ? assertWorkspaceId(parsed.workspace) : undefined;
    const home = process.env.ACC_HOME ?? path.join(homedir(), '.acc');
    const startedAt = parsed.startedAt ?? new Date().toISOString();
    const result = withDb((db) => {
      const total = reviewCandidates(db, { workspace, again: parsed.again, startedAt }).length;
      const step = reviewBatch(db, { accHome: home, workspace, again: parsed.again, startedAt });
      return { total, step, usage: llmUsage(db) };
    });
    revalidatePath('/memory');
    revalidatePath('/settings/memory');
    const { step } = result;
    const base = { total: result.total, usage: result.usage, remaining: step.remaining };
    if (step.status === 'ok')
      return {
        ok: true,
        ...base,
        status: 'ok',
        reviewed: step.reviewed,
        dropped: step.dropped,
        tags: step.tags,
        message: `${step.reviewed} tagged by ${step.provider}${step.dropped ? `, ${step.dropped} answers dropped` : ''}.`,
      };
    if (step.status === 'done') return { ok: true, ...base, status: 'done', reviewed: 0, message: 'Nothing is waiting for a review.' };
    const why: Record<string, string> = {
      limit: 'The daily LLM limit is reached. Raise it in Settings → Memory or try tomorrow.',
      capped: 'The call cap of this run is reached.',
      unavailable: step.error ?? 'The CLI is not installed or not logged in.',
      off: 'LLM is off for this repo (Settings → Memory).',
      error: step.error ?? 'The CLI call failed.',
    };
    return { ok: false, ...base, status: step.status, message: why[step.status] ?? `Stopped: ${step.status}.` };
  }, 'Review failed');
}

/** Apply the rewrite or the merge the LLM proposed for one memory. The memory stays pending (a rewrite) or is folded into its target (a merge). */
export async function applyReviewAction(id: string): Promise<ActionResult> {
  return guard(async () => {
    const memoryId = idSchema.parse(id);
    const memory = await runMaintenance({ op: 'apply-review', id: memoryId });
    refresh(memoryId);
    return { ok: true, message: memory.id === memoryId ? 'Rewritten. It still waits for your approval.' : 'Merged into the other memory.' };
  }, 'Could not apply the review');
}
