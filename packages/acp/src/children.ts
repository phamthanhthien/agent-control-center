import { roleCommandsSchema } from '@acc/core';
import {
  MAX_CHILD_DEPTH,
  MAX_LIVE_CHILDREN,
  DEFAULT_MAX_HOSTS,
  cancelRequestsOf,
  claimSessionRequests,
  closeDatabase,
  finishSessionRequest,
  getAcpPermission,
  getChildSession,
  ulid,
  writeBrokerBeat,
  type AccDatabase,
  type SessionRequest,
  type StartPayload,
} from '@acc/db';
import { openAcpDatabase } from './acp-database.js';
import type { HostOptions, HostState } from './host.js';
import { isAgentId } from './registry.js';
import { pathKey } from './worktree.js';
import type { AcpManager } from './manager.js';

/*
 * Nested sessions, the dashboard side. An agent asks for a child session through ACC's MCP server, which runs in the agent's own
 * process and cannot reach the agents this process owns. It leaves a row in `session_requests`; the broker takes the rows, checks the
 * limits and the approval the person gave, starts the child, and writes the answer back. The broker also beats a heartbeat row, so
 * the MCP server knows a dashboard is there before it bothers the person with an approval card.
 */

/** A child with nothing to do for this long stops by itself. Its result stays readable. */
export const CHILD_IDLE_MS = 15 * 60_000;

export interface ChildLimits {
  maxDepth: number;
  maxChildren: number;
  maxHosts: number;
}

export const DEFAULT_LIMITS: ChildLimits = { maxDepth: MAX_CHILD_DEPTH, maxChildren: MAX_LIVE_CHILDREN, maxHosts: DEFAULT_MAX_HOSTS };

/** What the opener needs to prepare a child: where it runs and who it belongs to. */
export interface ChildOpenInput {
  /** The id the child's session row gets. */
  id: string;
  parent: { id: string; cwd: string; workspaceId: string; agent: string };
  agent: string;
  depth: number;
  workspace: 'shared' | 'worktree';
  readonly: boolean;
  /** Model id to ask the agent for after it starts, when the parent passed a role. */
  model?: string;
  /** Role id recorded on the child session row. */
  teamRole?: string;
  /** Team position recorded on the child session row. */
  teamPosition?: string;
}

/** Everything a `HostOptions` needs except what the broker sets itself (kind, parent, depth, policy, idle stop, session id). */
export type ChildOpener = (input: ChildOpenInput) => Promise<HostOptions>;

const DEAD: HostState[] = ['stopped', 'error'];

/**
 * Sessions that share one folder take turns writing. A write turn of a child that works in the folder of the others waits for the
 * turn before it. The parent is not part of the line: it is waiting for its child, so a parent in the line would wait for itself.
 */
export class CwdLock {
  private readonly tails = new Map<string, Promise<void>>();

  /** Resolves when the folder is free, with the function that frees it for the next one. */
  acquire(cwd: string): Promise<() => void> {
    const key = pathKey(cwd);
    const before = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = before.then(() => mine);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return before.then(() => release);
  }

  /** Folders somebody holds or waits for. */
  get busy(): number {
    return this.tails.size;
  }
}

export interface ChildBrokerOptions {
  manager: AcpManager;
  dbFile: string;
  /** Prepares the options of a child (folder, worktree, ACC's MCP server for it). */
  open: ChildOpener;
  /** The limits in force, read on every request so a change in the settings counts at once. */
  limits?: () => Partial<ChildLimits>;
  pollMs?: number;
  now?: () => number;
  pid?: number;
}

export class ChildBroker {
  private db: AccDatabase | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private ticking = false;
  private readonly pollMs: number;
  private readonly now: () => number;

  constructor(private readonly options: ChildBrokerOptions) {
    this.pollMs = options.pollMs ?? 500;
    this.now = options.now ?? Date.now;
  }

  get active(): boolean {
    return this.running;
  }

  limits(): ChildLimits {
    return { ...DEFAULT_LIMITS, ...this.options.limits?.() };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.db = openAcpDatabase(this.options.dbFile);
    this.options.manager.onStopped((id) => this.sessionStopped(id));
    this.heartbeat = setInterval(() => this.beat(), Math.min(this.pollMs, 1000));
    this.heartbeat.unref();
    this.schedule(0);
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    if (this.db) closeDatabase(this.db);
    this.db = null;
  }

  private beat(): void {
    if (!this.db) return;
    try {
      writeBrokerBeat(this.db, {
        beatAt: this.now(),
        maxHosts: this.limits().maxHosts,
        liveHosts: this.options.manager.liveHostCount(),
        pid: this.options.pid ?? process.pid,
      });
    } catch {
      // A later heartbeat can retry if the database is temporarily unavailable.
    }
  }

  private schedule(ms: number): void {
    if (!this.running) return;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.schedule(this.pollMs));
    }, ms);
    this.timer.unref();
  }

  /** One round: beat, then answer the requests that wait. Public so tests do not wait for the timer. */
  async tick(): Promise<void> {
    const db = this.db;
    if (!db || this.ticking) return;
    this.ticking = true;
    try {
      this.beat();
      for (const request of claimSessionRequests(db, this.now())) {
        try {
          await this.handle(db, request);
        } catch (error) {
          finishSessionRequest(db, request.id, { ok: false, error: error instanceof Error ? error.message : String(error) }, this.now());
        }
      }
    } catch {
      // The database may be closed under us by stop(); the next round starts clean.
    } finally {
      this.ticking = false;
    }
  }

  /** Close what a stopped session left open: the requests nobody waits for any more. */
  sessionStopped(parentId: string): void {
    if (this.db) cancelRequestsOf(this.db, parentId, this.now());
  }

  private async handle(db: AccDatabase, request: SessionRequest): Promise<void> {
    if (request.kind === 'start') return this.handleStart(db, request);
    return this.handleSend(db, request);
  }

  private fail(db: AccDatabase, request: SessionRequest, error: string): void {
    finishSessionRequest(db, request.id, { ok: false, error }, this.now());
  }

  /** The live host of the session that asked, or an error text. */
  private parentOf(db: AccDatabase, request: SessionRequest): { cwd: string; workspaceId: string; agent: string; depth: number } | string {
    const host = this.options.manager.get(request.parentId);
    if (!host || DEAD.includes(host.status)) return 'The session that asked is not running in this dashboard, so it cannot start or message children.';
    const row = db.$sqlite.prepare('SELECT target_id AS agent, depth FROM agent_sessions WHERE id = ?').get(request.parentId) as
      { agent: string; depth: number } | undefined;
    return { cwd: host.cwd, workspaceId: host.workspaceId, agent: row?.agent ?? host.agent, depth: row?.depth ?? host.depth };
  }

  /** True when the person allowed the card this request carries, for this session. */
  private approved(db: AccDatabase, request: SessionRequest): boolean {
    if (!request.permissionId) return false;
    const card = getAcpPermission(db, request.permissionId);
    return Boolean(card && card.sessionId === request.parentId && card.status === 'allowed');
  }

  private async handleStart(db: AccDatabase, request: SessionRequest): Promise<void> {
    const payload = request.payload as Partial<StartPayload>;
    const agent = typeof payload.agent === 'string' ? payload.agent : '';
    const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
    const workspace = payload.workspace === 'worktree' ? 'worktree' : 'shared';
    const readonly = payload.readonly === true;
    const parsedCommands = roleCommandsSchema.safeParse(payload.commands);
    const commands = readonly && parsedCommands.success ? parsedCommands.data : [];
    const model = typeof payload.model === 'string' && payload.model.trim() ? payload.model.trim() : undefined;
    const teamRole = typeof payload.teamRole === 'string' && payload.teamRole.trim() ? payload.teamRole.trim() : undefined;
    const teamPosition = typeof payload.teamPosition === 'string' && payload.teamPosition.trim() ? payload.teamPosition.trim() : undefined;
    if (!isAgentId(agent)) return this.fail(db, request, `Unknown agent "${agent}"`);
    if (!prompt) return this.fail(db, request, 'Give the child a prompt');
    const parent = this.parentOf(db, request);
    if (typeof parent === 'string') return this.fail(db, request, parent);
    if (!this.approved(db, request)) return this.fail(db, request, 'The person did not approve this child session');

    const limits = this.limits();
    const manager = this.options.manager;
    const depth = parent.depth + 1;
    if (depth > limits.maxDepth) return this.fail(db, request, `Too deep: a child session may be at most ${limits.maxDepth} levels below a main session.`);
    const live = manager.list().filter((host) => host.kind === 'child' && host.parentId === request.parentId && !DEAD.includes(host.state)).length;
    if (live >= limits.maxChildren)
      return this.fail(db, request, `This session already has ${live} live children (the most is ${limits.maxChildren}). Wait for one to finish or stop it.`);
    if (manager.liveHostCount() >= limits.maxHosts)
      return this.fail(db, request, `ACC already runs ${manager.liveHostCount()} agents (the most is ${limits.maxHosts}). Try again when one has stopped.`);

    const id = ulid(this.now());
    const options = await this.options.open({
      id,
      parent: { id: request.parentId, cwd: parent.cwd, workspaceId: parent.workspaceId, agent: parent.agent },
      agent,
      depth,
      workspace,
      readonly,
      ...(model ? { model } : {}),
      ...(teamRole ? { teamRole } : {}),
      ...(teamPosition ? { teamPosition } : {}),
    });
    const host = await manager.start({
      ...options,
      agent,
      decidedBy: options.decidedBy ?? 'web',
      kind: 'child',
      parentSessionId: request.parentId,
      depth,
      sessionId: id,
      policy: commands.length ? 'verify' : readonly ? 'readonly' : 'normal',
      ...(commands.length ? { commands } : {}),
      idleMs: CHILD_IDLE_MS,
      ...(model ? { model } : {}),
      ...(teamRole ? { teamRole } : {}),
      ...(teamPosition ? { teamPosition } : {}),
    });
    // The parent may have stopped while the child started.
    const alive = manager.get(request.parentId);
    if (!alive || DEAD.includes(alive.status)) {
      await manager.stop(host.sessionId, 'parent-stopped');
      return this.fail(db, request, 'The session that asked stopped before the child started.');
    }
    try {
      await manager.conversation(host.sessionId)?.send({ text: prompt, readOnly: readonly && commands.length === 0 });
    } catch (error) {
      await manager.stop(host.sessionId, 'start-failed');
      return this.fail(db, request, error instanceof Error ? error.message : 'The child could not take its first message');
    }
    const info = getChildSession(db, host.sessionId);
    const running = host.model;
    const modelNote = model && running !== model ? `requested ${model}, running ${running ?? 'default'}` : model ? model : running ? running : undefined;
    finishSessionRequest(
      db,
      request.id,
      {
        ok: true,
        targetId: host.sessionId,
        result: {
          id: host.sessionId,
          agent,
          depth,
          workspace: options.worktree ? 'worktree' : 'shared',
          readonly,
          ...(options.worktree ? { branch: options.worktree.branch, path: options.worktree.path } : {}),
          ...(teamRole ? { role: teamRole } : {}),
          ...(teamPosition ? { position: teamPosition } : {}),
          ...(modelNote ? { model: modelNote } : {}),
          status: info?.status ?? 'queued',
        },
      },
      this.now()
    );
  }

  private async handleSend(db: AccDatabase, request: SessionRequest): Promise<void> {
    const text = typeof request.payload.text === 'string' ? request.payload.text.trim() : '';
    if (!text) return this.fail(db, request, 'Write a message first');
    const targetId = request.targetId ?? '';
    const child = getChildSession(db, targetId);
    if (!child || child.parentId !== request.parentId) return this.fail(db, request, 'That is not a child of this session');
    const conversation = this.options.manager.conversation(targetId);
    const host = this.options.manager.get(targetId);
    if (!conversation || !host || DEAD.includes(host.status))
      return this.fail(db, request, 'That child has ended, so it cannot take a message. Its result can still be read.');
    try {
      const sent = await conversation.send({ text, readOnly: child.readonly && !host.verifiesCommands });
      finishSessionRequest(db, request.id, { ok: true, result: { id: targetId, queued: sent.queued } }, this.now());
    } catch (error) {
      this.fail(db, request, error instanceof Error ? error.message : 'The message was not accepted');
    }
  }
}

const KEY = Symbol.for('acc.acp.childBroker');
type Holder = { [KEY]?: { broker: ChildBroker; key: string } };

/**
 * The broker of this server process, kept across dev hot reloads. The first call builds it; later calls return it as it is. A call
 * with another `key` (a different database file: only tests do that) stops the old broker and builds a new one.
 */
export function sharedChildBroker(make: () => ChildBroker, key = ''): ChildBroker {
  const holder = globalThis as unknown as Holder;
  const held = holder[KEY];
  if (held && held.key === key) return held.broker;
  held?.broker.stop();
  const broker = make();
  holder[KEY] = { broker, key };
  return broker;
}

/** Stop the broker of this process and forget it. For tests, and for a server that shuts down. */
export function stopSharedChildBroker(): void {
  const holder = globalThis as unknown as Holder;
  holder[KEY]?.broker.stop();
  delete holder[KEY];
}
