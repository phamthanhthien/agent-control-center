import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface HandoffReadMeasurement {
  operation: 'handoff.session' | 'handoff.repo' | 'handoff.threads' | 'handoff.switches';
  durationMs: number;
  connections: number;
  outcome: 'ok' | 'fallback' | 'error';
}

/** Opt-in process-local telemetry, without paths, query parameters or data. */
export const handoffReadChannel = channel('acc.handoff.read');

export function measureHandoffRead<T>(operation: HandoffReadMeasurement['operation'], read: (state: { connections: number; fallback: boolean }) => T): T {
  const state = { connections: 0, fallback: false };
  if (!handoffReadChannel.hasSubscribers) return read(state);
  const start = performance.now();
  let outcome: HandoffReadMeasurement['outcome'] = 'error';
  try {
    const result = read(state);
    outcome = state.fallback ? 'fallback' : 'ok';
    return result;
  } finally {
    handoffReadChannel.publish({ operation, durationMs: performance.now() - start, connections: state.connections, outcome } satisfies HandoffReadMeasurement);
  }
}
