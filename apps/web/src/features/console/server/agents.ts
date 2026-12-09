import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { sharedAcpManager, AGENTS, agentForTarget, checkAgent, resolveAgent, listAccWorktrees, pathKey, repoInfo, type HostState } from '@acc/acp';
import { acpAutoArchiveDays, acpEnabled, listWorkspaces } from '@acc/cli';
import { readEnabledAgents } from '@/lib/server/enabled-agents';
import { shortPath, workspaceName } from '@/features/console/lib/short-path';
import { readChildren, readParent, type ChildInfo, type ParentInfo } from './children';
import {
  autoArchiveEnded,
  closeDatabase,
  getChildSession,
  getSessionWorktree,
  listAcpPermissions,
  listParticipants,
  listSessionWorktrees,
  openDatabase,
  pendingAcpPermissionCount,
  type AccDatabase,
  type AcpPermissionRow,
  type SessionWorktree,
} from '@acc/db';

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
  /** The adapter target the agent writes into session rows (`claude-code` for the `claude` agent). */
  target: string;
  /** Null when the agent can start; otherwise why it cannot. */
  problem: string | null;
  /** True when ACC has never run this agent through ACP on this machine. The page says so. */
  untested: boolean;
  /** True when the tool is switched off in Settings: it is listed so the picker can say so, and it cannot start. */
  off?: boolean;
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
  /** Set when the session runs in its own git worktree. */
  worktree: WorktreeSummary | null;
  /** The agents that took part, the first one first. More than one means a multi-agent session. */
  participants: { agent: string; label: string }[];
  /** `child` for a session an agent started for another. */
  kind: 'main' | 'child';
  /** The session it belongs to (a child), or null. */
  parentId: string | null;
  /** Parents above it: 0 for a main session. The list indents by it. */
  depth: number;
  /** The workspace as the form and the header name it (the registered id), whatever id the row was recorded with. */
  repo: string;
  /** The branch the session works on: its worktree branch, else the branch checked out in the workspace folder now. */
  branch: string | null;
  /** When it was archived, or null. An archived session is hidden from the list until the Archived filter is on. */
  archivedAt: string | null;
}

export interface WorktreeSummary {
  path: string;
  branch: string | null;
  baseRef: string;
  baseSha: string;
  state: SessionWorktree['state'];
}

const summary = (row: SessionWorktree | null): WorktreeSummary | null =>
  row ? { path: row.path, branch: row.branch, baseRef: row.baseRef, baseSha: row.baseSha, state: row.state } : null;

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

/** One agent of a session: who took part, what it answers with, and whether its process runs. */
export interface ParticipantInfo {
  agent: string;
  label: string;
  model: string | null;
  /** The models the agent offers, when it has a choice. Null otherwise (the picker then shows the model, read-only). */
  models: { value: string; name: string }[] | null;
  /** True while this server runs an agent process for it. */
  live: boolean;
  state: HostState | null;
  /** True while it works on a message. */
  working: boolean;
  /** False for the agent that started the session. */
  joined: boolean;
}

export interface SessionState {
  id: string;
  status: string;
  /** What the agents are doing, when this server hosts them: waiting for a card, working, or ready. */
  hostState: HostState | null;
  /** Every agent that took part, the live ones with their state. */
  participants: ParticipantInfo[];
  /** The agent that answered last: the composer starts on it. */
  lastAgent: string | null;
  /** The agent whose write turn runs now. */
  writer: string | null;
  /** Messages that wait for another agent's write turn to end. */
  queue: { agent: string; label: string; waitingFor: string | null; waitingLabel: string | null }[];
  hosted: boolean;
  /** True when the last event is an open turn: the agent is working or waits for an answer. */
  turnOpen: boolean;
  permissions: AcpPermissionRow[];
  /** Ended because the server stopped and no host runs it: `Resume` can load it again. */
  resumable: boolean;
  worktree: WorktreeSummary | null;
  /** How full the agent's context window got, in percent, when the agent reported it. Null when unknown. */
  contextPct: number | null;
  /** File edits the session recorded so far. A change in it tells the Changes panel to read git again. */
  edits: number;
  /** `child` when an agent started this session for another. */
  kind: 'main' | 'child';
  depth: number;
  /** A child that was started read-only: ACC refuses everything but reads. */
  readonly: boolean;
  /** The session this one is a child of. */
  parent: ParentInfo | null;
  /** The sessions this one started, oldest first. */
  children: ChildInfo[];
}

/** A session with a worktree, for the Cleanup view. Dirty and ahead/behind are read on demand (`readWorktreeInfo`). */
export interface CleanupItem extends WorktreeSummary {
  sessionId: string;
  workspace: string;
  agent: string;
  title: string | null;
  status: string;
  endedAt: string | null;
  hosted: boolean;
}

/** A worktree folder ACC created that no session row owns: the session failed to start after the folder was made. */
export interface OrphanWorktree {
  workspace: string;
  path: string;
  branch: string | null;
}

/** A registered workspace for the new-session form. `branch` and `dirty` are read only for the form, so they are null elsewhere. */
export interface WorkspaceOption {
  id: string;
  path: string;
  shortPath: string;
  branch: string | null;
  dirty: number | null;
}

export interface AgentsPageData {
  enabled: boolean;
  agents: AgentOption[];
  /** Tools that are switched off in Settings. The picker lists them as off; they never start. */
  offAgents: AgentOption[];
  workspaces: WorkspaceOption[];
  /** Sessions the Agents list shows, plus the archived ones (flagged by `archivedAt`) for the Archived filter. */
  sessions: AcpSessionItem[];
  /** Folders that run a live session now (the main checkout of a workspace or a worktree), by path key. */
  liveFolders: Record<string, number>;
  /** The home folder, so the client can shorten paths it receives later. */
  home: string;
  /** Models each agent answered with before, newest first: the new-session form offers them (an agent lists its models only once it runs). */
  recentModels: Record<string, string[]>;
  state: SessionState | null;
  dashboardPort: string | null;
  /** Sessions still open per workspace id: the new-session dialog defaults to a worktree when another one runs there. */
  liveByWorkspace: Record<string, number>;
  /** Sessions whose worktree has not been merged or discarded yet. */
  cleanup: CleanupItem[];
  /** Worktrees on disk with no session. */
  orphans: OrphanWorktree[];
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

const labelOf = (agent: string): string => AGENTS[agent]?.label ?? agent;

/** The agents of one session for the list, the first one first. A session with no participant rows has its own agent only. */
function sessionAgents(db: AccDatabase, id: string, target: string): { agent: string; label: string }[] {
  const rows = listParticipants(db, id).map((person) => person.agentId);
  const agents = rows.length > 0 ? rows : [agentForTarget(target) ?? target];
  return agents.map((agent) => ({ agent, label: labelOf(agent) }));
}

/** The state of the whole session from the state of each agent: a card waiting beats working, and working beats ready. */
function aggregateState(states: HostState[], busy: boolean, fallback: HostState | null): HostState | null {
  if (states.length === 0) return fallback;
  if (states.includes('waiting_permission')) return 'waiting_permission';
  if (states.includes('running') || busy) return 'running';
  if (states.includes('starting')) return 'starting';
  return fallback ?? states[0] ?? null;
}

/** State of one session for the chat panel: cards (open first, then the latest answered ones) and whether this server hosts it. */
export function readSessionState(id: string): SessionState | null {
  const host = sharedAcpManager().get(id);
  const snapshot = sharedAcpManager().conversation(id)?.snapshot() ?? null;
  return withDb((db) => {
    const row = db.$sqlite
      .prepare(
        "SELECT status, end_reason AS endReason, native_id AS nativeId, file_edits AS edits, target_id AS target, kind, depth, context_peak_pct AS ctx FROM agent_sessions WHERE id = ? AND source = 'acp' "
      )
      .get(id) as
      | { status: string; endReason: string | null; nativeId: string | null; edits: number; target: string; kind: string; depth: number; ctx: number | null }
      | undefined;
    if (!row) return null;
    const open = db.$sqlite
      .prepare(
        "SELECT type FROM agent_events WHERE session_id = ? AND type IN ('turn.start', 'turn.stop', 'turn.error', 'session.end') ORDER BY seq DESC LIMIT 1"
      )
      .get(id) as { type: string } | undefined;
    const all = listAcpPermissions(db, { sessionId: id, limit: 500 });
    const shown = all.filter((card) => card.decidedBy !== 'policy' && card.decidedBy !== 'session');
    const live = new Map((snapshot?.members ?? []).map((member) => [member.agent, member]));
    // A session from before sessions had several agents has no participant rows: its own agent is the only one.
    const recorded = listParticipants(db, id).map((person) => ({ agentId: person.agentId, model: person.model }));
    if (recorded.length === 0) recorded.push({ agentId: agentForTarget(row.target) ?? row.target, model: null });
    const participants: ParticipantInfo[] = recorded.map((person, index) => {
      const member = live.get(person.agentId);
      return {
        agent: person.agentId,
        label: labelOf(person.agentId),
        model: member?.model ?? person.model,
        models: member?.models ? member.models.options : null,
        live: Boolean(member),
        state: member?.state ?? null,
        working: member?.working ?? false,
        joined: index > 0,
      };
    });
    const states = (snapshot?.members ?? []).map((member) => member.state);
    return {
      id,
      status: row.status,
      hostState: host ? aggregateState(states, snapshot?.busy ?? false, host.status) : null,
      participants,
      lastAgent: snapshot?.last ?? recorded[0]?.agentId ?? null,
      writer: snapshot?.writer ?? null,
      queue: (snapshot?.queue ?? []).map((item) => ({
        agent: item.agent,
        label: labelOf(item.agent),
        waitingFor: item.waitingFor,
        waitingLabel: item.waitingFor ? labelOf(item.waitingFor) : null,
      })),
      hosted: Boolean(host),
      resumable: !host && row.endReason === 'server-stop' && row.nativeId !== null,
      worktree: summary(getSessionWorktree(db, id)),
      edits: row.edits,
      contextPct: typeof row.ctx === 'number' ? row.ctx : null,
      kind: row.kind === 'child' ? 'child' : 'main',
      depth: row.depth,
      readonly: row.kind === 'child' ? (getChildSession(db, id)?.readonly ?? false) : false,
      parent: row.kind === 'child' ? readParent(db, id) : null,
      children: readChildren(db, id),
      turnOpen: open?.type === 'turn.start' || (snapshot?.busy ?? false),
      permissions: [...shown.filter((c) => c.status === 'pending'), ...shown.filter((c) => c.status !== 'pending').slice(-8)],
    } satisfies SessionState;
  }, null);
}

const CHECK_TTL_MS = 60_000;
const checks = new Map<string, { at: number; problem: string | null }>();

/** An agent that has its own dependency check (`hermes acp --check`) is checked at most once a minute, so opening the page stays quick. */
async function checkProblem(id: string): Promise<string | null> {
  const cached = checks.get(id);
  if (cached && Date.now() - cached.at < CHECK_TTL_MS) return cached.problem;
  const resolved = resolveAgent(id);
  const result = await checkAgent(resolved);
  const hint = resolved.spec.setupHint ? ` ${resolved.spec.setupHint}` : '';
  const problem =
    result && !result.ok
      ? `${resolved.spec.label} is not ready: ${[resolved.command, ...(resolved.check ?? [])].join(' ')} failed. ${result.output}${hint}`.trim()
      : null;
  checks.set(id, { at: Date.now(), problem });
  return problem;
}

async function agentOption(spec: (typeof AGENTS)[string]): Promise<AgentOption> {
  const untested = Boolean(spec.untested);
  try {
    resolveAgent(spec.id);
  } catch (error) {
    return { id: spec.id, label: spec.label, target: spec.target, problem: error instanceof Error ? error.message : 'Cannot start', untested };
  }
  return { id: spec.id, label: spec.label, target: spec.target, problem: await checkProblem(spec.id), untested };
}

/**
 * The list order: main sessions newest first, and each one followed by the children it started (oldest first), their own children
 * after them. A child whose parent is not in the list (it is older than the rest) stands on its own, so it is never lost.
 */
export function nestSessions<T extends Pick<AcpSessionItem, 'id' | 'parentId' | 'startedAt'>>(rows: T[]): T[] {
  const ids = new Set(rows.map((row) => row.id));
  const byParent = new Map<string, T[]>();
  for (const row of rows) {
    if (row.parentId && ids.has(row.parentId)) byParent.set(row.parentId, [...(byParent.get(row.parentId) ?? []), row]);
  }
  const out: T[] = [];
  const seen = new Set<string>();
  const place = (row: T) => {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    out.push(row);
    const kids = [...(byParent.get(row.id) ?? [])].sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id));
    for (const kid of kids) place(kid);
  };
  for (const row of rows) if (!row.parentId || !ids.has(row.parentId)) place(row);
  return out;
}

export async function readAgentsPage(sessionId?: string): Promise<AgentsPageData> {
  const enabled = acpEnabled();
  const empty: AgentsPageData = {
    enabled,
    agents: [],
    offAgents: [],
    workspaces: [],
    sessions: [],
    liveFolders: {},
    home: homedir(),
    recentModels: {},
    state: null,
    dashboardPort: null,
    liveByWorkspace: {},
    cleanup: [],
    orphans: [],
  };
  if (!enabled) return empty;
  // The picker offers the tools that are switched on in acc.config.yaml; a tool that is off is not listed, not even greyed out.
  const on = new Set(readEnabledAgents());
  const agents: AgentOption[] = await Promise.all(
    Object.values(AGENTS)
      .filter((spec) => on.has(spec.target))
      .map(agentOption)
  );
  const offAgents: AgentOption[] = Object.values(AGENTS)
    .filter((spec) => !on.has(spec.target))
    .map((spec) => ({ id: spec.id, label: spec.label, target: spec.target, problem: 'Turned off in Settings', untested: Boolean(spec.untested), off: true }));
  const known = (await listWorkspaces()).map((w) => ({ id: w.id, path: w.path })).sort((a, b) => a.id.localeCompare(b.id));
  const manager = sharedAcpManager();
  // The form needs each folder's branch and dirty count; a session page does not, so it skips the git calls.
  const workspaces: WorkspaceOption[] = await Promise.all(
    known.map(async (w) => {
      const info = sessionId ? null : await cachedRepoInfo(w.path);
      return { id: w.id, path: w.path, shortPath: shortPath(w.path, homedir()), branch: info?.branch ?? null, dirty: info ? info.dirty : null };
    })
  );
  const days = acpAutoArchiveDays();
  const rows = withDb(
    (db) => {
      if (days > 0) autoArchiveEnded(db, days);
      const select =
        "SELECT id, target_id AS agent, workspace_id AS workspace, title, status, started_at AS startedAt, last_event_at AS lastEventAt, end_reason = 'server-stop' AND native_id IS NOT NULL AS resumable, kind, parent_session_id AS parentId, depth, archived_at AS archivedAt, origin_path AS cwd FROM agent_sessions WHERE source = 'acp' AND kind IN ('main', 'child')";
      const read = (where: string) =>
        db.$sqlite.prepare(`${select} AND ${where} ORDER BY last_event_at DESC LIMIT 60`).all() as (Omit<
          AcpSessionItem,
          'hosted' | 'resumable' | 'worktree' | 'participants' | 'repo' | 'branch'
        > & { resumable: number | null; cwd: string | null })[];
      return [...read('archived_at IS NULL'), ...read('archived_at IS NOT NULL')].map((row) => ({
        ...row,
        repo: workspaceName(row.workspace, known),
        hosted: Boolean(manager.get(row.id)),
        resumable: row.resumable === 1 && !manager.get(row.id),
        worktree: summary(getSessionWorktree(db, row.id)),
        participants: sessionAgents(db, row.id, row.agent),
      }));
    },
    [] as (Omit<AcpSessionItem, 'branch'> & { cwd: string | null })[]
  );
  // A session in a worktree names its worktree branch; the others name the branch checked out in their folder now.
  const branchOf = new Map<string, string | null>();
  for (const row of rows) {
    if (row.worktree?.branch || !row.cwd || branchOf.has(row.cwd)) continue;
    branchOf.set(row.cwd, (await cachedRepoInfo(row.cwd)).branch);
  }
  const sessions = [...nestSessions(rows.filter((row) => !row.archivedAt)), ...rows.filter((row) => row.archivedAt)].map(({ cwd, ...row }) => ({
    ...row,
    branch: row.worktree?.branch ?? (cwd ? (branchOf.get(cwd) ?? null) : null),
  }));
  const liveByWorkspace: Record<string, number> = {};
  const liveFolders: Record<string, number> = {};
  // A side chat shares the folder of its session and does not count as another session in the repo.
  for (const host of manager.list().filter((item) => item.kind === 'main')) {
    liveByWorkspace[host.workspaceId] = (liveByWorkspace[host.workspaceId] ?? 0) + 1;
    liveFolders[pathKey(host.cwd)] = (liveFolders[pathKey(host.cwd)] ?? 0) + 1;
  }
  const cleanup = withDb(
    (db) =>
      listSessionWorktrees(db)
        .filter((row) => row.state === 'active' || row.state === 'kept')
        .map((row) => ({
          ...summary(row)!,
          sessionId: row.sessionId,
          workspace: row.workspaceId,
          agent: row.agent,
          title: row.title,
          status: row.status,
          endedAt: row.endedAt,
          hosted: Boolean(manager.get(row.sessionId)),
        })),
    [] as CleanupItem[]
  );
  const owned = new Set(withDb((db) => listSessionWorktrees(db).map((row) => pathKey(row.path)), [] as string[]));
  const orphans: OrphanWorktree[] = [];
  for (const w of workspaces) {
    try {
      for (const item of await listAccWorktrees(w.path)) if (!owned.has(pathKey(item.path))) orphans.push({ workspace: w.id, ...item });
    } catch {
      // Not a git repository, or git is missing: nothing to list for this workspace.
    }
  }
  const recentModels = withDb(
    (db) => {
      const found: Record<string, string[]> = {};
      for (const row of db.$sqlite
        .prepare('SELECT agent_id AS agent, model FROM session_participants WHERE model IS NOT NULL ORDER BY joined_at DESC LIMIT 200')
        .all() as { agent: string; model: string }[]) {
        const list = (found[row.agent] ??= []);
        if (list.length < 6 && !list.includes(row.model)) list.push(row.model);
      }
      return found;
    },
    {} as Record<string, string[]>
  );
  return {
    ...empty,
    agents,
    offAgents,
    recentModels,
    workspaces,
    sessions,
    liveByWorkspace,
    liveFolders,
    cleanup,
    orphans,
    state: sessionId ? readSessionState(sessionId) : null,
  };
}

const INFO_TTL_MS = 5000;
const infos = new Map<string, { at: number; value: Awaited<ReturnType<typeof repoInfo>> }>();

/** Branch and dirty count of a folder, kept for a few seconds: the page is read again after every action. */
async function cachedRepoInfo(folder: string): Promise<Awaited<ReturnType<typeof repoInfo>>> {
  const key = pathKey(folder);
  const hit = infos.get(key);
  if (hit && Date.now() - hit.at < INFO_TTL_MS) return hit.value;
  const value = await repoInfo(folder);
  infos.set(key, { at: Date.now(), value });
  return value;
}
