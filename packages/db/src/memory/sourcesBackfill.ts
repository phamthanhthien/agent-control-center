import type { AccDatabase } from '../client.js';

/*
 * Back-fill of `memory_sources.session_id` for memories an agent saved with `memory_save`. The MCP server cannot tell which
 * session it serves, so the source row is written without one. Once `matchMcpCalls` paired the call with the hook's event,
 * the call has a session id, and the source row written during that call belongs to it. Same method as `attributeMcpRecalls`.
 */

/** Slack after the call returns: the server stores the memory just before it answers. */
const SOURCE_SLACK_MS = 3000;

export interface SourcesBackfillResult {
  /** Agent sources with no session id. */
  candidates: number;
  /** Sources a single paired call explains. */
  matched: number;
  /** Sources left alone: no call covers them, the call has no session, or calls of two sessions overlap. */
  skipped: number;
  /** Rows written. Always 0 with `dryRun`. */
  updated: number;
  /** One line per matched source, for the dry run. */
  plan: { sourceId: number; memoryId: string; sessionId: string }[];
}

interface CallWindow {
  sessionId: string | null;
  start: number;
  end: number;
}

/**
 * Pair agent memory sources that have no session with the `memory_save` call that wrote them: same window as
 * `attributeMcpRecalls` (call start to call end plus 3 s). A call without a session, or a window that overlaps a
 * `memory_save` call of another session, is skipped because the row cannot be told apart. Safe to run twice.
 */
export function backfillMemorySources(db: AccDatabase, options: { dryRun?: boolean } = {}): SourcesBackfillResult {
  const sqlite = db.$sqlite;
  const calls: CallWindow[] = (
    sqlite.prepare("SELECT ts, duration_ms AS ms, session_id AS sessionId FROM mcp_calls WHERE tool = 'memory_save' ORDER BY ts").all() as {
      ts: string;
      ms: number | null;
      sessionId: string | null;
    }[]
  )
    .map((call) => {
      const start = Date.parse(call.ts);
      return { sessionId: call.sessionId, start, end: start + (call.ms ?? 0) + SOURCE_SLACK_MS };
    })
    .filter((call) => !Number.isNaN(call.start));
  const sources = sqlite
    .prepare("SELECT id, memory_id AS memoryId, created_at AS createdAt FROM memory_sources WHERE method = 'agent' AND session_id IS NULL ORDER BY id")
    .all() as { id: number; memoryId: string; createdAt: string }[];
  const result: SourcesBackfillResult = { candidates: sources.length, matched: 0, skipped: 0, updated: 0, plan: [] };
  const update = sqlite.prepare('UPDATE memory_sources SET session_id = ? WHERE id = ? AND session_id IS NULL');
  for (const source of sources) {
    const at = Date.parse(source.createdAt);
    const covering = calls.filter((call) => at >= call.start && at <= call.end);
    const sessions = new Set(covering.map((call) => call.sessionId));
    const sessionId = covering[0]?.sessionId ?? null;
    if (covering.length === 0 || sessions.size !== 1 || !sessionId) {
      result.skipped += 1;
      continue;
    }
    result.matched += 1;
    result.plan.push({ sourceId: source.id, memoryId: source.memoryId, sessionId });
    if (!options.dryRun) result.updated += Number(update.run(sessionId, source.id).changes);
  }
  return result;
}
