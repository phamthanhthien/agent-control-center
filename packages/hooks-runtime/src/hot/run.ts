import type { AgentEvent } from '@acc/core';
import { normalizeClaude, normalizeCodex } from './claude.js';
import { normalizeCursor } from './cursor.js';
import { normalizeHermes } from './hermes.js';
import { normalizeKiro } from './kiro.js';
import { buildContent, linkContent, rootOf } from './content.js';
import { callKey, claimCall } from './dedupe.js';
import {
  decideLoop,
  guardAllowOutput,
  guardAppliesTo,
  guardBlockOutput,
  loopEventKind,
  loopRoot,
  loopSessionKey,
  readGuardConfig,
  recordLoopEvent,
  type GuardOutcome,
} from './guard.js';
import { accHomeDir, appendContent, appendEvents, contentEnabledFor, contentSpoolFile, probeActive, readTelemetryFlag, spoolFile } from './spool.js';
import { failureSignature, sigHash } from './signature.js';
import { probeKeysOf, rec } from './util.js';

export const MAX_STDIN = 1 << 20;
export const HARD_TIMEOUT_MS = 300;
/** Decision hooks answer sooner, so the whole call stays under the 300 ms budget. */
export const GUARD_TIMEOUT_MS = 250;

type Normalizer = (native: string, payload: unknown, env: Record<string, string | undefined>) => AgentEvent[];

export const NORMALIZERS: Record<string, Normalizer> = {
  cursor: normalizeCursor,
  'claude-code': normalizeClaude,
  codex: normalizeCodex,
  kiro: normalizeKiro,
  hermes: normalizeHermes,
};

/**
 * What the tool expects on stdout when there is no handoff inject. Cursor wants `{}`; its
 * `beforeSubmitPrompt` hook can block the prompt, so the fallback is `{"continue":true}` (handoff inject adds
 * `additional_context` on the first prompt of a conversation). Codex wants `{}` only for `Stop`. Kiro and Claude get
 * nothing: stdout of `userPromptSubmit`, `agentSpawn` and `SessionStart` would enter the agent context.
 */
export function stdoutFor(target: string, native: string): '' | '{}\n' | '{"continue":true}\n' {
  if (target === 'cursor') return native === 'beforeSubmitPrompt' ? '{"continue":true}\n' : '{}\n';
  if (target === 'codex' && native === 'Stop') return '{}\n';
  return '';
}

export interface StdinLike {
  isTTY?: boolean;
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  on(event: 'end' | 'close' | 'error', listener: () => void): unknown;
  destroy?: () => void;
  resume?: () => void;
}

export function readStdin(stream: StdinLike, max = MAX_STDIN): Promise<string> {
  if (stream.isTTY) return Promise.resolve('');
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    stream.on('data', (chunk) => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > max) {
        finish();
        stream.destroy?.();
        return;
      }
      chunks.push(buffer);
    });
    stream.on('end', finish);
    stream.on('close', finish);
    stream.on('error', finish);
  });
}

export interface HookRunOptions {
  /** Milliseconds elapsed so far. The real hook passes time since process start; in-process callers get time since the call. */
  clock?: () => number;
  platform?: string;
  pid?: number;
}

/** Normalize one payload and append it to the spool. Never throws. Returns the events it wrote. */
export async function runHook(argv: string[], env: Record<string, string | undefined>, stream: StdinLike, options: HookRunOptions = {}): Promise<AgentEvent[]> {
  const target = (argv[0] ?? '').slice(0, 40);
  const native = (argv[1] ?? '').replace(/[^\w:.-]/g, '').slice(0, 60);
  const t0 = performance.now();
  const startedAt = Date.now();
  const clock = options.clock ?? (() => performance.now() - t0);
  try {
    const home = accHomeDir(env);
    const flag = readTelemetryFlag(home);
    // The loop guard counts tool results with or without telemetry, hashes only.
    const guard = (() => {
      const kind = loopEventKind(target, native);
      return kind === 'post' || kind === 'reset' ? readGuardConfig(home, env) : null;
    })();
    if (!flag && !guard?.enabled) return [];
    const normalize = NORMALIZERS[target];
    if (!normalize) return [];
    const raw = await readStdin(stream);
    // The same ACC hook registered at user and repo level fires twice; record the event once.
    if (!claimCall(home, callKey(target, native, raw))) return [];
    const payload: unknown = raw.trim() ? JSON.parse(raw) : {};
    if (guard && guardAppliesTo(guard, loopRoot(target, rec(payload), env))) recordLoopEvent(home, target, native, payload, startedAt);
    if (!flag) return [];
    const hookEnv = { ...env, ACC_SHELL_MODE: flag.shell, ACC_CWD: process.cwd() };
    const events = normalize(native, payload, hookEnv);
    // Session content: only for workspaces with content on. Redacted here, so no secret reaches the spool.
    const now = Date.now();
    const content = contentEnabledFor(home, rootOf(target, rec(payload), hookEnv)) ? buildContent(target, native, payload, hookEnv, now) : null;
    if (content) linkContent(events, content);
    if (events.length === 0 && !content) return [];
    const probe = probeActive(home, now) ? probeKeysOf(payload) : undefined;
    const hookMs = Math.round(clock());
    for (const event of events) {
      event.hookMs = hookMs;
      if (event.type === 'tool.call' && event.tool?.ok === false) {
        events.push({ ...event, type: 'tool.failed', tool: { ...event.tool } });
      }
      if (event.type === 'tool.failed' && event.tool) {
        const signature = failureSignature(target, payload);
        event.tool.sig = sigHash(signature.call + ':' + signature.error);
      }
      if (probe) event.probeKeys = probe;
    }
    if (events.length > 0) appendEvents(spoolFile(home, target, new Date(now), options.platform ?? process.platform, options.pid ?? process.pid), events);
    if (content) appendContent(contentSpoolFile(home, target, new Date(now), options.platform ?? process.platform, options.pid ?? process.pid), content);
    return events;
  } catch {
    return [];
  }
}

export function isGuardDecision(target: string, native: string): boolean {
  return loopEventKind(target, native) === 'decide';
}

/**
 * Answer a `PreToolUse` style hook: block the call that repeats a failure `threshold` times in a row, else allow.
 * A block emits metadata when telemetry is on. Decision and recording failures are handled independently.
 */
export async function runGuardDecision(
  argv: string[],
  env: Record<string, string | undefined>,
  stream: StdinLike,
  now: number = Date.now()
): Promise<GuardOutcome> {
  const target = (argv[0] ?? '').slice(0, 40);
  const native = (argv[1] ?? '').replace(/[^\w:.-]/g, '').slice(0, 60);
  try {
    const home = accHomeDir(env);
    const config = readGuardConfig(home, env);
    if (!config.enabled || !isGuardDecision(target, native)) return guardAllowOutput(target);
    const raw = await readStdin(stream);
    const payload: unknown = JSON.parse(raw);
    if (!guardAppliesTo(config, loopRoot(target, rec(payload), env))) return guardAllowOutput(target);
    const decision = decideLoop(home, target, native, payload, now, config);
    if (!decision.block) return guardAllowOutput(target);
    if (decision.telemetry) {
      try {
        const hookPayload = rec(payload);
        if (readTelemetryFlag(home) && claimCall(home, callKey(target, native, raw))) {
          const { tool, callHash, failures } = decision.telemetry;
          appendEvents(spoolFile(home, target, new Date(now), process.platform, process.pid), [
            {
              v: 1,
              target,
              surface: target === 'cursor' ? 'ide' : 'cli',
              native,
              type: 'guard.block',
              ts: now,
              sessionKey: loopSessionKey(target, hookPayload),
              root: loopRoot(target, hookPayload, env) ?? process.cwd(),
              tool: { name: tool, category: 'other' },
              guard: { callHash, failures },
            },
          ]);
        }
      } catch {
        // Spool errors cannot change the guard's decision.
      }
    }
    return guardBlockOutput(target, decision);
  } catch {
    return guardAllowOutput(target);
  }
}
