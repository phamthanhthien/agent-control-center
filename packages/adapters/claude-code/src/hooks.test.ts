import { describe, expect, it } from 'vitest';
import { materialize, removeAccHooks, type HookPolicy } from '@acc/core';
import { renderClaudeHooks } from './index.js';

// Documented format: docs/spec-phase1.md §7.2 and §10.4 (matcher groups with exec-form commands).
const SHIM = '/Users/thien/.acc/bin/acc-hook.mjs';
const telemetry = { node: 'node', shim: SHIM };
const resync: HookPolicy[] = [{ event: 'sessionStart', command: 'node "/opt/acc/resync.js" claude-code "/opt/acc/acc.js"' }];

const EVENTS = [
  'SessionStart',
  'SessionEnd',
  'PostToolUse',
  'PostToolUseFailure',
  'SubagentStart',
  'SubagentStop',
  'UserPromptSubmit',
  'Stop',
  'StopFailure',
  'PreCompact',
  'InstructionsLoaded',
  'PostModelSwitch',
];

type Group = { matcher?: string; hooks: { type: string; command: string; args?: string[]; timeout?: number; async?: boolean }[] };
const hooksOf = (text: string): Record<string, Group[]> => (JSON.parse(text) as { hooks: Record<string, Group[]> }).hooks;

describe('claude code hook files match the documented format', () => {
  const [file] = renderClaudeHooks([], 'local', { telemetry });

  it('telemetry: every event is a matcher group of command hooks', () => {
    expect(file?.path).toBe('.claude/settings.local.json');
    const map = hooksOf(materialize('', file!));
    expect(Object.keys(map)).toEqual(EVENTS);
    for (const [event, groups] of Object.entries(map)) {
      expect(groups).toHaveLength(1);
      const hook = groups[0]!.hooks[0]!;
      expect(hook).toMatchObject({ type: 'command', command: 'node', args: [SHIM, 'claude-code', event] });
      expect(groups[0]!.hooks).toHaveLength(1);
    }
    expect(map.PostToolUse![0]!.matcher).toBe('*');
    expect(map.SessionEnd![0]!.hooks[0]!.timeout).toBe(1);
    expect(map.SessionStart![0]!.matcher).toBeUndefined();
  });

  it('re-sync: SessionStart matcher group, file chosen by delivery', () => {
    const [local] = renderClaudeHooks(resync, 'local');
    const [commit] = renderClaudeHooks(resync, 'commit');
    expect(local?.path).toBe('.claude/settings.local.json');
    expect(commit?.path).toBe('.claude/settings.json');
    expect(hooksOf(materialize('', local!))).toEqual({ SessionStart: [{ hooks: [{ type: 'command', command: resync[0]!.command }] }] });
  });
});

describe('claude code merge keeps what the user wrote', () => {
  const mine = { type: 'command', command: './mine.sh' };
  const user = `${JSON.stringify(
    { permissions: { allow: ['Bash(ls)'] }, hooks: { SessionStart: [{ hooks: [mine] }], UserPromptSubmit: [{ hooks: [mine] }] } },
    null,
    2
  )}\n`;
  const [file] = renderClaudeHooks(resync, 'local', { telemetry });
  const acc = (group: Group) => group.hooks.some((hook) => `${hook.command} ${(hook.args ?? []).join(' ')}`.match(/acc-hook\.mjs|resync\.js/));

  it('keeps user groups and unrelated keys, appends ACC entries once', () => {
    const merged = materialize(user, file!);
    const map = hooksOf(merged);
    expect((JSON.parse(merged) as { permissions: unknown }).permissions).toEqual({ allow: ['Bash(ls)'] });
    expect(map.UserPromptSubmit![0]).toEqual({ hooks: [mine] });
    expect(map.UserPromptSubmit!.filter(acc)).toHaveLength(1);
    expect(map.SessionStart![0]).toEqual({ hooks: [mine] });
    expect(map.SessionStart!.filter(acc)).toHaveLength(2);
    expect(map.Stop!.filter(acc)).toHaveLength(1);
  });

  it('is idempotent', () => {
    const once = materialize(user, file!);
    expect(materialize(once, file!)).toBe(once);
  });

  it('uninstall removes only ACC entries', () => {
    const stripped = removeAccHooks(materialize(user, file!), 'claude-settings');
    expect(stripped).not.toBeNull();
    const parsed = JSON.parse(stripped!) as { permissions: unknown; hooks: Record<string, Group[]> };
    expect(parsed.permissions).toEqual({ allow: ['Bash(ls)'] });
    expect(parsed.hooks).toEqual({ SessionStart: [{ hooks: [mine] }], UserPromptSubmit: [{ hooks: [mine] }] });
  });

  it('uninstall of an ACC-only file returns null', () => {
    expect(removeAccHooks(materialize('', file!), 'claude-settings')).toBeNull();
  });
});
