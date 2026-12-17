import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface DashboardReadMeasurement {
  operation: 'dashboard.read';
  durationMs: number;
  connections: number;
  queries: number;
  outcome: 'ok' | 'error';
}

/** Opt-in, process-local baseline telemetry; never includes paths or data. */
export const dashboardReadChannel = channel('acc.dashboard.read');

export async function measureDashboardRead<T>(read: (count: { connections: number; queries: number }) => Promise<T>): Promise<T> {
  const count = { connections: 0, queries: 0 };
  if (!dashboardReadChannel.hasSubscribers) return read(count);
  const start = performance.now();
  let outcome: DashboardReadMeasurement['outcome'] = 'error';
  try {
    const result = await read(count);
    outcome = 'ok';
    return result;
  } finally {
    dashboardReadChannel.publish({ operation: 'dashboard.read', durationMs: performance.now() - start, ...count, outcome } satisfies DashboardReadMeasurement);
  }
}
