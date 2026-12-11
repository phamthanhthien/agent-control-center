import type { MemoryListResponse, MemoryRow } from '@acc/server-client/browser';
import type { StatusKind } from '@/components/common/StatusBadge';
import type { MemoryTab } from './memory-search';

type Counts = MemoryListResponse['counts'];

/** Chip colour of a memory status: confirmed is green, waiting is amber, retired ones are grey. */
export function memoryStatusKind(status: MemoryRow['status']): StatusKind {
  if (status === 'active') return 'synced';
  if (status === 'pending') return 'drift';
  if (status === 'forgotten') return 'error';
  return 'disabled';
}

/** The number next to a tab. The recall log has no count. */
export function memoryTabCount(counts: Counts, tab: MemoryTab): number | null {
  if (tab === 'all') return counts.active + counts.pending;
  if (tab === 'review') return counts.review;
  if (tab === 'archive') return counts.archived + counts.superseded + counts.forgotten;
  return null;
}

/** Memory ids are long; the first 8 characters name one in a list. */
export function shortMemoryId(id: string): string {
  return id.slice(0, 8);
}

/** Share of a limit used today, 0 to 100. A limit of 0 means nothing is allowed, so any use is full. */
export function usagePercent(used: number, limit: number): number {
  if (limit <= 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.round((used / limit) * 100));
}
