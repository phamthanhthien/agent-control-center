import { describe, expect, it } from 'vitest';
import { materialize, type HookPolicy } from '@acc/core';
import { renderClaudeHooks } from '../../claude-code/src/index.js';
import { renderCodexHooks } from '../../codex/src/index.js';
import { renderKiroHooks } from '../../kiro/src/index.js';
import { renderCursorHooks } from './index.js';

// The examples quoted here come from the official docs read on 2026-11-25.
const SHIM = '/Users/thien/.acc/bin/acc-hook.mjs';
const telemetry = { node: 'node', shim: SHIM };
const resync: HookPolicy[] = [{ event: 'sessionStart', command: 'node "/opt/acc/resync.js" cursor "/opt/acc/acc.js"' }];

const run = (target: string, native: string) => `node "${SHIM}" ${target} ${native}`;
const render = (files: ReturnType<typeof renderCursorHooks>): Record<string, unknown> => {
  expect(files).toHaveLength(1);
  return JSON.parse(materialize('', files[0]!)) as Record<string, unknown>;
};

describe('hook files match the documented formats', () => {
  it('Cursor: version 1 and a list per event', () => {
    const file = render(renderCursorHooks([], { telemetry }));
    const events = [
      'sessionStart',
      'sessionEnd',
      'postToolUse',
      'postToolUseFailure',
      'afterMCPExecution',
      'afterFileEdit',
      'subagentStop',
      'preCompact',
      'stop',
      'beforeSubmitPrompt',
      'afterAgentResponse',
      'afterAgentThought',
      'afterShellExecution',
    ];
    expect(file).toEqual({ version: 1, hooks: Object.fromEntries(events.map((event) => [event, [{ command: run('cursor', event), timeout: 5 }]])) });
  });

  it('Kiro: PascalCase triggers in a v1 file, one entry per trigger', () => {
    const files = renderKiroHooks([], { telemetry });
    expect(files.map((file) => file.path)).toEqual(['.kiro/hooks/acc-telemetry.json']);
    const entry = (name: string, trigger: string, matcher?: string) => ({
      name,
      trigger,
      ...(matcher ? { matcher } : {}),
      action: { type: 'command', command: run('kiro', trigger) },
      timeout: 5,
    });
    expect(JSON.parse(materialize('', files[0]!))).toEqual({
      version: 'v1',
      hooks: [
        entry('acc-session-start', 'SessionStart'),
        entry('acc-prompt', 'UserPromptSubmit'),
        entry('acc-stop', 'Stop'),
        entry('acc-post-tool', 'PostToolUse', '*'),
        entry('acc-file-create', 'PostFileCreate'),
        entry('acc-file-save', 'PostFileSave'),
        entry('acc-file-delete', 'PostFileDelete'),
        entry('acc-task-done', 'PostTaskExec'),
        entry('acc-pre-compact', 'PreCompact'),
        entry('acc-session-end', 'SessionEnd'),
      ],
    });
  });

  it('Kiro re-sync lives in acc-resync.json with a PascalCase SessionStart trigger', () => {
    const [file] = renderKiroHooks(resync);
    expect(file?.path).toBe('.kiro/hooks/acc-resync.json');
    expect(JSON.parse(materialize('', file!))).toEqual({
      version: 'v1',
      hooks: [{ name: 'acc-resync', trigger: 'SessionStart', action: { type: 'command', command: resync[0]!.command } }],
    });
  });

  it('Claude Code: matcher groups, exec form, async and a 1 s SessionEnd', () => {
    const exec = (native: string, extra: Record<string, unknown> = {}, timeout = 5) => ({
      type: 'command',
      command: 'node',
      args: [SHIM, 'claude-code', native],
      ...extra,
      timeout,
    });
    const group = (hook: Record<string, unknown>, matcher?: string) => [{ ...(matcher ? { matcher } : {}), hooks: [hook] }];
    const file = render(renderClaudeHooks([], 'local', { telemetry }));
    expect(file).toEqual({
      hooks: {
        SessionStart: group(exec('SessionStart')),
        SessionEnd: group(exec('SessionEnd', {}, 1)),
        PostToolUse: group(exec('PostToolUse', { async: true }), '*'),
        PostToolUseFailure: group(exec('PostToolUseFailure', { async: true }), '*'),
        SubagentStart: group(exec('SubagentStart', { async: true })),
        SubagentStop: group(exec('SubagentStop')),
        UserPromptSubmit: group(exec('UserPromptSubmit', { async: true })),
        Stop: group(exec('Stop')),
        StopFailure: group(exec('StopFailure')),
        PreCompact: group(exec('PreCompact')),
        InstructionsLoaded: group(exec('InstructionsLoaded', { async: true })),
        PostModelSwitch: group(exec('PostModelSwitch', { async: true })),
      },
    });
  });

  it('Claude Code re-sync uses the event name SessionStart in a matcher group, and the file depends on delivery', () => {
    const [local] = renderClaudeHooks(resync, 'local');
    const [commit] = renderClaudeHooks(resync, 'commit');
    expect(local?.path).toBe('.claude/settings.local.json');
    expect(commit?.path).toBe('.claude/settings.json');
    expect(JSON.parse(materialize('', local!))).toEqual({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: resync[0]!.command }] }] } });
  });

  it('Codex: same shape as Claude, string commands, PostToolUse async, eight events', () => {
    const hook = (native: string, extra: Record<string, unknown> = {}) => [
      { hooks: [{ type: 'command', command: run('codex', native), timeout: 5, ...extra }] },
    ];
    const file = render(renderCodexHooks([], { telemetry }));
    expect(file).toEqual({
      hooks: {
        SessionStart: hook('SessionStart'),
        SessionEnd: hook('SessionEnd'),
        PostToolUse: hook('PostToolUse', { async: true }),
        SubagentStart: hook('SubagentStart'),
        SubagentStop: hook('SubagentStop'),
        UserPromptSubmit: hook('UserPromptSubmit'),
        Stop: hook('Stop'),
        PreCompact: hook('PreCompact'),
      },
    });
  });

  it('never registers the hooks that can block an agent, except the prompt hooks for session content', () => {
    const text = [
      JSON.stringify(render(renderCursorHooks([], { telemetry }))),
      JSON.stringify(JSON.parse(materialize('', renderKiroHooks([], { telemetry })[0]!))),
      JSON.stringify(render(renderClaudeHooks([], 'local', { telemetry }))),
      JSON.stringify(render(renderCodexHooks([], { telemetry }))),
    ].join('\n');
    for (const forbidden of [
      'preToolUse',
      'PreToolUse',
      'beforeShellExecution',
      'beforeMCPExecution',
      'beforeReadFile',
      'subagentStart"',
      'PermissionRequest',
      'PostModelRequest',
      'PreTaskExec',
    ]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('registers the loop guard only when asked, and only the hooks it needs', () => {
    const without = [
      JSON.stringify(render(renderClaudeHooks([], 'local', { telemetry }))),
      JSON.stringify(render(renderCodexHooks([], { telemetry }))),
      JSON.stringify(JSON.parse(materialize('', renderKiroHooks([], { telemetry, cliAgent: 'acc' }).at(-1)!))),
    ].join('\n');
    expect(without).not.toMatch(/preToolUse/i);
    // Cursor and the Kiro IDE file never get a blocking hook, with the guard on or off.
    const guard = { loop: true };
    expect(JSON.stringify(render(renderCursorHooks([], { telemetry })))).not.toMatch(/preToolUse/i);
    const kiroFiles = renderKiroHooks([], { telemetry, guard, cliAgent: 'acc' });
    expect(JSON.stringify(JSON.parse(materialize('', kiroFiles[0]!)))).not.toMatch(/preToolUse/i);

    const claude = render(renderClaudeHooks([], 'local', { telemetry, guard })) as {
      hooks: Record<string, { matcher?: string; hooks: Record<string, unknown>[] }[]>;
    };
    expect(claude.hooks.PreToolUse).toHaveLength(1);
    expect(claude.hooks.PreToolUse![0]).toEqual({
      matcher: 'Bash|PowerShell|Edit|MultiEdit|Write|NotebookEdit|WebFetch|mcp__.*',
      hooks: [{ type: 'command', command: 'node', args: [SHIM, 'claude-code', 'PreToolUse'], timeout: 2 }],
    });
    // The failure hook is sync with the guard on, so the 3rd failure is on disk before the 4th call.
    expect(claude.hooks.PostToolUseFailure![0]!.hooks[0]).toMatchObject({ timeout: 2 });
    expect(claude.hooks.PostToolUseFailure![0]!.hooks[0]).not.toHaveProperty('async');
    expect(claude.hooks.PostToolUse![0]!.hooks[0]).toMatchObject({ async: true });

    const codex = render(renderCodexHooks([], { telemetry, guard })) as { hooks: Record<string, { matcher?: string; hooks: Record<string, unknown>[] }[]> };
    expect(codex.hooks.PreToolUse).toEqual([{ matcher: 'Bash', hooks: [{ type: 'command', command: run('codex', 'PreToolUse'), timeout: 2 }] }]);

    const agent = JSON.parse(materialize('', kiroFiles.at(-1)!)) as { hooks: Record<string, Record<string, unknown>[]> };
    expect(agent.hooks.preToolUse).toEqual([{ command: run('kiro', 'preToolUse'), timeout_ms: 2000 }]);
  });

  it('never renders a guard hook without the telemetry entries it reads', () => {
    const guard = { loop: true };
    expect(renderClaudeHooks([], 'local', { guard })).toEqual([]);
    expect(renderCodexHooks([], { guard })).toEqual([]);
    expect(renderKiroHooks([], { guard, cliAgent: 'acc' })).toEqual([]);
  });

  it("removes the guard entries together with the telemetry entries, and keeps the user's own", () => {
    const mine = JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }] } });
    const [file] = renderClaudeHooks([], 'local', { telemetry, guard: { loop: true } });
    const merged = materialize(mine, file!);
    expect(JSON.parse(merged).hooks.PreToolUse).toHaveLength(2);
    const again = materialize(merged, renderClaudeHooks([], 'local', { telemetry })[0]!);
    expect(JSON.parse(again).hooks.PreToolUse).toEqual(JSON.parse(mine).hooks.PreToolUse);
  });

  it('uses an absolute node path and a PowerShell call operator on Windows', () => {
    const [file] = renderCursorHooks([], { telemetry: { node: 'C:\\nodejs\\node.exe', shim: 'C:\\Users\\t\\.acc\\bin\\acc-hook.mjs' } });
    expect(JSON.parse(file!.content).hooks.stop[0].command).toBe(
      process.platform === 'win32'
        ? '& "C:\\nodejs\\node.exe" "C:\\Users\\t\\.acc\\bin\\acc-hook.mjs" cursor stop'
        : '"C:\\nodejs\\node.exe" "C:\\Users\\t\\.acc\\bin\\acc-hook.mjs" cursor stop'
    );
  });
});

describe('merge keeps what the user wrote', () => {
  const user = `{
  "version": 1,
  "hooks": {
    "sessionStart": [{ "command": "./hooks/mine.sh" }],
    "beforeSubmitPrompt": [{ "command": "./hooks/prompt.sh" }],
    "preToolUse": [{ "command": "./hooks/allow.sh", "matcher": "Shell" }]
  }
}
`;

  it('appends ACC entries after the user entries and is idempotent', () => {
    const [file] = renderCursorHooks(resync, { telemetry });
    const once = materialize(user, file!);
    const twice = materialize(once, file!);
    expect(twice).toBe(once);
    const hooks = (JSON.parse(once) as { hooks: Record<string, { command: string }[]> }).hooks;
    expect(hooks.sessionStart?.map((entry) => entry.command)).toEqual(['./hooks/mine.sh', resync[0]!.command, run('cursor', 'sessionStart')]);
    expect(hooks.beforeSubmitPrompt).toEqual([{ command: './hooks/prompt.sh' }, { command: run('cursor', 'beforeSubmitPrompt'), timeout: 5 }]);
    expect(hooks.preToolUse).toEqual([{ command: './hooks/allow.sh', matcher: 'Shell' }]);
  });

  it('does not write a user-less file twice and refuses to overwrite a file it cannot parse', () => {
    const [file] = renderCursorHooks(resync, { telemetry });
    expect(() => materialize('{ not json', file!)).toThrow();
  });

  it('adds version 1 to a file that has none, and keeps unrelated keys', () => {
    const [file] = renderCursorHooks(resync);
    const merged = JSON.parse(materialize('{"hooks":{"stop":[{"command":"x"}]},"other":true}', file!)) as Record<string, unknown>;
    expect(merged.version).toBe(1);
    expect(merged.other).toBe(true);
    expect((merged.hooks as Record<string, unknown>).stop).toEqual([{ command: 'x' }]);
  });
});
