import path from 'node:path';
import {
  DEFAULT_WATCHDOG_SETTINGS,
  activeTeamId,
  contentHash,
  isPathInside,
  loadRoleOverrides,
  loadTeam,
  roleNameSchema,
  type TeamFile,
  type WatchdogSettings,
} from '@acc/core';
import type { AccDatabase } from '../client.js';
import { ulid } from '../ids.js';
import { readonlyChildIds } from './children.js';

type Kind = 'stuck' | 'looping' | 'drifting';
type Severity = 'info' | 'warn' | 'critical';
type Evidence = Record<string, number | string | string[]>;

interface Finding {
  reason: string;
  kind: Kind;
  severity: Severity;
  evidence: Evidence;
}

export interface SessionAlert extends Finding {
  id: string;
  sessionId: string;
  workspaceId: string;
  openedAt: string;
  lastSeenAt: string;
  closedAt: string | null;
  closedBy: string | null;
}

interface Session {
  id: string;
  parentId: string | null;
  workspaceId: string;
  teamId: string | null;
  worktree: string | null;
  cwd: string | null;
  last: string;
  peak: number | null;
  cost: number | null;
  tokens: number;
}

interface Event {
  id: string;
  type: string;
  ts: string;
  tool: string | null;
  path: string | null;
  ok: number | null;
  json: string | null;
  meta: Record<string, unknown>;
}

type Settings = WatchdogSettings & NonNullable<TeamFile['watchdog']>;
const minute = 60_000;
const hash = (value: string) => contentHash(value).slice(0, 16);
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{16}$/.test(value);
const count = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0);
const idIsSafe = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z\d_-]{1,128}$/.test(value);

function parseMeta(json: string | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function listSessionAlerts(db: AccDatabase, filter: { open?: boolean; workspaceId?: string; sessionId?: string } = {}): SessionAlert[] {
  const rows = db.$sqlite
    .prepare(
      'SELECT a.id, a.session_id AS sessionId, s.workspace_id AS workspaceId, a.kind, a.reason, a.severity, a.evidence_json AS json, ' +
        'a.opened_at AS openedAt, a.last_seen_at AS lastSeenAt, a.closed_at AS closedAt, a.closed_by AS closedBy ' +
        'FROM session_alerts a JOIN agent_sessions s ON s.id = a.session_id ' +
        'WHERE (? = 0 OR a.closed_at IS NULL) AND (? IS NULL OR s.workspace_id = ?) AND (? IS NULL OR a.session_id=?) ORDER BY a.last_seen_at DESC, a.id DESC'
    )
    .all(
      Number(Boolean(filter.open)),
      filter.workspaceId ?? null,
      filter.workspaceId ?? null,
      filter.sessionId ?? null,
      filter.sessionId ?? null
    ) as unknown as (Omit<SessionAlert, 'evidence'> & {
    json: string;
  })[];
  return rows.map(({ json, ...row }) => ({ ...row, evidence: parseMeta(json) as Evidence }));
}

/** The live wait is bounded by MCP's deadline even when its process exits before clearing it. */
export function recordChildWait(db: AccDatabase, parentId: string, childId: string, deadline: number, now = Date.now()): string | null {
  if (!Number.isFinite(deadline) || deadline <= now || deadline > now + 600_000) return null;
  const id = ulid(now);
  const result = db.$sqlite
    .prepare(
      'INSERT INTO agent_events (id, session_id, seq, ts, type, native, meta_json) ' +
        "SELECT ?, p.id, COALESCE((SELECT MAX(e.seq) FROM agent_events e WHERE e.session_id = p.id), 0) + 1, ?, 'child.wait', 'get_session_result', ? " +
        "FROM agent_sessions p JOIN agent_sessions c ON c.parent_session_id = p.id WHERE p.id = ? AND c.id = ? AND p.source = 'acp' AND p.ended_at IS NULL"
    )
    .run(id, new Date(now).toISOString(), JSON.stringify({ childId, deadline }), parentId, childId);
  return result.changes ? id : null;
}

export function finishChildWait(db: AccDatabase, id: string): void {
  db.$sqlite.prepare("UPDATE agent_events SET meta_json = json_set(meta_json, '$.deadline', 0) WHERE id = ? AND type = 'child.wait'").run(id);
}

function outsideWorktree(session: Session, file: string): boolean {
  if (!session.worktree) return false;
  if (file.startsWith('<outside>/')) return true;
  const windows = process.platform === 'win32' || (path.win32.isAbsolute(session.worktree) && !path.posix.isAbsolute(session.worktree));
  const platform = windows ? 'win32' : 'posix';
  const paths = windows ? path.win32 : path.posix;
  return !isPathInside(session.worktree, paths.resolve(session.cwd ?? session.worktree, file), { platform });
}

function findLocal(session: Session, events: Event[], readonly: boolean, pending: string[], settings: Settings, now: number): Finding[] {
  const found: Finding[] = [];
  const add = (reason: string, kind: Kind, evidence: Evidence, severity: Severity = 'warn') => found.push({ reason, kind, severity, evidence });
  const turns = new Map<unknown, Event>();
  let current: unknown = undefined;
  let lastStart = 0;
  for (const [index, event] of events.entries()) {
    if (event.type === 'turn.start') {
      lastStart = index;
      current = event.meta.turn;
      turns.set(current, event);
    } else if (event.type === 'turn.stop' || event.type === 'turn.error') {
      turns.delete(event.meta.turn ?? current);
    }
  }
  if (turns.size && now - Date.parse(session.last) >= settings.stuckMinutes * minute) {
    add('stuck.open-turn', 'stuck', { eventIds: [...turns.values()].map((event) => event.id) });
  }
  if (pending.length) add('stuck.waiting-approval', 'stuck', { count: pending.length, permissionIds: pending }, 'info');

  const recentTurn = events.slice(lastStart);
  const currentTurn = recentTurn.some((event) => event.type === 'turn.stop' || event.type === 'turn.error') ? [] : recentTurn;
  const failureCutoff = now - settings.failureMinutes * minute;
  const outcomes = currentTurn.filter((event) => event.type === 'tool.failed' || ((event.type === 'tool.call' || event.type === 'mcp.call') && event.ok !== 0));
  const last = outcomes.at(-1);
  if (last?.type === 'tool.failed' && last.tool && isHash(last.meta.sig)) {
    const streak: string[] = [];
    for (const event of outcomes.reverse()) {
      if (event.type !== last.type || event.tool !== last.tool || event.meta.sig !== last.meta.sig || Date.parse(event.ts) < failureCutoff) break;
      streak.unshift(event.id);
    }
    if (streak.length >= settings.failureCount) add('loop.same-failure', 'looping', { eventIds: streak, count: streak.length, sig: last.meta.sig });
  }
  const block = recentTurn.filter((event) => event.type === 'guard.block' && Date.parse(event.ts) >= failureCutoff).at(-1);
  if (block) {
    add(
      'loop.guard-block',
      'looping',
      {
        eventIds: [block.id],
        failures: count(block.meta.failures),
        ...(isHash(block.meta.callHash) ? { callHash: block.meta.callHash } : {}),
      },
      'critical'
    );
  }

  // A tool can report file edits and shell events separately from its tool.call. Count calls once.
  const calls = currentTurn.filter((event) => event.type === 'tool.call');
  if (calls.length > settings.toolCalls) add('loop.tool-storm', 'looping', { count: calls.length, eventIds: calls.map((event) => event.id) });
  const edits = new Map<string, { ids: string[]; added: number; removed: number }>();
  for (const event of currentTurn) {
    if (event.type !== 'file.edit' || !event.path || event.ok === 0 || !('added' in event.meta && 'removed' in event.meta)) continue;
    const totals = edits.get(event.path) ?? { ids: [], added: 0, removed: 0 };
    totals.ids.push(event.id);
    totals.added += count(event.meta.added);
    totals.removed += count(event.meta.removed);
    edits.set(event.path, totals);
  }
  for (const [file, edit] of edits) {
    const { ids, added, removed } = edit;
    if (ids.length >= settings.churnEdits && added > 0 && removed > 0 && Math.abs(added - removed) <= Math.max(added, removed) * 0.1) {
      add('loop.edit-churn', 'looping', { eventIds: ids, pathHash: hash(file), count: ids.length, added, removed });
      break;
    }
  }

  const locked = recentTurn.filter((event) => event.type === 'policy.locked_edit');
  if (locked.length) add('drift.locked-edit', 'drifting', { eventIds: locked.map((event) => event.id), count: locked.length });
  const dirty = recentTurn.filter((event) => event.type === 'scope.dirty');
  const escaped = recentTurn.filter(
    (event) => event.type === 'file.edit' && event.ok !== 0 && (readonly || Boolean(event.path && session.parentId && outsideWorktree(session, event.path)))
  );
  if (dirty.length || escaped.length)
    add(
      'drift.outside-scope',
      'drifting',
      {
        eventIds: [...escaped, ...dirty].map((event) => event.id),
        pathCount: escaped.length + dirty.reduce((sum, event) => sum + count(event.meta.pathCount), 0),
        pathHashes: [
          ...new Set([
            ...escaped.flatMap((event) => (event.path ? [hash(event.path)] : [])),
            ...dirty.flatMap((event) => (Array.isArray(event.meta.pathHashes) ? event.meta.pathHashes.filter(isHash).slice(0, 100) : [])),
          ]),
        ].slice(0, 100),
      },
      'critical'
    );
  const compactions = events.filter((event) => event.type === 'context.compact');
  if (compactions.length >= settings.compactions || (session.peak ?? 0) >= settings.contextPct)
    add('drift.compaction', 'drifting', {
      eventIds: compactions.map((event) => event.id),
      count: compactions.length,
      peakPct: session.peak ?? 0,
    });
  const overCost = settings.maxCost !== undefined && (session.cost ?? 0) > settings.maxCost;
  const overTokens = settings.maxTokens !== undefined && session.tokens > settings.maxTokens;
  if (overCost || overTokens)
    add('drift.over-budget', 'drifting', {
      ...(overCost ? { cost: session.cost ?? 0, maxCost: settings.maxCost as number } : {}),
      ...(overTokens ? { tokens: session.tokens, maxTokens: settings.maxTokens as number } : {}),
    });
  return found;
}

export interface WatchdogOptions {
  home?: string;
  settings?: WatchdogSettings;
}

/** Evaluate active sessions atomically. Callers load the machine settings once per pass. */
export function evaluateWatchdog(db: AccDatabase, now = Date.now(), options: WatchdogOptions = {}): { opened: number; closed: number; updated: number } {
  const sqlite = db.$sqlite;
  const at = new Date(now).toISOString();
  const env = options.home ? { ACC_HOME: options.home } : process.env;
  const overrides = options.home ? loadRoleOverrides(env).data : null;
  const teamSettings = new Map<string, NonNullable<TeamFile['watchdog']>>();
  const settingsFor = (session: Session): Settings => {
    const id = session.teamId ?? activeTeamId(overrides, session.workspaceId);
    if (id && roleNameSchema.safeParse(id).success && !teamSettings.has(id)) teamSettings.set(id, loadTeam(id, env).data?.watchdog ?? {});
    return { ...(options.settings ?? DEFAULT_WATCHDOG_SETTINGS), ...(id ? teamSettings.get(id) : {}) };
  };
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const sessions = sqlite
      .prepare(
        'SELECT s.id, s.parent_session_id AS parentId, s.workspace_id AS workspaceId, w.team_id AS teamId, ' +
          's.origin_path AS cwd, s.worktree_path AS worktree, s.last_event_at AS last, s.context_peak_pct AS peak, ' +
          's.cost_amount AS cost, COALESCE(s.tokens_input, 0) + COALESCE(s.tokens_output, 0) AS tokens ' +
          "FROM agent_sessions s LEFT JOIN workspaces w ON w.id = s.workspace_id WHERE status IN ('running', 'idle') AND archived_at IS NULL"
      )
      .all() as unknown as Session[];
    const readonly = readonlyChildIds(
      db,
      sessions.filter((session) => session.parentId).map((session) => session.id)
    );
    const parents = new Map(sessions.map((session) => [session.id, session.parentId]));
    const eventsOf = sqlite.prepare(
      'SELECT id, type, ts, tool, path, ok, meta_json AS json FROM agent_events WHERE session_id = ? ORDER BY seq DESC LIMIT 500'
    );
    const permissions = sqlite.prepare(
      "SELECT id FROM acp_permissions WHERE session_id = ? AND status = 'pending' AND requested_at <= ? ORDER BY requested_at, id LIMIT 500"
    );
    const findings = new Map<string, Finding[]>();
    const waiting = new Map<string, Event[]>();
    for (const session of sessions) {
      const settings = settingsFor(session);
      const events = (eventsOf.all(session.id) as unknown as Omit<Event, 'meta'>[]).reverse().map((event) => ({ ...event, meta: parseMeta(event.json) }));
      const pending = (permissions.all(session.id, new Date(now - settings.approvalMinutes * minute).toISOString()) as { id: string }[]).map(({ id }) => id);
      findings.set(session.id, findLocal(session, events, readonly.has(session.id), pending, settings, now));
      const waits = events.filter(
        (event) =>
          event.type === 'child.wait' && idIsSafe(event.meta.childId) && parents.get(event.meta.childId) === session.id && count(event.meta.deadline) > now
      );
      if (waits.length) waiting.set(session.id, waits);
    }
    // Propagate from the leaves, including when the child is itself waiting on a stuck grandchild.
    for (let changed = true; changed;) {
      changed = false;
      for (const [parent, waits] of waiting) {
        const child = waits.find((wait) => findings.get(String(wait.meta.childId))?.some((finding) => finding.kind === 'stuck'));
        if (!child) continue;
        findings
          .get(parent)
          ?.push({ reason: 'stuck.child-waiting', kind: 'stuck', severity: 'warn', evidence: { eventIds: [child.id], childId: String(child.meta.childId) } });
        waiting.delete(parent);
        changed = true;
      }
    }

    const open = sqlite.prepare('SELECT id, session_id AS sessionId, reason, evidence_json AS evidence FROM session_alerts WHERE closed_at IS NULL').all() as {
      id: string;
      sessionId: string;
      reason: string;
      evidence: string;
    }[];
    const key = (id: string, reason: string) => JSON.stringify([id, reason]);
    const existing = new Map(open.map((row) => [key(row.sessionId, row.reason), row]));
    const insert = sqlite.prepare(
      'INSERT INTO session_alerts (id, session_id, kind, reason, severity, evidence_json, opened_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(session_id, reason, opened_at) DO UPDATE SET last_seen_at = excluded.last_seen_at, evidence_json = excluded.evidence_json, closed_at = NULL, closed_by = NULL'
    );
    const update = sqlite.prepare('UPDATE session_alerts SET last_seen_at = MAX(last_seen_at, ?), evidence_json = ? WHERE id = ? AND last_seen_at <= ?');
    // An alert that cleared after its nudge is credited to the nudge.
    const close = sqlite.prepare(
      'UPDATE session_alerts SET closed_at = ?, closed_by = CASE WHEN EXISTS (' +
        "SELECT 1 FROM agent_events n WHERE n.session_id = session_alerts.session_id AND n.type = 'watchdog.action' AND n.tool = 'nudge' " +
        "AND json_extract(n.meta_json, '$.alertId') = session_alerts.id) THEN 'action:nudge' ELSE 'auto' END WHERE id = ? AND last_seen_at <= ?"
    );
    const result = { opened: 0, closed: 0, updated: 0 };
    for (const [id, items] of findings) {
      for (const item of items) {
        const evidence = JSON.stringify(item.evidence);
        const alertKey = key(id, item.reason);
        const previous = existing.get(alertKey);
        if (previous) {
          const changed = update.run(at, evidence, previous.id, at).changes;
          if (changed && previous.evidence !== evidence) result.updated++;
          existing.delete(alertKey);
        } else {
          insert.run(ulid(now), id, item.kind, item.reason, item.severity, evidence, at, at);
          result.opened++;
        }
      }
    }
    for (const row of existing.values()) result.closed += Number(close.run(at, row.id, at).changes);
    sqlite.exec('COMMIT');
    return result;
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}
