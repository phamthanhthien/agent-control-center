import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface McpReadMeasurement {
  operation: 'mcp.read';
  durationMs: number;
  adapterInspections: number;
  hookFileReads: number;
  outcome: 'ok' | 'error';
}

/** Opt-in aggregate measurements without paths, configuration, or errors. */
export const mcpReadChannel = channel('acc.mcp.read');

export async function measureMcpRead<T>(read: (count: { adapterInspections: number; hookFileReads: number }) => Promise<T>): Promise<T> {
  const count = { adapterInspections: 0, hookFileReads: 0 };
  if (!mcpReadChannel.hasSubscribers) return read(count);
  const start = performance.now();
  let outcome: McpReadMeasurement['outcome'] = 'error';
  try {
    const result = await read(count);
    outcome = 'ok';
    return result;
  } finally {
    mcpReadChannel.publish({ operation: 'mcp.read', durationMs: performance.now() - start, ...count, outcome } satisfies McpReadMeasurement);
  }
}
