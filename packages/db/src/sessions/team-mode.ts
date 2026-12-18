import type { AccDatabase } from '../client.js';

export type TeamMode = 'off' | 'on';

/** Team mode of a workspace (`off` when the row is missing or the column is unset). */
export function getWorkspaceTeamMode(db: AccDatabase, workspaceId: string): TeamMode {
  const row = db.$sqlite.prepare('SELECT team_mode AS teamMode FROM workspaces WHERE id = ?').get(workspaceId) as { teamMode: string | null } | undefined;
  return row?.teamMode === 'on' ? 'on' : 'off';
}

/** Turn team mode on or off for a workspace. No-op when the workspace row is missing. */
export function setWorkspaceTeamMode(db: AccDatabase, workspaceId: string, mode: TeamMode): void {
  db.$sqlite.prepare('UPDATE workspaces SET team_mode = ? WHERE id = ?').run(mode, workspaceId);
}

/** Role id and position recorded on a session row, when any. */
export function getSessionTeam(db: AccDatabase, sessionId: string): { teamRole: string | null; teamPosition: string | null } {
  const row = db.$sqlite.prepare('SELECT team_role AS teamRole, team_position AS teamPosition FROM agent_sessions WHERE id = ?').get(sessionId) as
    { teamRole: string | null; teamPosition: string | null } | undefined;
  return { teamRole: row?.teamRole ?? null, teamPosition: row?.teamPosition ?? null };
}

/** Record the role and position a session was started with. */
export function setSessionTeam(db: AccDatabase, sessionId: string, teamRole: string | null, teamPosition: string | null): void {
  db.$sqlite.prepare('UPDATE agent_sessions SET team_role = ?, team_position = ? WHERE id = ?').run(teamRole, teamPosition, sessionId);
}
