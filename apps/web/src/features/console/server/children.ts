import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  AGENTS,
  ChildBroker,
  WorktreeError,
  copyIntoWorktree,
  createWorktree,
  isAgentId,
  isGlobalWorkspace,
  readWorktreeConfig,
  runSetup,
  sharedAcpManager,
  sharedChildBroker,
  type ChildOpenInput,
  type HostOptions,
} from '@acc/acp';
import { acpMaxHosts, listWorkspaces, prepareAcpSession } from '@acc/cli';
import {
  closeDatabase,
  childFiles,
  getChildSession,
  getSessionWorktree,
  lastAssistantMessage,
  listChildSessions,
  openDatabase,
  ulid,
  type AccDatabase,
  type ChildStatus,
} from '@acc/db';
import { readEnabledAgents } from '@/lib/server/enabled-agents';

/* Child sessions, the dashboard side: the broker that answers `start_session` requests from the agents of this server, and the
 * reads the Agents page shows (the Children strip and the cards). The tools are in @acc/mcp; the broker and the limits in @acc/acp. */

const home = () => process.env.ACC_HOME ?? path.join(homedir(), '.acc');
const dbFile = () => path.join(home(), 'acc.db');

/**
 * Opens a child: the folder it works in (the parent's own, or a new git worktree), ACC's MCP server for it, and the agent. Throws a
 * sentence the calling agent can read when the agent is off or the workspace is gone.
 */
export async function openChild(input: ChildOpenInput): Promise<HostOptions> {
  if (!isAgentId(input.agent)) throw new Error(`Unknown agent "${input.agent}"`);
  const spec = AGENTS[input.agent];
  if (!spec || !readEnabledAgents().includes(spec.target)) throw new Error(`${spec?.label ?? input.agent} is not switched on in Settings > AI tools`);
  let cwd = input.parent.cwd;
  let worktree: NonNullable<HostOptions['worktree']> | undefined;
  if (input.workspace === 'worktree') {
    if (isGlobalWorkspace(input.parent.workspaceId)) throw new Error('A Global session has no repository, so its child cannot get a worktree');
    const workspace = (await listWorkspaces()).find((item) => item.id === input.parent.workspaceId);
    if (!workspace) throw new Error('The workspace of the session that asked is no longer registered');
    // A parent that works on its own branch hands that branch to its child, so the child starts from the parent's last commit.
    const parentBranch = withDb((db) => getSessionWorktree(db, input.parent.id)?.branch ?? null, null);
    try {
      const made = await createWorktree({
        repo: workspace.path,
        sessionKey: ulid().slice(-8),
        branch: `acc/child-${input.id.slice(-8).toLowerCase()}`,
        ...(parentBranch ? { base: parentBranch } : {}),
      });
      cwd = made.path;
      worktree = { path: made.path, branch: made.branch, baseRef: made.baseRef, baseSha: made.baseSha };
      const config = readWorktreeConfig(workspace.path);
      copyIntoWorktree(workspace.path, made.path, config.copy);
      if (config.setup) {
        let output = '';
        const code = await runSetup(config.setup, made.path, (text) => (output = (output + text).slice(-24_000)));
        worktree.setup = { command: config.setup, output, ok: code === 0 };
      }
    } catch (error) {
      throw error instanceof WorktreeError ? new Error(error.message) : error;
    }
  }
  const prepared = prepareAcpSession({ agent: input.agent, cwd, workspaceId: input.parent.workspaceId, sessionId: input.id });
  return { ...prepared.options, decidedBy: 'web', ...(worktree ? { worktree } : {}) };
}

/**
 * Starts the broker of this server process, once. It answers the requests the agents' MCP servers leave in acc.db and beats a
 * heartbeat, which is what lets `start_session` tell an agent at once when no dashboard is there. Safe to call on every start.
 */
export function ensureChildBroker(): void {
  sharedChildBroker(
    () =>
      new ChildBroker({
        manager: sharedAcpManager(),
        dbFile: dbFile(),
        open: openChild,
        limits: () => ({ maxHosts: acpMaxHosts() }),
      }),
    dbFile()
  ).start();
}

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

/* ------------------------------------------------------------------------------------------------ what the page shows */

export interface ChildInfo {
  id: string;
  agent: string;
  label: string;
  title: string | null;
  status: ChildStatus;
  workspace: 'shared' | 'worktree';
  readonly: boolean;
  depth: number;
  /** The branch and the state of its worktree, for a child that has one. */
  branch: string | null;
  worktreeState: string | null;
  /** True while its agent process runs. */
  live: boolean;
  /** True when this server runs it, so the page can stop it. */
  hosted: boolean;
  /** The start of its last message, and how many files it changed. Empty while it works and has said nothing. */
  summary: string;
  files: number;
  lastEventAt: string;
}

export interface ParentInfo {
  id: string;
  title: string | null;
  agent: string;
  label: string;
}

const SUMMARY_CHARS = 700;
// The last message of a child is read from its stored content, which is slow: it is read again only when the child has changed.
const summaries = new Map<string, { at: string; text: string }>();

function summaryOf(db: AccDatabase, id: string, lastEventAt: string): string {
  const cached = summaries.get(id);
  if (cached && cached.at === lastEventAt) return cached.text;
  const text = lastAssistantMessage(db, home(), id).trim();
  const cut = text.length > SUMMARY_CHARS ? `${text.slice(0, SUMMARY_CHARS).trimEnd()}…` : text;
  summaries.set(id, { at: lastEventAt, text: cut });
  if (summaries.size > 500) summaries.delete(summaries.keys().next().value as string);
  return cut;
}

const labelOf = (agent: string): string => Object.values(AGENTS).find((spec) => spec.target === agent || spec.id === agent)?.label ?? agent;

/** The children of a session, oldest first, for the Children strip and the cards. */
export function readChildren(db: AccDatabase, parentId: string): ChildInfo[] {
  const manager = sharedAcpManager();
  return listChildSessions(db, parentId).map((child) => ({
    id: child.id,
    agent: child.agent,
    label: labelOf(child.agent),
    title: child.title,
    status: child.status,
    workspace: child.worktreePath ? 'worktree' : 'shared',
    readonly: child.readonly,
    depth: child.depth,
    branch: child.branch,
    worktreeState: child.worktreeState,
    live: child.live,
    hosted: Boolean(manager.get(child.id)),
    summary: child.status === 'working' || child.status === 'queued' ? '' : summaryOf(db, child.id, child.lastEventAt),
    files: childFiles(db, child.id).length,
    lastEventAt: child.lastEventAt,
  }));
}

/** The session a child belongs to, for the link back. Null for a main session. */
export function readParent(db: AccDatabase, id: string): ParentInfo | null {
  const child = getChildSession(db, id);
  if (!child) return null;
  const row = db.$sqlite.prepare("SELECT id, title, target_id AS agent FROM agent_sessions WHERE id = ? AND source = 'acp'").get(child.parentId) as
    { id: string; title: string | null; agent: string } | undefined;
  return row ? { id: row.id, title: row.title, agent: row.agent, label: labelOf(row.agent) } : null;
}
