import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface UsageReadMeasurement {
  operation: 'usage.page' | 'usage.csv' | 'usage.sidebar';
  durationMs: number;
  connections: number;
  outcome: 'ok' | 'fallback' | 'error';
}

/** Opt-in process-local telemetry, without paths, query parameters or data. */
export const usageReadChannel = channel('acc.usage.read');

export function measureUsageRead<T>(operation: UsageReadMeasurement['operation'], read: (state: { connections: number; fallback: boolean }) => T): T {
  const state = { connections: 0, fallback: false };
  if (!usageReadChannel.hasSubscribers) return read(state);
  const start = performance.now();
  let outcome: UsageReadMeasurement['outcome'] = 'error';
  try {
    const result = read(state);
    outcome = state.fallback ? 'fallback' : 'ok';
    return result;
  } finally {
    usageReadChannel.publish({ operation, durationMs: performance.now() - start, connections: state.connections, outcome } satisfies UsageReadMeasurement);
  }
}
