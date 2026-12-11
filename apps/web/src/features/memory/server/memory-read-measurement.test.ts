import { describe, expect, it } from 'vitest';
import { measureMemoryRead, memoryReadChannel, type MemoryReadMeasurement } from './memory-read-measurement';

describe('Memory read measurement', () => {
  it('reports aggregate success, fallback and error outcomes without private data', () => {
    const events: MemoryReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as MemoryReadMeasurement);
    memoryReadChannel.subscribe(listener);
    try {
      expect(
        measureMemoryRead('memory.list', (state) => {
          state.connections++;
          return 'private content';
        })
      ).toBe('private content');
      expect(
        measureMemoryRead('memory.detail', (state) => {
          state.fallback = true;
          return null;
        })
      ).toBeNull();
      expect(() =>
        measureMemoryRead('memory.repo', () => {
          throw new Error('private error');
        })
      ).toThrow('private error');
      expect(events).toEqual([
        { operation: 'memory.list', durationMs: expect.any(Number), connections: 1, outcome: 'ok' },
        { operation: 'memory.detail', durationMs: expect.any(Number), connections: 0, outcome: 'fallback' },
        { operation: 'memory.repo', durationMs: expect.any(Number), connections: 0, outcome: 'error' },
      ]);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      memoryReadChannel.unsubscribe(listener);
    }
  });
});
