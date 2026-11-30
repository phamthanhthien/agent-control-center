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
  durationMs?: number;
  /** Epoch ms. Defaults to now. */
  ts?: number;
}

/** Record one MCP tool call (spec-phase1 §12). Synchronous, so the MCP server can call it without awaiting. */
export function logMcpCall(db: AccDatabase, call: McpCallInput): string {
  const id = ulid(call.ts);
  db.$sqlite
    .prepare(
      'INSERT INTO mcp_calls (id, ts, tool, arg_keys_json, artifact_ids_json, client_name, client_version, workspace_id, session_id, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)'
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
      call.durationMs ?? null
    );
  return id;
}

const CLIENT_TARGETS: [RegExp, string][] = [
  [/cursor/i, 'cursor'],
  [/kiro/i, 'kiro'],
  [/claude/i, 'claude-code'],
  [/codex/i, 'codex'],
];

function targetOfClient(name: string | null): string | null {
  if (!name) return null;
  return CLIENT_TARGETS.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

export const MATCH_WINDOW_MS = 5000;

/**
 * Pair server-side `mcp_calls` with the `mcp.call` events hooks reported (spec-phase1 §5.4):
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
