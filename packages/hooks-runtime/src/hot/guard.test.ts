import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync as renameSyncReal,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { bundleHook } from '../bundle.js';
import {
  GUARD_DEFAULT_THRESHOLD,
  decideLoop,
  guardAllowOutput,
  guardAppliesTo,
  guardBlockOutput,
  guardStateDir,
  guardStatePath,
  loopEventKind,
  readGuardConfig,
  readLoopState,
  recordLoopEvent,
  sweepGuardState,
  writeLoopState,
  type GuardConfig,
  type GuardIo,
  type LoopState,
} from './guard.js';
import { GUARD_TIMEOUT_MS, runGuardDecision, runHook } from './run.js';
import { canonicalInput, failureSignature, normalizeErrorText } from './signature.js';

const homes: string[] = [];
function tempHome(name = 'acc-guard-'): string {
  const home = mkdtempSync(path.join(tmpdir(), name));
  homes.push(home);
  return home;
}
afterEach(() => {
  for (const home of homes.splice(0)) {
    try {
      chmodSync(home, 0o700);
    } catch {
      // Already gone.
    }
    rmSync(home, { recursive: true, force: true });
  }
});

const CONFIG: GuardConfig = { enabled: true, threshold: 3, ttlMs: 15 * 60_000, disabledRoots: [] };
// Close to the real clock: the sweep compares event time with file mtimes.
const T0 = Date.now();

function bash(command: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { session_id: 's1', cwd: '/work/app', tool_name: 'Bash', tool_input: { command, description: 'run it' }, ...extra };
}
function failure(command: string, error = 'Exit code 1\nError: boom', extra: Record<string, unknown> = {}): Record<string, unknown> {
  return bash(command, { error, ...extra });
}
function fail(home: string, payload: Record<string, unknown>, at: number, target = 'claude-code', native = 'PostToolUseFailure'): void {
  recordLoopEvent(home, target, native, payload, at);
}
const pre = (home: string, payload: Record<string, unknown>, at: number, target = 'claude-code', native = 'PreToolUse') =>
  decideLoop(home, target, native, payload, at, CONFIG);

describe('failureSignature', () => {
  it('treats whitespace, the model-written description and key order as the same call', () => {
    const a = failureSignature('claude-code', bash('pnpm   test\n'));
    const b = failureSignature('claude-code', { ...bash('pnpm test'), tool_input: { description: 'other words', command: ' pnpm test ' } });
    expect(a.call).toBe(b.call);
    expect(canonicalInput({ b: 1, a: 2, description: 'x' })).toBe(canonicalInput({ a: 2, b: 1, description: 'y' }));
  });

  it('tells another command, tool or target apart', () => {
    const base = failureSignature('claude-code', bash('pnpm test')).call;
    expect(failureSignature('claude-code', bash('pnpm lint')).call).not.toBe(base);
    expect(failureSignature('claude-code', bash('cd a && pnpm test')).call).not.toBe(base);
    expect(failureSignature('claude-code', { ...bash('pnpm test'), tool_name: 'PowerShell' }).call).not.toBe(base);
    expect(failureSignature('codex', bash('pnpm test')).call).not.toBe(base);
  });

  it('keys non-shell tools by their canonical input and MCP tools by server and tool', () => {
    const edit = (old: string) => ({ session_id: 's', tool_name: 'Edit', tool_input: { file_path: '/a.ts', old_string: old, new_string: 'b' } });
    expect(failureSignature('claude-code', edit('x')).call).not.toBe(failureSignature('claude-code', edit('y')).call);
    const mcp = failureSignature('claude-code', { tool_name: 'mcp__acc__get_rules', tool_input: { paths: ['a'] } });
    expect(mcp.tool).toBe('mcp:acc');
    expect(failureSignature('kiro', { tool_name: '@acc/get_rules', tool_input: { paths: ['a'] } }).tool).toBe('mcp:acc');
  });

  it('ignores timestamps, durations, temp paths, ids, numbers and ANSI in the error', () => {
    const one = 'Error at 2026-12-11T10:00:01.123Z in /private/var/folders/ab/cd/T/tmp.X1y2 (took 312ms) line 12:5 pid 4242 \u001b[31mred\u001b[0m abcdef0123';
    const two = 'error at 2026-12-12T11:22:33Z in /var/folders/zz/yy/T/tmp.Q9 (took 1.5s) line 99:7 pid 17 red 0123456789ab';
    expect(failureSignature('claude-code', failure('x', one)).error).toBe(failureSignature('claude-code', failure('x', two)).error);
    expect(normalizeErrorText('C:\\Users\\Me\\AppData\\Local\\Temp\\abc\\x.log failed')).toBe('<tmp> failed');
    expect(normalizeErrorText('id 123e4567-e89b-12d3-a456-426614174000 at 10:11:12')).toBe('id <uuid> at <t>');
  });

  it('tells another error line or exit code apart', () => {
    const a = failureSignature('claude-code', failure('x', 'Error: boom'));
    expect(failureSignature('claude-code', failure('x', 'Error: bang')).error).not.toBe(a.error);
    const code = (n: number) =>
      failureSignature('kiro', {
        tool_name: 'shell',
        tool_input: { command: 'x' },
        tool_response: { items: [{ Json: { exit_status: `exit status: ${n}`, stderr: 'same' } }] },
      });
    expect(code(1).error).not.toBe(code(2).error);
    expect(code(1).error).toBe(code(1).error);
  });

  it('never exposes the command or the error text', () => {
    const sig = failureSignature('claude-code', failure('echo SECRET_SENTINEL', 'SECRET_SENTINEL failed'));
    expect(JSON.stringify(sig)).not.toContain('SECRET');
  });

  it('bounds big inputs', () => {
    expect(canonicalInput({ big: 'x'.repeat(10 * 1024 * 1024) }).length).toBeLessThan(8 * 1024);
    expect(normalizeErrorText('line\n'.repeat(10) + 'a'.repeat(5000)).length).toBeLessThanOrEqual(600);
  });
});

describe('streak', () => {
  it('allows the 1st to 3rd attempt, blocks the 4th and the 5th with the hint', () => {
    const home = tempHome();
    const payload = bash('pnpm test');
    for (let i = 0; i < 3; i += 1) {
      expect(pre(home, payload, T0 + i * 1000).block).toBe(false);
      fail(home, failure('pnpm test'), T0 + i * 1000 + 10);
    }
    const fourth = pre(home, payload, T0 + 4000);
    expect(fourth.block).toBe(true);
    expect(fourth.hint.split('\n')[0]).toMatch(/^ACC_GUARD loop tool=bash failures=3 threshold=3 blocked=1 sig=[0-9a-f]{8}$/);
    expect(fourth.hint).toContain('Do not retry it unchanged');
    expect(fourth.hint).not.toContain('pnpm');
    expect(pre(home, payload, T0 + 5000).hint).toContain('blocked=2');
  });

  it('uses the threshold from the config', () => {
    const home = tempHome();
    const config = { ...CONFIG, threshold: 2 };
    fail(home, failure('x'), T0);
    expect(decideLoop(home, 'claude-code', 'PreToolUse', bash('x'), T0 + 1, config).block).toBe(false);
    fail(home, failure('x'), T0 + 2);
    expect(decideLoop(home, 'claude-code', 'PreToolUse', bash('x'), T0 + 3, config).block).toBe(true);
  });

  it('does not block a different command', () => {
    const home = tempHome();
    for (let i = 0; i < 3; i += 1) fail(home, failure('pnpm test'), T0 + i);
    expect(pre(home, bash('pnpm lint'), T0 + 10).block).toBe(false);
    expect(pre(home, bash('pnpm test'), T0 + 11).block).toBe(true);
  });

  it('renders the block in the format of each target', () => {
    const decision = { block: true, hint: 'ACC_GUARD loop\nline two', userMessage: 'line two' };
    const claude = guardBlockOutput('claude-code', decision);
    expect(claude.code).toBe(0);
    expect(JSON.parse(claude.stdout)).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.hint },
    });
    expect(JSON.parse(guardBlockOutput('codex', decision).stdout).hookSpecificOutput.permissionDecision).toBe('deny');
    expect(JSON.parse(guardBlockOutput('cursor', decision).stdout)).toEqual({ permission: 'deny', user_message: 'line two', agent_message: decision.hint });
    expect(guardBlockOutput('kiro', decision)).toEqual({ stdout: '', stderr: `${decision.hint}\n`, code: 2 });
    expect(guardAllowOutput('claude-code')).toEqual({ stdout: '', stderr: '', code: 0 });
    expect(JSON.parse(guardAllowOutput('cursor').stdout)).toEqual({ permission: 'allow' });
  });
});

describe('resets', () => {
  function loopTo(home: string): void {
    for (let i = 0; i < 3; i += 1) fail(home, failure('pnpm test'), T0 + i);
    expect(pre(home, bash('pnpm test'), T0 + 10).block).toBe(true);
  }

  it('success of the same call', () => {
    const home = tempHome();
    loopTo(home);
    recordLoopEvent(home, 'claude-code', 'PostToolUse', bash('pnpm test', { tool_response: { stdout: 'ok' } }), T0 + 20);
    expect(pre(home, bash('pnpm test'), T0 + 30).block).toBe(false);
  });

  it('success of another call keeps the streak', () => {
    const home = tempHome();
    loopTo(home);
    recordLoopEvent(home, 'claude-code', 'PostToolUse', bash('ls', { tool_response: { stdout: 'ok' } }), T0 + 20);
    expect(pre(home, bash('pnpm test'), T0 + 30).block).toBe(true);
  });

  it('a successful edit', () => {
    const home = tempHome();
    loopTo(home);
    recordLoopEvent(home, 'claude-code', 'PostToolUse', { session_id: 's1', tool_name: 'Edit', tool_input: { file_path: '/a.ts' } }, T0 + 20);
    expect(pre(home, bash('pnpm test'), T0 + 30).block).toBe(false);
  });

  it('a new user prompt', () => {
    const home = tempHome();
    loopTo(home);
    recordLoopEvent(home, 'claude-code', 'UserPromptSubmit', { session_id: 's1' }, T0 + 20);
    expect(pre(home, bash('pnpm test'), T0 + 30).block).toBe(false);
  });

  it('a different call or a different error restarts the count', () => {
    const home = tempHome();
    fail(home, failure('pnpm test'), T0);
    fail(home, failure('pnpm test'), T0 + 1);
    fail(home, failure('pnpm lint'), T0 + 2);
    fail(home, failure('pnpm test'), T0 + 3);
    expect(readLoopState(guardStatePath(home, 'claude-code', 's1'))?.fails).toBe(1);
    fail(home, failure('pnpm test', 'another error'), T0 + 4);
    expect(readLoopState(guardStatePath(home, 'claude-code', 's1'))?.fails).toBe(1);
  });

  it('TTL expiry', () => {
    const home = tempHome();
    loopTo(home);
    const at = T0 + 2 + 15 * 60_000;
    expect(pre(home, bash('pnpm test'), at - 1).block).toBe(true);
    // The block above renewed the window; fresh state for the expiry edge.
    const other = tempHome();
    for (let i = 0; i < 3; i += 1) fail(other, failure('pnpm test'), T0 + i);
    expect(pre(other, bash('pnpm test'), at + 1).block).toBe(false);
  });

  it('a clock that went backwards allows the call and drops the state', () => {
    const home = tempHome();
    loopTo(home);
    expect(pre(home, bash('pnpm test'), T0 - 5000).block).toBe(false);
    expect(existsSync(guardStatePath(home, 'claude-code', 's1'))).toBe(false);
  });

  it('a success written late with an older timestamp does not reset', () => {
    const home = tempHome();
    for (let i = 0; i < 3; i += 1) fail(home, failure('pnpm test'), T0 + 1000 + i);
    recordLoopEvent(home, 'claude-code', 'PostToolUse', bash('pnpm test', { tool_response: {} }), T0 + 500);
    expect(pre(home, bash('pnpm test'), T0 + 5000).block).toBe(true);
  });

  it('interrupts and Cursor permission denials are not failures', () => {
    const home = tempHome();
    for (let i = 0; i < 4; i += 1) fail(home, failure('x', 'e', { is_interrupt: true }), T0 + i);
    for (let i = 0; i < 4; i += 1) fail(home, failure('x', 'e', { failure_type: 'permission_denied' }), T0 + i, 'cursor', 'postToolUseFailure');
    expect(existsSync(guardStateDir(home))).toBe(false);
  });
});

describe('targets', () => {
  it('Codex and Cursor use their own native names', () => {
    expect(loopEventKind('codex', 'PreToolUse')).toBe('decide');
    expect(loopEventKind('cursor', 'preToolUse')).toBe('decide');
    expect(loopEventKind('cursor', 'beforeSubmitPrompt')).toBe('reset');
    expect(loopEventKind('kiro', 'preToolUse')).toBe('decide');
    expect(loopEventKind('kiro', 'PreToolUse')).toBeNull();
    expect(loopEventKind('hermes', 'pre_tool_call')).toBeNull();
  });

  it('kiro-cli counts a shell call with a non-zero exit status as a failure', () => {
    const home = tempHome();
    const payload = (n: number) => ({
      session_id: 'k1',
      cwd: '/w',
      tool_name: 'shell',
      tool_input: { command: 'exit 1' },
      tool_response: { items: [{ Json: { exit_status: 'exit status: 1', stderr: `fail ${n}` } }] },
    });
    for (let i = 0; i < 3; i += 1) recordLoopEvent(home, 'kiro', 'postToolUse', payload(i), T0 + i);
    const decision = decideLoop(
      home,
      'kiro',
      'preToolUse',
      { session_id: 'k1', cwd: '/w', tool_name: 'shell', tool_input: { command: 'exit 1' } },
      T0 + 10,
      CONFIG
    );
    expect(decision.block).toBe(true);
    const ok = { ...payload(9), tool_response: { items: [{ Json: { exit_status: 'exit status: 0' } }] } };
    recordLoopEvent(home, 'kiro', 'postToolUse', ok, T0 + 20);
    expect(decideLoop(home, 'kiro', 'preToolUse', ok, T0 + 30, CONFIG).block).toBe(false);
  });

  it('Cursor counts postToolUseFailure and a shell exit code', () => {
    const home = tempHome();
    const base = { conversation_id: 'c1', workspace_roots: ['/w'], tool_name: 'Shell', tool_input: { command: 'make' } };
    for (let i = 0; i < 2; i += 1)
      recordLoopEvent(home, 'cursor', 'postToolUseFailure', { ...base, error_message: 'timed out', failure_type: 'timeout' }, T0 + i);
    expect(decideLoop(home, 'cursor', 'preToolUse', base, T0 + 3, CONFIG).block).toBe(false);
    recordLoopEvent(home, 'cursor', 'postToolUseFailure', { ...base, error_message: 'timed out', failure_type: 'timeout' }, T0 + 4);
    expect(decideLoop(home, 'cursor', 'preToolUse', base, T0 + 5, CONFIG).block).toBe(true);
    const shell = tempHome();
    for (let i = 0; i < 3; i += 1) recordLoopEvent(shell, 'cursor', 'postToolUse', { ...base, tool_output: { exitCode: 2 } }, T0 + i);
    expect(decideLoop(shell, 'cursor', 'preToolUse', base, T0 + 5, CONFIG).block).toBe(true);
  });

  it('a Claude hook that Cursor runs is ignored', () => {
    const home = tempHome();
    for (let i = 0; i < 3; i += 1) fail(home, failure('x', 'e', { cursor_version: '2' }), T0 + i);
    expect(existsSync(guardStateDir(home))).toBe(false);
  });
});

describe('fail open', () => {
  function seeded(): { home: string; file: string } {
    const home = tempHome();
    for (let i = 0; i < 3; i += 1) fail(home, failure('pnpm test'), T0 + i);
    return { home, file: guardStatePath(home, 'claude-code', 's1') };
  }

  it('corrupt, oversized, or wrongly shaped state files', () => {
    for (const text of [
      '{not json',
      'x'.repeat(5000),
      '{"v":2}',
      '{"v":1,"tool":"a","call":"b","error":"c","fails":"3","lastTs":1,"blocks":0}',
      '[]',
      'null',
    ]) {
      const { home, file } = seeded();
      writeFileSync(file, text);
      expect(pre(home, bash('pnpm test'), T0 + 10).block).toBe(false);
    }
  });

  it('no session id', () => {
    const { home } = seeded();
    const rest = bash('pnpm test');
    delete rest.session_id;
    expect(pre(home, rest, T0 + 10).block).toBe(false);
  });

  it('an unwritable ACC_HOME (write fails, call still allowed)', () => {
    const home = tempHome();
    // `guard` is a file, so every mkdir under it fails. The hook must neither throw nor block.
    writeFileSync(path.join(home, 'guard'), 'x');
    expect(() => fail(home, failure('x'), T0)).not.toThrow();
    expect(pre(home, bash('x'), T0 + 1).block).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('a read-only ACC_HOME', () => {
    const home = tempHome();
    chmodSync(home, 0o500);
    expect(() => fail(home, failure('x'), T0)).not.toThrow();
    expect(pre(home, bash('x'), T0 + 1).block).toBe(false);
  });

  it('an invalid guard.json turns the guard off, a missing one leaves it on', () => {
    const home = tempHome();
    expect(readGuardConfig(home, {})).toMatchObject({ enabled: true, threshold: GUARD_DEFAULT_THRESHOLD });
    writeFileSync(path.join(home, 'guard.json'), '{oops');
    expect(readGuardConfig(home, {}).enabled).toBe(false);
    writeFileSync(path.join(home, 'guard.json'), '[]');
    expect(readGuardConfig(home, {}).enabled).toBe(false);
  });

  it('guard.json and the environment set the toggle, threshold and TTL', () => {
    const home = tempHome();
    writeFileSync(
      path.join(home, 'guard.json'),
      JSON.stringify({ v: 1, loop: { enabled: true, threshold: 99, ttlMinutes: 0, disabledRoots: ['/off/repo/'] } })
    );
    const config = readGuardConfig(home, {});
    expect(config).toMatchObject({ enabled: true, threshold: 10, ttlMs: 60_000 });
    expect(guardAppliesTo(config, '/off/repo/src')).toBe(false);
    expect(guardAppliesTo(config, '/other')).toBe(true);
    writeFileSync(path.join(home, 'guard.json'), JSON.stringify({ v: 1, loop: { enabled: false } }));
    expect(readGuardConfig(home, {}).enabled).toBe(false);
    rmSync(path.join(home, 'guard.json'));
    for (const off of ['0', 'off', 'OFF', 'false']) expect(readGuardConfig(home, { ACC_LOOP_GUARD: off }).enabled).toBe(false);
    expect(readGuardConfig(home, { ACC_LOOP_GUARD_THRESHOLD: '5' }).threshold).toBe(5);
    expect(readGuardConfig(home, { ACC_LOOP_GUARD_THRESHOLD: '1' }).threshold).toBe(2);
    expect(readGuardConfig(home, { ACC_LOOP_GUARD_THRESHOLD: 'abc' }).threshold).toBe(3);
  });
});

describe('storage', () => {
  const state: LoopState = { v: 1, tool: 'bash', call: 'a', error: 'b', fails: 1, lastTs: T0, blocks: 0 };

  it('keeps files small, named by hash, under ACC_HOME/guard/loop', () => {
    const home = tempHome();
    const file = guardStatePath(home, 'claude-code', '../../etc/passwd');
    expect(path.dirname(file)).toBe(guardStateDir(home));
    expect(path.basename(file)).toMatch(/^[0-9a-f]{24}\.json$/);
    expect(writeLoopState(file, state)).toBe(true);
    expect(statSync(file).size).toBeLessThan(1024);
    expect(readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('works in a home with spaces and non-ASCII characters', () => {
    const base = tempHome();
    const home = path.join(base, 'Thư mục acc');
    mkdirSync(home);
    fail(home, failure('x'), T0);
    expect(readLoopState(guardStatePath(home, 'claude-code', 's1'))?.fails).toBe(1);
  });

  it('retries a rename that Windows refuses once, then gives up and removes the temp file', () => {
    const home = tempHome();
    const file = path.join(home, 'guard', 'loop', 'a.json');
    const removed: string[] = [];
    let renames = 0;
    const io = (failures: number): GuardIo => ({
      writeFileSync,
      renameSync: ((from: string, to: string) => {
        renames += 1;
        if (renames <= failures) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        return renameSyncReal(from, to);
      }) as GuardIo['renameSync'],
      rmSync: ((target: string) => {
        removed.push(target);
        rmSync(target, { force: true });
      }) as GuardIo['rmSync'],
    });
    expect(writeLoopState(file, state, io(1))).toBe(true);
    expect(renames).toBe(2);
    expect(existsSync(file)).toBe(true);
    renames = 0;
    expect(writeLoopState(file, state, io(5))).toBe(false);
    expect(renames).toBe(2);
    expect(removed).toHaveLength(1);
    expect(readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    // Any other error is not retried.
    renames = 0;
    const eacces: GuardIo = {
      ...io(0),
      renameSync: (() => {
        renames += 1;
        throw Object.assign(new Error('no'), { code: 'EACCES' });
      }) as GuardIo['renameSync'],
    };
    expect(writeLoopState(file, state, eacces)).toBe(false);
    expect(renames).toBe(1);
  });

  it('sweeps old files, stray temp files and files beyond 256', () => {
    const home = tempHome();
    const dir = guardStateDir(home);
    mkdirSync(dir, { recursive: true });
    const now = Date.now();
    const age = (name: string, ms: number) => {
      const file = path.join(dir, name);
      writeFileSync(file, '{}');
      utimesSync(file, new Date(now - ms), new Date(now - ms));
    };
    age('old.json', 7 * 3600_000);
    age('stray.json.1.abcd.tmp', 2 * 60_000);
    age('fresh.tmp', 1000);
    for (let i = 0; i < 260; i += 1) age(`n${String(i).padStart(3, '0')}.json`, 10_000 + (260 - i) * 10);
    sweepGuardState(dir, now);
    const left = readdirSync(dir);
    expect(left).not.toContain('old.json');
    expect(left).not.toContain('stray.json.1.abcd.tmp');
    expect(left).toContain('fresh.tmp');
    expect(left.filter((name) => name.startsWith('n'))).toHaveLength(256 - 1);
    expect(left).not.toContain('n000.json');
  });
});

const stream = (text: string) => Readable.from([text]) as never;

describe('hook entry points', () => {
  it('spools a failure signature and guard block without the underlying command or error', async () => {
    const home = tempHome();
    const env = { ACC_HOME: home };
    writeFileSync(path.join(home, 'telemetry.on'), JSON.stringify({ shell: 'off' }));
    for (let i = 0; i < 3; i++) {
      const events = await runHook(
        ['claude-code', 'PostToolUseFailure'],
        env,
        stream(JSON.stringify(failure('pnpm test PRIVATE_ARGUMENT', 'PRIVATE_ERROR', { tool_use_id: 'call-' + i })))
      );
      expect(events.find((event) => event.type === 'tool.failed')?.tool?.sig).toMatch(/^[a-f0-9]{16}$/);
    }
    await runGuardDecision(['claude-code', 'PreToolUse'], env, stream(JSON.stringify(bash('pnpm test PRIVATE_ARGUMENT'))));
    const spool = path.join(home, 'spool');
    const data = readdirSync(spool)
      .map((file) => readFileSync(path.join(spool, file), 'utf8'))
      .join('');
    const block = data
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .find((event) => event.type === 'guard.block');
    expect(block).toMatchObject({ sessionKey: 's1', guard: { callHash: expect.stringMatching(/^[a-f0-9]{16}$/), failures: 3 } });
    expect(data).not.toMatch(/PRIVATE_ARGUMENT|PRIVATE_ERROR/);
  });

  it('runGuardDecision blocks the 4th call and allows on every error', async () => {
    const home = tempHome();
    const env = { ACC_HOME: home };
    for (let i = 0; i < 3; i += 1)
      await runHook(['claude-code', 'PostToolUseFailure'], env, stream(JSON.stringify(failure('pnpm test', 'Exit code 1', { tool_use_id: `t${i}` }))));
    const raw = JSON.stringify(bash('pnpm test'));
    const blocked = await runGuardDecision(['claude-code', 'PreToolUse'], env, stream(raw));
    expect(JSON.parse(blocked.stdout).hookSpecificOutput.permissionDecision).toBe('deny');
    expect(blocked.code).toBe(0);
    expect((await runGuardDecision(['claude-code', 'PreToolUse'], { ...env, ACC_LOOP_GUARD: 'off' }, stream(raw))).stdout).toBe('');
    expect((await runGuardDecision(['claude-code', 'PreToolUse'], env, stream('{not json'))).stdout).toBe('');
    expect((await runGuardDecision(['claude-code', 'PreToolUse'], env, stream(''))).stdout).toBe('');
    expect((await runGuardDecision(['claude-code', 'PreToolUse'], env, stream(`{"x":"${'a'.repeat(2 * 1024 * 1024)}"}`))).stdout).toBe('');
    expect(await runGuardDecision(['cursor', 'preToolUse'], env, stream('{broken'))).toEqual({ stdout: '{"permission":"allow"}\n', stderr: '', code: 0 });
    expect((await runGuardDecision(['kiro', 'preToolUse'], { ACC_HOME: path.join(home, 'missing') }, stream(JSON.stringify(bash('x'))))).code).toBe(0);
  });

  it('kiro-cli gets exit 2 and the hint on stderr', async () => {
    const home = tempHome();
    for (let i = 0; i < 3; i += 1)
      recordLoopEvent(
        home,
        'kiro',
        'postToolUse',
        { session_id: 'k', tool_name: 'shell', tool_input: { command: 'false' }, tool_response: { items: [{ Json: { exit_status: 'exit status: 1' } }] } },
        T0 + i
      );
    const out = await runGuardDecision(
      ['kiro', 'preToolUse'],
      { ACC_HOME: home },
      stream(JSON.stringify({ session_id: 'k', tool_name: 'shell', tool_input: { command: 'false' } })),
      T0 + 100
    );
    expect(out.code).toBe(2);
    expect(out.stderr).toContain('ACC_GUARD loop');
    expect(out.stdout).toBe('');
  });

  it('counts the same failure payload once when the hook is registered twice (dedupe)', async () => {
    const home = tempHome();
    const raw = JSON.stringify(failure('pnpm test', 'Exit code 1', { tool_use_id: 'same' }));
    await runHook(['claude-code', 'PostToolUseFailure'], { ACC_HOME: home }, stream(raw));
    await runHook(['claude-code', 'PostToolUseFailure'], { ACC_HOME: home }, stream(raw));
    expect(readLoopState(guardStatePath(home, 'claude-code', 's1'))?.fails).toBe(1);
  });

  it('keeps counting with telemetry off and writes no spool', async () => {
    const home = tempHome();
    expect(existsSync(path.join(home, 'telemetry.on'))).toBe(false);
    await runHook(['claude-code', 'PostToolUseFailure'], { ACC_HOME: home }, stream(JSON.stringify(failure('x'))));
    expect(readLoopState(guardStatePath(home, 'claude-code', 's1'))?.fails).toBe(1);
    expect(existsSync(path.join(home, 'spool'))).toBe(false);
  });

  it('does not count when the guard is off or the root is disabled', async () => {
    const home = tempHome();
    await runHook(['claude-code', 'PostToolUseFailure'], { ACC_HOME: home, ACC_LOOP_GUARD: 'off' }, stream(JSON.stringify(failure('x'))));
    expect(existsSync(guardStateDir(home))).toBe(false);
    writeFileSync(path.join(home, 'guard.json'), JSON.stringify({ v: 1, loop: { disabledRoots: ['/work'] } }));
    await runHook(['claude-code', 'PostToolUseFailure'], { ACC_HOME: home }, stream(JSON.stringify(failure('x'))));
    expect(existsSync(guardStateDir(home))).toBe(false);
  });
});

describe('the bundled hook process', () => {
  function run(home: string, args: string[], input: string, env: Record<string, string> = {}) {
    const shim = path.join(home, 'acc-hook.mjs');
    if (!existsSync(shim)) writeFileSync(shim, bundleHook());
    return spawnSync(process.execPath, [shim, ...args], { input, env: { ...process.env, ACC_HOME: home, ...env }, encoding: 'utf8' });
  }

  it('blocks the 4th identical failing call and always exits 0 for Claude', () => {
    const home = tempHome();
    for (let i = 0; i < 3; i += 1) {
      const allowed = run(home, ['claude-code', 'PreToolUse'], JSON.stringify(bash('pnpm test')));
      expect(allowed).toMatchObject({ status: 0, stdout: '' });
      expect(run(home, ['claude-code', 'PostToolUseFailure'], JSON.stringify(failure('pnpm test', 'Exit code 1', { tool_use_id: `t${i}` }))).status).toBe(0);
    }
    const blocked = run(home, ['claude-code', 'PreToolUse'], JSON.stringify(bash('pnpm test')));
    expect(blocked.status).toBe(0);
    expect(JSON.parse(blocked.stdout).hookSpecificOutput.permissionDecision).toBe('deny');
    expect(run(home, ['claude-code', 'PreToolUse'], JSON.stringify(bash('pnpm test')), { ACC_LOOP_GUARD: 'off' })).toMatchObject({ status: 0, stdout: '' });
  });

  it('prints valid allow JSON for Cursor and exits 0 on garbage; kiro-cli exits 2 only on a block', () => {
    const home = tempHome();
    expect(run(home, ['cursor', 'preToolUse'], 'garbage')).toMatchObject({ status: 0, stdout: '{"permission":"allow"}\n' });
    expect(run(home, ['kiro', 'preToolUse'], 'garbage')).toMatchObject({ status: 0, stdout: '' });
    const payload = (n: number) =>
      JSON.stringify({
        session_id: 'k',
        tool_name: 'shell',
        tool_input: { command: 'false' },
        tool_response: { items: [{ Json: { exit_status: 'exit status: 1', stderr: `e${n}` } }] },
      });
    for (let i = 0; i < 3; i += 1) run(home, ['kiro', 'postToolUse'], payload(i));
    const blocked = run(home, ['kiro', 'preToolUse'], JSON.stringify({ session_id: 'k', tool_name: 'shell', tool_input: { command: 'false' } }));
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain('ACC_GUARD loop tool=shell failures=3');
    expect(GUARD_TIMEOUT_MS).toBeLessThan(300);
  });
});
