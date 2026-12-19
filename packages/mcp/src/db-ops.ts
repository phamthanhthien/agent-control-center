import path from 'node:path';
import {
  cancelAcpPermission,
  cancelSessionRequest,
  childResult,
  closeDatabase,
  countLiveChildren,
  createAcpPermission,
  createSessionRequest,
  findOpenAcpSessionByCwd,
  getAcpPermission,
  getChildSession,
  recordChildWait,
  finishChildWait,
  getSessionRequest,
  getWorkspaceTeamMode,
  listChildSessions,
  openDatabase,
  readBrokerBeat,
  readWorkspaceTools,
  type AccDatabase,
} from '@acc/db';
import { callServer, type ViaServerOptions } from './via-server.js';

/*
 * Ownership of the database work of the agent-facing MCP tools (run_command, the child session tools and the gateway).
 *
 * Decision: the MCP process keeps what lives and dies with the agent connection (the commands `RunManager` started, the
 * downstream MCP servers of the gateway). Every plain database read or write those tools do goes through one named
 * operation here. With ACC_MCP_MODE=server the operation runs inside the local server, which owns the database; without a
 * server answer it runs in this process, exactly as before. Operations take and return JSON only, so both paths agree.
 */

type Args = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export interface OpenSessionRow {
  id: string;
  cwd: string;
  depth: number;
  workspaceId: string;
  teamRole: string | null;
  teamPosition: string | null;
}

/** Session of the Agents page by id, with the working folder it was started in. */
const OPEN_SESSION = `SELECT id, origin_path AS cwd, depth, workspace_id AS workspaceId, team_role AS teamRole, team_position AS teamPosition
  FROM agent_sessions WHERE id = ? AND source = 'acp' AND ended_at IS NULL`;

function toOpenSession(row: {
  id: string;
  cwd: string | null;
  depth: number;
  workspaceId: string;
  teamRole: string | null;
  teamPosition: string | null;
}): OpenSessionRow {
  return {
    id: row.id,
    cwd: row.cwd ?? '',
    depth: row.depth,
    workspaceId: row.workspaceId,
    teamRole: row.teamRole,
    teamPosition: row.teamPosition,
  };
}

export const DB_OPS = {
  /** An open ACP session by id: `{ id, cwd, depth, workspaceId, teamRole, teamPosition }` or null. */
  sessionById: (db: AccDatabase, args: Args) => {
    const row = db.$sqlite.prepare(OPEN_SESSION).get(text(args.id)) as
      | {
          id: string;
          cwd: string | null;
          depth: number;
          workspaceId: string;
          teamRole: string | null;
          teamPosition: string | null;
        }
      | undefined;
    return row ? toOpenSession(row) : null;
  },
  /** The open ACP session that works in a folder: `{ id, cwd, depth, workspaceId, teamRole, teamPosition }` or null. */
  sessionByCwd: (db: AccDatabase, args: Args) => {
    const open = findOpenAcpSessionByCwd(db, text(args.cwd));
    if (!open) return null;
    const row = db.$sqlite
      .prepare('SELECT depth, workspace_id AS workspaceId, team_role AS teamRole, team_position AS teamPosition FROM agent_sessions WHERE id = ?')
      .get(open.id) as { depth: number; workspaceId: string; teamRole: string | null; teamPosition: string | null } | undefined;
    return {
      id: open.id,
      cwd: open.cwd,
      depth: row?.depth ?? 0,
      workspaceId: row?.workspaceId ?? '',
      teamRole: row?.teamRole ?? null,
      teamPosition: row?.teamPosition ?? null,
    };
  },
  createPermission: (db: AccDatabase, args: Args) => createAcpPermission(db, args.input as Parameters<typeof createAcpPermission>[1]),
  getPermission: (db: AccDatabase, args: Args) => getAcpPermission(db, text(args.id)),
  cancelPermission: (db: AccDatabase, args: Args) => cancelAcpPermission(db, text(args.id), text(args.by)),
  countLiveChildren: (db: AccDatabase, args: Args) => countLiveChildren(db, text(args.id)),
  readBrokerBeat: (db: AccDatabase) => readBrokerBeat(db),
  createSessionRequest: (db: AccDatabase, args: Args) => createSessionRequest(db, args.input as Parameters<typeof createSessionRequest>[1]),
  getSessionRequest: (db: AccDatabase, args: Args) => getSessionRequest(db, text(args.id)),
  cancelSessionRequest: (db: AccDatabase, args: Args) => cancelSessionRequest(db, text(args.id)),
  recordChildWait: (db: AccDatabase, args: Args) => recordChildWait(db, text(args.parentId), text(args.childId), Number(args.deadline)),
  finishChildWait: (db: AccDatabase, args: Args) => finishChildWait(db, text(args.id)),
  getChildSession: (db: AccDatabase, args: Args) => getChildSession(db, text(args.id)),
  listChildSessions: (db: AccDatabase, args: Args) => listChildSessions(db, text(args.id)),
  childResult: (db: AccDatabase, args: Args, accHome: string) => childResult(db, accHome, text(args.id)),
  /** Tool switches stored for a workspace (the gateway filters its tools with them). */
  workspaceTools: (db: AccDatabase, args: Args) => readWorkspaceTools(db, text(args.workspaceId)),
  /** Team mode of a workspace: `off` or `on`. */
  workspaceTeamMode: (db: AccDatabase, args: Args) => getWorkspaceTeamMode(db, text(args.workspaceId)),
} satisfies Record<string, (db: AccDatabase, args: Args, accHome: string) => unknown>;

export type DbOpName = keyof typeof DB_OPS;

export const isDbOp = (name: unknown): name is DbOpName => typeof name === 'string' && Object.hasOwn(DB_OPS, name);

export const BUSY = /database is locked|SQLITE_BUSY/i;

/**
 * Run one operation against `<accHome>/acc.db`. The dashboard and other agents write at the same time, and opening can
 * briefly fail with "database is locked" even after the busy timeout, so a few more tries are made before the error leaves.
 */
export function runDbOp(op: DbOpName, args: Args, accHome: string): unknown {
  for (let attempt = 0; ; attempt += 1) {
    let db: AccDatabase | null = null;
    try {
      db = openDatabase(path.join(accHome, 'acc.db'));
      return (DB_OPS[op] as (db: AccDatabase, args: Args, accHome: string) => unknown)(db, args, accHome);
    } catch (error) {
      if (attempt >= 5 || !BUSY.test(error instanceof Error ? error.message : String(error))) throw error;
    } finally {
      if (db) closeDatabase(db);
    }
    // Synchronous on purpose: the wait parks the thread without spinning.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * (attempt + 1));
  }
}

type OpResult<K extends DbOpName> = ReturnType<(typeof DB_OPS)[K]>;

/** One operation through the local server, else in this process. */
export async function mcpDb<K extends DbOpName>(accHome: string, op: K, args: Args = {}, options?: ViaServerOptions): Promise<OpResult<K>> {
  const served = await callServer<{ result: OpResult<K> }>('/api/v1/mcp/db-op', { method: 'POST', body: { op, args } }, { home: accHome, ...options });
  if (served && 'result' in served) return served.result;
  return runDbOp(op, args, accHome) as OpResult<K>;
}
