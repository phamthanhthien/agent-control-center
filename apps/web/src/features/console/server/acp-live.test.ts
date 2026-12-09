import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./agents', () => ({ readApprovals: vi.fn(), readSessionState: vi.fn() }));

import { createAcpHub, type AcpMessage, type AcpSource } from './acp-live';
import type { ApprovalsState, SessionState } from './agents';

const none: ApprovalsState = { enabled: true, count: 0, items: [] };
const session = (status: string): SessionState => ({
  id: 's1',
  status,
  contextPct: null,
  hostState: null,
  participants: [],
  lastAgent: null,
  writer: null,
  queue: [],
  hosted: false,
  kind: 'main',
  depth: 0,
  readonly: false,
  parent: null,
  children: [],
  turnOpen: false,
  permissions: [],
  resumable: false,
  worktree: null,
  edits: 0,
});

describe('acp hub', () => {
  it('sends the current state on connect, then only changes, and stops the timer with the last client', () => {
    vi.useFakeTimers();
    let approvals = none;
    let state = session('running');
    const source: AcpSource = { approvals: () => approvals, state: () => state };
    const hub = createAcpHub(source, { intervalMs: 100 });
    const got: AcpMessage[] = [];
    const off = hub.subscribe({ sessions: ['s1'], send: (m) => got.push(m) });
    expect(got.map((m) => m.event)).toEqual(['approvals', 'state']);

    vi.advanceTimersByTime(500);
    expect(got).toHaveLength(2);

    approvals = { enabled: true, count: 1, items: [{ id: 'c1', sessionId: 's1', title: 'Edit a.ts' }] };
    state = session('ended');
    vi.advanceTimersByTime(100);
    expect(got.map((m) => m.event)).toEqual(['approvals', 'state', 'approvals', 'state']);

    expect(hub.watching()).toBe(true);
    off();
    expect(hub.watching()).toBe(false);
    vi.useRealTimers();
  });
});
