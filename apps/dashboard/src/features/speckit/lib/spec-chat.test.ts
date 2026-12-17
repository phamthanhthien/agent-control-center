import { describe, expect, it } from 'vitest';
import { firstPrompt, initialChatAgent } from './spec-chat';

const agents = [
  { id: 'kiro', problem: 'not installed' },
  { id: 'cursor', problem: null },
  { id: 'claude', problem: null },
];

describe('initialChatAgent', () => {
  it('starts with the flow agent when it can start', () => {
    expect(initialChatAgent(agents, 'claude')).toBe('claude');
  });

  it('falls back to the first agent that can start', () => {
    expect(initialChatAgent(agents, 'kiro')).toBe('cursor');
    expect(initialChatAgent(agents, null)).toBe('cursor');
  });

  it('takes the first listed agent when none can start, and nothing when there are none', () => {
    expect(initialChatAgent([{ id: 'kiro', problem: 'off' }], null)).toBe('kiro');
    expect(initialChatAgent([], 'kiro')).toBe('');
  });
});

describe('firstPrompt', () => {
  it('puts the spec context before the reader text', () => {
    expect(firstPrompt('ctx', '  where are we?  ', 'default')).toBe('ctx\n\nwhere are we?');
  });

  it('asks the default question when the reader wrote nothing', () => {
    expect(firstPrompt('ctx', '   ', 'default')).toBe('ctx\n\ndefault');
  });
});
