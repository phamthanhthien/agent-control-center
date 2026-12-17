import type { AgentEvent, AgentEventType } from '@acc/core';
import { argKeys, categoryOf, countLines, exitCodeOf, firstShell, ident, rec, relPath, str, trimSeparators, type Json, type ShellMode } from './util.js';

/**
 * kiro-cli 2.x names events in camelCase (`postToolUse`, `agentSpawn`), the IDE and CLI V3 in PascalCase (`PostToolUse`,
 * `SessionStart`). Both reach the same switch below through the PascalCase name.
 */
const CANONICAL_NATIVE: Record<string, string> = { agentspawn: 'SessionStart' };

function pascal(native: string): string {
  return CANONICAL_NATIVE[native.toLowerCase()] ?? `${native.charAt(0).toUpperCase()}${native.slice(1)}`;
}

/**
 * camelCase natives only come from kiro-cli 2.x agent hooks. PascalCase ones come from the IDE or CLI V3. The CLI sets
 * `KIRO_CLI_ACP_CLIENT_NAME` (`kiro-cli*`) plus `KIRO_VERSION` and `KIRO_SESSION_ID` in the hook env, the IDE sets none of
 * them and its session ids start with `sess_`. So a PascalCase hook without any CLI marker is the IDE.
 */
export function kiroSurface(native: string, env: Record<string, string | undefined>, sessionKey?: string | null): AgentEvent['surface'] {
  if (/^[a-z]/.test(native)) return 'cli';
  const client = env.KIRO_CLI_ACP_CLIENT_NAME;
  if (client) return client.startsWith('kiro-cli') ? 'cli' : 'ide';
  if (env.KIRO_VERSION || env.KIRO_SESSION_ID) return 'cli';
  if (sessionKey && !sessionKey.startsWith('sess_')) return 'unknown';
  return 'ide';
}

function surfaceOf(native: string, env: Record<string, string | undefined>, sessionKey: string | null): AgentEvent['surface'] {
  return kiroSurface(native, env, sessionKey);
}

function kiroBase(native: string, type: AgentEventType, p: Json, env: Record<string, string | undefined>): AgentEvent {
  // Observed on kiro-cli 2.27.1 and in the IDE 1.4.154 source: every payload carries `cwd` and `session_id`.
  const root = str(p.cwd, 400) ?? str(env.ACC_CWD, 400);
  const event: AgentEvent = {
    v: 1,
    target: 'kiro',
    surface: surfaceOf(native, env, str(p.session_id) ?? null),
    native,
    type,
    ts: Date.now(),
    sessionKey: str(p.session_id) ?? null,
  };
  if (root) event.root = root;
  const model = ident(p.model);
  if (model) event.model = model;
  return event;
}

/**
 * MCP tool names: `mcp_<server>_<tool>` (CLI V3 docs), `@<server>/<tool>` (kiro-cli 2.x agent config and matcher
 * syntax). The first separator after the server name splits server and tool.
 */
export function kiroMcp(name: string): { server: string; tool: string } | undefined {
  const match = /^mcp_([^_]+)_(.+)$/.exec(name) ?? /^@([^/]+)\/(.+)$/.exec(name);
  return match ? { server: match[1] ?? 'unknown', tool: match[2] ?? 'unknown' } : undefined;
}

// The IDE 1.4.154 source builds PostFile* payloads with `file_path`; the other names stay as a fallback.
function filePathOf(p: Json): string | undefined {
  return str(p.file_path, 1000) ?? str(p.filePath, 1000) ?? str(p.path, 1000) ?? str(p.file, 1000);
}

/** Kiro file tool (`write` on kiro-cli 2.27.1, `fs_write` on older builds): path plus line counts from the edit arguments. */
export function kiroWriteEdit(input: Json): { path: string; op: 'create' | 'edit'; added: number; removed: number } | undefined {
  const file = str(input.path, 1000) ?? str(input.file_path, 1000);
  if (!file) return undefined;
  const command = str(input.command, 40) ?? 'edit';
  const created = command === 'create';
  const added = countLines(input.content ?? input.file_text ?? input.newStr ?? input.new_str ?? input.new_text);
  const removed = countLines(input.oldStr ?? input.old_str ?? input.old_text);
  return { path: file, op: created ? 'create' : 'edit', added, removed };
}

/** The Kiro write tool accepts `~/dir/file`. Without this it would be stored as a path inside the workspace. */
export function expandHome(file: string, env: Record<string, string | undefined>): string {
  const home = env.HOME ?? env.USERPROFILE;
  return home && (file === '~' || file.startsWith('~/')) ? `${trimSeparators(home)}${file.slice(1)}` : file;
}

export function normalizeKiro(rawNative: string, payload: unknown, env: Record<string, string | undefined>): AgentEvent[] {
  const p = rec(payload);
  const native = rawNative;
  const name = pascal(rawNative);
  const shellMode = (env.ACC_SHELL_MODE ?? 'program+sub') as ShellMode;
  switch (name) {
    case 'SessionStart':
      return [kiroBase(native, 'session.start', p, env)];
    case 'SessionEnd':
      return [kiroBase(native, 'session.end', p, env)];
    case 'UserPromptSubmit':
      return [kiroBase(native, 'turn.start', p, env)];
    case 'Stop':
      return [kiroBase(native, 'turn.stop', p, env)];
    case 'PostToolUse': {
      const toolName = ident(p.tool_name) ?? 'unknown';
      const mcp = kiroMcp(toolName);
      if (mcp) {
        const event = kiroBase(native, 'mcp.call', p, env);
        event.mcp = { ...mcp, argKeys: argKeys(p.tool_input) };
        event.tool = { name: mcp.tool, category: 'mcp', ok: true };
        return [event];
      }
      const category = categoryOf(toolName);
      const event = kiroBase(native, 'tool.call', p, env);
      event.tool = { name: toolName, category, ok: true };
      const out = [event];
      if (category === 'shell') {
        const shell = firstShell(rec(p.tool_input).command, shellMode);
        if (shell) {
          const exec = kiroBase(native, 'shell.exec', p, env);
          exec.shell = shell;
          // PostToolUse fires when the tool finished. kiro-cli reports the exit status; the IDE sends output text only.
          const code = exitCodeOf(p.tool_response);
          exec.tool = { name: toolName, category, ok: code === undefined ? true : code === 0 };
          if (code !== undefined && code !== 0) event.tool = { ...event.tool, ok: false };
          out.push(exec);
        }
      } else if (category === 'write') {
        const edit = kiroWriteEdit(rec(p.tool_input));
        if (edit) {
          const fileEvent = kiroBase(native, 'file.edit', p, env);
          fileEvent.file = { path: relPath(fileEvent.root, expandHome(edit.path, env)), op: edit.op, added: edit.added, removed: edit.removed };
          out.push(fileEvent);
        }
      }
      return out;
    }
    case 'PostFileCreate':
    case 'PostFileSave':
    case 'PostFileDelete': {
      const file = filePathOf(p);
      if (!file) return [];
      const event = kiroBase(native, 'file.edit', p, env);
      event.file = { path: relPath(event.root, file), op: name === 'PostFileCreate' ? 'create' : name === 'PostFileDelete' ? 'delete' : 'edit' };
      return [event];
    }
    case 'PostTaskExec':
      return [kiroBase(native, 'spec.task', p, env)];
    case 'PreCompact':
      return [kiroBase(native, 'context.compact', p, env)];
    case 'SubagentStop': {
      const event = kiroBase(native, 'subagent.stop', p, env);
      event.subagent = { type: ident(p.agent_name) };
      return [event];
    }
    default:
      return [];
  }
}
