import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface HealthTelemetryReadMeasurement {
  operation: 'health.telemetry.read';
  durationMs: number;
  connections: number;
  queries: number;
  outcome: 'ok' | 'error';
}

/** Opt-in process-local measurement; excludes paths, data and errors. */
export const healthTelemetryReadChannel = channel('acc.health.telemetry.read');

export function measureHealthTelemetryRead<T>(read: (count: { connections: number; queries: number }) => T): T {
  const count = { connections: 0, queries: 0 };
  if (!healthTelemetryReadChannel.hasSubscribers) return read(count);
  const start = performance.now();
  let outcome: HealthTelemetryReadMeasurement['outcome'] = 'error';
  try {
    const result = read(count);
    outcome = 'ok';
    return result;
  } finally {
    healthTelemetryReadChannel.publish({
      operation: 'health.telemetry.read',
      durationMs: performance.now() - start,
      ...count,
      outcome,
    } satisfies HealthTelemetryReadMeasurement);
  }
}
