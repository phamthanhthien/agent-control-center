import type { AgentEvent, ContentEdit, ContentKind, ContentRecord } from '@acc/core';
import { REDACTED_FILE_NOTE, capText, commandTouchesSensitive, inputPaths, isSensitivePath, redactJson, redactText } from './redact.js';
import { hermesFlat, hermesWriteEdit } from './hermes.js';
import { kiroSurface } from './kiro.js';
import { categoryOf, ident, rec, relPath, str, toPosix, type Json } from './util.js';

/**
 * Session content for the content spool (spec-phase1 §8.5). Runs in the hot path: it only redacts and reshapes. Diffs,
 * compression and indexing happen at ingest.
 *
 * PRIVACY: content stays on this machine. Nothing here may send it anywhere.
 */

const MAX_CONTENT_RECORD = 700_000;

export function newCid(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** Workspace root a payload belongs to. Mirrors what the normalizers use. */
export function rootOf(target: string, p: Json, env: Record<string, string | undefined>): string | undefined {
  if (target === 'cursor') {
    const roots = Array.isArray(p.workspace_roots) ? p.workspace_roots : [];
    return str(roots[0], 400) ?? str(p.cwd, 400) ?? str(env.CURSOR_PROJECT_DIR, 400) ?? str(env.ACC_CWD, 400);
  }
  if (target === 'kiro') return str(p.cwd, 400) ?? str(env.ACC_CWD, 400);
  return str(p.cwd, 400) ?? str(env.CLAUDE_PROJECT_DIR, 400) ?? str(env.ACC_CWD, 400);
}

function contentSurfaceOf(target: string, native: string, env: Record<string, string | undefined>, sessionKey: string | null): ContentRecord['surface'] {
  return target === 'kiro' ? kiroSurface(native, env, sessionKey) : 'unknown';
}

function contentBase(target: string, native: string, kind: ContentKind, p: Json, env: Record<string, string | undefined>, ts: number): ContentRecord {
  const record: ContentRecord = { v: 1, cid: newCid(), ts, target, surface: 'unknown', native, sessionKey: null, kind };
  record.sessionKey = str(p.session_id) ?? str(p.conversation_id) ?? null;
  record.surface = contentSurfaceOf(target, native, env, record.sessionKey);
  const turn = str(p.generation_id) ?? str(p.prompt_id) ?? str(p.turn_id);
  if (turn) record.turnKey = turn;
  const root = rootOf(target, p, env);
  if (root) record.root = root;
  return record;
}

/** Tool output as readable text. Kiro wraps results as `{ items: [{ Text } | { Json }] }`. */
export function outputText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  const items = rec(value).items;
  if (Array.isArray(items)) {
    const parts: string[] = [];
    for (const item of items) {
      if (typeof item === 'string') parts.push(item);
      else {
        const entry = rec(item);
        if (typeof entry.Text === 'string') parts.push(entry.Text);
        else if (entry.Json !== undefined) {
          const json = rec(entry.Json);
          if (typeof json.stdout === 'string' || typeof json.stderr === 'string') {
            const code = typeof json.exit_status === 'string' ? `${json.exit_status}\n` : '';
            const err = typeof json.stderr === 'string' && json.stderr ? `\n[stderr]\n${json.stderr}` : '';
            parts.push(`${code}${typeof json.stdout === 'string' ? json.stdout : ''}${err}`);
          } else parts.push(JSON.stringify(entry.Json, null, 1));
        } else parts.push(JSON.stringify(item));
      }
    }
    return parts.join('\n');
  }
  try {
    return JSON.stringify(value, null, 1);
  } catch {
    return undefined;
  }
}

const BULKY = ['content', 'file_text', 'newStr', 'new_str', 'new_string', 'new_text', 'oldStr', 'old_str', 'old_string', 'old_text', 'edits', 'command_patch'];

/** Tool input without the bulky edit payloads. The edits are stored separately as a diff. */
function leanInput(input: unknown, drop: boolean): unknown {
  if (!drop || input === null || typeof input !== 'object' || Array.isArray(input)) return input;
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) if (!BULKY.includes(key)) copy[key] = value;
  return copy;
}

function sensitiveEdit(file: string, root: string | undefined, op: ContentEdit['op']): ContentEdit {
  return { path: relPath(root, file), op, redacted: true };
}

function contentEdit(root: string | undefined, file: string, op: ContentEdit['op'], oldText: unknown, newText: unknown): ContentEdit {
  if (isSensitivePath(file)) return sensitiveEdit(file, root, op);
  const edit: ContentEdit = { path: relPath(root, file), op };
  if (typeof oldText === 'string' && oldText) edit.old = capText(redactText(oldText));
  if (typeof newText === 'string') edit.new = capText(redactText(newText));
  return edit;
}

/** Split a Codex `apply_patch` body into one section per file. */
export function splitPatch(text: unknown): { path: string; op: ContentEdit['op']; patch: string }[] {
  if (typeof text !== 'string') return [];
  const sections: { path: string; op: ContentEdit['op']; lines: string[] }[] = [];
  for (const line of text.slice(0, 1 << 20).split('\n')) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+?)\s*$/.exec(line);
    if (header) sections.push({ path: header[2] ?? '', op: header[1] === 'Add' ? 'create' : header[1] === 'Delete' ? 'delete' : 'edit', lines: [] });
    else if (sections.length > 0 && !line.startsWith('*** ')) sections[sections.length - 1]?.lines.push(line);
  }
  return sections.map((section) => ({ path: section.path, op: section.op, patch: section.lines.join('\n') }));
}

interface ToolInfo {
  name: string;
  input: unknown;
  output: unknown;
  ok?: boolean;
  useId?: string;
  durationMs?: number;
  /** File edits the call made, extracted before the input is trimmed. */
  edits?: ContentEdit[];
}

function contentTool(base: ContentRecord, info: ToolInfo): ContentRecord {
  const record = base;
  record.tool = info.name.slice(0, 120);
  if (info.useId) record.useId = info.useId;
  if (info.ok !== undefined) record.ok = info.ok;
  if (info.durationMs !== undefined) record.durationMs = info.durationMs;
  const input = rec(info.input);
  const command = typeof input.command === 'string' && !('path' in input) ? input.command : undefined;
  const sensitive = inputPaths(info.input).some(isSensitivePath) || commandTouchesSensitive(command);
  if (command) record.command = capText(redactText(command), 8000);
  const hasEdits = (info.edits?.length ?? 0) > 0;
  record.input = redactJson(leanInput(info.input, hasEdits || sensitive));
  record.output = sensitive
    ? REDACTED_FILE_NOTE
    : (() => {
        const text = outputText(info.output);
        return text === undefined ? undefined : redactJson(text);
      })();
  if (hasEdits) record.edits = info.edits;
  return record;
}

function kiroContentEdits(root: string | undefined, input: Json): ContentEdit[] | undefined {
  const file = str(input.path, 1000) ?? str(input.file_path, 1000);
  if (!file) return undefined;
  const command = str(input.command, 40) ?? 'edit';
  const oldText = input.oldStr ?? input.old_str ?? input.old_text;
  const newText = input.newStr ?? input.new_str ?? input.new_text ?? input.content ?? input.file_text;
  return [contentEdit(root, file, command === 'create' ? 'create' : 'edit', oldText, newText)];
}

function claudeContentEdits(root: string | undefined, toolName: string, input: Json, response: unknown): ContentEdit[] | undefined {
  if (toolName === 'apply_patch') {
    return splitPatch(input.command).map((section) =>
      isSensitivePath(section.path)
        ? sensitiveEdit(section.path, root, section.op)
        : { path: relPath(root, section.path), op: section.op, patch: capText(redactText(section.patch)) }
    );
  }
  const file = str(input.file_path, 1000) ?? str(input.notebook_path, 1000);
  if (!file) return undefined;
  if (toolName === 'Write') return [contentEdit(root, file, rec(response).type === 'create' ? 'create' : 'edit', undefined, input.content)];
  if (toolName === 'Edit') return [contentEdit(root, file, 'edit', input.old_string, input.new_string)];
  if (toolName === 'MultiEdit' && Array.isArray(input.edits)) {
    return input.edits.slice(0, 50).map((item) => contentEdit(root, file, 'edit', rec(item).old_string, rec(item).new_string));
  }
  return undefined;
}

function contentText(base: ContentRecord, value: unknown): ContentRecord | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  base.text = capText(redactText(value));
  return base;
}

function kiroContent(native: string, p: Json, env: Record<string, string | undefined>, ts: number): ContentRecord | null {
  const name = `${native.charAt(0).toUpperCase()}${native.slice(1)}`;
  const root = rootOf('kiro', p, env);
  switch (name) {
    case 'UserPromptSubmit':
      return contentText(contentBase('kiro', native, 'prompt', p, env, ts), p.prompt ?? env.USER_PROMPT);
    case 'Stop': {
      const record = contentBase('kiro', native, 'reply', p, env, ts);
      const direct = contentText(record, p.assistant_response);
      if (direct) return direct;
      // `.kiro/hooks` Stop carries no reply. Keep an empty record: ingest reads the turn's reply from the session's
      // messages.jsonl, found by the `sess_*` session id.
      return record.sessionKey && /^sess_[\w-]{8,80}$/.test(record.sessionKey) ? record : null;
    }
    case 'PostToolUse': {
      const toolName = ident(p.tool_name) ?? 'unknown';
      const input = rec(p.tool_input);
      const edits = /^(?:write|fs_write)$/.test(toolName) ? kiroContentEdits(root, input) : undefined;
      return contentTool(contentBase('kiro', native, 'tool', p, env, ts), { name: toolName, input: p.tool_input, output: p.tool_response, ok: true, edits });
    }
    default:
      return null;
  }
}

function cursorContent(native: string, p: Json, env: Record<string, string | undefined>, ts: number): ContentRecord | null {
  const root = rootOf('cursor', p, env);
  const toolName = ident(p.tool_name) ?? 'unknown';
  switch (native) {
    case 'beforeSubmitPrompt':
      return contentText(contentBase('cursor', native, 'prompt', p, env, ts), p.prompt);
    case 'afterAgentResponse':
      return contentText(contentBase('cursor', native, 'reply', p, env, ts), p.text);
    case 'afterAgentThought':
      return contentText(contentBase('cursor', native, 'thought', p, env, ts), p.text);
    case 'postToolUse':
      if (toolName.startsWith('MCP:')) return null;
      return contentTool(contentBase('cursor', native, 'tool', p, env, ts), {
        name: toolName,
        input: p.tool_input,
        output: p.tool_output,
        ok: true,
        useId: ident(p.tool_use_id),
        durationMs: typeof p.duration === 'number' ? Math.round(p.duration) : undefined,
      });
    case 'postToolUseFailure':
      return contentTool(contentBase('cursor', native, 'tool', p, env, ts), {
        name: toolName,
        input: p.tool_input,
        output: p.error_message,
        ok: false,
        useId: ident(p.tool_use_id),
        durationMs: typeof p.duration === 'number' ? Math.round(p.duration) : undefined,
      });
    case 'afterMCPExecution':
      return contentTool(contentBase('cursor', native, 'tool', p, env, ts), {
        name: toolName.replace(/^MCP:/, ''),
        input: p.tool_input,
        output: p.result_json,
        ok: true,
        useId: ident(p.tool_use_id),
        durationMs: typeof p.duration === 'number' ? Math.round(p.duration) : undefined,
      });
    case 'afterFileEdit': {
      const file = str(p.file_path, 1000);
      if (!file) return null;
      const edits = Array.isArray(p.edits)
        ? p.edits.slice(0, 50).map((item) => contentEdit(root, file, 'edit', rec(item).old_string, rec(item).new_string))
        : [];
      const record = contentBase('cursor', native, 'edit', p, env, ts);
      record.edits = edits.length > 0 ? edits : [contentEdit(root, file, 'edit', undefined, undefined)];
      return record;
    }
    case 'afterShellExecution': {
      const command = typeof p.command === 'string' ? p.command : undefined;
      const record = contentBase('cursor', native, 'shell', p, env, ts);
      record.standalone = true;
      if (command) record.command = capText(redactText(command), 8000);
      record.output = commandTouchesSensitive(command) ? REDACTED_FILE_NOTE : redactJson(p.output);
      if (typeof p.duration === 'number') record.durationMs = Math.round(p.duration);
      return record;
    }
    default:
      return null;
  }
}

function claudeContent(target: 'claude-code' | 'codex', native: string, p: Json, env: Record<string, string | undefined>, ts: number): ContentRecord | null {
  if (target === 'claude-code' && 'cursor_version' in p) return null;
  const root = rootOf(target, p, env);
  switch (native) {
    case 'UserPromptSubmit':
      return contentText(contentBase(target, native, 'prompt', p, env, ts), p.prompt);
    case 'Stop': {
      const record = contentBase(target, native, 'reply', p, env, ts);
      const direct = contentText(record, p.last_assistant_message ?? p.assistant_response);
      if (direct) return direct;
      // The reply is not in the hook payload: ingest reads the transcript after the turn. The path is never stored.
      const transcript = str(p.transcript_path, 1000);
      if (!transcript) return null;
      record.transcript = toPosix(transcript);
      return record;
    }
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const toolName = ident(p.tool_name) ?? 'unknown';
      const failed = native === 'PostToolUseFailure';
      const input = rec(p.tool_input);
      const edits = failed ? undefined : claudeContentEdits(root, toolName, input, p.tool_response);
      return contentTool(contentBase(target, native, 'tool', p, env, ts), {
        name: toolName,
        input: p.tool_input,
        output: failed ? p.error : p.tool_response,
        ok: !failed,
        useId: ident(p.tool_use_id),
        durationMs: typeof p.duration_ms === 'number' ? Math.round(p.duration_ms) : undefined,
        edits,
      });
    }
    default:
      return null;
  }
}

/** Message text: a plain string, or the `text` parts of a multimodal turn (a list of content parts). */
function hermesText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return undefined;
  const parts = value.map((part) => (typeof part === 'string' ? part : str(rec(part).text, 20_000))).filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join('\n') : undefined;
}

function hermesContent(native: string, p: Json, env: Record<string, string | undefined>, ts: number): ContentRecord | null {
  const root = rootOf('hermes', p, env);
  switch (native) {
    case 'pre_llm_call':
      return contentText(contentBase('hermes', native, 'prompt', p, env, ts), hermesText(p.user_message));
    case 'post_llm_call':
      return contentText(contentBase('hermes', native, 'reply', p, env, ts), hermesText(p.assistant_response));
    case 'post_tool_call': {
      const toolName = ident(p.tool_name) ?? 'unknown';
      const input = rec(p.tool_input);
      const edit = isWriteTool(toolName) ? hermesWriteEdit(input) : undefined;
      const edits = edit
        ? [contentEdit(root, edit.path, 'edit', input.old_string ?? input.old_str, input.content ?? input.new_string ?? input.new_str)]
        : undefined;
      return contentTool(contentBase('hermes', native, 'tool', p, env, ts), {
        name: toolName,
        input: p.tool_input,
        output: p.result,
        ok: !ident(p.error_type),
        useId: ident(p.tool_call_id),
        durationMs: typeof p.duration_ms === 'number' ? Math.round(p.duration_ms) : undefined,
        edits,
      });
    }
    default:
      return null;
  }
}

function isWriteTool(toolName: string): boolean {
  return categoryOf(toolName) === 'write';
}

/** Build the content record for one hook call, or null when the event carries no content. */
export function buildContent(target: string, native: string, payload: unknown, env: Record<string, string | undefined>, ts: number): ContentRecord | null {
  const p = rec(payload);
  let record: ContentRecord | null = null;
  if (target === 'kiro') record = kiroContent(native, p, env, ts);
  else if (target === 'cursor') record = cursorContent(native, p, env, ts);
  else if (target === 'claude-code' || target === 'codex') record = claudeContent(target, native, p, env, ts);
  else if (target === 'hermes') record = hermesContent(native, hermesFlat(payload), env, ts);
  if (!record) return null;
  return fitContent(record);
}

/** A record has to fit one append. Drop the largest fields first. */
function fitContent(record: ContentRecord): ContentRecord {
  const size = (): number => JSON.stringify(record).length;
  if (size() <= MAX_CONTENT_RECORD) return record;
  for (const field of ['output', 'input'] as const) {
    const value = record[field];
    if (typeof value === 'string' && value.length > 16_000) record[field] = capText(value, 16_000);
  }
  if (size() > MAX_CONTENT_RECORD && record.edits) {
    record.edits = record.edits.slice(0, 20).map((edit) => ({
      ...edit,
      old: edit.old ? capText(edit.old, 8000) : undefined,
      new: edit.new ? capText(edit.new, 8000) : undefined,
      patch: edit.patch ? capText(edit.patch, 8000) : undefined,
    }));
  }
  return size() <= MAX_CONTENT_RECORD
    ? record
    : { ...record, input: undefined, output: undefined, edits: undefined, text: record.text ? capText(record.text, 20_000) : undefined };
}

/** Attach the record to the event it explains: the first one the call produced. */
export function linkContent(events: AgentEvent[], record: ContentRecord): void {
  if (record.standalone) return;
  const primary = events[0];
  if (primary) primary.cid = record.cid;
}
