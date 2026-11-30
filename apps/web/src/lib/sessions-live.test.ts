import { describe, expect, it } from 'vitest';
import { liveStamp } from './sessions';

const row = {
  id: 's1',
  status: 'running',
  title: null as string | null,
  model: null as string | null,
  lastEventAt: '2026-11-27T03:10:00.000Z',
  endedAt: null,
  turns: 1,
  toolCalls: 2,
  toolFailures: 0,
  fileEdits: 1,
  mcpCalls: 0,
  subagents: 0,
};

describe('liveStamp', () => {
  it('stays the same for the same data and changes with events, status and new sessions', () => {
    const base = liveStamp([row]);
    expect(liveStamp([{ ...row }])).toBe(base);
    expect(liveStamp([{ ...row, toolCalls: 3, lastEventAt: '2026-11-27T03:10:05.000Z' }])).not.toBe(base);
    expect(liveStamp([{ ...row, status: 'ended', endedAt: '2026-11-27T03:11:00.000Z' }])).not.toBe(base);
    expect(liveStamp([row, { ...row, id: 's2' }])).not.toBe(base);
    expect(liveStamp([{ ...row, title: 'Seller cart' }])).not.toBe(base);
    expect(liveStamp([{ ...row, model: 'claude-opus-5.5' }])).not.toBe(base);
  });
});
