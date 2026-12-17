import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface HandoffIngestMeasurement {
  operation: 'handoff.session' | 'handoff.repo' | 'handoff.threads';
  durationMs: number;
  outcome: 'ok' | 'error';
}

/** Opt-in request-triggered ingest telemetry without identifiers or content. */
export const handoffIngestChannel = channel('acc.handoff.ingest');

export function measureHandoffIngest<T>(operation: HandoffIngestMeasurement['operation'], ingest: () => T): T {
  if (!handoffIngestChannel.hasSubscribers) return ingest();
  const start = performance.now();
  let outcome: HandoffIngestMeasurement['outcome'] = 'error';
  try {
    const result = ingest();
    outcome = 'ok';
    return result;
  } finally {
    handoffIngestChannel.publish({ operation, durationMs: performance.now() - start, outcome } satisfies HandoffIngestMeasurement);
  }
}
