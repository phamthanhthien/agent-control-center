import { describe, expect, it } from 'vitest';
import { chooseAgent, leadingMention, composerState } from './agent-pick';

describe('leadingMention', () => {
  const ids = ['kiro', 'cursor', 'claude'];
  it('finds a known agent at the start of the message', () => {
    expect(leadingMention('@cursor review it', ids)).toBe('cursor');
    expect(leadingMention('  @Kiro fix', ids)).toBe('kiro');
  });
  it('ignores a mention in the middle, an unknown name and a longer word', () => {
    expect(leadingMention('ask @cursor', ids)).toBeNull();
    expect(leadingMention('@types/node', ids)).toBeNull();
    expect(leadingMention('@kirosomething x', ids)).toBeNull();
    expect(leadingMention('hello', ids)).toBeNull();
  });
});

describe('chooseAgent', () => {
  const base = { startable: ['kiro', 'cursor'], participants: ['kiro'], last: 'kiro' };
  it('prefers the mention, then the saved choice, then the agent that answered last', () => {
    expect(chooseAgent({ ...base, mention: 'cursor', saved: 'kiro' })).toBe('cursor');
    expect(chooseAgent({ ...base, mention: null, saved: 'cursor' })).toBe('cursor');
    expect(chooseAgent({ ...base, mention: null, saved: '' })).toBe('kiro');
  });
  it('drops a saved choice that is no longer available', () => {
    expect(chooseAgent({ ...base, mention: null, saved: 'codex' })).toBe('kiro');
  });
  it('falls back to the first participant, then the first startable agent', () => {
    expect(chooseAgent({ startable: ['cursor'], participants: ['kiro'], last: null, mention: null, saved: '' })).toBe('kiro');
    expect(chooseAgent({ startable: ['cursor'], participants: [], last: null, mention: null, saved: '' })).toBe('cursor');
  });
});

describe('composerState', () => {
  const idle = { hosted: true, live: true, agentWorking: false, agentQueued: false, waitingCard: false, agentLive: true };
  it('is ready when the chosen agent is free, even while another agent works', () => {
    expect(composerState(idle)).toBe('ready');
  });
  it('is blocked while the chosen agent works or has a message waiting', () => {
    expect(composerState({ ...idle, agentWorking: true })).toBe('working');
    expect(composerState({ ...idle, agentQueued: true })).toBe('queued');
  });
  it('asks for the approval card first, and is off for a session this server does not run', () => {
    expect(composerState({ ...idle, agentWorking: true, waitingCard: true })).toBe('waiting');
    expect(composerState({ ...idle, hosted: false })).toBe('off');
    expect(composerState({ ...idle, live: false })).toBe('off');
  });
});
