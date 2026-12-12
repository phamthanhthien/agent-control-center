import { describe, expect, it } from 'vitest';
import { measureMcpRead, mcpReadChannel, type McpReadMeasurement } from './mcp-read-measurement';

describe('MCP read measurement', () => {
  it('reports aggregate counts and outcomes without content or errors', async () => {
    const events: McpReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as McpReadMeasurement);
    mcpReadChannel.subscribe(listener);
    try {
      await expect(
        measureMcpRead(async (count) => {
          count.adapterInspections += 2;
          count.hookFileReads += 3;
          return 'private content';
        })
      ).resolves.toBe('private content');
      await expect(
        measureMcpRead(async () => {
          throw new Error('private error');
        })
      ).rejects.toThrow('private error');
      expect(events).toEqual([
        { operation: 'mcp.read', durationMs: expect.any(Number), adapterInspections: 2, hookFileReads: 3, outcome: 'ok' },
        { operation: 'mcp.read', durationMs: expect.any(Number), adapterInspections: 0, hookFileReads: 0, outcome: 'error' },
      ]);
      expect(events[0].durationMs).toBeGreaterThanOrEqual(0);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      mcpReadChannel.unsubscribe(listener);
    }
  });
});
