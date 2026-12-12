import type {
  MemoryDetailResponse,
  MemoryExportResponse,
  MemoryListResponse,
  MemoryQuery,
  MemorySettingsResponse,
  RepoMemoryResponse,
  SessionRecallsResponse,
} from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/memory/list: one tab of memories with the URL filters (50 per page). */
export function getMemoryList(query: MemoryQuery, signal?: AbortSignal): Promise<MemoryListResponse> {
  return unwrap<MemoryListResponse>(api().api.v1.memory.list.$get({ query }, { init: { signal } }));
}

/** GET /api/v1/memory/items/:id: one memory with versions, sources, recalls and related memories. */
export function getMemoryItem(id: string, signal?: AbortSignal): Promise<MemoryDetailResponse> {
  return unwrap<MemoryDetailResponse>(api().api.v1.memory.items[':id'].$get({ param: { id } }, { init: { signal } }));
}

/** GET /api/v1/memory/repos/:id: what an agent working in this repo sees. */
export function getRepoMemory(id: string, signal?: AbortSignal): Promise<RepoMemoryResponse> {
  return unwrap<RepoMemoryResponse>(api().api.v1.memory.repos[':id'].$get({ param: { id } }, { init: { signal } }));
}

/** GET /api/v1/memory/settings: extraction switches, today's LLM calls against the limits, and the last runs. */
export function getMemorySettings(signal?: AbortSignal): Promise<MemorySettingsResponse> {
  return unwrap<MemorySettingsResponse>(api().api.v1.memory.settings.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/memory/sessions/:id/recalls: the memories a session was handed. */
export function getSessionRecalls(sessionId: string, signal?: AbortSignal): Promise<SessionRecallsResponse> {
  return unwrap<SessionRecallsResponse>(api().api.v1.memory.sessions[':id'].recalls.$get({ param: { id: sessionId } }, { init: { signal } }));
}

/** GET /api/v1/memory/export: the export body as text. Forgotten memories are never in it. */
export function getMemoryExport(options: { format: 'json' | 'md'; repo?: string; all?: boolean }): Promise<MemoryExportResponse> {
  const query: Record<string, string> = { format: options.format };
  if (options.repo) query.repo = options.repo;
  if (options.all) query.all = '1';
  return unwrap<MemoryExportResponse>(api().api.v1.memory.export.$get({ query }));
}
