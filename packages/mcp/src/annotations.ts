/**
 * MCP tool annotations (spec 2025-03-26 and later): hints that let a client decide how to treat a tool call, for example to
 * auto-approve read-only tools. Every ACC tool lists all four hints as explicit booleans, because the spec's defaults
 * (`readOnlyHint` false, `destructiveHint` true, `idempotentHint` false, `openWorldHint` true) are the pessimistic ones.
 *
 * - `readOnlyHint`: the tool changes nothing in ACC's database, files or any other resource. Writing the recall log or
 *   importing session history on the way counts as a change.
 * - `destructiveHint`: the tool may overwrite, remove or flag for removal something that already exists, or run arbitrary
 *   code. A tool that only adds new rows is not destructive.
 * - `idempotentHint`: the same call twice leaves the same state as once. Always true for a read-only tool.
 * - `openWorldHint`: the tool talks to something outside ACC's own store: a gateway MCP server or another agent CLI.
 */
export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

/** Reads local ACC state or the registry only. */
const READ_LOCAL: McpToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOL_ANNOTATIONS = {
  // Registry and repo reads.
  get_rules: READ_LOCAL,
  get_skill: READ_LOCAL,
  search: READ_LOCAL,
  // Find and read registry content. A find tool may rebuild its search index in acc.db first; like the gateway catalog it is
  // a cache of the registry, rebuilt on demand, so it does not count as a change.
  find_skill: READ_LOCAL,
  find_rule: READ_LOCAL,
  find_agent: READ_LOCAL,
  get_agent: READ_LOCAL,
  list_prompts: READ_LOCAL,
  get_prompt: READ_LOCAL,
  get_workflow: READ_LOCAL,
  get_constitution: READ_LOCAL,
  sync_status: READ_LOCAL,
  workflow_status: READ_LOCAL,
  find_repo: READ_LOCAL,
  generate_repo_rules: READ_LOCAL,
  // Reads of this connection's runs and child sessions.
  read_run_output: READ_LOCAL,
  // Waiting for a child records a local watchdog event.
  get_session_result: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  list_child_sessions: READ_LOCAL,
  list_team_roles: READ_LOCAL,
  // Reads that also import session history and append recall-log rows, so a repeat adds rows.
  resume_context: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  memory_search: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  // Replaces the stored handoff narrative of the repo and branch; the same call again gives the same state.
  save_handoff: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  // Adds a memory, or folds a repeat into an existing one and bumps its count.
  memory_save: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  // Adds a correction row; the same call twice adds two.
  record_correction: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  // Forgets a memory the connection saved, or flags another one for deletion.
  memory_forget: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  // Lists the tools of gateway MCP servers, which may start those servers. The catalog rows it stores in acc.db are a cache of
  // what the server lists, rebuilt on demand, so they do not count as a change (the recall log does: it is history).
  find_mcp: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  acc_search_tool: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  // Forwards a call to any tool of a gateway MCP server; ACC cannot know what it does.
  call_tool: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  acc_call_tool: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  // Runs a repo command (build, test, a custom one) after the person approves it.
  run_command: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  // Start another agent CLI as a child session, or send it a message.
  start_session: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  send_to_session: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
} as const satisfies Record<string, McpToolAnnotations>;

export type AccToolName = keyof typeof TOOL_ANNOTATIONS;

/** Annotations of one ACC tool. Throws for a tool that has none, so a new tool cannot be registered without hints. */
export function annotationsOf(name: string): McpToolAnnotations {
  const found = (TOOL_ANNOTATIONS as Record<string, McpToolAnnotations | undefined>)[name];
  if (!found) throw new Error(`MCP tool ${name} has no annotations; add it to TOOL_ANNOTATIONS in annotations.ts.`);
  return { ...found };
}
