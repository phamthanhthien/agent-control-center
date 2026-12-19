import { isWatchdogActionMode, type WatchdogActionMode } from '@acc/core';
import type { AccDatabase } from '../client.js';
import { ulid } from '../ids.js';

/*
 * Storage for the watchdog actions (design section 7.4): the per-workspace switch, the alerts an action may act on, and the
 * timeline row each action leaves. The decisions and the calls into running sessions live in `@acc/acp`.
 *
 * A nudge is one `watchdog.action` event of the session, with the alert id in its meta. The row is the proof that the alert got
 * its nudge, so there is no second place to keep in step: it is written before the message is sent, and finished afterwards.
 */

export type WatchdogActionKind = 'nudge' | 'stop';

/** `closed_by` of an alert the watchdog stopped its session for. */
export const CLOSED_BY_STOP = 'action:stop';
/** `closed_by` of an alert that cleared after its nudge. */
export const CLOSED_BY_NUDGE = 'action:nudge';

/** What the watchdog may do in a workspace (`off` when the row is missing or the column is unset). */
export function getWorkspaceWatchdogActions(db: AccDatabase, workspaceId: string): WatchdogActionMode {
  const row = db.$sqlite.prepare('SELECT watchdog_actions AS mode FROM workspaces WHERE id = ?').get(workspaceId) as { mode: string | null } | undefined;
  return isWatchdogActionMode(row?.mode) ? row.mode : 'off';
}

/** Choose what the watchdog may do in a workspace. Returns false when the workspace row is missing. */
export function setWorkspaceWatchdogActions(db: AccDatabase, workspaceId: string, mode: WatchdogActionMode): boolean {
  return Number(db.$sqlite.prepare('UPDATE workspaces SET watchdog_actions = ? WHERE id = ?').run(mode, workspaceId).changes) > 0;
}

/** Every workspace with its watchdog action mode, by id. */
export function listWorkspaceWatchdogActions(db: AccDatabase): { workspaceId: string; mode: WatchdogActionMode }[] {
  const rows = db.$sqlite.prepare('SELECT id, watchdog_actions AS mode FROM workspaces ORDER BY id').all() as unknown as { id: string; mode: string | null }[];
  return rows.map((row) => ({ workspaceId: row.id, mode: isWatchdogActionMode(row.mode) ? row.mode : 'off' }));
}

/** An open alert on a session ACC hosts, in a workspace that switched actions on. */
export interface ActionableAlert {
  id: string;
  sessionId: string;
  workspaceId: string;
  reason: string;
  severity: 'info' | 'warn' | 'critical';
  evidence: Record<string, unknown>;
  mode: Exclude<WatchdogActionMode, 'off'>;
  /** When this alert got its nudge, if it did. */
  nudgedAt: string | null;
  /** The latest nudge any alert of the session got, closed alerts included. */
  sessionNudgedAt: string | null;
}

function parseEvidence(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const NUDGE = "e.type = 'watchdog.action' AND e.tool = 'nudge'";

/**
 * Open alerts of ACC-hosted sessions that are still running or idle, in workspaces whose switch is on, most severe first.
 * Whether this process actually runs the session is for the caller to check.
 */
export function listActionableAlerts(db: AccDatabase): ActionableAlert[] {
  const rows = db.$sqlite
    .prepare(
      'SELECT a.id, a.session_id AS sessionId, s.workspace_id AS workspaceId, a.reason, a.severity, a.evidence_json AS json, ' +
        'w.watchdog_actions AS mode, ' +
        `(SELECT MIN(e.ts) FROM agent_events e WHERE e.session_id = a.session_id AND ${NUDGE} AND json_extract(e.meta_json, '$.alertId') = a.id) AS nudgedAt, ` +
        `(SELECT MAX(e.ts) FROM agent_events e WHERE e.session_id = a.session_id AND ${NUDGE}) AS sessionNudgedAt ` +
        'FROM session_alerts a JOIN agent_sessions s ON s.id = a.session_id JOIN workspaces w ON w.id = s.workspace_id ' +
        "WHERE a.closed_at IS NULL AND s.source = 'acp' AND s.ended_at IS NULL AND s.status IN ('running', 'idle') " +
        "AND w.watchdog_actions IN ('nudge', 'nudge-then-stop') " +
        "ORDER BY CASE a.severity WHEN 'critical' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, a.opened_at, a.id"
    )
    .all() as unknown as (Omit<ActionableAlert, 'evidence'> & { json: string })[];
  return rows.map(({ json, ...row }) => ({ ...row, evidence: parseEvidence(json) }));
}

type ClaimedAlert = Pick<ActionableAlert, 'id' | 'sessionId' | 'reason'>;

function insertAction(db: AccDatabase, alert: ClaimedAlert, action: WatchdogActionKind, ok: boolean | null, now: number, onlyOnce: boolean): string | null {
  const id = ulid(now);
  const meta = JSON.stringify({ action, alertId: alert.id, reason: alert.reason });
  const guard = onlyOnce
    ? `AND NOT EXISTS (SELECT 1 FROM agent_events e WHERE e.session_id = s.id AND ${NUDGE} AND json_extract(e.meta_json, '$.alertId') = ?) `
    : '';
  const params = [id, new Date(now).toISOString(), action, ok === null ? null : ok ? 1 : 0, meta, alert.sessionId, ...(onlyOnce ? [alert.id] : [])];
  const result = db.$sqlite
    .prepare(
      'INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool, ok, meta_json) ' +
        "SELECT ?, s.id, COALESCE((SELECT MAX(q.seq) FROM agent_events q WHERE q.session_id = s.id), 0) + 1, ?, 'watchdog.action', 'watchdog', ?, ?, ? " +
        'FROM agent_sessions s WHERE s.id = ? ' +
        guard
    )
    .run(...params);
  return Number(result.changes) > 0 ? id : null;
}

/**
 * Give an alert its one nudge: writes the timeline row, still unfinished. Returns the row id, or null when the alert already had
 * a nudge, so two passes cannot nudge twice. Call `finishNudge` with the outcome.
 */
export function claimNudge(db: AccDatabase, alert: ClaimedAlert, now = Date.now()): string | null {
  return insertAction(db, alert, 'nudge', null, now, true);
}

/** Mark a nudge as sent (no `failure`) or as not sent, with a short machine word such as `busy` or `rejected`. Never prompt text. */
export function finishNudge(db: AccDatabase, eventId: string, failure?: string): void {
  const sql = failure
    ? "UPDATE agent_events SET ok = 0, meta_json = json_set(meta_json, '$.failure', ?) WHERE id = ? AND type = 'watchdog.action'"
    : "UPDATE agent_events SET ok = 1 WHERE id = ? AND type = 'watchdog.action'";
  db.$sqlite.prepare(sql).run(...(failure ? [failure, eventId] : [eventId]));
}

/** Close an open alert because ACC is stopping its session. False when it is already closed. */
export function claimStop(db: AccDatabase, alertId: string, now = Date.now()): boolean {
  const result = db.$sqlite
    .prepare('UPDATE session_alerts SET closed_at = ?, closed_by = ? WHERE id = ? AND closed_at IS NULL')
    .run(new Date(now).toISOString(), CLOSED_BY_STOP, alertId);
  return Number(result.changes) > 0;
}

/** Write the timeline row of a stop, with its outcome. */
export function recordStop(db: AccDatabase, alert: ClaimedAlert, failure?: string, now = Date.now()): void {
  const id = insertAction(db, alert, 'stop', !failure, now, false);
  if (id && failure) db.$sqlite.prepare("UPDATE agent_events SET meta_json = json_set(meta_json, '$.failure', ?) WHERE id = ?").run(failure, id);
}

/** True when a turn that began at or after `since` has ended. The turn the nudge cancelled began earlier, so it does not count. */
export function answeredSince(db: AccDatabase, sessionId: string, since: string): boolean {
  const started = db.$sqlite
    .prepare("SELECT seq FROM agent_events WHERE session_id = ? AND type = 'turn.start' AND ts >= ? ORDER BY seq LIMIT 1")
    .get(sessionId, since) as { seq: number } | undefined;
  if (!started) return false;
  const stopped = db.$sqlite
    .prepare("SELECT 1 AS found FROM agent_events WHERE session_id = ? AND seq > ? AND type IN ('turn.stop', 'turn.error') LIMIT 1")
    .get(sessionId, started.seq);
  return stopped !== undefined;
}
