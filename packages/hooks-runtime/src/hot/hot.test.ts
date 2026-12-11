import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@acc/core';
import { bundleHook } from '../bundle.js';
import { SENTINEL, claudeFixtures, codexFixtures, cursorFixtures, hermesFixtures, kiroCliFixtures, kiroFixtures } from '../fixtures.js';
import { normalizeClaude, normalizeCodex } from './claude.js';
import { cursorSurface, normalizeCursor } from './cursor.js';
import { normalizeHermes } from './hermes.js';
import { normalizeKiro } from './kiro.js';
import { DEDUPE_WINDOW_MS, callKey, claimCall } from './dedupe.js';
import { runHook, stdoutFor } from './run.js';
import { exitCodeOf, parseShell, relPath } from './util.js';

const env = {};
const first = (events: AgentEvent[]): AgentEvent => {
  expect(events.length).toBeGreaterThan(0);
  return events[0] as AgentEvent;
};

describe('Cursor surface', () => {
  it('tells the IDE from cursor-agent by the process environment', () => {
    expect(cursorSurface({ VSCODE_PID: '123' })).toBe('ide');
    expect(cursorSurface({ __CFBundleIdentifier: 'com.todesktop.230313mzl4w4u92' })).toBe('ide');
    expect(cursorSurface({ CURSOR_CLI: '1' })).toBe('cli');
    expect(cursorSurface({})).toBe('unknown');
    expect(first(normalizeCursor('stop', cursorFixtures.sessionStart, { VSCODE_PID: '1' })).surface).toBe('ide');
  });
});

describe('Cursor normalizer', () => {
  it('maps session, tool, mcp, edit and compact events', () => {
    const start = first(normalizeCursor('sessionStart', cursorFixtures.sessionStart, env));
    expect(start).toMatchObject({ type: 'session.start', sessionKey: 'conv-1', turnKey: 'gen-1', mode: 'agent', root: '/Users/thien/code/app' });
    expect(first(normalizeCursor('sessionEnd', cursorFixtures.sessionEnd, env)).end).toEqual({ reason: 'completed', status: 'completed', durationMs: 1234 });
    const shell = normalizeCursor('postToolUse', cursorFixtures.postToolUse, env);
    expect(shell.map((event) => event.type)).toEqual(['tool.call', 'shell.exec']);
    expect(shell[1]?.shell).toEqual({ program: 'curl' });
    expect(normalizeCursor('postToolUse', cursorFixtures.postToolUseMcp, env)).toEqual([]);
    const mcp = first(normalizeCursor('afterMCPExecution', cursorFixtures.afterMCPExecution, env));
    expect(mcp.mcp).toEqual({ server: 'acc', tool: 'get_rules', argKeys: ['paths', 'workspace'] });
    const edit = first(normalizeCursor('afterFileEdit', cursorFixtures.afterFileEdit, env));
    expect(edit.file).toEqual({ path: 'src/a.ts', op: 'edit', added: 3, removed: 2 });
    expect(first(normalizeCursor('postToolUseFailure', cursorFixtures.postToolUseFailure, env)).tool?.failure).toBe('timeout');
    expect(first(normalizeCursor('preCompact', cursorFixtures.preCompact, env)).context).toEqual({ pct: 91 });
    expect(first(normalizeCursor('stop', cursorFixtures.stop, env)).type).toBe('turn.stop');
    expect(first(normalizeCursor('subagentStop', cursorFixtures.subagentStop, env)).subagent).toMatchObject({ type: 'explore', toolCalls: 4, files: 1 });
  });
});

describe('Claude Code and Codex normalizers', () => {
  it('maps Claude events and derives shell, file and mcp events', () => {
    expect(first(normalizeClaude('SessionStart', claudeFixtures.SessionStart, env))).toMatchObject({
      type: 'session.start',
      sessionKey: 'sess-1',
      model: 'claude-opus',
    });
    const bash = normalizeClaude('PostToolUse', claudeFixtures.PostToolUseBash, env);
    expect(bash.map((event) => event.type)).toEqual(['tool.call', 'shell.exec']);
    expect(bash[1]?.shell).toEqual({ program: 'git', sub: 'commit' });
    const write = normalizeClaude('PostToolUse', claudeFixtures.PostToolUseWrite, env);
    expect(write[1]?.file).toEqual({ path: 'src/new.ts', op: 'create', added: 3, removed: undefined });
    const edit = normalizeClaude('PostToolUse', claudeFixtures.PostToolUseEdit, env);
    expect(edit[1]?.file?.path).toMatch(/^<outside>\/[0-9a-f]{8}$/);
    const mcp = first(normalizeClaude('PostToolUse', claudeFixtures.PostToolUseMcp, env));
    expect(mcp).toMatchObject({ type: 'mcp.call', mcp: { server: 'acc', tool: 'get_rules', argKeys: ['paths'] } });
    expect(first(normalizeClaude('PostToolUseFailure', claudeFixtures.PostToolUseFailure, env)).tool?.failure).toBe('interrupt');
    expect(first(normalizeClaude('StopFailure', claudeFixtures.StopFailure, env)).type).toBe('turn.error');
    expect(first(normalizeClaude('InstructionsLoaded', claudeFixtures.InstructionsLoaded, env)).rules).toEqual({
      file: '.claude/rules/acc/line-endings.md',
      reason: 'session_start',
    });
    expect(first(normalizeClaude('PostModelSwitch', claudeFixtures.PostModelSwitch, env)).model).toBe('claude-sonnet');
  });

  it('drops Claude hooks that Cursor runs, so a Cursor session is not counted twice', () => {
    expect(normalizeClaude('SessionStart', { ...claudeFixtures.SessionStart, cursor_version: '2.1' }, env)).toEqual([]);
  });

  it('parses apply_patch headers for Codex', () => {
    const events = normalizeCodex('PostToolUse', codexFixtures.PostToolUsePatch, env);
    const files = events.filter((event) => event.type === 'file.edit').map((event) => event.file);
    expect(files).toEqual([
      { path: 'src/a.ts', op: 'edit', added: 2, removed: 1 },
      { path: 'src/b.ts', op: 'create', added: 1, removed: 0 },
      { path: 'src/c.ts', op: 'delete', added: 0, removed: 0 },
    ]);
    expect(first(normalizeCodex('PostToolUse', codexFixtures.PostToolUseMcp, env)).mcp?.tool).toBe('get_rules');
    expect(first(normalizeCodex('PostToolUse', codexFixtures.PostToolUseBash, env)).turnKey).toBe('turn-1');
  });
});

describe('Kiro normalizer', () => {
  it('maps CLI payloads and mcp_<server>_<tool> names', () => {
    expect(first(normalizeKiro('SessionStart', kiroFixtures.SessionStart, env))).toMatchObject({ type: 'session.start', sessionKey: 'k-1' });
    expect(first(normalizeKiro('SessionEnd', kiroFixtures.SessionStart, env)).surface).toBe('unknown');
    expect(first(normalizeKiro('SessionEnd', kiroFixtures.SessionStart, { ...env, KIRO_CLI_ACP_CLIENT_NAME: 'kiro-cli' })).surface).toBe('cli');
    expect(first(normalizeKiro('SessionEnd', kiroFixtures.SessionStart, { ...env, KIRO_CLI_ACP_CLIENT_NAME: 'kiro-ide' })).surface).toBe('ide');
    // The IDE sets no CLI marker and uses `sess_` ids; a CLI hook carries KIRO_VERSION.
    const ideStart = { ...kiroFixtures.SessionStart, session_id: 'sess_05148981-d013-4791-a7ce-e3776178be68' };
    expect(first(normalizeKiro('SessionStart', ideStart, env)).surface).toBe('ide');
    expect(first(normalizeKiro('PostToolUse', { ...ideStart, tool_name: 'readFile' }, env)).surface).toBe('ide');
    expect(first(normalizeKiro('SessionStart', ideStart, { ...env, KIRO_VERSION: '2.27.1' })).surface).toBe('cli');
    const shell = normalizeKiro('PostToolUse', kiroFixtures.PostToolUseShell, env);
    expect(shell[1]?.shell).toEqual({ program: 'npm', sub: 'run' });
    expect(first(normalizeKiro('PostToolUse', kiroFixtures.PostToolUseMcp, env)).mcp).toMatchObject({ server: 'acc', tool: 'get_rules' });
    expect(first(normalizeKiro('PostFileSave', kiroFixtures.PostFileSave, env)).file).toEqual({ path: 'src/s.ts', op: 'edit' });
    expect(first(normalizeKiro('PostTaskExec', kiroFixtures.PostTaskExec, env)).type).toBe('spec.task');
  });

  it('maps kiro-cli 2.x camelCase events captured on a real machine', () => {
    const sid = '11111111-2222-3333-4444-555555555555';
    expect(first(normalizeKiro('agentSpawn', kiroCliFixtures.agentSpawn, env))).toMatchObject({
      type: 'session.start',
      surface: 'cli',
      sessionKey: sid,
      root: '/Users/thien/code/app',
    });
    expect(first(normalizeKiro('stop', kiroCliFixtures.stop, env))).toMatchObject({ type: 'turn.stop', surface: 'cli', sessionKey: sid });
    const shell = normalizeKiro('postToolUse', kiroCliFixtures.postToolUseShell, env);
    expect(shell[0]).toMatchObject({ type: 'tool.call', tool: { name: 'shell', category: 'shell' } });
    expect(shell[1]?.shell).toEqual({ program: 'echo' });
    const mcp = first(normalizeKiro('postToolUse', kiroCliFixtures.postToolUseMcp, env));
    expect(mcp).toMatchObject({ type: 'mcp.call', surface: 'cli', mcp: { server: 'acc', tool: 'get_rules', argKeys: ['paths'] } });
    expect(JSON.stringify([shell, mcp])).not.toContain(SENTINEL);
  });

  it('maps Kiro write calls in a worktree to paths from the session root, and expands ~', () => {
    const payload = (input: Record<string, unknown>) => ({ cwd: '/r/app', session_id: 'k', tool_name: 'write', tool_input: input });
    const edit = (input: Record<string, unknown>) => normalizeKiro('postToolUse', payload(input), { HOME: '/home/u' }).find((e) => e.type === 'file.edit');
    expect(edit({ command: 'create', path: '/r/app/.worktrees/w1/src/a.ts', content: 'a\nb\n' })?.file).toMatchObject({
      path: '.worktrees/w1/src/a.ts',
      op: 'create',
      added: 2,
    });
    expect(edit({ command: 'strReplace', path: '.worktrees/w1/src/a.ts', oldStr: 'a', newStr: 'b\nc' })?.file).toMatchObject({
      path: '.worktrees/w1/src/a.ts',
      op: 'edit',
      added: 2,
      removed: 1,
    });
    expect(edit({ command: 'create', path: '~/notes/a.md', content: 'x' })?.file?.path).toMatch(/^<outside>\//);
    expect(normalizeKiro('postToolUse', payload({ command: 'create', path: '/r/app/x.ts' }), env)[0]).toMatchObject({
      tool: { name: 'write', category: 'write' },
    });
  });

  it('tolerates a missing session id', () => {
    expect(first(normalizeKiro('Stop', { cwd: '/x' }, env)).sessionKey).toBeNull();
    expect(normalizeKiro('PostFileSave', { cwd: '/x' }, env)).toEqual([]);
  });
});

describe('Hermes normalizer (payloads written from the Hermes docs, not captured)', () => {
  const f = hermesFixtures;

  it('maps the lifecycle events to ACC events', () => {
    expect(first(normalizeHermes('on_session_start', f.on_session_start, env))).toMatchObject({
      target: 'hermes',
      type: 'session.start',
      sessionKey: 'sess_abc123',
      root: '/Users/thien/code/app',
      surface: 'cli',
      model: 'anthropic/claude-sonnet-4.6',
    });
    expect(first(normalizeHermes('pre_llm_call', f.pre_llm_call, env))).toMatchObject({ type: 'turn.start', turnKey: 'turn-1' });
    expect(first(normalizeHermes('post_llm_call', f.post_llm_call, env)).type).toBe('turn.stop');
    expect(first(normalizeHermes('post_compaction', f.post_compaction, env)).type).toBe('context.compact');
    expect(first(normalizeHermes('on_session_finalize', f.on_session_finalize, env)).type).toBe('session.end');
    expect(first(normalizeHermes('subagent_stop', f.subagent_stop, env)).subagent).toEqual({ type: 'leaf', status: 'completed', durationMs: 900 });
  });

  it('derives shell, file and mcp events from post_tool_call', () => {
    const shell = normalizeHermes('post_tool_call', f.post_tool_call_terminal, env);
    expect(shell.map((event) => event.type)).toEqual(['tool.call', 'shell.exec']);
    expect(shell[0]?.tool).toEqual({ name: 'terminal', category: 'shell', ok: true, durationMs: 1500 });
    expect(shell[1]?.shell).toEqual({ program: 'pnpm', sub: 'test' });
    const failed = normalizeHermes('post_tool_call', f.post_tool_call_terminal_failed, env);
    expect(failed[0]?.tool?.ok).toBe(false);
    expect(failed[1]?.tool?.ok).toBe(false);
    const write = normalizeHermes('post_tool_call', f.post_tool_call_write_file, env);
    expect(write[1]?.file).toEqual({ path: 'src/new.ts', op: 'edit', added: 3, removed: 0 });
    const patch = normalizeHermes('post_tool_call', f.post_tool_call_patch, env);
    expect(patch[1]?.file).toEqual({ path: 'src/a.ts', op: 'edit', added: 2, removed: 1 });
    const mcp = first(normalizeHermes('post_tool_call', f.post_tool_call_mcp, env));
    expect(mcp).toMatchObject({ type: 'mcp.call', mcp: { server: 'agent-control-center', tool: 'get_rules', argKeys: ['paths', 'workspace'] } });
    const error = normalizeHermes('post_tool_call', f.post_tool_call_error, env);
    expect(error).toHaveLength(1);
    expect(error[0]).toMatchObject({ type: 'tool.failed', tool: { name: 'read_file', category: 'read', ok: false, failure: 'FileNotFoundError' } });
  });

  it('ignores unknown events and unknown fields, and survives a payload of the wrong shape', () => {
    expect(normalizeHermes('on_stream_delta', f.on_session_start, env)).toEqual([]);
    expect(normalizeHermes('post_tool_call', 'not an object', env)).toHaveLength(1);
    expect(normalizeHermes('post_tool_call', { extra: 'x', tool_name: 12, tool_input: [], future_field: { a: 1 } }, env)[0]?.tool?.name).toBe('unknown');
    expect(normalizeHermes('on_session_start', null, env)).toHaveLength(1);
    // The top level wins over `extra`, so `extra.cwd` cannot move the event to another workspace.
    expect(first(normalizeHermes('on_session_start', { cwd: '/a', session_id: 's', extra: { cwd: '/b', session_id: 'x' } }, env))).toMatchObject({
      root: '/a',
      sessionKey: 's',
    });
  });

  it('keeps no message, tool output or argument value in the events', async () => {
    const home = tempHome();
    for (const payload of Object.values(f)) {
      await runHook(['hermes', String(payload.hook_event_name)], { ACC_HOME: home }, Readable.from([JSON.stringify(payload)]) as never);
    }
    const text = spoolText(home);
    expect(text.trim().split('\n').length).toBeGreaterThan(12);
    expect(text).not.toContain(SENTINEL);
    expect(text).not.toContain('Fix the bug');
    expect(text).not.toContain('conversation_history');
  });

  it('prints nothing on stdout: Hermes would read it as a directive', () => {
    for (const native of Object.keys(f)) expect(stdoutFor('hermes', native)).toBe('');
  });
});

describe('chained shell commands', () => {
  it('emit one shell.exec per tool call, for the first program only', () => {
    const payload = { cwd: '/x', session_id: 's1', tool_name: 'execute_bash', tool_input: { command: 'git -C repo commit -m x && pnpm test | tee out; ls' } };
    const events = normalizeKiro('PostToolUse', payload, env);
    expect(events.filter((event) => event.type === 'shell.exec')).toHaveLength(1);
    expect(events.find((event) => event.type === 'shell.exec')?.shell).toEqual({ program: 'git', sub: 'commit' });
    const cursor = normalizeCursor('postToolUse', { tool_name: 'Shell', tool_input: { command: 'cd a && make' } }, env);
    expect(cursor.filter((event) => event.type === 'shell.exec').map((event) => event.shell)).toEqual([{ program: 'make' }]);
  });
});

describe('shell outcome', () => {
  it('fills ok and duration from the tool payloads', () => {
    const run = (code: string) =>
      normalizeKiro(
        'postToolUse',
        {
          cwd: '/x',
          session_id: 's',
          tool_name: 'shell',
          tool_input: { command: 'pnpm test' },
          tool_response: { items: [{ Json: { exit_status: code, stdout: '', stderr: '' } }] },
        },
        env
      );
    const failed = run('exit status: 1');
    expect(failed.find((event) => event.type === 'shell.exec')?.tool).toMatchObject({ ok: false });
    expect(failed[0]?.tool?.ok).toBe(false);
    expect(run('exit status: 0').find((event) => event.type === 'shell.exec')?.tool).toMatchObject({ ok: true });
    // The IDE sends output text without an exit status: the tool finished, so the call is ok.
    const ide = normalizeKiro(
      'PostToolUse',
      { cwd: '/x', session_id: 's', tool_name: 'execute_bash', tool_input: { command: 'ls' }, tool_response: 'Output:\nfoo' },
      env
    );
    expect(ide.find((event) => event.type === 'shell.exec')?.tool?.ok).toBe(true);
    const cursor = normalizeCursor('postToolUse', cursorFixtures.postToolUse, env).find((event) => event.type === 'shell.exec');
    expect(cursor?.tool).toMatchObject({ ok: true, durationMs: 42 });
    const claude = normalizeClaude('PostToolUse', claudeFixtures.PostToolUseBash, env).find((event) => event.type === 'shell.exec');
    expect(claude?.tool?.ok).toBe(true);
    expect(exitCodeOf({ exit_code: 2 })).toBe(2);
    expect(exitCodeOf('no code here')).toBeUndefined();
  });
});

describe('redaction helpers', () => {
  it('keeps only program and an allowlisted subcommand', () => {
    expect(parseShell(`curl -H "Authorization: Bearer ${SENTINEL}" https://x`, 'program+sub')).toEqual({ program: 'curl' });
    expect(parseShell('FOO=bar pnpm test --filter x', 'program+sub')).toEqual({ program: 'pnpm', sub: 'test' });
    expect(parseShell(`git ${SENTINEL}`, 'program+sub')).toEqual({ program: 'git' });
    expect(parseShell('git -C /tmp status', 'program+sub')).toEqual({ program: 'git', sub: 'status' });
    expect(parseShell('git -C repo commit -m x', 'program+sub')).toEqual({ program: 'git', sub: 'commit' });
    expect(parseShell('git --no-pager -c core.pager=cat log', 'program+sub')).toEqual({ program: 'git', sub: 'log' });
    expect(parseShell('pnpm --filter @acc/web -r test', 'program+sub')).toEqual({ program: 'pnpm', sub: 'test' });
    expect(parseShell('git --git-dir=.git diff', 'program+sub')).toEqual({ program: 'git', sub: 'diff' });
    expect(parseShell('"C:\\Program Files\\nodejs\\node.exe" build.js', 'program+sub')).toEqual({ program: 'Program' });
    expect(parseShell('pnpm test', 'program')).toEqual({ program: 'pnpm' });
    expect(parseShell('pnpm test', 'off')).toBeUndefined();
  });

  it('makes paths relative, POSIX, and hashes anything outside the workspace', () => {
    expect(relPath('/ws', '/ws/src/a.ts')).toBe('src/a.ts');
    expect(relPath('C:\\ws', 'C:\\ws\\src\\a.ts')).toBe('src/a.ts');
    expect(relPath('/ws', 'src/a.ts')).toBe('src/a.ts');
    expect(relPath('/ws', '/etc/passwd')).toMatch(/^<outside>\/[0-9a-f]{8}$/);
    expect(relPath('/ws', '../x')).toMatch(/^<outside>\//);
  });
});

function tempHome(flag = '{"shell":"program+sub"}'): string {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-hot-'));
  if (flag) writeFileSync(path.join(home, 'telemetry.on'), flag);
  return home;
}

function spoolText(home: string): string {
  const dir = path.join(home, 'spool');
  return existsSync(dir)
    ? readdirSync(dir)
        .map((name) => readFileSync(path.join(dir, name), 'utf8'))
        .join('')
    : '';
}

describe('hook run (in process)', () => {
  it('writes only allowlisted data: sentinel never reaches the spool', async () => {
    const home = tempHome();
    const all: [string, string, Record<string, unknown>][] = [
      ...Object.entries(cursorFixtures).map(([native, payload]) => ['cursor', native.replace('Mcp', ''), payload] as [string, string, Record<string, unknown>]),
      ...Object.values(claudeFixtures).map((payload) => ['claude-code', String(payload.hook_event_name), payload] as [string, string, Record<string, unknown>]),
      ...Object.values(codexFixtures).map((payload) => ['codex', String(payload.hook_event_name), payload] as [string, string, Record<string, unknown>]),
      ...Object.values(kiroCliFixtures).map((payload) => ['kiro', String(payload.hook_event_name), payload] as [string, string, Record<string, unknown>]),
      ...Object.values(kiroFixtures).map((payload) => ['kiro', String(payload.hook_event_name), payload] as [string, string, Record<string, unknown>]),
    ];
    let written = 0;
    for (const [target, native, payload] of all) {
      const events = await runHook([target, native], { ACC_HOME: home }, Readable.from([JSON.stringify(payload)]) as never);
      written += events.length;
    }
    expect(written).toBeGreaterThan(30);
    const text = spoolText(home);
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toContain(SENTINEL);
    expect(text).not.toContain('transcript');
    expect(text).not.toContain('user_email');
    for (const line of text.trim().split('\n')) expect(line.length).toBeLessThan(4096);
  });

  it('writes nothing when telemetry is off, and for unknown targets or bad JSON', async () => {
    const off = tempHome('');
    await runHook(['cursor', 'sessionStart'], { ACC_HOME: off }, Readable.from(['{}']) as never);
    expect(spoolText(off)).toBe('');
    const on = tempHome();
    expect(await runHook(['unknown', 'x'], { ACC_HOME: on }, Readable.from(['{}']) as never)).toEqual([]);
    expect(await runHook(['cursor', 'sessionStart'], { ACC_HOME: on }, Readable.from(['{not json']) as never)).toEqual([]);
    expect(await runHook(['cursor', 'sessionStart'], { ACC_HOME: on }, Readable.from(['']) as never)).toHaveLength(1);
  });

  it('records payload key names only when probe mode is on', async () => {
    const home = tempHome();
    writeFileSync(path.join(home, 'probe.on'), String(Date.now()));
    await runHook(['kiro', 'PostFileSave'], { ACC_HOME: home }, Readable.from([JSON.stringify(kiroFixtures.PostFileSave)]) as never);
    const line = JSON.parse(spoolText(home).trim()) as AgentEvent;
    expect(line.probeKeys).toContain('file_path');
    expect(line.probeKeys).toContain('prompt');
    expect(spoolText(home)).not.toContain(SENTINEL);
    writeFileSync(path.join(home, 'probe.on'), String(Date.now() - 25 * 3600 * 1000));
    // A different payload, so the duplicate guard does not swallow the second call.
    const later = { ...kiroFixtures.PostFileSave, file_path: 'src/other.ts' };
    const events = await runHook(['kiro', 'PostFileSave'], { ACC_HOME: home }, Readable.from([JSON.stringify(later)]) as never);
    expect(events).toHaveLength(1);
    expect(events[0]?.probeKeys).toBeUndefined();
  });
  it('records an event once when the same hook is registered twice', async () => {
    const home = tempHome();
    const payload = JSON.stringify({ session_id: 'sess_aaaaaaaa-bbbb', cwd: '/tmp/x', hook_event_name: 'Stop' });
    // Kiro starts both copies together, about 50 ms apart.
    const [a, b] = await Promise.all([
      runHook(['kiro', 'Stop'], { ACC_HOME: home }, Readable.from([payload]) as never),
      runHook(['kiro', 'Stop'], { ACC_HOME: home }, Readable.from([payload]) as never),
    ]);
    expect(a.length + b.length).toBe(1);
    expect(spoolText(home).trim().split('\n')).toHaveLength(1);
    // Another target or event with the same body is a different call.
    expect(await runHook(['kiro', 'UserPromptSubmit'], { ACC_HOME: home }, Readable.from([payload]) as never)).toHaveLength(1);
  });
  it('treats the same payload after the window as a new event', () => {
    const home = tempHome();
    const key = callKey('kiro', 'Stop', '{}');
    expect(claimCall(home, key, 1_000_000)).toBe(true);
    expect(claimCall(home, key, 1_000_500)).toBe(false);
    expect(claimCall(home, key, 1_000_000 + DEDUPE_WINDOW_MS + 1)).toBe(true);
  });

  it('answers each tool with the stdout it expects', () => {
    for (const native of Object.keys(cursorFixtures)) expect(stdoutFor('cursor', native)).toBe('{}\n');
    expect(stdoutFor('codex', 'Stop')).toBe('{}\n');
    expect(stdoutFor('codex', 'PostToolUse')).toBe('');
    expect(stdoutFor('kiro', 'SessionStart')).toBe('');
    expect(stdoutFor('claude-code', 'Stop')).toBe('');
  });
});

describe('bundled acc-hook.mjs', () => {
  const home = tempHome();
  mkdirSync(path.join(home, 'bin'), { recursive: true });
  const shim = path.join(home, 'bin', 'acc-hook.mjs');
  writeFileSync(shim, bundleHook());
  const run = (args: string[], input: string, extraEnv: Record<string, string> = {}, timeout = 5000) =>
    spawnSync(process.execPath, [shim, ...args], { input, env: { ...process.env, ACC_HOME: home, ...extraEnv }, encoding: 'utf8', timeout });

  it('is one file with only node: imports', () => {
    const text = readFileSync(shim, 'utf8');
    const imports = text.match(/^import .* from '[^']+';$/gm) ?? [];
    expect(imports.length).toBeGreaterThan(0);
    for (const line of imports) expect(line).toMatch(/from 'node:/);
    expect(text).not.toMatch(/@acc\//);
  });

  it('exits 0, prints the right stdout and writes a spool line', () => {
    const result = run(['cursor', 'afterFileEdit'], JSON.stringify(cursorFixtures.afterFileEdit));
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('{}\n');
    const events = spoolText(home)
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as AgentEvent);
    expect(events.at(-1)).toMatchObject({ type: 'file.edit', file: { path: 'src/a.ts' } });
    expect(typeof events.at(-1)?.hookMs).toBe('number');
    expect(spoolText(home)).not.toContain(SENTINEL);
    expect(run(['kiro', 'SessionStart'], '{}').stdout).toBe('');
    expect(run(['codex', 'Stop'], '{}').stdout).toBe('{}\n');
  });

  it('runs a Hermes hook: exit 0, empty stdout, one event in a hermes spool file', () => {
    const result = run(['hermes', 'post_tool_call'], JSON.stringify(hermesFixtures.post_tool_call_terminal));
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    const dir = path.join(home, 'spool');
    const file = readdirSync(dir).find((name) => name.includes('hermes'));
    expect(file).toBeTruthy();
    const events = readFileSync(path.join(dir, file!), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as AgentEvent);
    expect(events.map((event) => event.type)).toEqual(['tool.call', 'shell.exec']);
    expect(events[1]?.shell).toEqual({ program: 'pnpm', sub: 'test' });
    // Garbage, no input and a closed stdin never change the exit code or print anything Hermes could read as a directive.
    for (const input of ['', '{{{', 'null', '[]']) {
      const bad = run(['hermes', 'pre_llm_call'], input);
      expect(bad.status).toBe(0);
      expect(bad.stdout).toBe('');
    }
  });

  it('prints the repo handoff at session start, within 2 KB, and always exits 0', () => {
    const repo = path.join(home, 'handoff-repo');
    mkdirSync(path.join(repo, '.git'), { recursive: true });
    writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/feature/update\n');
    const dir = path.join(home, 'handoff', 'app');
    mkdirSync(dir, { recursive: true });
    const text = `# acc-handoff updated=${new Date().toISOString()}\n[ACC handoff · app · feature/update]\nMục tiêu: ${'x'.repeat(5000)}\n`;
    writeFileSync(path.join(dir, 'feature__update.inject.txt'), text);
    writeFileSync(path.join(home, 'handoff.json'), JSON.stringify({ roots: [{ root: repo, id: 'app', inject: true }] }));

    const kiro = run(['kiro', 'agentSpawn'], JSON.stringify({ cwd: repo, session_id: 's1', hook_event_name: 'agentSpawn' }));
    expect(kiro.status).toBe(0);
    expect(kiro.stdout).toContain('[ACC handoff · app · feature/update]');
    expect(kiro.stdout).not.toContain('acc-handoff updated=');
    expect(Buffer.byteLength(kiro.stdout)).toBeLessThanOrEqual(2048);

    const cursor = run(['cursor', 'sessionStart'], JSON.stringify({ session_id: 'c1', workspace_roots: [repo] }));
    expect(cursor.status).toBe(0);
    // The whole output may be 4 KB now (handoff 2 KB, profile, memory); a handoff alone stays within 2 KB of text.
    expect(Buffer.byteLength(cursor.stdout)).toBeLessThanOrEqual(4096);
    expect(Buffer.byteLength((JSON.parse(cursor.stdout) as { additional_context: string }).additional_context)).toBeLessThanOrEqual(2048);
    expect((JSON.parse(cursor.stdout) as { additional_context: string }).additional_context).toContain('feature/update');

    // Cursor IDE: sessionStart often runs first but must not claim inject-seen (its additional_context is racy).
    const earlyStart = run(['cursor', 'sessionStart'], JSON.stringify({ conversation_id: 'c-ide-1', workspace_roots: [repo] }));
    expect(earlyStart.status).toBe(0);
    expect((JSON.parse(earlyStart.stdout) as { additional_context: string }).additional_context).toContain('feature/update');
    // beforeSubmitPrompt still injects after that sessionStart (claim happens only here).
    const firstPrompt = run(['cursor', 'beforeSubmitPrompt'], JSON.stringify({ conversation_id: 'c-ide-1', workspace_roots: [repo], prompt: 'hi' }));
    expect(firstPrompt.status).toBe(0);
    expect(Buffer.byteLength(firstPrompt.stdout)).toBeLessThanOrEqual(4096);
    const firstBody = JSON.parse(firstPrompt.stdout) as { continue: boolean; additional_context: string };
    expect(firstBody.continue).toBe(true);
    expect(firstBody.additional_context).toContain('feature/update');
    expect(run(['cursor', 'beforeSubmitPrompt'], JSON.stringify({ conversation_id: 'c-ide-1', workspace_roots: [repo], prompt: 'again' })).stdout).toBe(
      '{"continue":true}\n'
    );
    // After the prompt claimed, a later sessionStart for the same id stays quiet.
    expect(run(['cursor', 'sessionStart'], JSON.stringify({ conversation_id: 'c-ide-1', workspace_roots: [repo] })).stdout).toBe('{}\n');
    // No conversation id → never inject from beforeSubmitPrompt (would repeat every turn).
    expect(run(['cursor', 'beforeSubmitPrompt'], JSON.stringify({ workspace_roots: [repo], prompt: 'x' })).stdout).toBe('{"continue":true}\n');

    // Not a session start, not a listed repo, or a handoff older than seven days: nothing special is printed.
    expect(run(['kiro', 'userPromptSubmit'], JSON.stringify({ cwd: repo, session_id: 's1' })).stdout).toBe('');
    expect(run(['kiro', 'agentSpawn'], JSON.stringify({ cwd: home, session_id: 's2' })).stdout).toBe('');
    writeFileSync(path.join(dir, 'feature__update.inject.txt'), `# acc-handoff updated=${new Date(Date.now() - 8 * 86_400_000).toISOString()}\nold\n`);
    expect(run(['kiro', 'agentSpawn'], JSON.stringify({ cwd: repo, session_id: 's3' })).stdout).toBe('');
    expect(run(['cursor', 'sessionStart'], JSON.stringify({ session_id: 'c2', workspace_roots: [repo] })).stdout).toBe('{}\n');
    // A damaged file or a damaged index must not change the exit code.
    writeFileSync(path.join(dir, 'feature__update.inject.txt'), '\u0000\u0001 broken');
    expect(run(['kiro', 'agentSpawn'], JSON.stringify({ cwd: repo })).status).toBe(0);
    writeFileSync(path.join(home, 'handoff.json'), '{{{');
    expect(run(['kiro', 'agentSpawn'], JSON.stringify({ cwd: repo })).status).toBe(0);
  });

  it('prints the profile and memory block from a precomputed file, never opens SQLite, and stays fast', () => {
    const repo = path.join(home, 'memory-repo');
    mkdirSync(path.join(repo, '.git'), { recursive: true });
    writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    expect(readFileSync(shim, 'utf8')).not.toMatch(/node:sqlite|DatabaseSync/);
    // A fresh payload per call: the duplicate guard drops a second identical call within 2 s.
    let calls = 0;
    const input = () => JSON.stringify({ cwd: repo, session_id: `mem-${(calls += 1)}`, hook_event_name: 'agentSpawn' });
    const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    const timed = (): number => {
      const start = performance.now();
      const result = run(['kiro', 'agentSpawn'], input());
      expect(result.status).toBe(0);
      return performance.now() - start;
    };
    run(['kiro', 'agentSpawn'], input());
    const without = median(Array.from({ length: 9 }, timed));
    expect(run(['kiro', 'agentSpawn'], input()).stdout).toBe('');

    const dir = path.join(home, 'memory-inject', 'mem');
    mkdirSync(dir, { recursive: true });
    const items = Array.from({ length: 8 }, (_, index) => `- (convention) Convention number ${index} ${'w'.repeat(150)} [mem:01KBABCDEFG${index}]`);
    writeFileSync(
      path.join(dir, '_.txt'),
      `# acc-memory updated=${new Date().toISOString()}\n[ACC profile · mem]\nstack: react@18\n\n[ACC memory · mem · 8 mục]\n${items.join('\n')}\n`
    );
    writeFileSync(path.join(home, 'memory.json'), JSON.stringify({ roots: [{ root: repo, id: 'mem' }] }));
    const out = run(['kiro', 'agentSpawn'], input()).stdout;
    expect(out).toContain('[ACC profile · mem]');
    expect(out).toContain('[ACC memory · mem · 8 mục]');
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(4096);
    const withMemory = median(Array.from({ length: 9 }, timed));
    // The spec allows +150 ms over a handoff-only start; the block is two small file reads, so the real gap is a few ms.
    expect(withMemory - without).toBeLessThan(150);
    // The hook leaves a note of the ids it printed, for the recall log.
    const notes = readdirSync(path.join(home, 'recall-spool')).map((name) => readFileSync(path.join(home, 'recall-spool', name), 'utf8'));
    expect(notes.join('')).toContain('"path":"hook-start"');
    expect(notes.join('')).toContain('01KBABCDEFG0');
    // A damaged memory file or index must not change the exit code or print junk.
    writeFileSync(path.join(dir, '_.txt'), '\u0000\u0001 broken');
    expect(run(['kiro', 'agentSpawn'], input()).status).toBe(0);
    writeFileSync(path.join(home, 'memory.json'), '{{{');
    expect(run(['kiro', 'agentSpawn'], input())).toMatchObject({ status: 0, stdout: '' });
  });

  it('says a quiet running turn was cut off, and starts one detached tick per turn end', async () => {
    const repo = path.join(home, 'tick-repo');
    mkdirSync(path.join(repo, '.git'), { recursive: true });
    writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/feature/tick\n');
    const dir = path.join(home, 'handoff', 'tickapp');
    mkdirSync(dir, { recursive: true });
    const last = new Date(Date.now() - 40 * 60_000).toISOString();
    writeFileSync(
      path.join(dir, 'feature__tick.inject.txt'),
      `# acc-handoff updated=${new Date().toISOString()} status=running last=${last}\n[ACC handoff]\nTrạng thái: đang chạy.\nMục tiêu: x\n`
    );
    const marker = path.join(home, 'tick-marker.txt');
    const fake = path.join(home, 'fake-acc.js');
    writeFileSync(fake, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(' ') + ' home=' + process.env.ACC_HOME);`);
    writeFileSync(path.join(home, 'handoff.json'), JSON.stringify({ roots: [{ root: repo, id: 'tickapp', inject: true }], tick: fake }));
    const stale = run(['kiro', 'agentSpawn'], JSON.stringify({ cwd: repo, session_id: 't1' }));
    expect(stale.stdout).toContain('Trạng thái: bị ngắt giữa lượt');
    expect(stale.stdout).not.toContain('đang chạy');

    const waitFor = async (file: string): Promise<boolean> => {
      for (let i = 0; i < 40; i += 1) {
        if (existsSync(file)) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return false;
    };
    // The session start above may have started a tick of its own: let it finish before looking.
    await new Promise((resolve) => setTimeout(resolve, 500));
    rmSync(marker, { force: true });
    expect(run(['kiro', 'stop'], JSON.stringify({ cwd: repo, session_id: 't1' })).status).toBe(0);
    expect(await waitFor(marker)).toBe(true);
    expect(readFileSync(marker, 'utf8')).toBe(`handoff tick home=${home}`);
    expect(existsSync(path.join(home, 'tick.dirty'))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 300));

    // A tick that is already running is not started twice; it sees the dirty mark and loops.
    rmSync(marker, { force: true });
    writeFileSync(path.join(home, 'tick.run'), '1');
    expect(run(['cursor', 'stop'], JSON.stringify({ session_id: 'c', workspace_roots: [repo] })).status).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(existsSync(marker)).toBe(false);
    rmSync(path.join(home, 'tick.run'), { force: true });
    // Tool events and unlisted repos never start one.
    expect(run(['kiro', 'postToolUse'], JSON.stringify({ cwd: repo, session_id: 't1', tool_name: 'read' })).status).toBe(0);
    expect(run(['kiro', 'stop'], JSON.stringify({ cwd: home, session_id: 't2' })).status).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(existsSync(marker)).toBe(false);
  });

  it('fails open on empty stdin, broken JSON, an unwritable ACC_HOME and a missing argument', () => {
    for (const input of ['', '{{{{', '[1,2', 'null']) expect(run(['claude-code', 'SessionStart'], input).status).toBe(0);
    const file = path.join(home, 'a-file');
    writeFileSync(file, 'x');
    const blocked = run(['cursor', 'stop'], '{}', { ACC_HOME: path.join(file, 'child') });
    expect(blocked.status).toBe(0);
    expect(blocked.stdout).toBe('{}\n');
    expect(run([], '').status).toBe(0);
  });

  it('exits within the hard timeout when stdin never closes', () => {
    const started = Date.now();
    const child = spawnSync(
      process.execPath,
      [
        '-e',
        `const { spawn } = require('node:child_process'); const c = spawn(process.execPath, [${JSON.stringify(shim)}, 'cursor', 'stop'], { env: { ...process.env, ACC_HOME: ${JSON.stringify(home)} }, stdio: ['pipe', 'pipe', 'inherit'] }); let out=''; c.stdout.on('data', d => out += d); c.on('exit', code => { console.log(JSON.stringify({ code, out })); process.exit(0); }); c.stdin.write('{"conversation_id":'); `,
      ],
      { encoding: 'utf8', timeout: 5000 }
    );
    const elapsed = Date.now() - started;
    const parsed = JSON.parse(child.stdout.trim()) as { code: number; out: string };
    expect(parsed).toEqual({ code: 0, out: '{}\n' });
    expect(elapsed).toBeLessThan(2500);
  });

  it('stays fast: median of 15 runs under a loose bound (the strict p95 check is `pnpm --filter @acc/hooks-runtime bench`)', () => {
    const times: number[] = [];
    for (let i = 0; i < 15; i += 1) {
      const start = performance.now();
      run(['cursor', 'afterFileEdit'], JSON.stringify(cursorFixtures.afterFileEdit));
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    expect(times[7]).toBeLessThan(400);
  });
});

describe('trailing separator trimming', () => {
  it('relPath and expandHome handle trailing slashes and finish fast on long runs', async () => {
    const { relPath, trimSeparators, trimSlashes } = await import('./util.js');
    const { expandHome } = await import('./kiro.js');
    expect(trimSlashes('/a/b//')).toBe('/a/b');
    expect(trimSeparators('C:\\a\\/')).toBe('C:\\a');
    expect(relPath('/repo//', '/repo/src/a.ts')).toBe('src/a.ts');
    expect(expandHome('~/x', { HOME: '/home/u//' })).toBe('/home/u/x');
    const started = performance.now();
    trimSlashes(`${'/'.repeat(200_000)}x`);
    trimSeparators(`${'\\/'.repeat(200_000)}x`);
    relPath('/r', `${'/'.repeat(200_000)}x`);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
