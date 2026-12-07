import type { AgentEvent, AgentEventType } from '@acc/core';
import { argKeys, categoryOf, countLines, exitCodeOf, firstShell, ident, num, rec, relPath, str, type Json, type ShellMode } from './util.js';

/**
 * Hermes Agent shell hooks (`hooks:` in `<hermes home>/config.yaml`). Hermes starts the command, writes one JSON object to
 * its stdin and reads stdout back as an optional directive; empty stdout is a no-op.
 *
 *   { hook_event_name, tool_name, tool_input, session_id, cwd, profile, extra: { ...every other kwarg of the event } }
 *
 * `tool_name` and `tool_input` are null for events that are not tool calls. `extra` carries what the event sends
 * (`user_message`, `assistant_response`, `result`, `duration_ms`, `child_role`, `model`, `platform`, `turn_id`, ...).
 * Sources: https://hermes-agent.nousresearch.com/docs/user-guide/features/hooks (wire protocol) and the Hermes source,
 * `agent/shell_hooks.py` (`_payload_fields`) and `hermes_cli/plugins.py` (`VALID_HOOKS`). Not yet run against a real Hermes.
 */

/** The hook sees `extra` and the top level as one object. Top-level keys win, so a hook cannot be tricked by an `extra.cwd`. */
export function hermesFlat(payload: unknown): Json {
  const p = rec(payload);
  return { ...rec(p.extra), ...p };
}

function hermesBase(native: string, type: AgentEventType, p: Json, env: Record<string, string | undefined>): AgentEvent {
  const root = str(p.cwd, 400) ?? str(env.ACC_CWD, 400);
  const event: AgentEvent = {
    v: 1,
    target: 'hermes',
    surface: str(p.platform, 20) === 'cli' ? 'cli' : 'unknown',
    native,
    type,
    ts: Date.now(),
    sessionKey: str(p.session_id) ?? null,
  };
  if (root) event.root = root;
  const turn = str(p.turn_id);
  if (turn) event.turnKey = turn;
  const model = ident(p.model);
  if (model) event.model = model;
  return event;
}

/** Hermes names MCP tools `mcp_<server>_<tool>`. The first separator after the server name splits the two. */
function hermesMcp(name: string): { server: string; tool: string } | undefined {
  const match = /^mcp_([^_]+)_(.+)$/.exec(name);
  return match ? { server: match[1] ?? 'unknown', tool: match[2] ?? 'unknown' } : undefined;
}

/** Hermes reports a terminal result as a JSON string (`{"output": "...", "exit_code": 0}`). Other tools return other text. */
function hermesResult(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** File tools (`write_file`, `patch`): path plus line counts of the text the model sent. */
export function hermesWriteEdit(input: Json): { path: string; added: number; removed: number } | undefined {
  const file = str(input.path, 1000) ?? str(input.file_path, 1000);
  if (!file) return undefined;
  return { path: file, added: countLines(input.content ?? input.new_string ?? input.new_str), removed: countLines(input.old_string ?? input.old_str) };
}

export function normalizeHermes(native: string, payload: unknown, env: Record<string, string | undefined>): AgentEvent[] {
  const p = hermesFlat(payload);
  switch (native) {
    case 'on_session_start':
      return [hermesBase(native, 'session.start', p, env)];
    case 'on_session_finalize':
      return [hermesBase(native, 'session.end', p, env)];
    case 'pre_llm_call':
      return [hermesBase(native, 'turn.start', p, env)];
    case 'post_llm_call':
      return [hermesBase(native, 'turn.stop', p, env)];
    case 'post_compaction':
      return [hermesBase(native, 'context.compact', p, env)];
    case 'subagent_stop': {
      const event = hermesBase(native, 'subagent.stop', p, env);
      event.subagent = { type: ident(p.child_role), status: ident(p.child_status), durationMs: num(p.duration_ms) };
      return [event];
    }
    case 'post_tool_call': {
      const toolName = ident(p.tool_name) ?? 'unknown';
      const result = hermesResult(p.result);
      const code = exitCodeOf(result);
      const failure = ident(p.error_type);
      const durationMs = num(p.duration_ms);
      const mcp = hermesMcp(toolName);
      if (mcp) {
        const event = hermesBase(native, 'mcp.call', p, env);
        event.mcp = { ...mcp, argKeys: argKeys(p.tool_input) };
        event.tool = { name: mcp.tool, category: 'mcp', ok: !failure, ...(durationMs === undefined ? {} : { durationMs }) };
        return [event];
      }
      const category = categoryOf(toolName);
      const ok = !failure && (category !== 'shell' || code === undefined || code === 0);
      const event = hermesBase(native, failure ? 'tool.failed' : 'tool.call', p, env);
      event.tool = { name: toolName, category, ok, ...(failure ? { failure } : {}), ...(durationMs === undefined ? {} : { durationMs }) };
      const out = [event];
      if (category === 'shell') {
        const shell = firstShell(rec(p.tool_input).command, (env.ACC_SHELL_MODE ?? 'program+sub') as ShellMode);
        if (shell) {
          const exec = hermesBase(native, 'shell.exec', p, env);
          exec.shell = shell;
          exec.tool = { name: toolName, category, ok };
          out.push(exec);
        }
      } else if (category === 'write' && !failure) {
        const edit = hermesWriteEdit(rec(p.tool_input));
        if (edit) {
          const fileEvent = hermesBase(native, 'file.edit', p, env);
          fileEvent.file = { path: relPath(fileEvent.root, edit.path), op: 'edit', added: edit.added, removed: edit.removed };
          out.push(fileEvent);
        }
      }
      return out;
    }
    default:
      return [];
  }
}
