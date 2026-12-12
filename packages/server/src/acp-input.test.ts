import { describe, expect, it } from 'vitest';
import { isAcpId, parseDecision, parsePromptInput, parseSessionList, parseStartInput } from './acp-input.js';

describe('ACP request bodies', () => {
  it('parses a start request and keeps only the fields that are set', () => {
    expect(parseStartInput({ agent: 'claude', workspaceId: 'acc', prompt: 'Hi', workspaceMode: 'worktree', branch: 'acc/x', readOnly: true })).toEqual({
      agent: 'claude',
      workspaceId: 'acc',
      prompt: 'Hi',
      workspaceMode: 'worktree',
      branch: 'acc/x',
      readOnly: true,
    });
    expect(parseStartInput({ agent: 'codex', workspaceId: 'acc:global', readOnly: false })).toEqual({ agent: 'codex', workspaceId: 'acc:global' });
  });

  it('refuses start requests with a bad field', () => {
    expect(parseStartInput(null)).toBeNull();
    expect(parseStartInput([])).toBeNull();
    expect(parseStartInput({ agent: '', workspaceId: 'acc' })).toBeNull();
    expect(parseStartInput({ agent: '../x', workspaceId: 'acc' })).toBeNull();
    expect(parseStartInput({ agent: 'claude', workspaceId: 'acc', workspaceMode: 'other' })).toBeNull();
    expect(parseStartInput({ agent: 'claude', workspaceId: 'acc', prompt: 42 })).toBeNull();
    expect(parseStartInput({ agent: 'claude', workspaceId: 'acc', prompt: 'x'.repeat(20_001) })).toBeNull();
    expect(parseStartInput({ agent: 'claude', workspaceId: 'acc', readOnly: 'yes' })).toBeNull();
  });

  it('parses a prompt and refuses an empty one', () => {
    expect(parsePromptInput('01ABC', { text: '@kiro look', agent: 'kiro', model: 'm', readOnly: true })).toEqual({
      sessionId: '01ABC',
      text: '@kiro look',
      agent: 'kiro',
      model: 'm',
      readOnly: true,
    });
    expect(parsePromptInput('01ABC', { text: '   ' })).toBeNull();
    expect(parsePromptInput('bad id!', { text: 'x' })).toBeNull();
    expect(parsePromptInput('01ABC', { text: 'x', agent: 3 })).toBeNull();
  });

  it('checks decisions, ids and the session list of the stream', () => {
    expect(parseDecision({ decision: 'allow_session' })).toBe('allow_session');
    expect(parseDecision({ decision: 'always' })).toBeNull();
    expect(isAcpId('01HXYZ-1')).toBe(true);
    expect(isAcpId('a/b')).toBe(false);
    expect(parseSessionList(undefined)).toEqual([]);
    expect(parseSessionList('a,b,a')).toEqual(['a', 'b']);
    expect(parseSessionList('a,../b')).toBeNull();
    expect(parseSessionList(Array.from({ length: 11 }, (_, i) => `s${i}`).join(','))).toBeNull();
  });
});
