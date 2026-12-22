import type { AccDatabase } from '../client.js';

/** How a workspace came to use a home manifest: by git remote, by folder name, or picked with `acc home attach`. */
export type HomeMatchKind = 'remote' | 'folder' | 'manual';

/** The `workspace_homes` row of one workspace (docs/design/home-repo.md §5). */
export interface WorkspaceHomeRow {
  workspaceId: string;
  homeId: string;
  manifestId: string;
  matchedBy: HomeMatchKind;
  /** Home commit whose manifest values were last applied. Null for a home read from a local folder. */
  appliedSha: string | null;
  updatedAt: string;
}

interface Raw {
  workspace_id: string;
  home_id: string;
  manifest_id: string;
  matched_by: string;
  applied_sha: string | null;
  updated_at: string;
}

const toRow = (row: Raw): WorkspaceHomeRow => ({
  workspaceId: row.workspace_id,
  homeId: row.home_id,
  manifestId: row.manifest_id,
  matchedBy: row.matched_by === 'manual' ? 'manual' : row.matched_by === 'folder' ? 'folder' : 'remote',
  appliedSha: row.applied_sha,
  updatedAt: row.updated_at,
});

const COLUMNS = 'workspace_id, home_id, manifest_id, matched_by, applied_sha, updated_at';

export function readWorkspaceHome(db: AccDatabase, workspaceId: string): WorkspaceHomeRow | null {
  const row = db.$sqlite.prepare(`SELECT ${COLUMNS} FROM workspace_homes WHERE workspace_id = ?`).get(workspaceId) as Raw | undefined;
  return row ? toRow(row) : null;
}

/** Every recorded match, sorted by workspace. */
export function readAllWorkspaceHomes(db: AccDatabase): WorkspaceHomeRow[] {
  return (db.$sqlite.prepare(`SELECT ${COLUMNS} FROM workspace_homes ORDER BY workspace_id`).all() as unknown as Raw[]).map(toRow);
}

/** Records (or replaces) the match of a workspace. */
export function writeWorkspaceHome(
  db: AccDatabase,
  input: { workspaceId: string; homeId: string; manifestId: string; matchedBy: HomeMatchKind; appliedSha?: string | null },
  now: Date = new Date()
): void {
  db.$sqlite
    .prepare(
      `INSERT INTO workspace_homes (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id) DO UPDATE SET home_id = excluded.home_id, manifest_id = excluded.manifest_id,
         matched_by = excluded.matched_by, applied_sha = excluded.applied_sha, updated_at = excluded.updated_at`
    )
    .run(input.workspaceId, input.homeId, input.manifestId, input.matchedBy, input.appliedSha ?? null, now.toISOString());
}

/**
 * Forgets the match of a workspace. With `onlyAutomatic`, a match picked by hand (`manual`) stays. Returns whether a
 * row was removed.
 */
export function deleteWorkspaceHome(db: AccDatabase, workspaceId: string, options: { onlyAutomatic?: boolean } = {}): boolean {
  const result = db.$sqlite
    .prepare(`DELETE FROM workspace_homes WHERE workspace_id = ?${options.onlyAutomatic ? " AND matched_by != 'manual'" : ''}`)
    .run(workspaceId);
  return Number(result.changes) > 0;
}
