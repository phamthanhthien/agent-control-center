import type { ThreadRow } from '@acc/server-client/browser';
import { describe, expect, it } from 'vitest';
import { splitThreads, toolName } from './handoff';

const thread = (workspace: string, status: ThreadRow['status']) => ({ workspace, status }) as ThreadRow;

describe('toolName', () => {
  it('names the tool and its surface', () => {
    expect(toolName('kiro', 'cli')).toBe('Kiro CLI');
    expect(toolName('cursor', 'ide')).toBe('Cursor IDE');
    expect(toolName('claude-code', null)).toBe('Claude Code');
    expect(toolName('mystery', null)).toBe('mystery');
    expect(toolName(null, null)).toBe('\u2014');
  });
});

describe('splitThreads', () => {
  it('puts the ended threads apart and keeps the order', () => {
    const { open, ended } = splitThreads([thread('a', 'running'), thread('b', 'ended'), thread('c', 'interrupted'), thread('d', 'turn_done')]);
    expect(open.map((row) => row.workspace)).toEqual(['a', 'c', 'd']);
    expect(ended.map((row) => row.workspace)).toEqual(['b']);
  });
});
