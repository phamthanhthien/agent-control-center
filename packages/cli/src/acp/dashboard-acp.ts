import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  AGENTS,
  ChildBroker,
  WorktreeError,
  agentForTarget,
  checkAgent,
  copyIntoWorktree,
  createWorktree,
  discoverAgentModels,
  ensureGlobalScratchDir,
  isAgentId,
  isGlobalWorkspace,
  listBranches,
  listWorktrees,
  pathKey,
  readWorktreeConfig,
  repoInfo,
  resolveAgent,
  routeMention,
  runSetup,
  sharedAcpManager,
  sharedChildBroker,
  type AcpManager,
  type ChildOpenInput,
  type HostOptions,
  type HostState,
  type Routed,
} from '@acc/acp';
import { loadConfig } from '@acc/core';
import {
  autoArchiveEnded,
  closeDatabase,
  decideAcpPermission,
  getAcpPermission,
  getChildSession,
  getResumableAcpSession,
  getSessionWorktree,
  listAcpPermissions,
  listParticipants,
  openDatabase,
  pendingAcpPermissionCount,
  ulid,
  type AccDatabase,
  type AcpPermissionRow,
} from '@acc/db';
import type {
  AcpActionResult,
  AcpAgentOption,
  AcpApprovals,
  AcpDecision,
  AcpModelsAnswer,
  AcpPage,
  AcpParticipant,
  AcpPermissionCard,
  AcpPromptInput,
  AcpRepoDetails,
  AcpServices,
  AcpSessionItem,
  AcpSessionState,
  AcpStartInput,
  AcpWorkspaceOption,
} from '@acc/server/acp';
import { acpAutoArchiveDays, acpEnabled, acpMaxHosts, accHome, resolveAccRoot } from '../commands/engine.js';
import { listWorkspaces } from '../hooks/hooks.js';
import { OFF_MESSAGE, prepareAcpSession } from './run.js';

/*
 * The Agents page of apps/dashboard, served by the local ACC server (`acc server run`): reads of acc.db and the agent processes
 * this server hosts. A port of apps/web's console server modules (agents.ts, actions.ts, repos.ts, children.ts, model-probe.ts),
 * so a session started from either dashboard runs the same way. Everything the page shows comes from acc.db, so a session that
 * another process hosts (`acc run`, the Next.js dashboard) looks the same; only the sessions this process hosts take messages.
 */

/** Who answered a card, in acc.db. Kept as `web`, the value apps/web writes, so the history reads the same. */
const DECIDED_BY = 'web';

const dbFile = () => path.join(accHome(), 'acc.db');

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

/* ------------------------------------------------------------------------------------------------ pure helpers */

/** `/Users/me/Personal/acc` as `~/Personal/acc`. A path outside the home folder is returned as it is. */
export function shortPath(full: string, home: string): string {
  if (!home) return full;
  const slash = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = slash(home);
  const target = slash(full);
  const windows = /^[A-Za-z]:/.test(base);
  const same = windows ? target.toLowerCase() === base.toLowerCase() : target === base;
  const inside = windows ? target.toLowerCase().startsWith(`${base.toLowerCase()}/`) : target.startsWith(`${base}/`);
  if (same) return '~';
  return inside ? `~${target.slice(base.length)}` : full;
}

/** The registered workspace a session row names: an old id is matched to a workspace whose folder has that name. */
export function workspaceName(id: string, known: { id: string; path: string }[]): string {
  if (known.some((w) => w.id === id)) return id;
  const folder = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() ?? '';
  return known.find((w) => folder(w.path) === id)?.id ?? id;
}

/** Main sessions newest first, each followed by its children oldest first. A child whose parent is not listed stands alone. */
export function nestSessions<T extends { id: string; parentId: string | null; startedAt: string }>(rows: T[]): T[] {
  const ids = new Set(rows.map((row) => row.id));
  const byParent = new Map<string, T[]>();
  for (const row of rows) if (row.parentId && ids.has(row.parentId)) byParent.set(row.parentId, [...(byParent.get(row.parentId) ?? []), row]);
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

/** A failed start as one plain sentence: raw SQLite messages are named instead of shown. */
export function readableStartError(error: unknown, fallback = 'Could not start the session'): string {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/UNIQUE constraint failed/i.test(text)) return 'This agent session is already recorded. Reload the page, open it from the list, and try again.';
  if (/SQLITE_BUSY|database is locked/i.test(text)) return 'The ACC database is busy. Wait a moment and try again.';
  if (/SQLITE_|constraint failed|no such table|no such column/i.test(text))
    return 'ACC could not save the session to its database. Run `acc doctor` and try again.';
  return text.trim() || fallback;
}

/** The state of the whole session from each agent's: a card waiting beats working, and working beats ready. */
export function aggregateState(states: HostState[], busy: boolean, fallback: HostState | null): HostState | null {
  if (states.length === 0) return fallback;
  if (states.includes('waiting_permission')) return 'waiting_permission';
  if (states.includes('running') || busy) return 'running';
  if (states.includes('starting')) return 'starting';
  return fallback ?? states[0] ?? null;
}

export const MODELS_TTL_MS = 24 * 60 * 60 * 1000;

export interface ModelCache {
  get(agent: string, options?: { refresh?: boolean }): Promise<AcpModelsAnswer>;
}

/** Models per agent, probed on demand and kept for `ttlMs`. Overlapping calls share one probe; a failure is not kept. */
export function createModelCache(options: { probe?: (agent: string) => Promise<string[]>; now?: () => number; ttlMs?: number } = {}): ModelCache {
  const probe = options.probe ?? ((agent: string) => discoverAgentModels(agent));
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? MODELS_TTL_MS;
  const kept = new Map<string, AcpModelsAnswer>();
  const running = new Map<string, Promise<AcpModelsAnswer>>();
  return {
    get(agent, { refresh = false } = {}) {
      const hit = kept.get(agent);
      if (hit && !refresh && now() - hit.at < ttlMs) return Promise.resolve(hit);
      const open = running.get(agent);
      if (open) return open;
      const run = probe(agent)
        .then((models): AcpModelsAnswer => {
          const answer = { models: [...new Set(models)], at: now(), failed: false };
          kept.set(agent, answer);
          return answer;
        })
        .catch((): AcpModelsAnswer => (hit ? { ...hit } : { models: [], at: 0, failed: true }))
        .finally(() => running.delete(agent));
      running.set(agent, run);
      return run;
    },
  };
}

const card = (row: AcpPermissionRow): AcpPermissionCard => ({
  id: row.id,
  sessionId: row.sessionId,
  agentId: row.agentId,
  kind: row.kind,
  title: row.title,
  detail: row.detail,
  status: row.status,
  decision: row.decision,
  decidedBy: row.decidedBy,
  requestedAt: row.requestedAt,
});

/* ------------------------------------------------------------------------------------------------ services */

export interface DashboardAcpOptions {
  manager?: AcpManager;
  /** Enabled adapter targets from acc.config.yaml. */
  enabledTargets?: () => string[];
  models?: ModelCache;
  /** Starts the child broker of this process; a no-op in tests. */
  ensureBroker?: () => void;
}

/** Targets switched on in acc.config.yaml (`agents-md` included). Empty when the config cannot be read. */
export function readEnabledTargets(): string[] {
  try {
    const config = loadConfig(path.join(resolveAccRoot(process.cwd()), 'acc.config.yaml'));
    return config.targets.filter((target) => target.enabled).map((target) => target.id);
  } catch {
    return [];
  }
}

const labelOf = (agent: string): string => AGENTS[agent]?.label ?? agent;

export function createDashboardAcp(options: DashboardAcpOptions = {}): AcpServices {
  const manager = () => options.manager ?? sharedAcpManager();
  const enabledTargets = options.enabledTargets ?? readEnabledTargets;
  const models = options.models ?? createModelCache();
  /** Agent ids whose tool is switched on in Settings. */
  const enabledAgentIds = (): string[] => {
    const on = new Set(enabledTargets());
    return Object.values(AGENTS)
      .filter((spec) => on.has(spec.target))
      .map((spec) => spec.id);
  };

  async function openChild(input: ChildOpenInput): Promise<HostOptions> {
    if (!isAgentId(input.agent)) throw new Error(`Unknown agent "${input.agent}"`);
    const spec = AGENTS[input.agent];
    if (!spec || !enabledAgentIds().includes(spec.id)) throw new Error(`${spec?.label ?? input.agent} is not switched on in Settings > AI tools`);
    let cwd = input.parent.cwd;
    let worktree: NonNullable<HostOptions['worktree']> | undefined;
    if (input.workspace === 'worktree') {
      if (isGlobalWorkspace(input.parent.workspaceId)) throw new Error('A Global session has no repository, so its child cannot get a worktree');
      const workspace = (await listWorkspaces()).find((item) => item.id === input.parent.workspaceId);
      if (!workspace) throw new Error('The workspace of the session that asked is no longer registered');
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
        await setupWorktree(workspace.path, made.path, worktree);
      } catch (error) {
        throw error instanceof WorktreeError ? new Error(error.message) : error;
      }
    }
    const prepared = prepareAcpSession({ agent: input.agent, cwd, workspaceId: input.parent.workspaceId, sessionId: input.id });
    return {
      ...prepared.options,
      decidedBy: DECIDED_BY,
      ...(worktree ? { worktree } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.teamRole ? { teamRole: input.teamRole } : {}),
      ...(input.teamPosition ? { teamPosition: input.teamPosition } : {}),
    };
  }

  /** The broker answers the `start_session` requests the agents of this process leave in acc.db. Safe to call on every start. */
  const ensureBroker =
    options.ensureBroker ??
    (() => {
      sharedChildBroker(
        () => new ChildBroker({ manager: manager(), dbFile: dbFile(), open: openChild, limits: () => ({ maxHosts: acpMaxHosts() }) }),
        dbFile()
      ).start();
    });

  async function setupWorktree(repo: string, folder: string, worktree: NonNullable<HostOptions['worktree']>): Promise<void> {
    const config = readWorktreeConfig(repo);
    copyIntoWorktree(repo, folder, config.copy);
    if (config.setup) {
      let output = '';
      const code = await runSetup(config.setup, folder, (text) => (output = (output + text).slice(-24_000)));
      worktree.setup = { command: config.setup, output, ok: code === 0 };
    }
  }

  /* ---------------------------------------------------------------------------------------------- reads */

  const CHECK_TTL_MS = 60_000;
  const checks = new Map<string, { at: number; problem: string | null }>();

  /** An agent with its own dependency check is checked at most once a minute, so the page opens quickly. */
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

  async function agentOption(spec: (typeof AGENTS)[string]): Promise<AcpAgentOption> {
    const untested = Boolean(spec.untested);
    try {
      resolveAgent(spec.id);
    } catch (error) {
      return { id: spec.id, label: spec.label, target: spec.target, problem: error instanceof Error ? error.message : 'Cannot start', untested };
    }
    return { id: spec.id, label: spec.label, target: spec.target, problem: await checkProblem(spec.id), untested };
  }

  const INFO_TTL_MS = 5000;
  const infos = new Map<string, { at: number; value: Awaited<ReturnType<typeof repoInfo>> }>();
  async function cachedRepoInfo(folder: string): Promise<Awaited<ReturnType<typeof repoInfo>>> {
    const key = pathKey(folder);
    const hit = infos.get(key);
    if (hit && Date.now() - hit.at < INFO_TTL_MS) return hit.value;
    const value = await repoInfo(folder);
    infos.set(key, { at: Date.now(), value });
    return value;
  }

  function approvals(): AcpApprovals {
    const enabled = acpEnabled();
    if (!enabled) return { enabled, count: 0, items: [] };
    return withDb(
      (db) => ({
        enabled,
        count: pendingAcpPermissionCount(db),
        items: listAcpPermissions(db, { status: 'pending', limit: 50 }).map((row) => ({
          id: row.id,
          sessionId: row.sessionId,
          title: row.title,
          ...(row.kind === 'gateway' ? { gateway: card(row) } : {}),
        })),
      }),
      { enabled, count: 0, items: [] }
    );
  }

  function state(id: string): AcpSessionState | null {
    if (!acpEnabled()) return null;
    const host = manager().get(id);
    const snapshot = manager().conversation(id)?.snapshot() ?? null;
    return withDb((db) => {
      const row = db.$sqlite
        .prepare(
          "SELECT status, end_reason AS endReason, native_id AS nativeId, file_edits AS edits, target_id AS target, kind, depth, context_peak_pct AS ctx FROM agent_sessions WHERE id = ? AND source = 'acp'"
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
      const shown = listAcpPermissions(db, { sessionId: id, limit: 500 }).filter((c) => c.decidedBy !== 'policy' && c.decidedBy !== 'session');
      const live = new Map((snapshot?.members ?? []).map((member) => [member.agent, member]));
      // A session from before sessions had several agents has no participant rows: its own agent is the only one.
      const recorded = listParticipants(db, id).map((person) => ({ agentId: person.agentId, model: person.model }));
      if (recorded.length === 0) recorded.push({ agentId: agentForTarget(row.target) ?? row.target, model: null });
      const participants: AcpParticipant[] = recorded.map((person, index) => {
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
        turnOpen: open?.type === 'turn.start' || (snapshot?.busy ?? false),
        permissions: [...shown.filter((c) => c.status === 'pending'), ...shown.filter((c) => c.status !== 'pending').slice(-8)].map(card),
        resumable: !host && row.endReason === 'server-stop' && row.nativeId !== null,
        contextPct: typeof row.ctx === 'number' ? row.ctx : null,
        edits: row.edits,
        kind: row.kind === 'child' ? 'child' : 'main',
        depth: row.depth,
        readonly: row.kind === 'child' ? (getChildSession(db, id)?.readonly ?? false) : false,
        worktreeBranch: getSessionWorktree(db, id)?.branch ?? null,
      } satisfies AcpSessionState;
    }, null);
  }

  async function page(): Promise<AcpPage> {
    const enabled = acpEnabled();
    const empty: AcpPage = { enabled, agents: [], offAgents: [], workspaces: [], sessions: [], liveByWorkspace: {}, recentModels: {} };
    if (!enabled) return empty;
    const on = new Set(enabledTargets());
    const specs = Object.values(AGENTS);
    const agents = await Promise.all(specs.filter((spec) => on.has(spec.target)).map(agentOption));
    const offAgents: AcpAgentOption[] = specs
      .filter((spec) => !on.has(spec.target))
      .map((spec) => ({ id: spec.id, label: spec.label, target: spec.target, problem: 'Turned off in Settings', untested: Boolean(spec.untested), off: true }));
    const known = (await listWorkspaces()).map((w) => ({ id: w.id, path: w.path })).sort((a, b) => a.id.localeCompare(b.id));
    const home = homedir();
    const workspaces: AcpWorkspaceOption[] = await Promise.all(
      known.map(async (w) => {
        const info = await cachedRepoInfo(w.path).catch(() => null);
        return { id: w.id, path: w.path, shortPath: shortPath(w.path, home), branch: info?.branch ?? null, dirty: info ? info.dirty : null };
      })
    );
    const days = acpAutoArchiveDays();
    type Row = Omit<AcpSessionItem, 'hosted' | 'resumable' | 'worktree' | 'participants' | 'repo' | 'branch'> & {
      resumable: number | null;
      cwd: string | null;
    };
    const rows = withDb(
      (db) => {
        if (days > 0) autoArchiveEnded(db, days);
        const select =
          "SELECT id, target_id AS agent, workspace_id AS workspace, title, status, started_at AS startedAt, last_event_at AS lastEventAt, end_reason = 'server-stop' AND native_id IS NOT NULL AS resumable, kind, parent_session_id AS parentId, depth, archived_at AS archivedAt, origin_path AS cwd FROM agent_sessions WHERE source = 'acp' AND kind IN ('main', 'child')";
        const read = (where: string) => db.$sqlite.prepare(`${select} AND ${where} ORDER BY last_event_at DESC LIMIT 60`).all() as Row[];
        return [...read('archived_at IS NULL'), ...read('archived_at IS NOT NULL')].map((row) => {
          const tree = getSessionWorktree(db, row.id);
          const people = listParticipants(db, row.id).map((person) => person.agentId);
          const agentsOf = people.length > 0 ? people : [agentForTarget(row.agent) ?? row.agent];
          return {
            ...row,
            kind: row.kind === 'child' ? ('child' as const) : ('main' as const),
            repo: workspaceName(row.workspace, known),
            hosted: Boolean(manager().get(row.id)),
            resumable: row.resumable === 1 && !manager().get(row.id),
            worktree: Boolean(tree),
            worktreeBranch: tree?.branch ?? null,
            participants: agentsOf.map((agent) => ({ agent, label: labelOf(agent) })),
          };
        });
      },
      [] as (Omit<AcpSessionItem, 'branch'> & { cwd: string | null; worktreeBranch: string | null })[]
    );
    const branchOf = new Map<string, string | null>();
    for (const row of rows) {
      if (row.worktreeBranch || !row.cwd || branchOf.has(row.cwd)) continue;
      branchOf.set(row.cwd, (await cachedRepoInfo(row.cwd).catch(() => null))?.branch ?? null);
    }
    const sessions: AcpSessionItem[] = [...nestSessions(rows.filter((row) => !row.archivedAt)), ...rows.filter((row) => row.archivedAt)].map(
      ({ cwd, worktreeBranch, ...row }) => ({ ...row, branch: worktreeBranch ?? (cwd ? (branchOf.get(cwd) ?? null) : null) })
    );
    const liveByWorkspace: Record<string, number> = {};
    for (const host of manager()
      .list()
      .filter((item) => item.kind === 'main'))
      liveByWorkspace[host.workspaceId] = (liveByWorkspace[host.workspaceId] ?? 0) + 1;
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
    return { enabled, agents, offAgents, workspaces, sessions, liveByWorkspace, recentModels };
  }

  async function repo(workspaceId: string): Promise<AcpRepoDetails | null> {
    if (!acpEnabled()) return null;
    const workspace = (await listWorkspaces()).find((item) => item.id === workspaceId);
    if (!workspace) return null;
    const live = new Map<string, number>();
    for (const host of manager()
      .list()
      .filter((item) => item.kind === 'main'))
      live.set(pathKey(host.cwd), (live.get(pathKey(host.cwd)) ?? 0) + 1);
    const [info, branches, trees] = await Promise.all([repoInfo(workspace.path), listBranches(workspace.path), listWorktrees(workspace.path)]);
    const home = homedir();
    const worktrees = await Promise.all(
      trees.map(async (tree) => ({
        path: tree.path,
        shortPath: shortPath(tree.path, home),
        branch: tree.branch,
        main: tree.main,
        live: live.get(pathKey(tree.path)) ?? 0,
        dirty: tree.main ? info.dirty : (await repoInfo(tree.path)).dirty,
      }))
    );
    return {
      id: workspace.id,
      path: workspace.path,
      shortPath: shortPath(workspace.path, home),
      isRepo: info.isRepo,
      branch: info.branch,
      dirty: info.dirty,
      ahead: info.ahead,
      behind: info.behind,
      upstream: info.upstream,
      branches,
      worktrees,
      liveHere: live.get(pathKey(workspace.path)) ?? 0,
    };
  }

  /* ---------------------------------------------------------------------------------------------- writes */

  const fail = (error: unknown, fallback: string): AcpActionResult => ({ ok: false, message: error instanceof Error ? error.message : fallback });

  /** Send the first prompt through the conversation, like every later one, so it counts as the turn that may write. */
  const firstPrompt = (sessionId: string, prompt: string | undefined, readOnly: boolean | undefined) => {
    if (!prompt?.trim()) return;
    void manager()
      .conversation(sessionId)
      ?.send({ text: prompt.trim(), ...(readOnly ? { readOnly: true } : {}) })
      .catch(() => undefined);
  };

  async function start(input: AcpStartInput): Promise<AcpActionResult> {
    try {
      if (!acpEnabled()) return { ok: false, message: OFF_MESSAGE };
      if (!enabledAgentIds().includes(input.agent)) return { ok: false, message: `${labelOf(input.agent)} is switched off in Settings > AI tools` };
      if (isGlobalWorkspace(input.workspaceId)) {
        // No repository: the agent works in <acc home>/scratch and reaches every registered repo through ACC's MCP server.
        const cwd = ensureGlobalScratchDir(accHome());
        const prepared = prepareAcpSession({ agent: input.agent, cwd, workspaceId: input.workspaceId, sessionId: ulid() });
        ensureBroker();
        const host = await manager().start({ ...prepared.options, decidedBy: DECIDED_BY, ...(input.model ? { model: input.model } : {}) });
        firstPrompt(host.sessionId, input.prompt, input.readOnly);
        return { ok: true, message: `Started ${input.agent} globally`, sessionId: host.sessionId };
      }
      const workspace = (await listWorkspaces()).find((item) => item.id === input.workspaceId);
      if (!workspace) return { ok: false, message: 'Unknown workspace' };
      let cwd = workspace.path;
      let worktree: NonNullable<HostOptions['worktree']> | undefined;
      if (input.workspaceMode === 'existing') {
        // Only a folder git lists as a worktree of this repository: the form cannot point an agent at any other folder.
        const wanted = input.folder ? pathKey(input.folder) : '';
        const found = (await listWorktrees(workspace.path)).find((tree) => pathKey(tree.path) === wanted);
        if (!found) return { ok: false, message: 'That folder is not a worktree of this repository' };
        cwd = found.path;
      } else if (input.workspaceMode === 'worktree') {
        const branch = input.branch?.trim();
        if (!branch) return { ok: false, message: 'Give the new worktree a branch name' };
        const made = await createWorktree({
          repo: workspace.path,
          sessionKey: ulid().slice(-8),
          branch,
          ...(input.base?.trim() ? { base: input.base.trim() } : {}),
        });
        cwd = made.path;
        worktree = { path: made.path, branch: made.branch, baseRef: made.baseRef, baseSha: made.baseSha };
        await setupWorktree(workspace.path, made.path, worktree);
      }
      // The id is chosen now so the session's MCP server knows it: a child and its parent share a folder.
      const prepared = prepareAcpSession({ agent: input.agent, cwd, workspaceId: workspace.id, sessionId: ulid() });
      ensureBroker();
      const host = await manager().start({
        ...prepared.options,
        decidedBy: DECIDED_BY,
        ...(worktree ? { worktree } : {}),
        ...(input.model ? { model: input.model } : {}),
      });
      firstPrompt(host.sessionId, input.prompt, input.readOnly);
      return {
        ok: true,
        message: worktree ? `Started ${input.agent} in ${workspace.id} on ${worktree.branch}` : `Started ${input.agent} in ${workspace.id}`,
        sessionId: host.sessionId,
      };
    } catch (error) {
      return { ok: false, message: error instanceof WorktreeError ? error.message : readableStartError(error) };
    }
  }

  async function prompt(input: AcpPromptInput): Promise<AcpActionResult> {
    try {
      const host = manager().get(input.sessionId);
      const conversation = manager().conversation(input.sessionId);
      if (!host || !conversation) return { ok: false, message: 'This server does not run that session. It may have ended, or another process runs it.' };
      const on = enabledAgentIds();
      // A mention names an agent only when it is one the person can start; any other `@name` is part of the message.
      const aliases = Object.fromEntries(Object.values(AGENTS).map((spec) => [spec.target, spec.id]));
      const routed: Routed = routeMention(input.text, on, aliases);
      const agent = routed.agent ?? input.agent;
      const text = routed.text.trim();
      if (routed.agent && !text) return { ok: false, message: `Write a message after @${routed.agent}` };
      if (agent && !on.includes(agent) && !conversation.host(agent)) return { ok: false, message: `${labelOf(agent)} is switched off in Settings > AI tools` };
      const { cwd, workspaceId } = host;
      const open = (id: string): HostOptions => ({
        ...prepareAcpSession({ agent: id, cwd, workspaceId, sessionId: input.sessionId }).options,
        decidedBy: DECIDED_BY,
      });
      const sent = await conversation.send(
        { text, ...(agent ? { agent } : {}), ...(input.model ? { model: input.model } : {}), ...(input.readOnly ? { readOnly: true } : {}) },
        open
      );
      const waiting = sent.waitingFor ? labelOf(sent.waitingFor) : null;
      return {
        ok: true,
        message: sent.queued ? `Waiting for ${waiting ?? 'the other agent'} to finish, then ${labelOf(sent.agent)} gets it` : 'Sent',
        sessionId: input.sessionId,
        agent: sent.agent,
        queued: sent.queued,
        waitingFor: sent.waitingFor,
      };
    } catch (error) {
      return fail(error, 'Could not send the prompt');
    }
  }

  async function cancel(id: string): Promise<AcpActionResult> {
    try {
      const conversation = manager().conversation(id);
      if (!conversation) return { ok: false, message: 'This server does not run that session' };
      await conversation.cancel();
      return { ok: true, message: 'Cancelled the turn' };
    } catch (error) {
      return fail(error, 'Could not cancel');
    }
  }

  async function stop(id: string): Promise<AcpActionResult> {
    try {
      const stopped = await manager().stop(id, 'user');
      return stopped ? { ok: true, message: 'Session stopped' } : { ok: false, message: 'This server does not run that session' };
    } catch (error) {
      return fail(error, 'Could not stop the session');
    }
  }

  async function resume(id: string): Promise<AcpActionResult> {
    try {
      if (!acpEnabled()) return { ok: false, message: OFF_MESSAGE };
      if (manager().get(id)) return { ok: false, message: 'This session is already running' };
      const old = withDb((db) => getResumableAcpSession(db, id), null);
      if (!old) return { ok: false, message: 'This session cannot be resumed: it did not end because the server stopped' };
      const agent = agentForTarget(old.agent);
      if (!agent) return { ok: false, message: `ACC cannot run ${old.agent} sessions` };
      const global = isGlobalWorkspace(old.workspaceId);
      const workspace = global ? null : (await listWorkspaces()).find((item) => item.id === old.workspaceId);
      if (!global && !workspace) return { ok: false, message: 'The workspace of this session is no longer registered' };
      const cwd = global ? ensureGlobalScratchDir(accHome()) : old.cwd;
      const prepared = prepareAcpSession({ agent, cwd, workspaceId: workspace?.id ?? old.workspaceId, sessionId: id });
      ensureBroker();
      await manager().start({ ...prepared.options, decidedBy: DECIDED_BY, resume: { sessionId: id } });
      return { ok: true, message: 'Session resumed', sessionId: id };
    } catch (error) {
      return { ok: false, message: readableStartError(error, 'Could not resume the session') };
    }
  }

  /** Works for a session another process hosts too: the answer goes to acc.db and that process reads it. */
  async function answer(permissionId: string, decision: AcpDecision): Promise<AcpActionResult> {
    try {
      const outcome = withDb(
        (db) => {
          const known = getAcpPermission(db, permissionId) !== null;
          return { known, done: known && decideAcpPermission(db, permissionId, decision, DECIDED_BY) };
        },
        { known: false, done: false }
      );
      if (!outcome.known) return { ok: false, message: 'That request no longer exists' };
      if (!outcome.done) return { ok: false, message: 'That request was already answered' };
      manager().wake(permissionId);
      return { ok: true, message: decision === 'reject' ? 'Rejected' : decision === 'allow_session' ? 'Allowed for this session' : 'Allowed once' };
    } catch (error) {
      return fail(error, 'Could not answer the request');
    }
  }

  async function modelsOf(agent: string, refresh: boolean): Promise<AcpModelsAnswer> {
    const none: AcpModelsAnswer = { models: [], at: 0, failed: true };
    if (!acpEnabled() || !AGENTS[agent] || !enabledAgentIds().includes(agent)) return none;
    return models.get(agent, { refresh });
  }

  return {
    enabled: acpEnabled,
    page,
    state,
    approvals,
    repo,
    models: modelsOf,
    start,
    prompt,
    cancel,
    stop,
    resume,
    answer,
    liveHosts: () => manager().liveHostCount(),
    shutdown: () => manager().stopAll('server-stop'),
  };
}
