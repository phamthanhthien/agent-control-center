import type { AccDatabase } from '../client.js';

/** The stored tool choices of one workspace (`tool id -> on`). A tool with no row uses the registry default. */
export function readWorkspaceTools(db: AccDatabase, workspaceId: string): Record<string, boolean> {
  const rows = db.$sqlite.prepare('SELECT tool_id, enabled FROM workspace_tools WHERE workspace_id = ?').all(workspaceId) as {
    tool_id: string;
    enabled: number;
  }[];
  return Object.fromEntries(rows.map((row) => [row.tool_id, row.enabled === 1]));
}

/** Store the choices (`tool id -> on`) of a workspace. Returns the ids whose state changed against `before`. */
export function setWorkspaceTools(db: AccDatabase, workspaceId: string, choices: Record<string, boolean>, now = new Date()): string[] {
  const before = readWorkspaceTools(db, workspaceId);
  const changed: string[] = [];
  const upsert = db.$sqlite.prepare(
    `INSERT INTO workspace_tools (workspace_id, tool_id, enabled, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (workspace_id, tool_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`
  );
  for (const [toolId, on] of Object.entries(choices)) {
    if (before[toolId] !== on) changed.push(toolId);
    upsert.run(workspaceId, toolId, on ? 1 : 0, now.toISOString());
  }
  return changed;
}

/** Every stored choice, for lint and the dashboard. */
export function readAllWorkspaceTools(db: AccDatabase): { workspaceId: string; toolId: string; enabled: boolean }[] {
  const rows = db.$sqlite.prepare('SELECT workspace_id, tool_id, enabled FROM workspace_tools ORDER BY workspace_id, tool_id').all() as {
    workspace_id: string;
    tool_id: string;
    enabled: number;
  }[];
  return rows.map((row) => ({ workspaceId: row.workspace_id, toolId: row.tool_id, enabled: row.enabled === 1 }));
}

/** Ids of the workspaces that are not disabled, sorted. */
export function readActiveWorkspaceIds(db: AccDatabase): string[] {
  const rows = db.$sqlite.prepare('SELECT id FROM workspaces WHERE disabled_at IS NULL ORDER BY id').all() as { id: string }[];
  return rows.map((row) => row.id);
}
