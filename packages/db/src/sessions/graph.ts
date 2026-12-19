import { contentHash, type Position } from '@acc/core';
import type { AccDatabase } from '../client.js';
import { listDescendants, type ChildStatus } from './children.js';
import type { SessionAlert } from './watchdog.js';

export interface WorkflowNode {
  id: string;
  parentId: string | null;
  kind: 'session' | 'queued' | 'gate';
  role: string | null;
  position: Position | null;
  agent: string;
  model: { requested: string | null; running: string | null };
  state: 'done' | 'running' | 'waiting' | 'failed' | 'next';
  branch: string | null;
  alerts: Pick<SessionAlert, 'id' | 'kind' | 'severity'>[];
  startedAt: string | null;
  endedAt: string | null;
  cost: number | null;
}
const states: Record<ChildStatus, WorkflowNode['state']> = {
  working: 'running',
  idle: 'done',
  ended: 'done',
  failed: 'failed',
  waiting_permission: 'waiting',
  queued: 'next',
};

export function sessionGraph(db: AccDatabase, id: string) {
  const sql = db.$sqlite;
  const parent = sql.prepare("SELECT parent_session_id AS parent FROM agent_sessions WHERE id=? AND kind='child'");
  let rootId = id;
  const seen = new Set<string>();
  while (!seen.has(rootId)) {
    seen.add(rootId);
    const row = parent.get(rootId) as { parent: string | null } | undefined;
    if (!row?.parent) break;
    rootId = row.parent;
  }
  const children = listDescendants(db, rootId);
  const ids = JSON.stringify([rootId, ...children.map((c) => c.id)]);
  const rows = sql
    .prepare(
      `SELECT s.id,s.team_role role,s.team_position position,s.target_id agent,s.model running,s.started_at startedAt,s.ended_at endedAt,s.status,s.cost_amount cost,s.last_event_at stamp,
 (SELECT json_extract(payload_json,'$.model') FROM session_requests WHERE kind='start' AND target_session_id=s.id AND json_valid(payload_json) LIMIT 1) requested
 FROM agent_sessions s WHERE s.id IN (SELECT value FROM json_each(?)) ORDER BY s.id`
    )
    .all(ids) as unknown as (Pick<WorkflowNode, 'id' | 'role' | 'position' | 'agent' | 'startedAt' | 'endedAt' | 'cost'> &
    WorkflowNode['model'] & { status: string; stamp: string })[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  if (!byId.has(rootId)) return null;
  const nodes: WorkflowNode[] = [];
  const alerts = sql.prepare('SELECT id,kind,severity FROM session_alerts WHERE session_id=? AND closed_at IS NULL ORDER BY id');
  const gates = sql.prepare("SELECT id,requested_at at FROM acp_permissions WHERE session_id=? AND status='pending' ORDER BY requested_at,id");
  const queue = sql.prepare(
    `SELECT id,requested_at at,json_extract(payload_json,'$.agent') agent,json_extract(payload_json,'$.teamRole') role,json_extract(payload_json,'$.teamPosition') position,json_extract(payload_json,'$.model') requested FROM session_requests WHERE parent_session_id=? AND status='queued' AND json_valid(payload_json) ORDER BY requested_at,id`
  );
  for (const child of [null, ...children]) {
    const r = byId.get(child?.id ?? rootId)!;
    const pending = gates.all(r.id) as { id: string; at: string }[];
    const state = child ? states[child.status] : r.status === 'error' ? 'failed' : r.status === 'running' ? 'running' : 'done';
    const node: WorkflowNode = {
      id: r.id,
      parentId: child?.parentId ?? null,
      kind: 'session',
      role: r.role,
      position: r.position,
      agent: r.agent,
      model: { requested: r.requested, running: r.running },
      state: pending.length ? 'waiting' : state,
      branch: child?.worktreePath ? child.branch : null,
      alerts: alerts.all(r.id) as unknown as WorkflowNode['alerts'],
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      cost: r.cost,
    };
    nodes.push(node);
    const base = { parentId: r.id, branch: null, alerts: [], endedAt: null, cost: null };
    for (const g of pending) nodes.push({ ...node, ...base, id: g.id, startedAt: g.at, kind: 'gate', state: 'waiting' });
    for (const q of queue.all(r.id) as unknown as {
      id: string;
      at: string;
      role: string | null;
      position: Position | null;
      agent: string | null;
      requested: string | null;
    }[])
      nodes.push({
        ...base,
        id: q.id,
        startedAt: q.at,
        kind: 'queued',
        state: 'next',
        role: q.role,
        position: q.position,
        agent: q.agent ?? r.agent,
        model: { requested: q.requested, running: null },
      });
  }
  return { rootId, nodes, stamp: contentHash(JSON.stringify([nodes, rows.map((r) => r.stamp)])) };
}
