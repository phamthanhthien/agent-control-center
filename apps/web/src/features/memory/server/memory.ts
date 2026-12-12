import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  MEMORY_PAGE_SIZE,
  closeDatabase,
  openDatabase,
  readMemoryDetail as readMemoryDetailCore,
  readMemoryList as readMemoryListCore,
  readMemorySettings as readMemorySettingsCore,
  readRepoMemory as readRepoMemoryCore,
  readSessionRecalls as readSessionRecallsCore,
  type AccDatabase,
  type MemoryDetailData,
  type MemoryListData,
  type MemoryParams,
  type MemorySettingsData,
  type RepoMemoryData,
  type SessionRecalls,
  type ViewState,
} from '@acc/db';

import { MEMORY_TABS, type MemoryTab } from '@/features/memory/lib/memory-shared';
import { readViaServer } from '@/lib/server/read-mode';
import { measureMemoryRead, type MemoryReadMeasurement } from './memory-read-measurement';

/* Read helpers for the Memory pages and the repo Memory tab. Server only. PRIVACY: nothing leaves the machine.
   The shaping lives in @acc/db (memory/views) so the local server serves the same data; ACC_READ_MODE=server asks it first. */

export { MEMORY_TABS, type MemoryTab };
export const PAGE_SIZE = MEMORY_PAGE_SIZE;
export type {
  GraphRepoSummary,
  GraphTabData,
  MemoryDetailData,
  MemoryListData,
  MemoryParams,
  MemoryRepoSetting,
  MemorySettingsData,
  PromotedView,
  RepoMemoryData,
  ReviewData,
  ReviewView,
  UsedByAgentsData,
  VersionView,
} from '@acc/db';

function accHome(): string {
  return process.env.ACC_HOME ?? path.join(homedir(), '.acc');
}

function withDb<T>(operation: MemoryReadMeasurement['operation'], fn: (db: AccDatabase | null, state: ViewState) => T): T {
  return measureMemoryRead(operation, (state) => {
    const file = path.join(accHome(), 'acc.db');
    const view: ViewState = { fallback: false };
    if (!existsSync(file)) {
      state.fallback = true;
      return fn(null, view);
    }
    state.connections += 1;
    const db = openDatabase(file);
    try {
      const result = fn(db, view);
      if (view.fallback) state.fallback = true;
      return result;
    } catch {
      state.fallback = true;
      return fn(null, view);
    } finally {
      closeDatabase(db);
    }
  });
}

/** Query string for the server routes: only the filters that are set. */
function queryOf(params: MemoryParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) if (typeof value === 'string' && value !== '') out[key] = value;
  return out;
}

/** The /memory page: one tab of memories, with the filters from the URL. */
export async function readMemoryList(params: MemoryParams): Promise<MemoryListData> {
  const served = await readViaServer<MemoryListData>((client) => client.api.v1.memory.list.$get({ query: queryOf(params) }));
  if (served && Array.isArray(served.rows)) return served;
  return withDb('memory.list', (db, state) => readMemoryListCore(db, params, state));
}

/** One memory with its versions (and diffs), sources, entities, recalls and related memories. */
export async function readMemoryDetail(id: string): Promise<MemoryDetailData | null> {
  const served = await readViaServer<MemoryDetailData>((client) => client.api.v1.memory.items[':id'].$get({ param: { id } }));
  if (served && served.memory) return served;
  return withDb('memory.detail', (db, state) => readMemoryDetailCore(db, id, state));
}

export async function readRepoMemory(workspace: string): Promise<RepoMemoryData> {
  const served = await readViaServer<RepoMemoryData>((client) => client.api.v1.memory.repos[':id'].$get({ param: { id: workspace } }));
  if (served && Array.isArray(served.rows)) return served;
  return withDb('memory.repo', (db, state) => readRepoMemoryCore(db, workspace, state));
}

/** Extraction switches, today's LLM calls against the limits, and the last runs. */
export async function readMemorySettings(): Promise<MemorySettingsData> {
  const served = await readViaServer<MemorySettingsData>((client) => client.api.v1.memory.settings.$get());
  if (served && Array.isArray(served.repos)) return served;
  return withDb('memory.settings', (db, state) => readMemorySettingsCore(db, accHome(), state));
}

/** Memories handed to one session (hook at session start, first prompt, memory_search, 
esume_context), newest first. */
export async function readSessionRecalls(sessionId: string): Promise<SessionRecalls> {
  const served = await readViaServer<SessionRecalls>((client) => client.api.v1.memory.sessions[':id'].recalls.$get({ param: { id: sessionId } }));
  if (served && Array.isArray(served.rows)) return served;
  return withDb('memory.recalls', (db, state) => readSessionRecallsCore(db, sessionId, state));
}
