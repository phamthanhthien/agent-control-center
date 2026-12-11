import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface UsageIngestMeasurement {
  operation: 'usage.ingest';
  durationMs: number;
  outcome: 'ok' | 'error';
}

/** Opt-in measurement of request-triggered ingest, without paths or event content. */
export const usageIngestChannel = channel('acc.usage.ingest');

export function measureUsageIngest<T>(ingest: () => T): T {
  if (!usageIngestChannel.hasSubscribers) return ingest();
  const start = performance.now();
  let outcome: UsageIngestMeasurement['outcome'] = 'error';
  try {
    const result = ingest();
    outcome = 'ok';
    return result;
  } finally {
    usageIngestChannel.publish({ operation: 'usage.ingest', durationMs: performance.now() - start, outcome } satisfies UsageIngestMeasurement);
  }
}
