import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface SessionLiveMeasurement {
  operation: 'list.watermark' | 'session.mark' | 'session.rows' | 'session.rows-by-seq';
  durationMs: number;
  outcome: 'ok' | 'error';
}

/** Opt-in timings for live reads, without identifiers, content, or error details. */
export const sessionLiveChannel = channel('acc.session.live.read');

export async function measureSessionLiveRead<T>(operation: SessionLiveMeasurement['operation'], read: () => Promise<T>): Promise<T> {
  if (!sessionLiveChannel.hasSubscribers) return read();
  const start = performance.now();
  let outcome: SessionLiveMeasurement['outcome'] = 'error';
  try {
    const result = await read();
    outcome = 'ok';
    return result;
  } finally {
    sessionLiveChannel.publish({ operation, durationMs: performance.now() - start, outcome } satisfies SessionLiveMeasurement);
  }
}
