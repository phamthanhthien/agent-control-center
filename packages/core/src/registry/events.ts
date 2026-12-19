/** Canonical agent telemetry events. Types only; no runtime code. */

export type AgentEventType =
  | 'session.start'
  | 'session.end'
  | 'turn.start'
  | 'turn.stop'
  | 'turn.error'
  | 'agent.reply'
  | 'agent.thought'
  | 'tool.call'
  | 'tool.failed'
  | 'guard.block'
  | 'scope.dirty'
  | 'mcp.call'
  | 'file.edit'
  | 'shell.exec'
  | 'subagent.start'
  | 'subagent.stop'
  | 'context.compact'
  | 'model.switch'
  | 'rules.loaded'
  | 'spec.task'
  // Derived at ingest time, never sent by a hook:
  | 'rules.fetched'
  | 'policy.locked_edit'
  | 'policy.managed_edit'
  // Written by the ACP host when the watchdog nudges or stops a session:
  | 'watchdog.action';

export type ToolCategory = 'read' | 'write' | 'shell' | 'search' | 'web' | 'mcp' | 'task' | 'other';

export interface AgentEvent {
  /** Spool schema version. */
  v: 1;
  target: 'cursor' | 'kiro' | 'claude-code' | 'codex' | (string & {});
  surface: 'ide' | 'cli' | 'unknown';
  /** Native hook event name, for example `afterFileEdit`. */
  native: string;
  type: AgentEventType;
  /** Epoch milliseconds at hook time. */
  ts: number;
  hookMs?: number;
  /** conversation_id or session_id. Null means ingest infers the session. */
  sessionKey: string | null;
  /** generation_id, prompt_id or turn_id. */
  turnKey?: string;
  /** Absolute workspace root. Used to map the event to a workspace and never stored in the database. */
  root?: string;
  tool?: { name: string; category: ToolCategory; durationMs?: number; ok?: boolean; failure?: string; useId?: string; sig?: string };
  guard?: { callHash: string; failures: number };
  scope?: { pathCount: number; pathHashes: string[] };
  mcp?: { server: string; tool: string; argKeys?: string[] };
  file?: { path: string; op: 'create' | 'edit' | 'delete'; added?: number; removed?: number };
  shell?: { program: string; sub?: string };
  subagent?: { type?: string; status?: string; toolCalls?: number; files?: number; durationMs?: number };
  /** Percentage only. Token counts are never stored (A12). */
  context?: { pct?: number };
  model?: string;
  mode?: string;
  end?: { reason?: string; status?: string; durationMs?: number };
  rules?: { file: string; reason: string };
  /** Only when probe mode is on: payload key names, never values. */
  probeKeys?: string[];
  /** Id of the content record written for this event (session content). Absent when content is off. */
  cid?: string;
}

/** `kiro-v1`: `.kiro/hooks/*.json` (IDE 1.x, CLI V3). `kiro-agent`: `hooks` map inside a kiro-cli 2.x agent config. */
export type HooksFormat = 'cursor-v1' | 'claude-settings' | 'codex-hooks' | 'kiro-v1' | 'kiro-agent';

export interface HookEventMapping {
  canonical: AgentEventType | 'resync';
  native: string;
  matcher?: string;
  async?: boolean;
  /** Seconds. Defaults to 5. */
  timeout?: number;
  /**
   * Marks a hook that can block a tool call (a `PreToolUse` decision hook). Rendered only when the matching guard is on,
   * and only together with the telemetry entries that feed it.
   */
  guard?: 'loop';
}

/** Replaces `hooks?: HooksCapability // Phase 2`. */
export interface HooksCapability {
  format: HooksFormat;
  events: HookEventMapping[];
  stdout(native: string): '' | '{}\n' | '{"continue":true}\n';
  paths: { workspace: string; user?: string };
  needsTrust?: 'codex-hooks' | 'workspace-trust';
  /** Pure function that runs inside the hot path. Reads allowlisted fields only. */
  normalize(native: string, payload: unknown, env: Record<string, string | undefined>): AgentEvent[];
}

/** Guards whose hooks are rendered. They change the promise that ACC hooks never block a tool call, so each is explicit. */
export interface GuardHookOptions {
  /** Stuck loop breaker: block the 4th identical call after 3 identical failures. */
  loop?: boolean;
}

/** How a rendered hook command reaches the shim. */
export interface TelemetryHookOptions {
  /** Absolute path to node (or the literal `node`). */
  node: string;
  /** Absolute path to `acc-hook.mjs`. */
  shim: string;
}
