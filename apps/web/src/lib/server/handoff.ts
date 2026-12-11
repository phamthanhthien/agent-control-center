import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { ingestNow } from '@acc/cli';
import {
  closeDatabase,
  openDatabase,
  readHandoffSwitchesCore,
  readRepoHandoffCore,
  readSessionHandoffCore,
  readThreadsCore,
  toCard,
  type AccDatabase,
  type HandoffCard,
  type HandoffCardData,
  type HandoffStatus,
  type HandoffSwitches,
  type ThreadsData,
} from '@acc/db';
import { measureHandoffIngest, type HandoffIngestMeasurement } from './handoff-ingest-measurement';
import { measureHandoffRead, type HandoffReadMeasurement } from './handoff-read-measurement';
import { readViaServer } from './read-mode';

/*
 * Read helpers for the Handoff card, the Threads page and the Privacy switches. Server only.
 * Shaping lives in @acc/db (`sessions/handoff-views.ts`) so the local server answers with the same payload.
 * PRIVACY: nothing here leaves the machine.
 */

export type { HandoffStatus, HandoffCard, HandoffCardData, HandoffSwitches, ThreadsData };
export { toCard };

function accHome(): string {
  return process.env.ACC_HOME ?? path.join(homedir(), '.acc');
}

function withDb<T>(operation: HandoffReadMeasurement['operation'], fn: (db: AccDatabase) => T, fallback: T): T {
  return measureHandoffRead(operation, (state) => {
    const file = path.join(accHome(), 'acc.db');
    if (!existsSync(file)) {
      state.fallback = true;
      return fallback;
    }
    state.connections++;
    const db = openDatabase(file);
    try {
      return fn(db);
    } catch {
      state.fallback = true;
      return fallback;
    } finally {
      closeDatabase(db);
    }
  });
}

function freshen(operation: HandoffIngestMeasurement['operation']): void {
  try {
    measureHandoffIngest(operation, () => ingestNow({ autoPrune: false }));
  } catch {
    // The spool may be locked by a CLI run. Read what is stored.
  }
}

function sessionHandoffDirect(sessionId: string, workspaceId: string): HandoffCard {
  return withDb<HandoffCard>('handoff.session', (db) => readSessionHandoffCore(db, sessionId, workspaceId), { state: 'none', workspace: workspaceId });
}

function repoHandoffDirect(workspaceId: string): HandoffCard {
  return withDb<HandoffCard>('handoff.repo', (db) => readRepoHandoffCore(db, workspaceId), { state: 'none', workspace: workspaceId });
}

function threadsDirect(): ThreadsData {
  return withDb<ThreadsData>('handoff.threads', (db) => readThreadsCore(db), { nowMs: Date.now(), threads: [] });
}

/** The handoff the session belongs to, for the session page. */
export function readSessionHandoff(sessionId: string, workspaceId: string): HandoffCard {
  freshen('handoff.session');
  return sessionHandoffDirect(sessionId, workspaceId);
}

/** The newest thread of a repo, for the repo page. */
export function readRepoHandoff(workspaceId: string): HandoffCard {
  freshen('handoff.repo');
  return repoHandoffDirect(workspaceId);
}

/** Every thread, newest first. The page puts the open ones (not ended) on top. */
export function readThreads(): ThreadsData {
  freshen('handoff.threads');
  return threadsDirect();
}

export function readHandoffSwitches(): HandoffSwitches {
  return withDb<HandoffSwitches>('handoff.switches', (db) => readHandoffSwitchesCore(db), {
    enabled: true,
    inject: false,
    summarizeTool: 'kiro',
    repos: [],
  });
}

/*
 * What the pages call. The spool is freshened first, exactly as the direct reads do; then ACC_READ_MODE=server asks
 * the local server and any miss falls back to a direct read.
 */

export async function loadSessionHandoff(sessionId: string, workspaceId: string): Promise<HandoffCard> {
  freshen('handoff.session');
  const served = await readViaServer<HandoffCard>((client) =>
    client.api.v1.handoffs.repos[':id'].sessions[':session'].$get({ param: { id: workspaceId, session: sessionId } })
  );
  return served ?? sessionHandoffDirect(sessionId, workspaceId);
}

export async function loadRepoHandoff(workspaceId: string): Promise<HandoffCard> {
  freshen('handoff.repo');
  const served = await readViaServer<HandoffCard>((client) => client.api.v1.handoffs.repos[':id'].$get({ param: { id: workspaceId } }));
  return served ?? repoHandoffDirect(workspaceId);
}

export async function loadThreads(): Promise<ThreadsData> {
  freshen('handoff.threads');
  const served = await readViaServer<ThreadsData>((client) => client.api.v1.threads.$get());
  return served ?? threadsDirect();
}

export async function loadHandoffSwitches(): Promise<HandoffSwitches> {
  const served = await readViaServer<HandoffSwitches>((client) => client.api.v1.handoffs.switches.$get());
  return served ?? readHandoffSwitches();
}
