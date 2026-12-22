import type { AccDatabase } from '../client.js';
import { ulid } from '../ids.js';
import { ACC_MCP_SERVER_NAMES } from './workspaceAuto.js';

export interface McpCallInput {
  tool: string;
  /** Names of the arguments, never their values. */
  argKeys?: string[];
  /** Rule or skill ids the call returned. */
  artifactIds?: string[];
  clientName?: string;
  clientVersion?: string;
  workspaceId?: string | null;
  resultTokens?: number;
  durationMs?: number;
  /** Epoch ms. Defaults to now. */
  ts?: number;
}

/** Record one MCP tool call. Synchronous, so the MCP server can call it without awaiting. */
export function logMcpCall(db: AccDatabase, call: McpCallInput): string {
  const id = ulid(call.ts);
  db.$sqlite
    .prepare(
      'INSERT INTO mcp_calls (id, ts, tool, arg_keys_json, artifact_ids_json, client_name, client_version, workspace_id, session_id, duration_ms,result_tokens) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)'
    )
    .run(
      id,
      new Date(call.ts ?? Date.now()).toISOString(),
      call.tool,
      call.argKeys ? JSON.stringify(call.argKeys) : null,
      call.artifactIds ? JSON.stringify(call.artifactIds) : null,
      call.clientName ?? null,
      call.clientVersion ?? null,
      call.workspaceId ?? null,
      call.durationMs ?? null,
      call.resultTokens ?? null
    );
  return id;
}

const CLIENT_TARGETS: [RegExp, string][] = [
  [/cursor/i, 'cursor'],
  // kiro-cli still reports the name of its predecessor, "Q DEV CLI", as its MCP client name.
  [/kiro|q dev|amazon q/i, 'kiro'],
  [/claude/i, 'claude-code'],
  [/codex/i, 'codex'],
];

function targetOfClient(name: string | null): string | null {
  if (!name) return null;
  return CLIENT_TARGETS.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

export const MATCH_WINDOW_MS = 5000;

/**
 * Pair server-side `mcp_calls` with the `mcp.call` events hooks reported:
 * same tool, same workspace, same client when known, |dt| <= 5 s, nearest pair first, each event used once.
 * Returns the number of calls that got a session id.
 */
export function matchMcpCalls(db: AccDatabase, accServerNames: readonly string[] = ACC_MCP_SERVER_NAMES): number {
  const sqlite = db.$sqlite;
  const calls = sqlite
    .prepare(
      'SELECT id, ts, tool, artifact_ids_json AS artifacts, client_name AS client, workspace_id AS ws FROM mcp_calls WHERE session_id IS NULL ORDER BY ts'
    )
    .all() as {
    id: string;
    ts: string;
    tool: string;
    artifacts: string | null;
    client: string | null;
    ws: string | null;
  }[];
  let matched = 0;
  const find = sqlite.prepare(
    `SELECT e.id AS id, e.session_id AS sessionId, e.ts AS ts, s.target_id AS target, s.workspace_id AS ws, e.meta_json AS meta
       FROM agent_events e JOIN agent_sessions s ON s.id = e.session_id
      WHERE e.type = 'mcp.call' AND e.tool = ? AND e.ts BETWEEN ? AND ?
        AND json_extract(e.meta_json, '$.server') IN (${accServerNames.map(() => '?').join(',')})
        AND json_extract(e.meta_json, '$.mcpCallId') IS NULL`
  );
  for (const call of calls) {
    const at = Date.parse(call.ts);
    const target = targetOfClient(call.client);
    const rows = find.all(call.tool, new Date(at - MATCH_WINDOW_MS).toISOString(), new Date(at + MATCH_WINDOW_MS).toISOString(), ...accServerNames) as {
      id: string;
      sessionId: string;
      ts: string;
      target: string;
      ws: string;
      meta: string | null;
    }[];
    const candidates = rows
      .filter((row) => (call.ws === null || row.ws === call.ws) && (target === null || row.target === target))
      .sort((a, b) => Math.abs(Date.parse(a.ts) - at) - Math.abs(Date.parse(b.ts) - at));
    const best = candidates[0];
    if (!best) continue;
    const meta = best.meta ? (JSON.parse(best.meta) as Record<string, unknown>) : {};
    meta.mcpCallId = call.id;
    if (call.artifacts) meta.artifactIds = JSON.parse(call.artifacts) as unknown;
    sqlite.prepare('UPDATE agent_events SET meta_json = ? WHERE id = ?').run(JSON.stringify(meta), best.id);
    sqlite
      .prepare(
        "UPDATE agent_events SET meta_json = json_set(COALESCE(meta_json, '{}'), '$.artifactIds', json(?)) WHERE session_id = ? AND type = 'rules.fetched' AND ts = ?"
      )
      .run(call.artifacts ?? 'null', best.sessionId, best.ts);
    sqlite.prepare('UPDATE mcp_calls SET session_id = ? WHERE id = ?').run(best.sessionId, call.id);
    matched += 1;
  }
  return matched;
}

/** MCP tool that logs recall rows, and the recall path it writes. */
const RECALL_TOOLS: Record<string, string> = { resume_context: 'resume_context', memory_search: 'mcp-search' };
/** Slack after the call returns: the server logs the recall rows just before it answers. */
const RECALL_SLACK_MS = 3000;

/**
 * Give recall rows the session of the MCP call that made them. The server cannot tell which session it serves, so a recall
 * written by `resume_context` or `memory_search` may have no session. Once `matchMcpCalls` paired the call with the hook's
 * event, the rows logged during that call (same path, between its start and its end) belong to that session. Calls whose
 * windows overlap another call of a different session are skipped: the rows cannot be told apart. Returns the rows updated.
 */
export function attributeMcpRecalls(db: AccDatabase): number {
  const sqlite = db.$sqlite;
  const calls = sqlite
    .prepare(`SELECT tool, ts, duration_ms AS ms, session_id AS sessionId FROM mcp_calls WHERE tool IN ('resume_context', 'memory_search') ORDER BY ts`)
    .all() as { tool: string; ts: string; ms: number | null; sessionId: string | null }[];
  const windows = calls.map((call) => {
    const start = Date.parse(call.ts);
    return { ...call, start, end: start + (call.ms ?? 0) + RECALL_SLACK_MS };
  });
  const update = sqlite.prepare('UPDATE memory_recalls SET session_id = ? WHERE session_id IS NULL AND path = ? AND created_at >= ? AND created_at <= ?');
  let updated = 0;
  for (const call of windows) {
    const recallPath = RECALL_TOOLS[call.tool];
    if (!call.sessionId || !recallPath || Number.isNaN(call.start)) continue;
    const clash = windows.some(
      (other) => other !== call && other.tool === call.tool && other.start <= call.end && other.end >= call.start && other.sessionId !== call.sessionId
    );
    if (clash) continue;
    updated += Number(update.run(call.sessionId, recallPath, new Date(call.start).toISOString(), new Date(call.end).toISOString()).changes);
  }
  return updated;
}
