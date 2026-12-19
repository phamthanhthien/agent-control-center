import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { categoryOf, exitCodeOf, isObj, num, rec, str, type Json } from './util.js';
import { failureSignature, sigHash } from './signature.js';
import { foldPath } from './spool.js';

/*
 * Stuck loop breaker, part 2: state, decision and output. Everything here fails open: any error, missing or invalid
 * state, or doubt means "allow". A block happens only when a complete, valid state file proves the streak.
 * The state holds hashes, the tool name, counts and timestamps. It never holds command text, input or error text.
 */

export const GUARD_DEFAULT_THRESHOLD = 3;
export const GUARD_DEFAULT_TTL_MINUTES = 15;
const GUARD_MIN_THRESHOLD = 2;
const GUARD_MAX_THRESHOLD = 10;
const GUARD_MIN_TTL = 1;
const GUARD_MAX_TTL = 120;
const GUARD_READ_CAP = 4096;
const GUARD_FILE_TTL_MS = 6 * 3600 * 1000;
const GUARD_TMP_TTL_MS = 60 * 1000;
const GUARD_MAX_FILES = 256;
const GUARD_SWEEP_CHANCE = 0.05;

export interface GuardConfig {
  enabled: boolean;
  threshold: number;
  ttlMs: number;
  disabledRoots: string[];
}

export interface LoopState {
  v: 1;
  tool: string;
  call: string;
  error: string;
  fails: number;
  lastTs: number;
  blocks: number;
}

export interface GuardOutcome {
  stdout: string;
  stderr: string;
  code: number;
}

/** What a loop guard hook event does: decide a call, record a result, or reset the streak. */
export type LoopEventKind = 'decide' | 'post' | 'reset';

function guardClamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = num(value);
  return n === undefined ? fallback : Math.min(max, Math.max(min, n));
}

/**
 * `<ACC_HOME>/guard.json` and the environment. A missing file means the defaults (on). A file that exists but cannot
 * be read or parsed turns the guard off. `ACC_LOOP_GUARD=0|off|false` disables it, `ACC_LOOP_GUARD_THRESHOLD=<n>` overrides the threshold.
 */
export function readGuardConfig(home: string, env: Record<string, string | undefined>): GuardConfig {
  const config: GuardConfig = {
    enabled: true,
    threshold: GUARD_DEFAULT_THRESHOLD,
    ttlMs: GUARD_DEFAULT_TTL_MINUTES * 60_000,
    disabledRoots: [],
  };
  try {
    const parsed: unknown = JSON.parse(readFileSync(path.join(home, 'guard.json'), 'utf8'));
    const loop = rec(rec(parsed).loop);
    if (!isObj(parsed)) config.enabled = false;
    if (loop.enabled === false) config.enabled = false;
    config.threshold = guardClamp(loop.threshold, GUARD_MIN_THRESHOLD, GUARD_MAX_THRESHOLD, GUARD_DEFAULT_THRESHOLD);
    config.ttlMs = guardClamp(loop.ttlMinutes, GUARD_MIN_TTL, GUARD_MAX_TTL, GUARD_DEFAULT_TTL_MINUTES) * 60_000;
    if (Array.isArray(loop.disabledRoots)) config.disabledRoots = loop.disabledRoots.filter((item): item is string => typeof item === 'string').slice(0, 200);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') config.enabled = false;
  }
  if (/^(0|off|false)$/i.test((env.ACC_LOOP_GUARD ?? '').trim())) config.enabled = false;
  if (env.ACC_LOOP_GUARD_THRESHOLD !== undefined && env.ACC_LOOP_GUARD_THRESHOLD.trim() !== '') {
    const n = Number(env.ACC_LOOP_GUARD_THRESHOLD);
    if (Number.isInteger(n)) config.threshold = Math.min(GUARD_MAX_THRESHOLD, Math.max(GUARD_MIN_THRESHOLD, n));
  }
  return config;
}

/** True when the guard applies to a workspace root: on, and the root is not under `disabledRoots`. */
export function guardAppliesTo(config: GuardConfig, root: string | undefined): boolean {
  if (!config.enabled) return false;
  if (!root || config.disabledRoots.length === 0) return true;
  const target = foldPath(root);
  return !config.disabledRoots.some((item) => {
    const base = foldPath(item);
    return base.length > 0 && (target === base || target.startsWith(`${base}/`));
  });
}

/** Which loop guard event a hook call is, or null when the guard ignores it. Kiro IDE (PascalCase) and Hermes are never matched. */
export function loopEventKind(target: string, native: string): LoopEventKind | null {
  if (target === 'claude-code' || target === 'codex') {
    if (native === 'PreToolUse') return 'decide';
    if (native === 'PostToolUse' || native === 'PostToolUseFailure') return 'post';
    return native === 'UserPromptSubmit' ? 'reset' : null;
  }
  if (target === 'cursor') {
    if (native === 'preToolUse') return 'decide';
    if (native === 'postToolUse' || native === 'postToolUseFailure') return 'post';
    return native === 'beforeSubmitPrompt' ? 'reset' : null;
  }
  if (target === 'kiro') {
    if (native === 'preToolUse') return 'decide';
    if (native === 'postToolUse') return 'post';
    return native === 'userPromptSubmit' ? 'reset' : null;
  }
  return null;
}

/** Session key of a payload, as the normalizers read it. Null means "no state, no block". */
export function loopSessionKey(target: string, p: Json): string | null {
  return str(p.session_id) ?? (target === 'cursor' ? (str(p.conversation_id) ?? null) : null);
}

/** Workspace root of a payload, for `disabledRoots`. */
export function loopRoot(_target: string, p: Json, env: Record<string, string | undefined>): string | undefined {
  const roots = Array.isArray(p.workspace_roots) ? p.workspace_roots : [];
  return str(roots[0], 400) ?? str(p.cwd, 400) ?? str(env.CLAUDE_PROJECT_DIR, 400) ?? str(env.CURSOR_PROJECT_DIR, 400) ?? str(env.ACC_CWD, 400);
}

export function guardStateDir(home: string): string {
  return path.join(home, 'guard', 'loop');
}

/** One file per (target, session). The name is a hash, so no value from a payload reaches a path. */
export function guardStatePath(home: string, target: string, sessionKey: string): string {
  return path.join(guardStateDir(home), `${sigHash(`${target}\u0000${sessionKey}`, 24)}.json`);
}

/** The state in a file, or null for anything that is not a complete, valid state of at most 4 KiB. */
export function readLoopState(file: string): LoopState | null {
  try {
    if (statSync(file).size > GUARD_READ_CAP) return null;
    const p = rec(JSON.parse(readFileSync(file, 'utf8')));
    const { tool, call, error, fails, lastTs, blocks } = p;
    if (p.v !== 1 || typeof tool !== 'string' || typeof call !== 'string' || typeof error !== 'string') return null;
    if (typeof fails !== 'number' || typeof lastTs !== 'number' || typeof blocks !== 'number') return null;
    if (!Number.isInteger(fails) || fails < 1 || fails > 1_000_000 || !Number.isFinite(lastTs) || !Number.isInteger(blocks) || blocks < 0) return null;
    return { v: 1, tool: tool.slice(0, 40), call: call.slice(0, 32), error: error.slice(0, 32), fails, lastTs, blocks };
  } catch {
    return null;
  }
}

export interface GuardIo {
  writeFileSync: typeof writeFileSync;
  renameSync: typeof renameSync;
  rmSync: typeof rmSync;
}

const GUARD_REAL_IO: GuardIo = { writeFileSync, renameSync, rmSync };

/**
 * Atomic write: a temp file next to the target, then a rename. Windows can refuse a rename over a file another process
 * holds (EPERM, EBUSY): retry once at once, never sleep. Returns false when the state could not be written.
 */
export function writeLoopState(file: string, state: LoopState, io: GuardIo = GUARD_REAL_IO): boolean {
  const tmp = `${file}.${process.pid}.${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}.tmp`;
  try {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    io.writeFileSync(tmp, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
    try {
      io.renameSync(tmp, file);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EBUSY') throw error;
      io.renameSync(tmp, file);
    }
    return true;
  } catch {
    try {
      io.rmSync(tmp, { force: true });
    } catch {
      // Nothing more to clean up.
    }
    return false;
  }
}

/** Delete old state files, stray temp files, and the oldest files beyond 256. Never throws. */
export function sweepGuardState(dir: string, now: number): void {
  try {
    const kept: { file: string; mtime: number }[] = [];
    for (const name of readdirSync(dir)) {
      const file = path.join(dir, name);
      try {
        const mtime = statSync(file).mtimeMs;
        const limit = name.endsWith('.tmp') ? GUARD_TMP_TTL_MS : GUARD_FILE_TTL_MS;
        if (now - mtime > limit) rmSync(file, { force: true });
        else kept.push({ file, mtime });
      } catch {
        // Removed by another hook meanwhile.
      }
    }
    kept.sort((a, b) => a.mtime - b.mtime);
    for (const old of kept.slice(0, Math.max(0, kept.length - GUARD_MAX_FILES))) rmSync(old.file, { force: true });
  } catch {
    // Nothing to sweep.
  }
}

/**
 * Count one tool result or reset the streak, after the duplicate-call check. `now` is the hook start time.
 * Never throws and returns nothing: a failed write only means a missed count.
 */
export function recordLoopEvent(home: string, target: string, native: string, payload: unknown, now: number): void {
  try {
    const kind = loopEventKind(target, native);
    if (kind === null || kind === 'decide') return;
    const p = rec(payload);
    if (target === 'claude-code' && 'cursor_version' in p) return;
    const sessionKey = loopSessionKey(target, p);
    if (!sessionKey) return;
    const file = guardStatePath(home, target, sessionKey);
    if (kind === 'reset') {
      rmSync(file, { force: true });
      return;
    }
    if (p.is_interrupt === true) return;
    if (target === 'cursor' && str(p.failure_type) === 'permission_denied') return;
    const failed = native === 'PostToolUseFailure' || native === 'postToolUseFailure' || exitFailed(p);
    const state = readLoopState(file);
    if (!failed) {
      if (!state || now < state.lastTs) return;
      // A successful edit changes the world, so a re-run is a new attempt. Another call's success leaves the streak alone.
      if (categoryOf(str(p.tool_name, 120) ?? '') === 'write' || failureSignature(target, p, false).call === state.call) rmSync(file, { force: true });
      return;
    }
    if (state && now < state.lastTs) return;
    const sig = failureSignature(target, p, true);
    const same = state !== null && state.call === sig.call && state.error === sig.error;
    const next: LoopState = same
      ? { ...state, fails: state.fails + 1, lastTs: now }
      : { v: 1, tool: sig.tool, call: sig.call, error: sig.error, fails: 1, lastTs: now, blocks: 0 };
    writeLoopState(file, next);
    if (Math.random() < GUARD_SWEEP_CHANCE) sweepGuardState(guardStateDir(home), now);
  } catch {
    // Fail open.
  }
}

function exitFailed(p: Json): boolean {
  const code = exitCodeOf(p.tool_response ?? p.tool_output);
  return code !== undefined && code !== 0;
}

export interface LoopDecision {
  block: boolean;
  hint: string;
  userMessage: string;
  telemetry?: { tool: string; callHash: string; failures: number };
}

const GUARD_ALLOW: LoopDecision = { block: false, hint: '', userMessage: '' };

/** The text every target's agent channel gets (spec 2.8). The command and the error are never repeated. */
export function loopBlockText(state: LoopState, threshold: number, ttlMs: number): LoopDecision {
  const minutes = Math.round(ttlMs / 60_000);
  const second = `ACC blocked this call: it is identical to the last ${state.fails} calls in this session, which failed with the same error.`;
  const hint = [
    `ACC_GUARD loop tool=${state.tool} failures=${state.fails} threshold=${threshold} blocked=${state.blocks} sig=${state.call.slice(0, 8)}`,
    second,
    'Do not retry it unchanged. Read the error, change the command or its input, fix the cause first, or ask the user.',
    `This block ends when you change the call, after a successful file edit, after the user's next message, or in ${minutes} minutes.`,
    'The user can turn this off with: acc guard loop off',
  ].join('\n');
  return { block: true, hint, userMessage: second, telemetry: { tool: state.tool, callHash: state.call, failures: state.fails } };
}

/**
 * Block the call when it is identical to the one that failed `threshold` times in a row, inside the TTL. Allowing writes
 * nothing; a block counts itself and extends the TTL.
 */
export function decideLoop(home: string, target: string, native: string, payload: unknown, now: number, config: GuardConfig): LoopDecision {
  try {
    if (loopEventKind(target, native) !== 'decide') return GUARD_ALLOW;
    const p = rec(payload);
    if (target === 'claude-code' && 'cursor_version' in p) return GUARD_ALLOW;
    const sessionKey = loopSessionKey(target, p);
    if (!sessionKey) return GUARD_ALLOW;
    const file = guardStatePath(home, target, sessionKey);
    const state = readLoopState(file);
    if (!state) return GUARD_ALLOW;
    if (now < state.lastTs) {
      rmSync(file, { force: true });
      return GUARD_ALLOW;
    }
    if (now - state.lastTs >= config.ttlMs) return GUARD_ALLOW;
    if (state.fails < config.threshold) return GUARD_ALLOW;
    if (failureSignature(target, p, false).call !== state.call) return GUARD_ALLOW;
    const next: LoopState = { ...state, blocks: state.blocks + 1, lastTs: now };
    writeLoopState(file, next);
    return loopBlockText(next, config.threshold, config.ttlMs);
  } catch {
    return GUARD_ALLOW;
  }
}

/** What a decision hook prints to allow the call. Cursor needs valid JSON; the others print nothing (no decision). */
export function guardAllowOutput(target: string): GuardOutcome {
  return { stdout: target === 'cursor' ? '{"permission":"allow"}\n' : '', stderr: '', code: 0 };
}

/** What a decision hook prints to block the call, in each target's wire format. */
export function guardBlockOutput(target: string, decision: LoopDecision): GuardOutcome {
  if (target === 'cursor') {
    return { stdout: `${JSON.stringify({ permission: 'deny', user_message: decision.userMessage, agent_message: decision.hint })}\n`, stderr: '', code: 0 };
  }
  if (target === 'kiro') return { stdout: '', stderr: `${decision.hint}\n`, code: 2 };
  const output = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.hint } };
  return { stdout: `${JSON.stringify(output)}\n`, stderr: '', code: 0 };
}
