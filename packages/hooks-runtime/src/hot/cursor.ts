import type { AgentEvent, AgentEventType } from '@acc/core';
import { argKeys, categoryOf, countLines, exitCodeOf, firstShell, ident, num, rec, relPath, str, type Json, type ShellMode } from './util.js';

/** Cursor IDE hooks run under the editor's extension host (VSCODE_* variables, Cursor's bundle id on macOS); `cursor-agent` runs from a terminal. */
export function cursorSurface(env: Record<string, string | undefined>): 'ide' | 'cli' | 'unknown' {
  if (
    env.VSCODE_PID ||
    env.VSCODE_CWD ||
    env.VSCODE_IPC_HOOK ||
    env.CURSOR_TRACE_ID ||
    /^com\.(todesktop\.230313mzl4w4u92|anysphere\.cursor)$/.test(env.__CFBundleIdentifier ?? '')
  )
    return 'ide';
  if (env.CURSOR_CLI || env.CURSOR_AGENT_CLI) return 'cli';
  return 'unknown';
}

function base(native: string, type: AgentEventType, p: Json, env: Record<string, string | undefined>): AgentEvent {
  const roots = Array.isArray(p.workspace_roots) ? p.workspace_roots : [];
  const root = str(roots[0], 400) ?? str(p.cwd, 400) ?? str(env.CURSOR_PROJECT_DIR, 400) ?? str(env.ACC_CWD, 400);
  const event: AgentEvent = {
    v: 1,
    target: 'cursor',
    surface: cursorSurface(env),
    native,
    type,
    ts: Date.now(),
    sessionKey: str(p.session_id) ?? str(p.conversation_id) ?? null,
  };
  const turn = str(p.generation_id);
  if (turn) event.turnKey = turn;
  if (root) event.root = root;
  const model = ident(p.model);
  if (model) event.model = model;
  const mode = ident(p.composer_mode);
  if (mode) event.mode = mode;
  return event;
}

function lineDelta(edits: unknown): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  if (Array.isArray(edits)) {
    for (const edit of edits) {
      const e = rec(edit);
      added += countLines(e.new_string);
      removed += countLines(e.old_string);
    }
  }
  return { added, removed };
}

export function normalizeCursor(native: string, payload: unknown, env: Record<string, string | undefined>): AgentEvent[] {
  const p = rec(payload);
  const shellMode = (env.ACC_SHELL_MODE ?? 'program+sub') as ShellMode;
  const toolName = ident(p.tool_name) ?? 'unknown';
  switch (native) {
    case 'sessionStart':
      return [base(native, 'session.start', p, env)];
    case 'sessionEnd': {
      const event = base(native, 'session.end', p, env);
      event.end = { reason: ident(p.reason), status: ident(p.final_status), durationMs: num(p.duration_ms) };
      return [event];
    }
    case 'postToolUse': {
      if (toolName.startsWith('MCP:')) return [];
      const event = base(native, 'tool.call', p, env);
      event.tool = { name: toolName, category: categoryOf(toolName), durationMs: num(p.duration), ok: true, useId: ident(p.tool_use_id) };
      const out = [event];
      if (event.tool.category === 'shell') {
        const shell = firstShell(rec(p.tool_input).command, shellMode);
        if (shell) {
          const exec = base(native, 'shell.exec', p, env);
          exec.shell = shell;
          const code = exitCodeOf(p.tool_output);
          exec.tool = {
            name: toolName,
            category: 'shell',
            durationMs: event.tool.durationMs,
            ok: code === undefined ? true : code === 0,
            useId: event.tool.useId,
          };
          out.push(exec);
        }
      }
      return out;
    }
    case 'postToolUseFailure': {
      const event = base(native, 'tool.failed', p, env);
      event.tool = {
        name: toolName,
        category: categoryOf(toolName),
        durationMs: num(p.duration),
        ok: false,
        failure: ident(p.failure_type),
        useId: ident(p.tool_use_id),
      };
      return [event];
    }
    case 'afterMCPExecution': {
      const event = base(native, 'mcp.call', p, env);
      const server = ident(p.mcp_server_name) ?? 'unknown';
      event.mcp = { server, tool: toolName.replace(/^MCP:/, ''), argKeys: argKeys(p.tool_input) };
      event.tool = { name: toolName.replace(/^MCP:/, ''), category: 'mcp', durationMs: num(p.duration), ok: true, useId: ident(p.tool_use_id) };
      return [event];
    }
    case 'afterFileEdit': {
      const file = str(p.file_path, 1000);
      if (!file) return [];
      const event = base(native, 'file.edit', p, env);
      event.file = { path: relPath(event.root, file), op: 'edit', ...lineDelta(p.edits) };
      return [event];
    }
    case 'subagentStop': {
      const event = base(native, 'subagent.stop', p, env);
      event.subagent = {
        type: ident(p.subagent_type),
        status: ident(p.status),
        toolCalls: num(p.tool_call_count),
        files: Array.isArray(p.modified_files) ? p.modified_files.length : undefined,
        durationMs: num(p.duration_ms),
      };
      return [event];
    }
    case 'preCompact': {
      const event = base(native, 'context.compact', p, env);
      event.context = { pct: num(p.context_usage_percent) };
      return [event];
    }
    case 'beforeSubmitPrompt':
      // The prompt text never goes into the event; it reaches the content spool only when content is on.
      return [base(native, 'turn.start', p, env)];
    case 'afterAgentResponse':
      return [base(native, 'agent.reply', p, env)];
    case 'afterAgentThought': {
      const event = base(native, 'agent.thought', p, env);
      const ms = num(p.duration_ms);
      if (ms !== undefined) event.end = { durationMs: ms };
      return [event];
    }
    case 'stop': {
      const status = ident(p.status);
      const event = base(native, status === 'error' ? 'turn.error' : 'turn.stop', p, env);
      event.end = { status };
      return [event];
    }
    default:
      return [];
  }
}
