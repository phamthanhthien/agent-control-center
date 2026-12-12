import type { AccDatabase } from '../client.js';
import { scanAndStoreGraph } from './graph.js';
import { dismissPromotion } from './promote.js';
import { applyReview, ReviewError } from './extract/review.js';
import { purgeForgotten } from './store.js';
import { MemoryError } from './types.js';

/** One database-only memory maintenance write. Already validated by the caller. */
export type MemoryMaintenanceOp = { op: 'purge' } | { op: 'scan-graph' } | { op: 'dismiss-promotion'; id: string } | { op: 'apply-review'; id: string };

export type MemoryMaintenanceResult =
  | { op: 'purge'; memories: number; recalls: number }
  | { op: 'scan-graph'; workspaces: number; entities: number; edges: number; links: number }
  | { op: 'dismiss-promotion' }
  | { op: 'apply-review'; id: string };

/** Run one maintenance write. Throws MemoryError or ReviewError when the database refuses it. */
export function applyMemoryMaintenanceOp(db: AccDatabase, change: MemoryMaintenanceOp): MemoryMaintenanceResult {
  switch (change.op) {
    case 'purge': {
      const result = purgeForgotten(db);
      return { op: 'purge', memories: result.memories, recalls: result.recalls };
    }
    case 'scan-graph': {
      const result = scanAndStoreGraph(db);
      return { op: 'scan-graph', workspaces: result.workspaces.length, entities: result.entities, edges: result.edges, links: result.links };
    }
    case 'dismiss-promotion':
      dismissPromotion(db, change.id);
      return { op: 'dismiss-promotion' };
    case 'apply-review':
      return { op: 'apply-review', id: applyReview(db, change.id).id };
  }
}

/** Like applyMemoryMaintenanceOp, but a refusal of the database comes back as a message instead of a throw. */
export function runMemoryMaintenanceOp(
  db: AccDatabase,
  change: MemoryMaintenanceOp
): { ok: true; result: MemoryMaintenanceResult } | { ok: false; message: string } {
  try {
    return { ok: true, result: applyMemoryMaintenanceOp(db, change) };
  } catch (error) {
    if (error instanceof MemoryError || error instanceof ReviewError) return { ok: false, message: error.message };
    throw error;
  }
}
