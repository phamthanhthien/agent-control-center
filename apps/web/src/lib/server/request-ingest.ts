import 'server-only';
import { homedir } from 'node:os';
import path from 'node:path';
import { readPendingSpool, type PendingSpool } from '@acc/db';

/**
 * Who moves the spool into the database before a web read.
 * `direct` (default): the request ingests, as before.
 * `server`: the local server owns ingest, so a read never ingests and only reports what is still pending.
 * Rollback is flipping `ACC_INGEST_MODE` back to `direct`.
 */
export type IngestMode = 'direct' | 'server';

export function ingestMode(env: Env = process.env): IngestMode {
  return env.ACC_INGEST_MODE === 'server' ? 'server' : 'direct';
}

export function pendingSpool(env: Env = process.env): PendingSpool {
  return readPendingSpool(path.join(env.ACC_HOME ?? path.join(homedir(), '.acc'), 'spool'));
}

/**
 * Run `ingest` on the request path in direct mode. In server mode do not ingest; return the pending spool status.
 * Failures of `ingest` are swallowed: the read uses what the database has.
 */
export function refreshForRead(ingest: () => unknown, env: Env = process.env): PendingSpool | null {
  if (ingestMode(env) === 'server') return pendingSpool(env);
  try {
    ingest();
  } catch {
    // The spool may not exist yet, or a CLI run holds the lock.
  }
  return null;
}

type Env = Record<string, string | undefined>;
