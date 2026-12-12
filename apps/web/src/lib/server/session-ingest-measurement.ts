import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface SessionIngestMeasurement {
  operation: 'sessions.ingest';
  durationMs: number;
  outcome: 'ok' | 'error';
}

/** Opt-in measurement of request-triggered ingest attempts, without paths or event content. */
export const sessionIngestChannel = channel('acc.sessions.ingest');

export function measureSessionIngest<T>(ingest: () => T): T {
  if (!sessionIngestChannel.hasSubscribers) return ingest();
  const start = performance.now();
  let outcome: SessionIngestMeasurement['outcome'] = 'error';
  try {
    const result = ingest();
    outcome = 'ok';
    return result;
  } finally {
    sessionIngestChannel.publish({ operation: 'sessions.ingest', durationMs: performance.now() - start, outcome } satisfies SessionIngestMeasurement);
  }
}
