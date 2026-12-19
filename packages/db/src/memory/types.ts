export const MEMORY_TYPES = ['decision', 'fix', 'convention', 'lesson', 'fact'] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];
export const MEMORY_SCOPES = ['global', 'repo'] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];
export const MEMORY_STATUSES = ['active', 'pending', 'archived', 'superseded', 'forgotten'] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];
/** How a memory came to exist (spec §2). */
export const MEMORY_METHODS = ['user', 'agent', 'auto-rule', 'llm', 'import', 'home'] as const;
export type MemoryMethod = (typeof MEMORY_METHODS)[number];
export type ChangedBy = 'user' | 'agent' | 'merge' | 'llm' | 'import' | 'rule';

/** A memory is one self-contained sentence of at most 300 characters (spec §2). */
export const MEMORY_TEXT_MAX = 300;
/** Forgotten memories are purged after 30 days (spec §8.5). */
export const FORGET_RETENTION_DAYS = 30;
/** Recall log rows are kept 90 days (spec §9). */
export const RECALL_RETENTION_DAYS = 90;

export interface MemoryRow {
  id: string;
  text: string;
  type: MemoryType;
  scope: MemoryScope;
  originWorkspace: string | null;
  status: MemoryStatus;
  confidence: number;
  strength: number;
  count: number;
  pinned: boolean;
  stale: boolean;
  conflict: boolean;
  version: number;
  originMethod: MemoryMethod;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
  supersededBy: string | null;
  forgottenAt: string | null;
  deleteProposedAt: string | null;
}

export interface MemoryVersionRow {
  memoryId: string;
  version: number;
  text: string;
  type: MemoryType;
  scope: MemoryScope;
  changedBy: ChangedBy;
  reason: string | null;
  createdAt: string;
}

export interface MemorySourceRow {
  id: number;
  memoryId: string;
  sessionId: string | null;
  turnIndex: number | null;
  eventId: string | null;
  method: string;
  /** True once the session left the 30-day content window. The memory stays, the link does not. */
  expired: boolean;
  createdAt: string;
  /** Joined from `agent_sessions` while the session still exists. */
  session?: { targetId: string; workspaceId: string; startedAt: string } | null;
}

export interface MemoryRecallRow {
  id: number;
  memoryId: string;
  sessionId: string | null;
  path: string;
  rank: number | null;
  score: number | null;
  createdAt: string;
}

export interface MemoryEntityRow {
  id: string;
  kind: string;
  name: string;
  workspace: string;
}

export type MemoryErrorCode = 'not_found' | 'invalid' | 'duplicate' | 'state';

export class MemoryError extends Error {
  constructor(
    readonly code: MemoryErrorCode,
    message: string,
    /** For `duplicate`: the id of the memory that already says the same. */
    readonly existingId?: string
  ) {
    super(message);
    this.name = 'MemoryError';
  }
}

export function isMemoryType(value: unknown): value is MemoryType {
  return typeof value === 'string' && (MEMORY_TYPES as readonly string[]).includes(value);
}

export function isMemoryScope(value: unknown): value is MemoryScope {
  return value === 'global' || value === 'repo';
}

export function isMemoryStatus(value: unknown): value is MemoryStatus {
  return typeof value === 'string' && (MEMORY_STATUSES as readonly string[]).includes(value);
}
