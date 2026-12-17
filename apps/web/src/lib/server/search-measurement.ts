import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface SearchReadMeasurement {
  operation: 'search.read';
  durationMs: number;
  registryAttempts: number;
  registryFailures: number;
  outcome: 'ok' | 'error';
}

/** Opt-in process-local measurements without search results, paths, or errors. */
export const searchReadChannel = channel('acc.search.read');

export async function measureSearchRead<T>(read: (count: { registryAttempts: number; registryFailures: number }) => Promise<T>): Promise<T> {
  const count = { registryAttempts: 0, registryFailures: 0 };
  if (!searchReadChannel.hasSubscribers) return read(count);
  const start = performance.now();
  let outcome: SearchReadMeasurement['outcome'] = 'error';
  try {
    const result = await read(count);
    outcome = 'ok';
    return result;
  } finally {
    searchReadChannel.publish({ operation: 'search.read', durationMs: performance.now() - start, ...count, outcome } satisfies SearchReadMeasurement);
  }
}
