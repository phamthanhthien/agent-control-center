import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface SessionDetailMeasurement {
  operation: 'session.detail';
  durationMs: number;
  outcome: 'ok' | 'error';
}

/** Opt-in process-local timing, without session identifiers or content. */
export const sessionDetailChannel = channel('acc.session.detail');

export async function measureSessionDetail<T>(read: () => Promise<T>): Promise<T> {
  if (!sessionDetailChannel.hasSubscribers) return read();
  const start = performance.now();
  let outcome: SessionDetailMeasurement['outcome'] = 'error';
  try {
    const result = await read();
    outcome = 'ok';
    return result;
  } finally {
    sessionDetailChannel.publish({ operation: 'session.detail', durationMs: performance.now() - start, outcome } satisfies SessionDetailMeasurement);
  }
}
