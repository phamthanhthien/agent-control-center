/* eslint-disable @typescript-eslint/no-unused-vars -- the stubs keep the signatures of the apps/web actions */
import type { ActionResult } from '@/services/api/types';

/*
 * The write actions of apps/web (features/memory/server/actions.ts), under the same names so the ported views call them
 * unchanged. @acc/server has no memory write route yet (its memory routes are reads and the export), so each action
 * answers `ok: false` with the CLI or apps/web as the way to do it. Wire an action to its route here when one exists.
 */

const UNAVAILABLE = 'Memory changes are not available in this dashboard yet. Use the acc CLI or the legacy dashboard.';

async function unavailable(): Promise<ActionResult> {
  return { ok: false, message: UNAVAILABLE };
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

export const addMemoryAction = (_input: AddMemoryInput): Promise<ActionResult & { id?: string }> => unavailable();
export const editMemoryAction = (_id: string, _patch: EditMemoryPatch): Promise<ActionResult> => unavailable();
export const memoryBulkAction = (_op: BulkOp, _ids: string[]): Promise<ActionResult> => unavailable();
export const mergeMemoryAction = (_keepId: string, _foldId: string): Promise<ActionResult> => unavailable();
export const restoreVersionAction = (_id: string, _version: number): Promise<ActionResult> => unavailable();
export const previewImportAction = (_input: ImportInput): Promise<ActionResult & { preview?: ImportPreview }> => unavailable();
export const commitImportAction = (_input: ImportInput): Promise<ActionResult> => unavailable();
export const scanGraphAction = (): Promise<ActionResult> => unavailable();
export const setProfileAction = (_workspace: string, _text: string | null): Promise<ActionResult> => unavailable();
export const setMemorySwitchAction = (_workspace: string, _key: 'enabled' | 'inject', _on: boolean): Promise<ActionResult> => unavailable();
export const setConfirmedOnlyAction = (_on: boolean): Promise<ActionResult> => unavailable();
export const setVectorsAction = (_on: boolean): Promise<ActionResult> => unavailable();
export const purgeMemoryAction = (): Promise<ActionResult> => unavailable();
export const resolveConflictAction = (_conflictId: number, _resolution: 'replace' | 'keep-both' | 'keep-old' | 'merge'): Promise<ActionResult> => unavailable();
export const setMemoryLlmAction = (_workspace: string, _provider: 'auto' | 'kiro' | 'cursor' | 'off'): Promise<ActionResult> => unavailable();
export const setMemoryLimitAction = (_workspace: string, _limit: number | null): Promise<ActionResult> => unavailable();
export const setAutoReviewAction = (_workspace: string, _mode: 'inherit' | AutoReviewMode): Promise<ActionResult> => unavailable();
export const setReviewLimitAction = (_workspace: string, _limit: number | null): Promise<ActionResult> => unavailable();
export const promoteMemoryAction = (_id: string, _kind: 'rule' | 'skill'): Promise<ActionResult & { path?: string }> => unavailable();
export const dismissPromotionAction = (_id: string): Promise<ActionResult> => unavailable();
export const registerUnassignedAction = (_folder: string): Promise<ActionResult> => unavailable();
export const reviewStepAction = (_input: ReviewStepInput): Promise<ReviewStep> => unavailable();
export const applyReviewAction = (_id: string): Promise<ActionResult> => unavailable();
