import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { toPosix } from '@acc/core';
import {
  ACTIVE_MS,
  asText,
  fillTimes,
  isRecord,
  lastTs,
  onlyTemporary,
  parseJson,
  skip,
  type ImportedSession,
  type ReaderContext,
  type Step,
} from './common.js';

/*
 * Codex CLI keeps one JSONL per session at `<codex dir>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`
 * (`$CODEX_HOME`, else `~/.codex`). Each line is `{ timestamp, type, payload }` (a RolloutLine):
 *   session_meta   payload { id, timestamp, cwd, cli_version, originator, source, git: { branch } }
 *   turn_context   payload { cwd, model, ... }
 *   response_item  payload.type = message { role, content: [{ type: input_text | output_text, text }] }
 *                                 function_call { name, arguments (JSON text), call_id }
 *                                 function_call_output { call_id, output }
 *                                 local_shell_call { call_id, action: { type: exec, command[] } }
 *                                 custom_tool_call { name, input, call_id } / custom_tool_call_output
 *                                 reasoning, web_search_call, ghost_snapshot (not read)
 *   event_msg      payload.type = user_message { message } / agent_message { message } / token_count / ...
 *   compacted      (not read)
 * The first Codex versions wrote the bare items without the `{ timestamp, type, payload }` envelope; a line without a
 * `payload` is read as the payload itself. A `response_item` user message also holds what Codex injects (AGENTS.md,
 * environment context), so the typed prompt is taken from the `user_message` event when the file has them.
 * Sources: https://github.com/openai/codex (codex-rs/protocol/src/protocol.rs, models.rs; rollout/recorder.rs) and
 * https://github.com/kvsankar/agent-history/blob/master/docs/codex-format.md.
 * Anything not listed is skipped; a bad line never stops the file.
 */

type ToolStep = Extract<Step, { kind: 'tool' }>;

interface TaggedStep {
  step: Step;
  /** `event` steps come from event_msg, `item` steps from response_item. */
  from: 'event' | 'item';
}

/** Texts Codex puts in a `user` message that the person did not type. */
const INJECTED = [
  /^<environment_context>/,
  /^<user_instructions>/,
  /^# AGENTS\.md instructions/,
  /^<INSTRUCTIONS>/,
  /^<permissions instructions>/,
  /^<collaboration_mode>/,
];

function messageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => (isRecord(block) && typeof block.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join('\n');
}

function parseArguments(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  return parseJson(raw) ?? raw;
}

/** A shell command as one string: `["bash","-lc","ls -la"]` becomes `ls -la`. */
function commandText(command: unknown): string | undefined {
  if (typeof command === 'string') return command || undefined;
  if (!Array.isArray(command) || command.length === 0) return undefined;
  const parts = command.map(String);
  if (parts.length >= 3 && /^(?:\/\S*\/)?(?:bash|sh|zsh)$/.test(parts[0]!) && /^-\w*c$/.test(parts[1]!)) return parts[2];
  if (parts.length >= 3 && /^(?:powershell|pwsh)(?:\.exe)?$/i.test(parts[0]!)) return parts[parts.length - 1];
  return parts.join(' ');
}

const SHELL_TOOLS = new Set(['shell', 'shell_command', 'exec_command', 'local_shell', 'container.exec', 'unified_exec', 'bash']);

/** The files an `apply_patch` envelope touches, one entry each, with the part of the patch that belongs to the file. */
export function splitPatch(text: string): { path: string; op: 'add' | 'update' | 'delete'; patch: string }[] {
  const out: { path: string; op: 'add' | 'update' | 'delete'; patch: string }[] = [];
  let current: { path: string; op: 'add' | 'update' | 'delete'; lines: string[] } | null = null;
  const flush = (): void => {
    if (current) out.push({ path: current.path, op: current.op, patch: current.lines.join('\n') });
    current = null;
  };
  for (const line of text.split('\n')) {
    const head = /^\*\*\* (Add|Update|Delete) File: (.+?)\s*$/.exec(line);
    if (head) {
      flush();
      current = { path: head[2]!, op: head[1]!.toLowerCase() as 'add' | 'update' | 'delete', lines: [] };
      continue;
    }
    if (/^\*\*\* (?:End Patch|Begin Patch)/.test(line)) continue;
    current?.lines.push(line);
  }
  flush();
  return out;
}

interface ToolOutput {
  text: string;
  ok?: boolean;
}

/** Codex wraps results in several shapes: plain text, `{output, metadata:{exit_code}}`, `{content, success}`, `Exit code: N`. */
function toolOutput(raw: unknown, shell: boolean): ToolOutput {
  let value: unknown = raw;
  if (typeof value === 'string' && value.trimStart().startsWith('{')) value = parseJson(value) ?? value;
  let text = '';
  let ok: boolean | undefined;
  let code: number | undefined;
  if (isRecord(value)) {
    const body = value.output ?? value.content ?? value.stdout;
    text = typeof body === 'string' ? body : Array.isArray(body) ? messageText(body) : asText(body);
    if (typeof value.success === 'boolean') ok = value.success;
    const meta = value.metadata;
    if (isRecord(meta) && typeof meta.exit_code === 'number') code = meta.exit_code;
  } else text = typeof value === 'string' ? value : asText(value);
  const header = /^Exit code: (-?\d+)\n(?:Wall time: [^\n]*\n)?Output:\n?/.exec(text);
  if (header) {
    code = Number(header[1]);
    text = text.slice(header[0].length);
  }
  if (code !== undefined) ok = code === 0;
  return { text: shell && code !== undefined ? `exit status: ${code}\n${text}` : text, ok };
}

export interface ParsedCodex {
  steps: Step[];
  id?: string;
  cwds: string[];
  model?: string;
  startedMs: number | null;
  endedMs: number | null;
}

/** Turn the lines of one rollout file into steps. Exported for tests. Never throws on a bad line. */
export function parseCodexLines(lines: string[]): ParsedCodex {
  const tagged: TaggedStep[] = [];
  const tools = new Map<string, ToolStep[]>();
  const cwds: string[] = [];
  let id: string | undefined;
  let model: string | undefined;
  let startedMs: number | null = null;
  let endedMs: number | null = null;
  const addCwd = (value: unknown): void => {
    if (typeof value === 'string' && value && !cwds.includes(value)) cwds.push(value);
  };
  const addTool = (callId: string, name: string, input: unknown, ts: number | null): ToolStep[] => {
    const steps: ToolStep[] = [];
    const patchText =
      name === 'apply_patch'
        ? typeof input === 'string'
          ? input
          : isRecord(input) && typeof input.input === 'string'
            ? input.input
            : isRecord(input) && typeof input.patch === 'string'
              ? input.patch
              : undefined
        : undefined;
    const shellText = SHELL_TOOLS.has(name) && isRecord(input) ? commandText(input.command ?? input.cmd) : undefined;
    const embedded = patchText ?? (shellText?.includes('*** Begin Patch') ? shellText : undefined);
    if (embedded) {
      const files = splitPatch(embedded);
      files.forEach((file, index) =>
        steps.push({
          kind: 'tool',
          ts,
          id: files.length === 1 ? callId : `${callId}#${index}`,
          name: file.op === 'delete' ? 'delete_file' : 'apply_patch',
          input: { path: file.path, patch: file.patch },
        })
      );
    }
    if (steps.length === 0) {
      if (shellText !== undefined) steps.push({ kind: 'tool', ts, id: callId, name: 'shell', input: { command: shellText } });
      else steps.push({ kind: 'tool', ts, id: callId, name, input });
    }
    tools.set(callId, steps);
    for (const step of steps) tagged.push({ step, from: 'item' });
    return steps;
  };
  const finish = (callId: string, raw: unknown): void => {
    const steps = tools.get(callId);
    if (!steps) return;
    for (const step of steps) {
      const result = toolOutput(raw, step.name === 'shell');
      step.output = result.text;
      if (result.ok !== undefined) step.ok = result.ok;
    }
  };

  for (const line of lines) {
    if (!line.trim()) continue;
    const entry = parseJson<Record<string, unknown>>(line);
    if (!isRecord(entry)) continue;
    const enveloped = isRecord(entry.payload);
    const kind = enveloped ? entry.type : 'response_item';
    const payload = enveloped ? (entry.payload as Record<string, unknown>) : entry;
    const parsedTs = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : Number.NaN;
    const ts = Number.isNaN(parsedTs) ? null : parsedTs;
    if (ts !== null) {
      startedMs = startedMs === null ? ts : Math.min(startedMs, ts);
      endedMs = endedMs === null ? ts : Math.max(endedMs, ts);
    }
    if (!enveloped && typeof entry.id === 'string' && !('type' in entry)) {
      // The oldest files start with a bare `{ id, timestamp, instructions }` line.
      id ??= entry.id;
      continue;
    }
    if (kind === 'session_meta') {
      if (typeof payload.id === 'string') id ??= payload.id;
      addCwd(payload.cwd);
      const stamp = typeof payload.timestamp === 'string' ? Date.parse(payload.timestamp) : Number.NaN;
      if (!Number.isNaN(stamp)) startedMs = startedMs === null ? stamp : Math.min(startedMs, stamp);
    } else if (kind === 'turn_context') {
      addCwd(payload.cwd);
      if (typeof payload.model === 'string' && payload.model) model = payload.model;
    } else if (kind === 'event_msg') {
      const text = typeof payload.message === 'string' ? payload.message : '';
      if (payload.type === 'user_message' && text.trim()) tagged.push({ from: 'event', step: { kind: 'prompt', ts, text } });
      else if (payload.type === 'agent_message' && text.trim()) tagged.push({ from: 'event', step: { kind: 'reply', ts, text } });
    } else if (kind === 'response_item') {
      const type = payload.type;
      if (type === 'message') {
        const text = messageText(payload.content);
        if (!text.trim()) continue;
        if (payload.role === 'user') {
          if (!INJECTED.some((pattern) => pattern.test(text.trimStart()))) tagged.push({ from: 'item', step: { kind: 'prompt', ts, text } });
        } else if (payload.role === 'assistant') tagged.push({ from: 'item', step: { kind: 'reply', ts, text } });
      } else if (type === 'function_call' || type === 'custom_tool_call') {
        const input = type === 'function_call' ? parseArguments(payload.arguments) : payload.input;
        addTool(String(payload.call_id ?? payload.id ?? `tool-${tagged.length}`), String(payload.name ?? 'unknown'), input, ts);
      } else if (type === 'local_shell_call') {
        const action = isRecord(payload.action) ? payload.action : {};
        const callId = String(payload.call_id ?? payload.id ?? `shell-${tagged.length}`);
        addTool(callId, 'shell', { command: action.command }, ts);
        if (typeof action.working_directory === 'string') addCwd(action.working_directory);
      } else if (type === 'function_call_output' || type === 'custom_tool_call_output') {
        finish(String(payload.call_id), payload.output);
      }
    }
  }

  // The typed prompt comes from the event stream when there is one; both streams carry the same replies.
  const hasEventPrompts = tagged.some((item) => item.from === 'event' && item.step.kind === 'prompt');
  const hasItemReplies = tagged.some((item) => item.from === 'item' && item.step.kind === 'reply');
  const steps = tagged
    .filter((item) => {
      if (item.step.kind === 'prompt') return hasEventPrompts ? item.from === 'event' : true;
      if (item.step.kind === 'reply') return hasItemReplies ? item.from === 'item' : true;
      return true;
    })
    .map((item) => item.step);
  return { steps, id, cwds, model, startedMs, endedMs };
}

function* rolloutFiles(root: string): Generator<string> {
  const walk = function* (dir: string): Generator<string> {
    let names: string[];
    try {
      names = readdirSync(dir, { withFileTypes: true })
        .map((item) => (item.isDirectory() ? `${item.name}/` : item.name))
        .sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (name.endsWith('/')) yield* walk(path.join(dir, name.slice(0, -1)));
      else if (name.startsWith('rollout-') && name.endsWith('.jsonl')) yield path.join(dir, name);
    }
  };
  yield* walk(root);
}

/** `rollout-2025-12-08T00-37-46-<uuid>.jsonl`: the uuid at the end, which is the session id. */
function idFromName(name: string): string | undefined {
  return /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(name)?.[1];
}

function titleOf(steps: Step[]): string | undefined {
  const first = steps.find((step) => step.kind === 'prompt');
  return first ? first.text.replace(/\s+/g, ' ').trim().slice(0, 100) || undefined : undefined;
}

export function* readCodex(context: ReaderContext): Generator<ImportedSession> {
  const root = context.paths.codexSessions;
  if (!existsSync(root)) return;
  for (const file of rolloutFiles(root)) {
    const name = path.basename(file);
    context.stats.found += 1;
    try {
      const parsed = parseCodexLines(readFileSync(file, 'utf8').split('\n'));
      const nativeId = parsed.id ?? idFromName(name) ?? name.slice(0, -'.jsonl'.length);
      if (context.known('codex', nativeId)) continue;
      if (parsed.startedMs === null || parsed.endedMs === null) {
        skip(context.stats, 'no start time');
        continue;
      }
      if (context.now - parsed.endedMs < ACTIVE_MS) {
        skip(context.stats, 'still running');
        continue;
      }
      if (context.since !== undefined && parsed.endedMs < context.since) {
        skip(context.stats, 'before --since');
        continue;
      }
      if (onlyTemporary(context, parsed.cwds)) {
        skip(context.stats, 'temporary folder');
        continue;
      }
      if (!parsed.steps.some((step) => step.kind === 'prompt')) {
        skip(context.stats, 'no prompt');
        continue;
      }
      fillTimes(parsed.steps, parsed.startedMs, parsed.endedMs);
      yield {
        source: 'codex',
        target: 'codex',
        surface: 'cli',
        nativeId,
        title: titleOf(parsed.steps),
        paths: parsed.cwds.map(toPosix),
        model: parsed.model,
        startedMs: parsed.startedMs,
        endedMs: Math.max(parsed.endedMs, lastTs(parsed.steps, parsed.startedMs)),
        steps: parsed.steps,
      };
    } catch (error) {
      context.stats.errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
