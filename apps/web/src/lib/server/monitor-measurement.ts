import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface MonitorReadMeasurement {
  operation: 'monitor.read';
  durationMs: number;
  connections: number;
  queries: number;
  outcome: 'ok' | 'error';
}

/** Opt-in, process-local baseline telemetry; never includes paths or data. */
export const monitorReadChannel = channel('acc.monitor.read');

export async function measureMonitorRead<T>(read: (count: { connections: number; queries: number }) => Promise<T>): Promise<T> {
  const count = { connections: 0, queries: 0 };
  if (!monitorReadChannel.hasSubscribers) return read(count);
  const start = performance.now();
  let outcome: MonitorReadMeasurement['outcome'] = 'error';
  try {
    const result = await read(count);
    outcome = 'ok';
    return result;
  } finally {
    monitorReadChannel.publish({ operation: 'monitor.read', durationMs: performance.now() - start, ...count, outcome } satisfies MonitorReadMeasurement);
  }
}
