import 'server-only';

/**
 * Who moves the spool into the database before a web read.
 * `direct` (default): the request ingests, as before.
 * `server`: the local server owns ingest and indexes the spool, so a read never ingests and never scans the spool.
 * Rollback is flipping `ACC_INGEST_MODE` back to `direct`.
 */
export type IngestMode = 'direct' | 'server';

export function ingestMode(env: Env = process.env): IngestMode {
  return env.ACC_INGEST_MODE === 'server' ? 'server' : 'direct';
}

/**
 * Run `ingest` on the request path in direct mode. In server mode do nothing: no ingest and no spool scan.
 * Failures of `ingest` are swallowed: the read uses what the database has.
 */
export function refreshForRead(ingest: () => unknown, env: Env = process.env): void {
  if (ingestMode(env) === 'server') return;
  try {
    ingest();
  } catch {
    // The spool may not exist yet, or a CLI run holds the lock.
  }
}

type Env = Record<string, string | undefined>;
