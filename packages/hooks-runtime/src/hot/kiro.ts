import type { AgentEvent, AgentEventType } from '@acc/core';
import { argKeys, categoryOf, ident, parseShell, rec, relPath, str, type Json, type ShellMode } from './util.js';

function kiroBase(native: string, type: AgentEventType, p: Json, env: Record<string, string | undefined>): AgentEvent {
  // [chưa kiểm chứng] Kiro IDE may not send cwd; hooks run in the workspace folder, so the process cwd is the fallback.
  const root = str(p.cwd, 400) ?? str(env.ACC_CWD, 400);
  const event: AgentEvent = {
    v: 1,
    target: 'kiro',
    surface: native === 'SessionEnd' || native === 'SubagentStop' ? 'cli' : 'unknown',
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

/** `mcp_<server>_<tool>`: the first underscore after the prefix splits server and tool. */
function kiroMcp(name: string): { server: string; tool: string } | undefined {
  const match = /^mcp_([^_]+)_(.+)$/.exec(name);
  return match ? { server: match[1] ?? 'unknown', tool: match[2] ?? 'unknown' } : undefined;
}

// [chưa kiểm chứng] Kiro docs do not name the path field of PostFile* payloads. Try the likely ones; a probe confirms.
function filePathOf(p: Json): string | undefined {
  return str(p.file_path, 1000) ?? str(p.filePath, 1000) ?? str(p.path, 1000) ?? str(p.file, 1000);
}

export function normalizeKiro(native: string, payload: unknown, env: Record<string, string | undefined>): AgentEvent[] {
  const p = rec(payload);
  const shellMode = (env.ACC_SHELL_MODE ?? 'program+sub') as ShellMode;
  switch (native) {
    case 'SessionStart':
      return [kiroBase(native, 'session.start', p, env)];
    case 'SessionEnd':
      return [kiroBase(native, 'session.end', p, env)];
    case 'Stop':
      return [kiroBase(native, 'turn.stop', p, env)];
    case 'PostToolUse': {
      const name = ident(p.tool_name) ?? 'unknown';
      const mcp = kiroMcp(name);
      if (mcp) {
        const event = kiroBase(native, 'mcp.call', p, env);
        event.mcp = { ...mcp, argKeys: argKeys(p.tool_input) };
        event.tool = { name: mcp.tool, category: 'mcp', ok: true };
        return [event];
      }
      const category = categoryOf(name);
      const event = kiroBase(native, 'tool.call', p, env);
      event.tool = { name, category, ok: true };
      const out = [event];
      if (category === 'shell') {
        const shell = parseShell(rec(p.tool_input).command, shellMode);
        if (shell) {
          const exec = kiroBase(native, 'shell.exec', p, env);
          exec.shell = shell;
          exec.tool = { name, category };
          out.push(exec);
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
      event.file = { path: relPath(event.root, file), op: native === 'PostFileCreate' ? 'create' : native === 'PostFileDelete' ? 'delete' : 'edit' };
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
