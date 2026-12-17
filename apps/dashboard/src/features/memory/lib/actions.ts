import type { ActionResult } from '@/services/api/types';
import {
  failureMessage,
  postMemoryBulk,
  postMemoryImport,
  postMemoryItem,
  postMemoryMaintenance,
  postMemoryPromote,
  postRegisterFolder,
  postReviewStep,
  putMemorySetting,
  putMemorySwitch,
  WriteRefused,
} from '@/services/api/writes';

/*
 * The memory write actions of apps/web (features/memory/server/actions.ts), under the same names so the ported views call
 * them unchanged. Each one checks its input, sends one request to the local server (services/api/writes.ts) and turns
 * the answer into the message the view shows. A view refreshes its reads after an `ok` result.
 */

/** Run one write and keep its message; a refusal or a transport error becomes `ok: false` with the reason. */
async function attempt<T extends ActionResult>(work: () => Promise<T>, fallback: string): Promise<T | ActionResult> {
  try {
    return await work();
  } catch (error) {
    return { ok: false, message: error instanceof WriteRefused ? error.message : failureMessage(error, fallback) };
  }
}

const MEMORY_ID = /^[0-9A-Za-z]{6,40}$/;
const REPO_ID = /^[\w.@-]{1,120}$/;

function invalid(message: string): ActionResult {
  return { ok: false, message };
}

export type MemoryTypeName = 'fact' | 'decision' | 'convention' | 'lesson' | 'fix' | 'preference';
type Scope = 'global' | 'repo';

export type BulkOp = 'approve' | 'reject' | 'pin' | 'unpin' | 'archive' | 'restore' | 'forget' | 'delete' | 'clear-proposal' | 'still-true';

export interface AddMemoryInput {
  text: string;
  type: MemoryTypeName;
  scope: Scope;
  workspace?: string | null;
  pending?: boolean;
}

export interface EditMemoryPatch {
  text?: string;
  type?: MemoryTypeName;
  scope?: Scope;
  workspace?: string;
  reason?: string;
}

export interface ImportInput {
  content: string;
  fileName?: string;
  format?: 'markdown' | 'acc-json' | 'agentmemory' | 'repo';
  scope?: Scope;
  type?: MemoryTypeName;
  workspace?: string;
}

export interface ImportPreview {
  format: string;
  counts: { create: number; merge: number; skip: number };
  warnings: string[];
  items: { action: 'create' | 'merge' | 'skip'; text: string; type: string; scope: string; workspace: string | null; reason?: string }[];
  shown: number;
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

export interface ReviewStepInput {
  workspace?: string;
  again?: boolean;
  startedAt?: string;
}

export type AutoReviewMode = 'off' | 'tag' | 'apply';

export async function addMemoryAction(input: AddMemoryInput): Promise<ActionResult & { id?: string }> {
  const text = input.text.trim();
  if (!text) return invalid('Write the memory first');
  if (text.length > 2000) return invalid('The memory is longer than 2000 characters');
  if (input.workspace && !REPO_ID.test(input.workspace)) return invalid('Invalid repo id');
  return attempt(async () => {
    const result = await postMemoryItem<{ id: string; action: 'created' | 'merged'; contradictions: number; review: number }>({
      op: 'add',
      text,
      type: input.type,
      scope: input.scope,
      workspace: input.workspace ?? null,
      pending: input.pending === true,
    });
    const note = result.contradictions
      ? ' It contradicts an active memory, so it waits in To review.'
      : result.review
        ? ' A similar memory exists; compare them in To review.'
        : '';
    return { ok: true, id: result.id, message: `${result.action === 'created' ? 'Memory added.' : 'Already known: merged into the existing memory.'}${note}` };
  }, 'Could not add the memory');
}

export async function editMemoryAction(id: string, patch: EditMemoryPatch): Promise<ActionResult> {
  if (!MEMORY_ID.test(id)) return invalid('Invalid memory id');
  return attempt(async () => {
    const result = await postMemoryItem<{ version: number }>({ op: 'edit', id, ...patch });
    return { ok: true, message: `Saved as version ${result.version}.` };
  }, 'Could not save the memory');
}

const BULK_VERB: Record<BulkOp, string> = {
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

/** One action on one or many memories. Stops at the first failure and tells which one; earlier ones stay done. */
export async function memoryBulkAction(op: BulkOp, ids: string[]): Promise<ActionResult> {
  if (ids.length === 0) return invalid('Pick at least one memory');
  if (ids.length > 200) return invalid('Pick at most 200 memories at a time');
  if (!ids.every((id) => MEMORY_ID.test(id))) return invalid('Invalid memory id');
  return attempt(async () => {
    const { count } = await postMemoryBulk(op, ids);
    return { ok: true, message: `${BULK_VERB[op]} ${count} ${count === 1 ? 'memory' : 'memories'}.` };
  }, 'Action failed');
}

export async function mergeMemoryAction(keepId: string, foldId: string): Promise<ActionResult> {
  if (!MEMORY_ID.test(keepId) || !MEMORY_ID.test(foldId)) return invalid('Invalid memory id');
  return attempt(async () => {
    await postMemoryItem({ op: 'merge', keep: keepId, fold: foldId });
    return { ok: true, message: 'Merged. The other memory is kept as superseded.' };
  }, 'Could not merge');
}

export async function restoreVersionAction(id: string, version: number): Promise<ActionResult> {
  if (!MEMORY_ID.test(id) || !Number.isInteger(version) || version < 1) return invalid('Invalid version');
  return attempt(async () => {
    const result = await postMemoryItem<{ version: number }>({ op: 'restore-version', id, version });
    return { ok: true, message: `Version ${version} restored as version ${result.version}.` };
  }, 'Could not restore the version');
}

/** The largest file the server takes in one request (its body cap is 1 MiB, JSON escaping included). */
const IMPORT_MAX = 900_000;

function importBody(input: ImportInput, mode: 'preview' | 'commit'): ({ mode: 'preview' | 'commit' } & Record<string, unknown>) | string {
  if (input.content.length > IMPORT_MAX) return 'The file is larger than the 900 KB the dashboard can send. Use acc memory import.';
  if (input.workspace && !REPO_ID.test(input.workspace)) return 'Invalid repo id';
  return { mode, ...input };
}

/** What an import would do. Writes nothing. `format: repo` reads AGENTS.md, rules and steering of the chosen repo. */
export async function previewImportAction(input: ImportInput): Promise<ActionResult & { preview?: ImportPreview }> {
  const body = importBody(input, 'preview');
  if (typeof body === 'string') return invalid(body);
  return attempt(async () => {
    const { preview } = await postMemoryImport<{ preview: ImportPreview }>(body);
    return { ok: true, message: `${preview.counts.create} to add, ${preview.counts.merge} already known, ${preview.counts.skip} skipped.`, preview };
  }, 'Could not read the file');
}

/** Write an import. The file is read again and planned again, so what is written is what the database looks like now. */
export async function commitImportAction(input: ImportInput): Promise<ActionResult> {
  const body = importBody(input, 'commit');
  if (typeof body === 'string') return invalid(body);
  return attempt(async () => {
    const { result } = await postMemoryImport<{ result: { created: number; merged: number; skipped: number } }>(body);
    return { ok: true, message: `Imported: ${result.created} added, ${result.merged} merged into existing, ${result.skipped} skipped.` };
  }, 'Import failed');
}

export async function scanGraphAction(): Promise<ActionResult> {
  return attempt(async () => {
    const result = await postMemoryMaintenance<{ workspaces: number; entities: number; edges: number; links: number }>({ op: 'scan-graph' });
    return { ok: true, message: `Scanned ${result.workspaces} repos: ${result.entities} entities, ${result.edges} edges, ${result.links} new memory links.` };
  }, 'Scan failed');
}

export async function setProfileAction(workspace: string, text: string | null): Promise<ActionResult> {
  if (!REPO_ID.test(workspace)) return invalid('Invalid repo id');
  if (text !== null && text.length > 2000) return invalid('The profile is longer than 2000 characters');
  return attempt(async () => {
    await postMemoryItem({ op: 'profile', workspace, text });
    return { ok: true, message: text?.trim() ? 'Profile saved. It stays through later scans.' : 'Hand-written profile removed.' };
  }, 'Could not save the profile');
}

function target(workspace: string): string | null {
  return workspace === '*' || REPO_ID.test(workspace) ? workspace : null;
}

/** Memory switches of one repo (`*` is every repo). */
export async function setMemorySwitchAction(workspace: string, key: 'enabled' | 'inject', on: boolean): Promise<ActionResult> {
  const where = target(workspace);
  if (!where) return invalid('Invalid repo id');
  return attempt(async () => {
    await putMemorySwitch(where, key, on);
    return { ok: true, message: `Memory ${key === 'inject' ? 'inject ' : ''}is ${on ? 'on' : 'off'} for ${where === '*' ? 'every repo' : where}.` };
  }, 'Could not change the switch');
}

/** "Only inject confirmed memories": one switch for every repo. The server rewrites the session-start blocks right away. */
export async function setConfirmedOnlyAction(on: boolean): Promise<ActionResult> {
  return attempt(async () => {
    await putMemorySwitch('*', 'confirmed_only', on);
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
  return attempt(async () => {
    await putMemorySwitch('*', 'vectors', on);
    return { ok: true, message: on ? 'Hybrid search is on. Memories are embedded in the background.' : 'Hybrid search is off. Search uses words only.' };
  }, 'Could not change the switch');
}

export async function purgeMemoryAction(): Promise<ActionResult> {
  return attempt(async () => {
    const result = await postMemoryMaintenance<{ memories: number; recalls: number }>({ op: 'purge' });
    return { ok: true, message: `Purged ${result.memories} forgotten memories and ${result.recalls} old recall rows.` };
  }, 'Purge failed');
}

const RESOLVED: Record<'replace' | 'keep-both' | 'keep-old' | 'merge', string> = {
  replace: 'Approved the new memory. The old one is kept as superseded.',
  'keep-both': 'Kept both memories.',
  'keep-old': 'Kept the old memory and archived the new one.',
  merge: 'Merged the new memory into the old one.',
};

/** Settle one pair in To review: the newer replaces the older, both stay, the older stays, or the newer is folded into it. */
export async function resolveConflictAction(conflictId: number, resolution: 'replace' | 'keep-both' | 'keep-old' | 'merge'): Promise<ActionResult> {
  if (!Number.isInteger(conflictId) || conflictId < 1) return invalid('Invalid pair');
  return attempt(async () => {
    await postMemoryItem({ op: 'resolve-conflict', conflictId, resolution });
    return { ok: true, message: RESOLVED[resolution] };
  }, 'Could not settle the pair');
}

/** Which CLI extracts memories for a repo (`*` is every repo): the tool of each session (`auto`), Kiro, Cursor or none. */
export async function setMemoryLlmAction(workspace: string, provider: 'auto' | 'kiro' | 'cursor' | 'off'): Promise<ActionResult> {
  const where = target(workspace);
  if (!where) return invalid('Invalid repo id');
  return attempt(async () => {
    await putMemorySetting(where, 'llm_provider', provider === 'auto' ? null : provider);
    return {
      ok: true,
      message: `Extraction for ${where === '*' ? 'every repo' : where}: ${provider === 'auto' ? 'the tool of each session' : provider === 'off' ? 'rules only' : provider}.`,
    };
  }, 'Could not change the setting');
}

function limitOf(limit: number | null): number | null | undefined {
  if (limit === null) return null;
  return Number.isInteger(limit) && limit >= 0 && limit <= 500 ? limit : undefined;
}

/** How many LLM extraction calls each tool may make per day (`null` goes back to the default of 20). */
export async function setMemoryLimitAction(workspace: string, limit: number | null): Promise<ActionResult> {
  const where = target(workspace);
  const value = limitOf(limit);
  if (!where || value === undefined) return invalid('Use a whole number from 0 to 500');
  return attempt(async () => {
    await putMemorySetting(where, 'daily_llm_limit', value);
    return { ok: true, message: value === null ? 'Back to the default limit.' : `Up to ${value} LLM calls per tool per day.` };
  }, 'Could not change the limit');
}

const AUTO_REVIEW_TEXT: Record<'inherit' | AutoReviewMode, string> = {
  inherit: 'follows the setting for all repos',
  off: 'is off',
  tag: 'tags pending memories and leaves them for you',
  apply: 'tags pending memories and applies the tags (approve, archive, rewrite, merge)',
};

/** Automatic review of the pending queue for a repo (`*` is every repo): off, tag only, or tag and apply. `inherit` follows the global row. */
export async function setAutoReviewAction(workspace: string, mode: 'inherit' | AutoReviewMode): Promise<ActionResult> {
  const where = target(workspace);
  if (!where) return invalid('Invalid repo id');
  return attempt(async () => {
    await putMemorySetting(where, 'auto_review', mode === 'inherit' ? null : mode);
    return { ok: true, message: `Automatic review for ${where === '*' ? 'every repo' : where} ${AUTO_REVIEW_TEXT[mode]}.` };
  }, 'Could not change the setting');
}

/** How many review calls each tool may make per day in the background (`null` goes back to the default of 20). */
export async function setReviewLimitAction(workspace: string, limit: number | null): Promise<ActionResult> {
  const where = target(workspace);
  const value = limitOf(limit);
  if (!where || value === undefined) return invalid('Use a whole number from 0 to 500');
  return attempt(async () => {
    await putMemorySetting(where, 'review_daily_limit', value);
    return { ok: true, message: value === null ? 'Back to the default review limit.' : `Up to ${value} automatic review calls per tool per day.` };
  }, 'Could not change the limit');
}

/**
 * Write a rule or skill draft from a memory seen in several sessions. The draft is switched off; the memory is archived and
 * linked to it once the draft is turned on. The registry is the one the server runs with.
 */
export async function promoteMemoryAction(id: string, kind: 'rule' | 'skill'): Promise<ActionResult & { path?: string }> {
  if (!MEMORY_ID.test(id)) return invalid('Invalid memory id');
  return attempt(async () => {
    const { path } = await postMemoryPromote(id, kind);
    return {
      ok: true,
      path,
      message: `Wrote ${path}. It is switched off: review it, then turn it on in the Library. The memory stays active until you turn it on, then it is archived and linked to it.`,
    };
  }, 'Could not write the draft');
}

/** "Not now" on a promotion suggestion: it is not suggested again. The memory stays as it is. */
export async function dismissPromotionAction(id: string): Promise<ActionResult> {
  if (!MEMORY_ID.test(id)) return invalid('Invalid memory id');
  return attempt(async () => {
    await postMemoryMaintenance({ op: 'dismiss-promotion', id });
    return { ok: true, message: 'Not suggested again.' };
  }, 'Could not dismiss the suggestion');
}

/**
 * Register the repo around a folder that imported sessions ran in, give it those sessions, and read them with the rule tier now.
 * The LLM tier waits for the normal tick and its daily limits. Nothing is written inside the folder.
 */
export async function registerUnassignedAction(folder: string): Promise<ActionResult> {
  if (!folder || folder.length > 1000) return invalid('Invalid folder');
  return attempt(async () => {
    const result = await postRegisterFolder<{ created: boolean; workspace: string; assigned: number; extracted: { sessions: number; created: number } }>(
      folder
    );
    return {
      ok: true,
      message: `${result.created ? 'Registered' : 'Added to'} ${result.workspace}: ${result.assigned} sessions assigned. The rules read ${result.extracted.sessions} now (${result.extracted.created} new memories); the LLM pass is queued.`,
    };
  }, 'Could not register the folder');
}

const REVIEW_STOPPED: Record<string, string> = {
  limit: 'The daily LLM limit is reached. Raise it in Settings → Memory or try tomorrow.',
  capped: 'The call cap of this run is reached.',
  unavailable: 'The CLI is not installed or not logged in.',
  off: 'LLM is off for this repo (Settings → Memory).',
  error: 'The CLI call failed.',
};

interface ReviewAnswer {
  total: number;
  usage: ReviewStep['usage'];
  step: { status: string; remaining: number; reviewed?: number; dropped?: number; provider?: string; error?: string; tags?: ReviewStep['tags'] };
}

/**
 * One LLM call of the review (up to 25 pending memories). The page calls it again until `remaining` is 0, which gives it
 * progress to show and a way to stop. The LLM only tags: no status changes here. Counts against the daily LLM limit.
 */
export async function reviewStepAction(input: ReviewStepInput): Promise<ReviewStep> {
  if (input.workspace && !REPO_ID.test(input.workspace)) return invalid('Invalid repo id');
  return attempt(async (): Promise<ReviewStep> => {
    const { total, usage, step } = await postReviewStep<ReviewAnswer>(input);
    const base = { total, usage, remaining: step.remaining };
    if (step.status === 'ok')
      return {
        ok: true,
        ...base,
        status: 'ok',
        reviewed: step.reviewed,
        dropped: step.dropped,
        tags: step.tags,
        message: `${step.reviewed ?? 0} tagged by ${step.provider ?? 'the LLM'}${step.dropped ? `, ${step.dropped} answers dropped` : ''}.`,
      };
    if (step.status === 'done') return { ok: true, ...base, status: 'done', reviewed: 0, message: 'Nothing is waiting for a review.' };
    const why = (step.status === 'unavailable' || step.status === 'error') && step.error ? step.error : REVIEW_STOPPED[step.status];
    return { ok: false, ...base, status: step.status, message: why ?? `Stopped: ${step.status}.` };
  }, 'Review failed');
}

/** Apply the rewrite or the merge the LLM proposed for one memory. The memory stays pending (a rewrite) or is folded into its target (a merge). */
export async function applyReviewAction(id: string): Promise<ActionResult> {
  if (!MEMORY_ID.test(id)) return invalid('Invalid memory id');
  return attempt(async () => {
    const result = await postMemoryMaintenance<{ id: string }>({ op: 'apply-review', id });
    return { ok: true, message: result.id === id ? 'Rewritten. It still waits for your approval.' : 'Merged into the other memory.' };
  }, 'Could not apply the review');
}
