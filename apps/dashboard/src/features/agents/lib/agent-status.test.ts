import { describe, expect, it } from 'vitest';
import { agentStatus } from './agent-status';

describe('agentStatus', () => {
  it('names each case', () => {
    expect(agentStatus({ off: true, problem: 'x', joined: false })).toBe('off');
    expect(agentStatus({ problem: null, joined: true })).toBe('joined');
    expect(agentStatus({ problem: null, joined: false })).toBe('not_joined');
    expect(agentStatus({ problem: 'kiro-cli is missing', joined: false })).toBe('not_installed');
  });
  it('keeps an agent that already took part joined even if it cannot start again', () => {
    expect(agentStatus({ problem: 'gone', joined: true })).toBe('joined');
  });
});
