import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface CatalogReadMeasurement {
  operation: 'catalog.read';
  durationMs: number;
  registryMs: number | null;
  configMs: number | null;
  targetsMs: number | null;
  outcome: 'ok' | 'error';
}

/** Opt-in process-local timings; no paths, catalog data or errors are published. */
export const catalogReadChannel = channel('acc.catalog.read');

export function measureCatalogRead<T>(read: (stage: <R>(name: 'registryMs' | 'configMs' | 'targetsMs', fn: () => R) => R) => T): T {
  if (!catalogReadChannel.hasSubscribers) return read((_name, fn) => fn());
  const timings = { registryMs: null as number | null, configMs: null as number | null, targetsMs: null as number | null };
  const start = performance.now();
  let outcome: CatalogReadMeasurement['outcome'] = 'error';
  try {
    const result = read((name, fn) => {
      const stageStart = performance.now();
      try {
        return fn();
      } finally {
        timings[name] = performance.now() - stageStart;
      }
    });
    outcome = 'ok';
    return result;
  } finally {
    catalogReadChannel.publish({ operation: 'catalog.read', durationMs: performance.now() - start, ...timings, outcome } satisfies CatalogReadMeasurement);
  }
}
