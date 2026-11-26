import { describe, expect, it } from 'vitest';
import { materialize, removeAccHooks, type HookPolicy } from '@acc/core';
import { renderCodexHooks } from './index.js';

// Documented format: docs/spec-phase1.md §10.5 (same matcher-group shape as Claude, string commands).
const SHIM = '/Users/thien/.acc/bin/acc-hook.mjs';
const telemetry = { node: 'node', shim: SHIM };
const resync: HookPolicy[] = [{ event: 'sessionStart', command: 'node "/opt/acc/resync.js" codex "/opt/acc/acc.js"' }];
const run = (native: string) => `node "${SHIM}" codex ${native}`;

const EVENTS = ['SessionStart', 'SessionEnd', 'PostToolUse', 'SubagentStart', 'SubagentStop', 'UserPromptSubmit', 'Stop', 'PreCompact'];

type Group = { matcher?: string; hooks: { type: string; command: string; timeout?: number; async?: boolean }[] };
const hooksOf = (text: string): Record<string, Group[]> => (JSON.parse(text) as { hooks: Record<string, Group[]> }).hooks;

describe('codex hook files match the documented format', () => {
  const [file] = renderCodexHooks([], { telemetry });

  it('telemetry: matcher groups with string commands', () => {
    expect(file?.path).toMatch(/hooks\.json$/);
    const map = hooksOf(materialize('', file!));
    expect(Object.keys(map)).toEqual(EVENTS);
    for (const [event, groups] of Object.entries(map)) {
      expect(groups).toHaveLength(1);
      expect(groups[0]!.hooks).toEqual([{ type: 'command', command: run(event), timeout: 5, ...(event === 'PostToolUse' ? { async: true } : {}) }]);
    }
  });

  it('re-sync: a SessionStart matcher group', () => {
    const [sync] = renderCodexHooks(resync);
    expect(hooksOf(materialize('', sync!))).toEqual({ SessionStart: [{ hooks: [{ type: 'command', command: resync[0]!.command }] }] });
  });
});

describe('codex merge keeps what the user wrote', () => {
  const mine = { type: 'command', command: './mine.sh' };
  const user = `${JSON.stringify({ hooks: { SessionStart: [{ hooks: [mine] }], PreToolUse: [{ matcher: 'Bash', hooks: [mine] }] } }, null, 2)}\n`;
  const [file] = renderCodexHooks(resync, { telemetry });
  const acc = (group: Group) => group.hooks.some((hook) => /acc-hook\.mjs|resync\.js/.test(hook.command));

  it('keeps user groups, appends ACC entries once', () => {
    const map = hooksOf(materialize(user, file!));
    expect(map.PreToolUse).toEqual([{ matcher: 'Bash', hooks: [mine] }]);
    expect(map.SessionStart![0]).toEqual({ hooks: [mine] });
    expect(map.SessionStart!.filter(acc)).toHaveLength(2);
    expect(map.Stop!.filter(acc)).toHaveLength(1);
  });

  it('is idempotent', () => {
    const once = materialize(user, file!);
    expect(materialize(once, file!)).toBe(once);
  });

  it('uninstall removes only ACC entries', () => {
    const stripped = removeAccHooks(materialize(user, file!), 'codex-hooks');
    expect(stripped).not.toBeNull();
    expect(hooksOf(stripped!)).toEqual({ SessionStart: [{ hooks: [mine] }], PreToolUse: [{ matcher: 'Bash', hooks: [mine] }] });
  });

  it('uninstall of an ACC-only file returns null', () => {
    expect(removeAccHooks(materialize('', file!), 'codex-hooks')).toBeNull();
  });
});
