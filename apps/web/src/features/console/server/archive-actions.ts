'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { sharedAcpManager } from '@acc/acp';
import { acpEnabled, ACP_OFF_MESSAGE } from '@acc/cli';
import { archiveSessions, closeDatabase, deleteSessions, descendantsOf, openDatabase, unarchiveSessions } from '@acc/db';
import { homedir } from 'node:os';
import path from 'node:path';
import { assertLocalRequest } from '@/lib/server/local';
import { writeViaServerJson } from '@/lib/server/write-mode';

/* Archive, restore and delete for the sessions of the Agents page. The rules live in @acc/db (`sessions/archive.ts`). */

export interface ArchiveResult {
  ok: boolean;
  message: string;
  /** How many sessions changed. */
  count: number;
  /** Ids that were kept, with the reason in words. */
  kept: { id: string; reason: string }[];
}

const idsSchema = z
  .array(z.string().regex(/^[\w-]{1,64}$/))
  .min(1)
  .max(200);
const home = () => process.env.ACC_HOME ?? path.join(homedir(), '.acc');
const REASON = {
  live: 'It is still running. Stop it first.',
  worktree: 'Its worktree is still active or kept. Merge or discard it first.',
  unknown: 'It is not an Agents-page session.',
} as const;

function withWritableDb<T>(fn: (db: ReturnType<typeof openDatabase>) => T): T {
  const db = openDatabase(path.join(home(), 'acc.db'));
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

async function guard(ids: unknown): Promise<{ ok: true; ids: string[] } | { ok: false; result: ArchiveResult }> {
  await assertLocalRequest();
  if (!acpEnabled()) return { ok: false, result: { ok: false, message: ACP_OFF_MESSAGE, count: 0, kept: [] } };
  const parsed = idsSchema.safeParse(ids);
  if (!parsed.success) return { ok: false, result: { ok: false, message: 'The request is not valid', count: 0, kept: [] } };
  return { ok: true, ids: [...new Set(parsed.data)] };
}

const failed = (error: unknown): ArchiveResult => ({ ok: false, message: error instanceof Error ? error.message : 'The request failed', count: 0, kept: [] });

/** Archive or restore through the local server when ACC_WRITE_MODE=server. Null means the caller writes directly. */
async function archiveViaServer(op: 'archive' | 'unarchive', ids: string[]): Promise<number | null> {
  const answer = await writeViaServerJson<{ status: string; count?: number }>((client) => client.api.v1.sessions.archive.$post({ json: { op, ids } }));
  return answer?.status === 'ok' && typeof answer.count === 'number' ? answer.count : null;
}

/** Hide sessions from the Agents list. A session that is still running can be archived: it only leaves the list. */
export async function archiveAgentSessions(ids: string[]): Promise<ArchiveResult> {
  try {
    const checked = await guard(ids);
    if (!checked.ok) return checked.result;
    const count = (await archiveViaServer('archive', checked.ids)) ?? withWritableDb((db) => archiveSessions(db, checked.ids));
    revalidatePath('/console');
    return { ok: true, message: `Archived ${count} sessions`, count, kept: [] };
  } catch (error) {
    return failed(error);
  }
}

export async function unarchiveAgentSessions(ids: string[]): Promise<ArchiveResult> {
  try {
    const checked = await guard(ids);
    if (!checked.ok) return checked.result;
    const count = (await archiveViaServer('unarchive', checked.ids)) ?? withWritableDb((db) => unarchiveSessions(db, checked.ids));
    revalidatePath('/console');
    return { ok: true, message: `Restored ${count} sessions`, count, kept: [] };
  } catch (error) {
    return failed(error);
  }
}

type DeleteAnswer = { deleted: string[]; refused: { id: string; reason: keyof typeof REASON }[] };

/** Delete through the local server when ACC_WRITE_MODE=server; falls back to the direct database write. */
async function deleteViaServer(ids: string[]): Promise<DeleteAnswer> {
  if (ids.length > 0) {
    const answer = await writeViaServerJson<{ status: string } & Partial<DeleteAnswer>>((client) => client.api.v1.sessions.delete.$post({ json: { ids } }));
    if (answer?.status === 'ok' && Array.isArray(answer.deleted) && Array.isArray(answer.refused)) return { deleted: answer.deleted, refused: answer.refused };
  }
  const done = withWritableDb((db) => deleteSessions(db, home(), ids));
  return { deleted: done.deleted, refused: done.refused };
}

/** How many children (and theirs) the sessions have, so the confirm dialog can ask about them. */
export async function countSessionChildren(ids: string[]): Promise<ArchiveResult> {
  try {
    const checked = await guard(ids);
    if (!checked.ok) return checked.result;
    const count = withWritableDb((db) => descendantsOf(db, checked.ids).length);
    return { ok: true, message: '', count, kept: [] };
  } catch (error) {
    return failed(error);
  }
}

/**
 * Delete sessions and everything recorded for them. A session this server runs is refused here, before the database is asked:
 * the person stops it first.
 */
export async function deleteAgentSessions(input: { ids: string[]; withChildren?: boolean }): Promise<ArchiveResult> {
  try {
    const checked = await guard(input?.ids);
    if (!checked.ok) return checked.result;
    const manager = sharedAcpManager();
    const { wanted, running } = withWritableDb((db) => {
      const all = input.withChildren ? [...new Set([...checked.ids, ...descendantsOf(db, checked.ids)])] : checked.ids;
      return { wanted: all, running: all.filter((id) => manager.get(id)) };
    });
    const rest = wanted.filter((id) => !running.includes(id));
    const done = await deleteViaServer(rest);
    const result = { deleted: done.deleted, refused: [...running.map((id) => ({ id, reason: 'live' as const })), ...done.refused] };
    revalidatePath('/console');
    revalidatePath('/sessions');
    const kept = result.refused.map((item) => ({ id: item.id, reason: REASON[item.reason] }));
    return {
      ok: result.deleted.length > 0 || kept.length === 0,
      message: kept.length > 0 ? `Deleted ${result.deleted.length} sessions, kept ${kept.length}` : `Deleted ${result.deleted.length} sessions`,
      count: result.deleted.length,
      kept,
    };
  } catch (error) {
    return failed(error);
  }
}
