import type { AccDatabase } from '../client.js';
import { addMemoryChecked, resolveConflict, type Resolution } from './extract/conflicts.js';
import { ReviewError } from './extract/review.js';
import { setManualProfile } from './graph.js';
import { editMemory, mergeMemories, restoreVersion } from './store.js';
import { MemoryError, type MemoryScope, type MemoryType } from './types.js';

/** One write on a single memory item, a pair in To review, or a repo profile. Already validated by the caller. */
export type MemoryItemOp =
  | { op: 'add'; text: string; type: MemoryType; scope: MemoryScope; workspace: string | null; pending: boolean }
  | { op: 'edit'; id: string; text?: string; type?: MemoryType; scope?: MemoryScope; workspace?: string; reason?: string }
  | { op: 'merge'; keep: string; fold: string }
  | { op: 'restore-version'; id: string; version: number }
  | { op: 'resolve-conflict'; conflictId: number; resolution: Resolution }
  | { op: 'profile'; workspace: string; text: string | null };

export type MemoryItemResult =
  | { op: 'add'; id: string; action: 'created' | 'merged'; contradictions: number; review: number }
  | { op: 'edit'; version: number }
  | { op: 'restore-version'; version: number }
  | { op: 'merge' | 'resolve-conflict' | 'profile' };

/** Run one memory item write. Throws MemoryError or ReviewError when the database refuses it. */
export function applyMemoryItemOp(db: AccDatabase, change: MemoryItemOp): MemoryItemResult {
  switch (change.op) {
    case 'add': {
      const result = addMemoryChecked(db, {
        text: change.text,
        type: change.type,
        scope: change.scope,
        workspace: change.workspace,
        method: 'user',
        status: change.pending ? 'pending' : 'active',
      });
      return { op: 'add', id: result.memory.id, action: result.action, contradictions: result.contradictions, review: result.review };
    }
    case 'edit': {
      const memory = editMemory(
        db,
        change.id,
        { text: change.text, type: change.type, scope: change.scope, workspace: change.workspace },
        { reason: change.reason }
      );
      return { op: 'edit', version: memory.version };
    }
    case 'merge':
      mergeMemories(db, change.keep, change.fold);
      return { op: 'merge' };
    case 'restore-version':
      return { op: 'restore-version', version: restoreVersion(db, change.id, change.version).version };
    case 'resolve-conflict':
      resolveConflict(db, change.conflictId, change.resolution);
      return { op: 'resolve-conflict' };
    case 'profile':
      setManualProfile(db, change.workspace, change.text);
      return { op: 'profile' };
  }
}

/** Like applyMemoryItemOp, but a refusal of the database comes back as a message instead of a throw. */
export function runMemoryItemOp(db: AccDatabase, change: MemoryItemOp): { ok: true; result: MemoryItemResult } | { ok: false; message: string } {
  try {
    return { ok: true, result: applyMemoryItemOp(db, change) };
  } catch (error) {
    if (error instanceof MemoryError || error instanceof ReviewError) return { ok: false, message: error.message };
    throw error;
  }
}
