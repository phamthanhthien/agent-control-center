import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface MemoryReadMeasurement {
  operation: 'memory.list' | 'memory.detail' | 'memory.repo' | 'memory.settings' | 'memory.recalls';
  durationMs: number;
  connections: number;
  outcome: 'ok' | 'fallback' | 'error';
}

/** Opt-in aggregate telemetry without paths, filters, memory content or errors. */
export const memoryReadChannel = channel('acc.memory.read');

export function measureMemoryRead<T>(operation: MemoryReadMeasurement['operation'], read: (state: { connections: number; fallback: boolean }) => T): T {
  const state = { connections: 0, fallback: false };
  if (!memoryReadChannel.hasSubscribers) return read(state);
  const start = performance.now();
  let outcome: MemoryReadMeasurement['outcome'] = 'error';
  try {
    const result = read(state);
    outcome = state.fallback ? 'fallback' : 'ok';
    return result;
  } finally {
    memoryReadChannel.publish({ operation, durationMs: performance.now() - start, connections: state.connections, outcome } satisfies MemoryReadMeasurement);
  }
}
