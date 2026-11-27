import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@acc/core';
import { bundleHook } from '../bundle.js';
import { SENTINEL, claudeFixtures, codexFixtures, cursorFixtures, kiroCliFixtures, kiroFixtures } from '../fixtures.js';
import { normalizeClaude, normalizeCodex } from './claude.js';
import { normalizeCursor } from './cursor.js';
import { normalizeKiro } from './kiro.js';
import { runHook, stdoutFor } from './run.js';
import { exitCodeOf, parseShell, relPath } from './util.js';

const env = {};
const first = (events: AgentEvent[]): AgentEvent => {
  expect(events.length).toBeGreaterThan(0);
  return events[0] as AgentEvent;
};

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

  it('tolerates a missing session id', () => {
    expect(first(normalizeKiro('Stop', { cwd: '/x' }, env)).sessionKey).toBeNull();
    expect(normalizeKiro('PostFileSave', { cwd: '/x' }, env)).toEqual([]);
  });
});

describe('chained shell commands', () => {
  it('emit one shell.exec per tool call, for the first program only', () => {
    const payload = { cwd: '/x', session_id: 's1', tool_name: 'execute_bash', tool_input: { command: 'git -C repo commit -m x && pnpm test | tee out; ls' } };
    const events = normalizeKiro('PostToolUse', payload, env);
    expect(events.filter((event) => event.type === 'shell.exec')).toHaveLength(1);
    expect(events.find((event) => event.type === 'shell.exec')?.shell).toEqual({ program: 'git', sub: 'commit' });
    const cursor = normalizeCursor('postToolUse', { tool_name: 'Shell', tool_input: { command: 'cd a && make' } }, env);
    expect(cursor.filter((event) => event.type === 'shell.exec').map((event) => event.shell)).toEqual([{ program: 'cd' }]);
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
    const events = await runHook(['kiro', 'PostFileSave'], { ACC_HOME: home }, Readable.from([JSON.stringify(kiroFixtures.PostFileSave)]) as never);
    expect(events[0]?.probeKeys).toBeUndefined();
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
