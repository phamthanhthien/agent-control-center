import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface TargetsReadMeasurement {
  operation: 'targets.read';
  durationMs: number;
  databaseConnections: number;
  adapterInspections: number;
  outcome: 'ok' | 'error';
}

/** Opt-in aggregate counts without paths, target data, or errors. */
export const targetsReadChannel = channel('acc.targets.read');

export async function measureTargetsRead<T>(read: (count: { databaseConnections: number; adapterInspections: number }) => Promise<T>): Promise<T> {
  const count = { databaseConnections: 0, adapterInspections: 0 };
  if (!targetsReadChannel.hasSubscribers) return read(count);
  const start = performance.now();
  let outcome: TargetsReadMeasurement['outcome'] = 'error';
  try {
    const result = await read(count);
    outcome = 'ok';
    return result;
  } finally {
    targetsReadChannel.publish({ operation: 'targets.read', durationMs: performance.now() - start, ...count, outcome } satisfies TargetsReadMeasurement);
  }
}
