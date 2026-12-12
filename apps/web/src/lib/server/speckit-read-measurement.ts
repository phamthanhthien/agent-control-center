import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface SpeckitReadMeasurement {
  operation: 'speckit.read';
  durationMs: number;
  workspaces: number;
  specDirectories: number;
  outcome: 'ok' | 'error';
}

/** Opt-in counts of workspace candidates and explicit spec directory reads, without paths or content. */
export const speckitReadChannel = channel('acc.speckit.read');

export async function measureSpeckitRead<T>(read: (count: { workspaces: number; specDirectories: number }) => Promise<T>): Promise<T> {
  const count = { workspaces: 0, specDirectories: 0 };
  if (!speckitReadChannel.hasSubscribers) return read(count);
  const start = performance.now();
  let outcome: SpeckitReadMeasurement['outcome'] = 'error';
  try {
    const result = await read(count);
    outcome = 'ok';
    return result;
  } finally {
    speckitReadChannel.publish({ operation: 'speckit.read', durationMs: performance.now() - start, ...count, outcome } satisfies SpeckitReadMeasurement);
  }
}
