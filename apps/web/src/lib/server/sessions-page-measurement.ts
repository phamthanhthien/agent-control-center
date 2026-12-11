import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface SessionsPageReadMeasurement {
  operation: 'sessions.page.read';
  durationMs: number;
  databaseMs: number | null;
  healthMs: number | null;
  outcome: 'ok' | 'error';
}

/** Opt-in process-local timings without filters, results, paths or errors. */
export const sessionsPageReadChannel = channel('acc.sessions.page.read');

export async function measureSessionsPageRead<T>(
  read: (stage: <R>(name: 'databaseMs' | 'healthMs', fn: () => Promise<R>) => Promise<R>) => Promise<T>
): Promise<T> {
  if (!sessionsPageReadChannel.hasSubscribers) return read((_name, fn) => fn());
  const timings = { databaseMs: null as number | null, healthMs: null as number | null };
  const start = performance.now();
  let outcome: SessionsPageReadMeasurement['outcome'] = 'error';
  try {
    const result = await read(async (name, fn) => {
      const stageStart = performance.now();
      try {
        return await fn();
      } finally {
        timings[name] = performance.now() - stageStart;
      }
    });
    outcome = 'ok';
    return result;
  } finally {
    sessionsPageReadChannel.publish({
      operation: 'sessions.page.read',
      durationMs: performance.now() - start,
      ...timings,
      outcome,
    } satisfies SessionsPageReadMeasurement);
  }
}
