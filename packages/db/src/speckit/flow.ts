import type { AccDatabase } from '../client.js';

/** Stored choices of the Spec Kit flow (docs/spec-speckit-flow.md §8). Only ACC's own tables: nothing here touches a repo. */

export type FlowSwitchValue = 'on' | 'off';

const now = (): string => new Date().toISOString();

/** ACC defaults per node key. A node with no row is on. */
export function readFlowDefaults(db: AccDatabase): Record<string, FlowSwitchValue> {
  const rows = db.$sqlite.prepare('SELECT node_key, enabled FROM speckit_flow_defaults').all() as { node_key: string; enabled: FlowSwitchValue }[];
  return Object.fromEntries(rows.map((row) => [row.node_key, row.enabled]));
}

export function setFlowDefault(db: AccDatabase, nodeKey: string, enabled: FlowSwitchValue, at = now()): void {
  db.$sqlite
    .prepare(
      `INSERT INTO speckit_flow_defaults (node_key, enabled, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (node_key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`
    )
    .run(nodeKey, enabled, at);
}

/** One spec's own choices per node key. */
export function readFlowOverrides(db: AccDatabase, workspaceId: string, featureId: string): Record<string, FlowSwitchValue> {
  const rows = db.$sqlite
    .prepare('SELECT node_key, enabled FROM speckit_flow_overrides WHERE workspace_id = ? AND feature_id = ?')
    .all(workspaceId, featureId) as { node_key: string; enabled: FlowSwitchValue }[];
  return Object.fromEntries(rows.map((row) => [row.node_key, row.enabled]));
}

export function setFlowOverride(db: AccDatabase, workspaceId: string, featureId: string, nodeKey: string, enabled: FlowSwitchValue, at = now()): void {
  db.$sqlite
    .prepare(
      `INSERT INTO speckit_flow_overrides (workspace_id, feature_id, node_key, enabled, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, feature_id, node_key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`
    )
    .run(workspaceId, featureId, nodeKey, enabled, at);
}

/** "Use default": removes the override of one node. Returns true when there was one. */
export function clearFlowOverride(db: AccDatabase, workspaceId: string, featureId: string, nodeKey: string): boolean {
  const result = db.$sqlite
    .prepare('DELETE FROM speckit_flow_overrides WHERE workspace_id = ? AND feature_id = ? AND node_key = ?')
    .run(workspaceId, featureId, nodeKey);
  return Number(result.changes) > 0;
}

/** Agent per node key of one spec. The empty key is the whole flow. */
export function readFlowAssignments(db: AccDatabase, workspaceId: string, featureId: string): Record<string, string> {
  const rows = db.$sqlite
    .prepare('SELECT node_key, agent_id FROM speckit_flow_assignments WHERE workspace_id = ? AND feature_id = ?')
    .all(workspaceId, featureId) as { node_key: string; agent_id: string }[];
  return Object.fromEntries(rows.map((row) => [row.node_key, row.agent_id]));
}

/** Assign an agent to a node (`''` = whole flow). `null` removes the assignment. */
export function setFlowAssignment(db: AccDatabase, workspaceId: string, featureId: string, nodeKey: string, agentId: string | null, at = now()): void {
  if (agentId === null) {
    db.$sqlite.prepare('DELETE FROM speckit_flow_assignments WHERE workspace_id = ? AND feature_id = ? AND node_key = ?').run(workspaceId, featureId, nodeKey);
    return;
  }
  db.$sqlite
    .prepare(
      `INSERT INTO speckit_flow_assignments (workspace_id, feature_id, node_key, agent_id, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, feature_id, node_key) DO UPDATE SET agent_id = excluded.agent_id, updated_at = excluded.updated_at`
    )
    .run(workspaceId, featureId, nodeKey, agentId, at);
}

export interface SpecSessionFact {
  id: string;
  /** `agent_sessions.target_id`. */
  tool: string;
  specFeature: string | null;
  startedAt: string;
  files: string[];
}

/**
 * Sessions of one workspace that may belong to a spec: linked by `spec_feature`, or with an edited path under a `specs/` folder.
 * The caller decides which feature each file belongs to. ACP sessions ACC started count too.
 */
export function listSpecSessionFacts(db: AccDatabase, workspaceId: string): SpecSessionFact[] {
  const sessions = db.$sqlite
    .prepare(
      `SELECT s.id AS id, s.target_id AS tool, s.spec_feature AS specFeature, s.started_at AS startedAt
       FROM agent_sessions s
       WHERE s.workspace_id = ?
         AND (s.spec_feature IS NOT NULL
              OR EXISTS (SELECT 1 FROM agent_session_files f WHERE f.session_id = s.id AND f.path LIKE '%specs/%'))
       ORDER BY s.started_at`
    )
    .all(workspaceId) as { id: string; tool: string; specFeature: string | null; startedAt: string }[];
  if (sessions.length === 0) return [];
  const files = db.$sqlite
    .prepare(
      `SELECT f.session_id AS sessionId, f.path AS path FROM agent_session_files f
       JOIN agent_sessions s ON s.id = f.session_id WHERE s.workspace_id = ?`
    )
    .all(workspaceId) as { sessionId: string; path: string }[];
  const byId = new Map<string, string[]>();
  for (const row of files) {
    const list = byId.get(row.sessionId) ?? [];
    list.push(row.path);
    byId.set(row.sessionId, list);
  }
  return sessions.map((session) => ({ ...session, files: byId.get(session.id) ?? [] }));
}
