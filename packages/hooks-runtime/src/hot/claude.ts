import type { AgentEvent, AgentEventType } from '@acc/core';
import { argKeys, categoryOf, countLines, exitCodeOf, firstShell, ident, num, rec, relPath, str, type Json, type ShellMode } from './util.js';

/** Shared by Claude Code and Codex: both use the same hook payload shape. */
export function claudeBase(target: string, native: string, type: AgentEventType, p: Json, env: Record<string, string | undefined>): AgentEvent {
  const root = str(p.cwd, 400) ?? str(env.CLAUDE_PROJECT_DIR, 400) ?? str(env.ACC_CWD, 400);
  const event: AgentEvent = { v: 1, target, surface: 'unknown', native, type, ts: Date.now(), sessionKey: str(p.session_id) ?? null };
  const turn = str(p.prompt_id) ?? str(p.turn_id);
  if (turn) event.turnKey = turn;
  if (root) event.root = root;
  const model = ident(p.model);
  if (model) event.model = model;
  const mode = ident(p.permission_mode);
  if (mode) event.mode = mode;
  return event;
}

export function mcpParts(toolName: string, payload: Json): { server: string; tool: string } | undefined {
  const match = /^mcp__([^_](?:[^_]|_(?!_))*)__(.+)$/.exec(toolName);
  if (!match) return undefined;
  const named = ident(rec(payload.mcp_server).name);
  return { server: named ?? match[1] ?? 'unknown', tool: match[2] ?? 'unknown' };
}

/** Parse `*** Add/Update/Delete File:` headers of an apply_patch body and count +/- lines. */
export function parsePatch(text: unknown): { path: string; op: 'create' | 'edit' | 'delete'; added: number; removed: number }[] {
  if (typeof text !== 'string') return [];
  const files: { path: string; op: 'create' | 'edit' | 'delete'; added: number; removed: number }[] = [];
  let current: (typeof files)[number] | undefined;
  for (const line of text.slice(0, 1 << 20).split('\n')) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+?)\s*$/.exec(line);
    if (header) {
      current = { path: header[2] ?? '', op: header[1] === 'Add' ? 'create' : header[1] === 'Delete' ? 'delete' : 'edit', added: 0, removed: 0 };
      files.push(current);
    } else if (current && line.startsWith('+') && !line.startsWith('+++')) current.added += 1;
    else if (current && line.startsWith('-') && !line.startsWith('---')) current.removed += 1;
  }
  return files;
}

export function normalizeClaudeLike(target: 'claude-code' | 'codex', native: string, payload: unknown, env: Record<string, string | undefined>): AgentEvent[] {
  const p = rec(payload);
  // Cursor runs Claude Code hooks too. Cursor already reports through .cursor/hooks.json (spec-phase1 §9.5).
  if (target === 'claude-code' && 'cursor_version' in p) return [];
  const shellMode = (env.ACC_SHELL_MODE ?? 'program+sub') as ShellMode;
  const make = (type: AgentEventType) => claudeBase(target, native, type, p, env);
  switch (native) {
    case 'SessionStart':
      return [make('session.start')];
    case 'SessionEnd': {
      const event = make('session.end');
      event.end = { reason: ident(p.reason) };
      return [event];
    }
    case 'UserPromptSubmit':
      return [make('turn.start')];
    case 'Stop':
      return [make('turn.stop')];
    case 'StopFailure': {
      const event = make('turn.error');
      event.end = { status: 'error' };
      return [event];
    }
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const toolName = ident(p.tool_name) ?? 'unknown';
      const failed = native === 'PostToolUseFailure';
      const useId = ident(p.tool_use_id);
      const duration = num(p.duration_ms);
      const mcp = mcpParts(toolName, p);
      if (mcp && !failed) {
        const event = make('mcp.call');
        event.mcp = { ...mcp, argKeys: argKeys(p.tool_input) };
        event.tool = { name: mcp.tool, category: 'mcp', durationMs: duration, ok: true, useId };
        return [event];
      }
      const category = categoryOf(toolName);
      const event = make(failed ? 'tool.failed' : 'tool.call');
      event.tool = {
        name: toolName,
        category,
        durationMs: duration,
        ok: !failed,
        failure: failed ? (p.is_interrupt === true ? 'interrupt' : 'error') : undefined,
        useId,
      };
      const out = [event];
      if (failed) return out;
      const input = rec(p.tool_input);
      if (category === 'shell') {
        const shell = firstShell(input.command, shellMode);
        if (shell) {
          const exec = make('shell.exec');
          exec.shell = shell;
          const code = exitCodeOf(p.tool_response);
          exec.tool = { name: toolName, category, durationMs: duration, ok: code === undefined ? true : code === 0, useId };
          out.push(exec);
        }
      } else if (toolName === 'apply_patch') {
        for (const file of parsePatch(input.command)) {
          const edit = make('file.edit');
          edit.file = { path: relPath(edit.root, file.path), op: file.op, added: file.added, removed: file.removed };
          out.push(edit);
        }
      } else if (category === 'write' && toolName !== 'Delete') {
        const file = str(input.file_path, 1000) ?? str(input.notebook_path, 1000);
        if (file) {
          const edit = make('file.edit');
          const created = toolName === 'Write' && rec(p.tool_response).type === 'create';
          const added = toolName === 'Write' ? countLines(input.content) : countLines(input.new_string);
          edit.file = {
            path: relPath(edit.root, file),
            op: created ? 'create' : 'edit',
            added,
            removed: toolName === 'Write' ? undefined : countLines(input.old_string),
          };
          if (toolName === 'MultiEdit' && Array.isArray(input.edits)) {
            let plus = 0;
            let minus = 0;
            for (const item of input.edits) {
              plus += countLines(rec(item).new_string);
              minus += countLines(rec(item).old_string);
            }
            edit.file.added = plus;
            edit.file.removed = minus;
          }
          out.push(edit);
        }
      }
      return out;
    }
    case 'SubagentStart': {
      const event = make('subagent.start');
      event.subagent = { type: ident(p.agent_type) };
      return [event];
    }
    case 'SubagentStop': {
      const event = make('subagent.stop');
      event.subagent = { type: ident(p.agent_type) };
      return [event];
    }
    case 'PreCompact':
      return [make('context.compact')];
    case 'InstructionsLoaded': {
      const file = str(p.file_path, 1000);
      if (!file || target !== 'claude-code') return [];
      const event = make('rules.loaded');
      event.rules = { file: relPath(event.root, file), reason: ident(p.load_reason) ?? 'unknown' };
      return [event];
    }
    case 'PostModelSwitch': {
      const event = make('model.switch');
      const next = ident(p.to_model);
      if (next) event.model = next;
      return [event];
    }
    default:
      return [];
  }
}

export function normalizeClaude(native: string, payload: unknown, env: Record<string, string | undefined>): AgentEvent[] {
  return normalizeClaudeLike('claude-code', native, payload, env);
}

export function normalizeCodex(native: string, payload: unknown, env: Record<string, string | undefined>): AgentEvent[] {
  return normalizeClaudeLike('codex', native, payload, env);
}
