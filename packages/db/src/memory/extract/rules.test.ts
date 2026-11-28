import { describe, expect, it } from 'vitest';
import { detectFixes } from './rules.js';
import { wasInterrupted, type Action, type SessionSlice } from './slice.js';

function slice(actions: Action[]): SessionSlice {
  return {
    session: { id: 's1', targetId: 'kiro', surface: 'cli', workspaceId: 'repo-a', startedAt: '', lastEventAt: '', endedAt: null, status: 'ended', turns: 3 },
    content: 'on',
    actions,
    lastEventId: null,
    firstEventAt: 0,
    lastEventAtMs: 0,
    eventCount: actions.length,
  };
}

const shell = (ts: number, display: string, ok: boolean, extra: Partial<Extract<Action, { kind: 'shell' }>> = {}): Action => ({
  kind: 'shell',
  ts,
  turn: 1,
  eventId: `e${ts}`,
  key: display,
  display,
  ok,
  ...extra,
});
const edit = (ts: number, file: string): Action => ({ kind: 'edit', ts, turn: 1, eventId: `e${ts}`, path: file });

describe('rule tier: noise filters', () => {
  it('keeps an ordinary fail, edit, pass cycle', () => {
    expect(detectFixes(slice([shell(1, 'pnpm test', false), edit(2, 'src/a.ts'), shell(3, 'pnpm test', true)]))).toHaveLength(1);
  });

  it('drops a fix whose failure was an interrupted command', () => {
    expect(detectFixes(slice([shell(1, 'pnpm test', false, { interrupted: true }), edit(2, 'src/a.ts'), shell(3, 'pnpm test', true)]))).toHaveLength(0);
  });

  it('drops a fix for a command with an absolute path of this machine', () => {
    for (const command of ['node /Users/someone/work/run.mjs', 'cat "/home/dev/x.log"', 'ls C:\\Users\\dev']) {
      expect(detectFixes(slice([shell(1, command, false), edit(2, 'src/a.ts'), shell(3, command, true)]))).toHaveLength(0);
    }
  });

  it('ignores edits of files outside the repo, and drops the fix when nothing else was edited', () => {
    expect(detectFixes(slice([shell(1, 'pnpm test', false), edit(2, '<outside>/4c64e9ed'), shell(3, 'pnpm test', true)]))).toHaveLength(0);
    const [fix] = detectFixes(slice([shell(1, 'pnpm test', false), edit(2, '<outside>/4c64e9ed'), edit(3, 'src/a.ts'), shell(4, 'pnpm test', true)]));
    expect(fix!.text).toContain('src/a.ts');
    expect(fix!.text).not.toContain('outside');
  });

  it('knows an interrupted run by exit code or by its output', () => {
    expect(wasInterrupted('', 130)).toBe(true);
    expect(wasInterrupted('exit status: 137', 137)).toBe(true);
    expect(wasInterrupted('Command was killed by the user', null)).toBe(true);
    expect(wasInterrupted('FAIL a.test.ts\nTypeError: x', 1)).toBe(false);
  });
});
