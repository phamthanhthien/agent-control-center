import { createHash } from 'node:crypto';
import { mcpParts } from './claude.js';
import { kiroMcp } from './kiro.js';
import { categoryOf, exitCodeOf, ident, isObj, rec, str, type Json } from './util.js';

/*
 * Stuck loop breaker, part 1: what makes two tool calls "the same" and two failures "the same error".
 * Pure functions only. Nothing here stores or returns command text, tool input or error text: callers get hashes.
 */

const SIG_MAX_COMMAND = 8 * 1024;
const SIG_MAX_STRING = 4 * 1024;
const SIG_MAX_JSON = 64 * 1024;
const SIG_MAX_DEPTH = 4;
const SIG_MAX_ERROR_SOURCE = 16 * 1024;
const SIG_MAX_ERROR = 600;
/** Model-written keys that change between identical calls. Removed from the top level of a tool input. */
const SIG_NOISE_KEYS = new Set(['description', 'explanation', 'reason', 'title', 'timeout', 'run_in_background', 'is_background']);

export interface FailureSignature {
  /** Lowercase tool name for the block message (plain words only). */
  tool: string;
  category: string;
  /** Hash of tool key plus input key: "the same call". */
  call: string;
  /** Hash of the normalized error text plus exit code: "the same error". */
  error: string;
}

/** First `length` (default 16) hex characters of a SHA-256. */
export function sigHash(text: string, length = 16): string {
  return createHash('sha256').update(text).digest('hex').slice(0, length);
}

/** Trim, collapse whitespace runs to one space and cut. `cd a && pnpm test` and `pnpm test` stay different. */
export function normalizeCommand(command: string): string {
  return command.trim().replace(/\s+/g, ' ').slice(0, SIG_MAX_COMMAND);
}

function canonicalValue(value: unknown, depth: number, top: boolean): unknown {
  if (typeof value === 'string') return value.length > SIG_MAX_STRING ? value.slice(0, SIG_MAX_STRING) : value;
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= SIG_MAX_DEPTH) return '…';
  if (Array.isArray(value)) return value.slice(0, 200).map((item) => canonicalValue(item, depth + 1, false));
  if (isObj(value)) {
    const out: Json = {};
    for (const key of Object.keys(value).sort()) {
      if (top && SIG_NOISE_KEYS.has(key)) continue;
      out[key] = canonicalValue(value[key], depth + 1, false);
    }
    return out;
  }
  return null;
}

/** Canonical JSON of a tool input: sorted keys, bounded depth and size, model-written keys removed. */
export function canonicalInput(input: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(canonicalValue(input, 0, true)) ?? 'null';
  } catch {
    text = 'null';
  }
  return text.length > SIG_MAX_JSON ? text.slice(0, SIG_MAX_JSON) : text;
}

const SIG_ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[ -/]*[@-~]`, 'g');

/**
 * Error text reduced to what stays the same between two identical failures: no ANSI, timestamps, durations, ids,
 * temp paths or numbers. First 3 and last 3 distinct lines, at most 600 characters.
 */
export function normalizeErrorText(text: string): string {
  const lines: string[] = [];
  for (const raw of text.slice(0, SIG_MAX_ERROR_SOURCE).replace(SIG_ANSI, '').toLowerCase().split(/\r?\n/)) {
    const line = raw
      .replace(/\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}:?\d{2})?/g, '<t>')
      .replace(/\b\d{1,2}:\d{2}:\d{2}(?:\.\d+)?/g, '<t>')
      .replace(/\b\d+(?:\.\d+)?\s?(?:ms|secs?|seconds?|mins?|minutes?|hrs?|s|h)\b/g, '<d>')
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, '<uuid>')
      .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/g, '<hex>')
      .replace(/(?:\/private)?\/var\/folders\/[^\s'"]+|\/tmp\/[^\s'"]+|[a-z]:\\[^\s'"]*\\appdata\\local\\temp\\[^\s'"]*|%temp%[^\s'"]*/g, '<tmp>')
      .replace(/\d+/g, '#')
      .replace(/\s+/g, ' ')
      .trim();
    if (line && !lines.includes(line)) lines.push(line);
  }
  const kept = lines.length > 6 ? [...lines.slice(0, 3), ...lines.slice(-3)] : lines;
  return kept.join('\n').slice(0, SIG_MAX_ERROR);
}

/** String leaves of a tool response, depth and size bounded: stderr, stdout, output, kiro-cli `items[].Json`. */
function responseText(value: unknown, depth = 0, budget = { left: SIG_MAX_ERROR_SOURCE }): string[] {
  if (budget.left <= 0 || depth > 4) return [];
  if (typeof value === 'string') {
    const piece = value.slice(0, budget.left);
    budget.left -= piece.length;
    return [piece];
  }
  if (Array.isArray(value)) return value.slice(0, 20).flatMap((item) => responseText(item, depth + 1, budget));
  if (isObj(value))
    return Object.keys(value)
      .sort()
      .flatMap((key) => responseText(value[key], depth + 1, budget));
  return [];
}

/** The failure text a payload carries, in the field each tool uses. Empty when there is none. */
export function failureText(p: Json): string {
  const direct = str(p.error, SIG_MAX_ERROR_SOURCE) ?? str(p.error_message, SIG_MAX_ERROR_SOURCE);
  if (direct) return direct;
  return responseText(p.tool_response ?? p.tool_output).join('\n');
}

/** Tool key: `<target>:<tool>`, with MCP tools as `mcp:<server>:<tool>`. */
export function toolKeyOf(target: string, p: Json): { key: string; name: string } {
  const raw = str(p.tool_name, 120) ?? 'unknown';
  const mcp =
    target === 'kiro'
      ? kiroMcp(raw)
      : target === 'cursor' && raw.startsWith('MCP:')
        ? { server: ident(p.mcp_server_name) ?? 'unknown', tool: raw.slice(4) }
        : mcpParts(raw, p);
  if (mcp) return { key: `mcp:${mcp.server}:${mcp.tool}`.toLowerCase(), name: `mcp:${mcp.server}`.slice(0, 40) };
  const name = raw.toLowerCase();
  return { key: `${target}:${name}`, name: /^[\w:.@/-]+$/.test(name) ? name.slice(0, 40) : 'tool' };
}

/** Input key of a call: the shell command, or the canonical tool input. */
export function inputKeyOf(category: string, input: unknown): string {
  const command = rec(input).command;
  if (category === 'shell' && typeof command === 'string') return normalizeCommand(command);
  return canonicalInput(input);
}

/** Signature of the call in a hook payload (`PreToolUse`, `PostToolUse`, `PostToolUseFailure`). */
export function failureSignature(target: string, payload: unknown, failed = true): FailureSignature {
  const p = rec(payload);
  const { key, name } = toolKeyOf(target, p);
  const category = categoryOf(str(p.tool_name, 120) ?? '');
  const call = sigHash(`${key}/${inputKeyOf(category, p.tool_input)}`);
  if (!failed) return { tool: name, category, call, error: '' };
  const code = exitCodeOf(p.tool_response ?? p.tool_output);
  const normalized = normalizeErrorText(failureText(p));
  return { tool: name, category, call, error: sigHash(`${code === undefined ? '' : `exit=${code}\n`}${normalized}`) };
}
