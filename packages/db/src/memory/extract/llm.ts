import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { redactText } from '@acc/hooks-runtime';
import { MEMORY_TEXT_MAX, MEMORY_TYPES, type MemoryScope, type MemoryType } from '../types.js';
import type { SessionSlice } from './slice.js';

/*
 * LLM tier (docs/spec-memory.md §4.3, §10). The CLI of the tool that made the session reads a short, redacted excerpt and
 * answers with JSON. Verified in M0: Kiro `chat --no-interactive --trust-tools=`, Cursor `-p --mode ask --trust`, both
 * run in an empty folder outside any repo so no rules or MCP servers load.
 * PRIVACY: the excerpt is redacted twice (secrets, emails, the home folder) and `<private>` blocks never reach it.
 */

export type Provider = 'kiro' | 'cursor';

export const EXCERPT_MAX_BYTES = 8 * 1024;
export const MAX_ITEMS = 8;
export const LLM_CONFIDENCE_CAP = 0.7;
export const LLM_TIMEOUT_MS = 180_000;

const PRIVATE = /<private>[\s\S]*?<\/private>/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** Terminal colour and cursor codes. Built from the escape character so the pattern holds no control character. */
export const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g');

/** Redact a text before it leaves for an LLM: secrets, emails, the home folder, `<private>` blocks. */
export function scrub(value: string): string {
  const home = homedir();
  let text = value.replace(PRIVATE, ' [private omitted] ');
  if (home.length > 3) text = text.split(home).join('~');
  return redactText(text).replace(EMAIL, '[email]');
}

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export interface Excerpt {
  text: string;
  bytes: number;
  /** Number of prompts the excerpt carries. A session without prompts is not sent to an LLM. */
  prompts: number;
  /** Turns the evidence refers to, for `evidence_turns` checks. */
  turns: number[];
}

interface Line {
  text: string;
  /** Lower number is dropped last. */
  priority: number;
  order: number;
}

/**
 * A compressed view of the slice, at most 8 KB: what the person asked, which commands passed or failed, which files
 * changed, the start of each reply. Under budget everything stays; over it, replies and edits go first.
 */
export function buildExcerpt(slice: SessionSlice, maxBytes: number = EXCERPT_MAX_BYTES): Excerpt {
  const lines: Line[] = [];
  let order = 0;
  let prompts = 0;
  const turns = new Set<number>();
  const edits = new Map<number, string[]>();
  for (const action of slice.actions) {
    order += 1;
    if (action.kind === 'prompt') {
      prompts += 1;
      turns.add(action.turn);
      lines.push({ text: `[turn ${action.turn}] USER: ${clip(scrub(action.text), 700)}`, priority: 0, order });
    } else if (action.kind === 'reply') {
      lines.push({ text: `[turn ${action.turn}] AGENT: ${clip(scrub(action.text), 260)}`, priority: 3, order });
    } else if (action.kind === 'shell') {
      const state = action.ok === false ? 'FAILED' : action.ok === true ? 'ok' : '?';
      const why = action.error ? ` — ${clip(scrub(action.error), 140)}` : '';
      lines.push({ text: `[turn ${action.turn}] ran \`${clip(scrub(action.display), 160)}\` → ${state}${why}`, priority: action.ok === false ? 1 : 2, order });
    } else {
      const list = edits.get(action.turn) ?? [];
      if (!list.includes(action.path)) list.push(action.path);
      edits.set(action.turn, list);
    }
  }
  for (const [turn, files] of edits) {
    order += 1;
    lines.push({
      text: `[turn ${turn}] edited ${files
        .slice(0, 6)
        .map((file) => scrub(file))
        .join(', ')}${files.length > 6 ? ` +${files.length - 6}` : ''}`,
      priority: 2,
      order: order + turn,
    });
  }
  const sorted = lines.sort((a, b) => a.order - b.order);
  let keep = sorted;
  const size = (items: Line[]): number => Buffer.byteLength(items.map((item) => item.text).join('\n'), 'utf8');
  for (const level of [3, 2, 1, 0]) {
    if (size(keep) <= maxBytes) break;
    // Drop the oldest lines of this priority first, so the end of the session survives.
    const drop = keep.filter((item) => item.priority === level);
    for (const item of drop) {
      if (size(keep) <= maxBytes) break;
      keep = keep.filter((other) => other !== item);
    }
  }
  let text = keep.map((item) => item.text).join('\n');
  while (Buffer.byteLength(text, 'utf8') > maxBytes) text = text.slice(0, Math.floor(text.length * 0.9));
  for (const item of keep) {
    const match = /^\[turn (\d+)\]/.exec(item.text);
    if (match) turns.add(Number(match[1]));
  }
  return { text, bytes: Buffer.byteLength(text, 'utf8'), prompts, turns: [...turns].sort((a, b) => a - b) };
}

/** The instruction handed to the CLI. English: the model answers in the language of the work, the schema is fixed. */
export function buildPrompt(excerpt: Excerpt, context: { repo: string; tool: string }): string {
  return [
    'You extract long-term memories from a coding-agent session. Do not use any tools. Do not explain.',
    `Repo: ${context.repo}. Tool: ${context.tool}.`,
    'Reply with ONLY a JSON array (no markdown fence) of at most 8 items. Each item:',
    '{"text": string (one self-contained sentence, max 300 chars, understandable alone, no "it" or "this"),',
    ' "type": "decision" | "fix" | "convention" | "lesson" | "fact",',
    ' "scope_hint": "repo" | "global",',
    ' "entities": string[] (packages, files, services named),',
    ' "evidence_turns": number[] (turn numbers from the excerpt),',
    ' "confidence": number between 0 and 1}',
    'Keep only knowledge that will help in a later session: decisions with their reason, how a hard bug was fixed, team conventions, lessons, facts about the system.',
    'Skip chit-chat, one-off questions and anything you are not sure about. Never copy secrets. Return [] when nothing qualifies.',
    '',
    '--- SESSION EXCERPT ---',
    excerpt.text,
    '--- END ---',
  ].join('\n');
}

export interface ParsedItem {
  text: string;
  type: MemoryType;
  scope: MemoryScope;
  entities: string[];
  turns: number[];
  confidence: number;
}

export interface ParseResult {
  items: ParsedItem[];
  /** Items that failed the schema. */
  dropped: number;
  error?: string;
}

/** The first balanced JSON array in a text, or null. */
export function firstArray(text: string): string | null {
  const start = text.indexOf('[');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i]!;
    if (inString) {
      if (char === '\\') i += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  const end = text.lastIndexOf(']');
  return end > start ? text.slice(start, end + 1) : null;
}

/** Lenient JSON: strips ANSI, fences and trailing commas, then checks every item against the schema. */
export function parseItems(stdout: string): ParseResult {
  const cleaned = stdout.replace(ANSI, '').replace(/```(?:json)?/gi, '');
  const chunk = firstArray(cleaned);
  if (!chunk) return { items: [], dropped: 0, error: 'no JSON array in the answer' };
  let value: unknown;
  try {
    value = JSON.parse(chunk);
  } catch {
    try {
      value = JSON.parse(chunk.replace(/,\s*([\]}])/g, '$1'));
    } catch (error) {
      return { items: [], dropped: 0, error: `answer is not valid JSON: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  if (!Array.isArray(value)) return { items: [], dropped: 0, error: 'answer is not a JSON array' };
  const items: ParsedItem[] = [];
  let dropped = 0;
  for (const raw of value) {
    const item = raw as Record<string, unknown> | null;
    const text = typeof item?.text === 'string' ? item.text.replace(/\s+/g, ' ').trim() : '';
    const type = item?.type;
    if (!item || !text || text.length > MEMORY_TEXT_MAX || !MEMORY_TYPES.includes(type as MemoryType)) {
      dropped += 1;
      continue;
    }
    const entities = Array.isArray(item.entities)
      ? item.entities.filter((name): name is string => typeof name === 'string' && name.length < 120).slice(0, 10)
      : [];
    const turns = Array.isArray(item.evidence_turns)
      ? item.evidence_turns.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).slice(0, 10)
      : [];
    const confidence = typeof item.confidence === 'number' && Number.isFinite(item.confidence) ? Math.min(Math.max(item.confidence, 0), 1) : 0.5;
    items.push({
      text,
      type: type as MemoryType,
      scope: item.scope_hint === 'global' ? 'global' : 'repo',
      entities,
      turns,
      // The model's own confidence is not trusted (spec §5.2).
      confidence: Math.min(confidence, LLM_CONFIDENCE_CAP),
    });
    if (items.length >= MAX_ITEMS) break;
  }
  return { items, dropped };
}

/* ------------------------------------------------------------------ running a CLI */

export interface RunnerResult {
  status: number | null;
  stdout: string;
  stderr: string;
  /** Set when the program could not start (not installed) or timed out. */
  error?: string;
}

export type Runner = (command: string, args: string[], options: { cwd: string; timeoutMs: number }) => RunnerResult;

/**
 * A `.js`, `.mjs` or `.cjs` file named by `ACC_KIRO_CLI` or `ACC_CURSOR_AGENT` runs under this Node binary. Windows cannot
 * start a script by its shebang (EFTYPE), and a `.cmd` shim would need a shell, which cannot carry a multi-line prompt safely.
 */
function launcher(command: string, args: string[]): [string, string[]] {
  return /\.[cm]?js$/i.test(command) ? [process.execPath, [command, ...args]] : [command, args];
}

export const defaultRunner: Runner = (command, args, options) => {
  const [file, fileArgs] = launcher(command, args);
  const result = spawnSync(file, fileArgs, {
    cwd: options.cwd,
    encoding: 'utf8',
    timeout: options.timeoutMs,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ? ((result.error as NodeJS.ErrnoException).code === 'ENOENT' ? 'not installed' : result.error.message) : undefined,
  };
};

/** Binary of a provider. `ACC_KIRO_CLI` and `ACC_CURSOR_AGENT` override it (tests, unusual installs). */
export function providerBinary(provider: Provider): string {
  if (provider === 'kiro') return process.env.ACC_KIRO_CLI || 'kiro-cli';
  return process.env.ACC_CURSOR_AGENT || 'cursor-agent';
}

export interface Availability {
  ready: boolean;
  reason?: string;
}

/** Installed and logged in. `whoami` / `status` print "Logged in" when a session exists (M0). */
export function providerAvailable(provider: Provider, runner: Runner = defaultRunner): Availability {
  const bin = providerBinary(provider);
  const args = provider === 'kiro' ? ['whoami'] : ['status'];
  const result = runner(bin, args, { cwd: tmpdir(), timeoutMs: 20_000 });
  if (result.error === 'not installed') return { ready: false, reason: `${bin} is not installed` };
  if (result.error) return { ready: false, reason: `${bin}: ${result.error}` };
  const out = `${result.stdout}\n${result.stderr}`.replace(ANSI, '');
  if (result.status !== 0 || !/logged in/i.test(out)) return { ready: false, reason: `${bin} is not logged in` };
  return { ready: true };
}

export interface LlmOutcome {
  ok: boolean;
  stdout: string;
  error?: string;
  durationMs: number;
}

/** Ask the provider's CLI, from an empty temporary folder. Never throws. */
export function runProvider(provider: Provider, prompt: string, runner: Runner = defaultRunner, timeoutMs: number = LLM_TIMEOUT_MS): LlmOutcome {
  const started = Date.now();
  const cwd = mkdtempSync(path.join(tmpdir(), 'acc-memory-llm-'));
  try {
    const bin = providerBinary(provider);
    const args =
      provider === 'kiro'
        ? ['chat', '--no-interactive', '--trust-tools=', '--wrap', 'never', prompt]
        : ['-p', '--mode', 'ask', '--trust', '--output-format', 'text', prompt];
    const result = runner(bin, args, { cwd, timeoutMs });
    const durationMs = Date.now() - started;
    if (result.error) return { ok: false, stdout: '', error: result.error, durationMs };
    if (result.status !== 0)
      return { ok: false, stdout: result.stdout, error: `exit ${result.status}: ${result.stderr.replace(ANSI, '').trim().slice(0, 300)}`, durationMs };
    return { ok: true, stdout: result.stdout, durationMs };
  } catch (error) {
    return { ok: false, stdout: '', error: error instanceof Error ? error.message : String(error), durationMs: Date.now() - started };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
