import type { AccDatabase } from '../client.js';
import {
  acknowledgeStale,
  approveMemory,
  archiveMemory,
  clearDeletionProposal,
  deleteMemory,
  forgetMemory,
  pinMemory,
  rejectMemory,
  restoreMemory,
} from './store.js';

export const MEMORY_BULK_OPS = ['approve', 'reject', 'pin', 'unpin', 'archive', 'restore', 'forget', 'delete', 'clear-proposal', 'still-true'] as const;
export type MemoryBulkOp = (typeof MEMORY_BULK_OPS)[number];

/** One action on many memories. Stops at the first failure (it throws); earlier ones stay done. Returns how many were done. */
export function applyMemoryBulk(db: AccDatabase, op: MemoryBulkOp, ids: readonly string[]): number {
  let count = 0;
  for (const id of ids) {
    if (op === 'approve') approveMemory(db, id);
    else if (op === 'reject') rejectMemory(db, id);
    else if (op === 'pin') pinMemory(db, id, true);
    else if (op === 'unpin') pinMemory(db, id, false);
    else if (op === 'archive') archiveMemory(db, id);
    else if (op === 'restore') restoreMemory(db, id);
    else if (op === 'forget') forgetMemory(db, id);
    else if (op === 'clear-proposal') clearDeletionProposal(db, id);
    else if (op === 'still-true') acknowledgeStale(db, id);
    else deleteMemory(db, id);
    count += 1;
  }
  return count;
}
