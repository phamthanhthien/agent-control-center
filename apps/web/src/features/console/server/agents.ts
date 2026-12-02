import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { sharedAcpManager, AGENTS, resolveAgent, type HostState } from '@acc/acp';
import { acpEnabled, listWorkspaces } from '@acc/cli';
import { closeDatabase, listAcpPermissions, openDatabase, pendingAcpPermissionCount, type AccDatabase, type AcpPermissionRow } from '@acc/db';

/* Reads for the Agents page, the approval badge and /api/acp. Everything the page shows about an ACP session comes from acc.db,
 * so a session that `acc run` started in another process looks the same as one this server hosts. */

const home = () => process.env.ACC_HOME ?? path.join(homedir(), '.acc');
const dbFile = () => path.join(home(), 'acc.db');

function withDb<T>(fn: (db: AccDatabase) => T, fallback: T): T {
  if (!existsSync(dbFile())) return fallback;
  const db = openDatabase(dbFile());
  try {
    return fn(db);
  } catch {
    return fallback;
  } finally {
    closeDatabase(db);
  }
}

export interface AgentOption {
  id: string;
  label: string;
  /** Null when the agent can start; otherwise why it cannot. */
  problem: string | null;
  /** True when ACC has never run this agent through ACP on this machine. The page says so. */
  untested: boolean;
}

export interface AcpSessionItem {
  id: string;
  agent: string;
  workspace: string;
  title: string | null;
  status: string;
  startedAt: string;
  lastEventAt: string;
  /** True when this server process runs the agent, so the page can send prompts and stop it. */
  hosted: boolean;
  /** True when it ended because a server stopped, so `Resume` can load it again. */
  resumable: boolean;
}

export interface PendingItem {
  id: string;
  sessionId: string;
  title: string;
}

export interface ApprovalsState {
  enabled: boolean;
  count: number;
  items: PendingItem[];
}

export interface SessionState {
  id: string;
  status: string;
  /** What the agent process is doing, when this server hosts it. */
  hostState: HostState | null;
  hosted: boolean;
  /** True when the last event is an open turn: the agent is working or waits for an answer. */
  turnOpen: boolean;
  permissions: AcpPermissionRow[];
  /** Ended because the server stopped and no host runs it: `Resume` can load it again. */
  resumable: boolean;
}

export interface AgentsPageData {
  enabled: boolean;
  agents: AgentOption[];
  workspaces: { id: string; path: string }[];
  sessions: AcpSessionItem[];
  state: SessionState | null;
  dashboardPort: string | null;
}

/** Pending cards over every ACP session, for the badge. Cheap enough to poll. */
export function readApprovals(): ApprovalsState {
  const enabled = acpEnabled();
  if (!enabled) return { enabled, count: 0, items: [] };
  return withDb(
    (db) => {
      const rows = listAcpPermissions(db, { status: 'pending', limit: 50 });
      return { enabled, count: pendingAcpPermissionCount(db), items: rows.map((row) => ({ id: row.id, sessionId: row.sessionId, title: row.title })) };
    },
    { enabled, count: 0, items: [] }
  );
}

/** State of one session for the chat panel: cards (open first, then the latest answered ones) and whether this server hosts it. */
export function readSessionState(id: string): SessionState | null {
  const host = sharedAcpManager().get(id);
  return withDb((db) => {
    const row = db.$sqlite
      .prepare("SELECT status, end_reason AS endReason, native_id AS nativeId FROM agent_sessions WHERE id = ? AND source = 'acp'")
      .get(id) as { status: string; endReason: string | null; nativeId: string | null } | undefined;
    if (!row) return null;
    const open = db.$sqlite
      .prepare(
        "SELECT type FROM agent_events WHERE session_id = ? AND type IN ('turn.start', 'turn.stop', 'turn.error', 'session.end') ORDER BY seq DESC LIMIT 1"
      )
      .get(id) as { type: string } | undefined;
    const all = listAcpPermissions(db, { sessionId: id, limit: 500 });
    const shown = all.filter((card) => card.decidedBy !== 'policy' && card.decidedBy !== 'session');
    return {
      id,
      status: row.status,
      hostState: host?.status ?? null,
      hosted: Boolean(host),
      resumable: !host && row.endReason === 'server-stop' && row.nativeId !== null,
      turnOpen: open?.type === 'turn.start',
      permissions: [...shown.filter((c) => c.status === 'pending'), ...shown.filter((c) => c.status !== 'pending').slice(-8)],
    } satisfies SessionState;
  }, null);
}

export async function readAgentsPage(sessionId?: string): Promise<AgentsPageData> {
  const enabled = acpEnabled();
  const empty: AgentsPageData = { enabled, agents: [], workspaces: [], sessions: [], state: null, dashboardPort: null };
  if (!enabled) return empty;
  const agents: AgentOption[] = Object.values(AGENTS).map((spec) => {
    try {
      resolveAgent(spec.id);
      return { id: spec.id, label: spec.label, problem: null, untested: Boolean(spec.untested) };
    } catch (error) {
      return { id: spec.id, label: spec.label, problem: error instanceof Error ? error.message : 'Cannot start', untested: Boolean(spec.untested) };
    }
  });
  const workspaces = (await listWorkspaces()).map((w) => ({ id: w.id, path: w.path })).sort((a, b) => a.id.localeCompare(b.id));
  const manager = sharedAcpManager();
  const sessions = withDb(
    (db) =>
      (
        db.$sqlite
          .prepare(
            "SELECT id, target_id AS agent, workspace_id AS workspace, title, status, started_at AS startedAt, last_event_at AS lastEventAt, end_reason = 'server-stop' AND native_id IS NOT NULL AS resumable FROM agent_sessions WHERE source = 'acp' ORDER BY last_event_at DESC LIMIT 30"
          )
          .all() as (Omit<AcpSessionItem, 'hosted' | 'resumable'> & { resumable: number | null })[]
      ).map((row) => ({ ...row, hosted: Boolean(manager.get(row.id)), resumable: row.resumable === 1 && !manager.get(row.id) })),
    [] as AcpSessionItem[]
  );
  return { ...empty, agents, workspaces, sessions, state: sessionId ? readSessionState(sessionId) : null };
}
