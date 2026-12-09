import { PROJECT_ONLY_OFF, parseStoredKeep, serializeKeep, type KeepItem, type ProjectOnlySetting } from '@acc/core';
import type { AccDatabase } from '../client.js';

/*
 * Project-only mode of a workspace, stored on its `workspaces` row: `project_only` (0 or 1) and `project_keep` (JSON array of
 * `kind:id` strings, the global items the owner keeps). Readers never create rows: an unknown workspace is "off".
 */

interface Row {
  project_only: number | null;
  project_keep: string | null;
}

function keepOf(text: string | null): KeepItem[] {
  if (!text) return [];
  try {
    return parseStoredKeep(JSON.parse(text));
  } catch {
    return [];
  }
}

export function readProjectOnly(db: AccDatabase, workspaceId: string): ProjectOnlySetting {
  const row = db.$sqlite.prepare('SELECT project_only, project_keep FROM workspaces WHERE id = ?').get(workspaceId) as Row | undefined;
  if (!row || !row.project_only) return { ...PROJECT_ONLY_OFF, keep: keepOf(row?.project_keep ?? null) };
  return { on: true, keep: keepOf(row.project_keep) };
}

/** Every workspace that has the mode on, for lists and badges. */
export function readAllProjectOnly(db: AccDatabase): Map<string, ProjectOnlySetting> {
  const rows = db.$sqlite.prepare('SELECT id, project_only, project_keep FROM workspaces WHERE project_only = 1').all() as unknown as (Row & { id: string })[];
  return new Map(rows.map((row) => [row.id, { on: true, keep: keepOf(row.project_keep) }]));
}

/**
 * Stores the mode and the allowlist. `keep` undefined leaves the stored allowlist as it is. Returns false when the workspace
 * is not registered (nothing is created).
 */
export function writeProjectOnly(db: AccDatabase, workspaceId: string, on: boolean, keep?: readonly KeepItem[]): boolean {
  const known = db.$sqlite.prepare('SELECT 1 AS one FROM workspaces WHERE id = ?').get(workspaceId);
  if (!known) return false;
  if (keep === undefined) db.$sqlite.prepare('UPDATE workspaces SET project_only = ? WHERE id = ?').run(on ? 1 : 0, workspaceId);
  else
    db.$sqlite
      .prepare('UPDATE workspaces SET project_only = ?, project_keep = ? WHERE id = ?')
      .run(on ? 1 : 0, keep.length > 0 ? JSON.stringify(serializeKeep(keep)) : null, workspaceId);
  return true;
}
