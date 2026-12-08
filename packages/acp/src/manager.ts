import { Conversation } from './conversation.js';
import { CwdLock } from './children.js';
import { AcpHost, type HostOptions, type HostState } from './host.js';

const DEAD: HostState[] = ['stopped', 'error'];

export interface HostSummary {
  id: string;
  agent: string;
  cwd: string;
  workspaceId: string;
  state: HostState;
  kind: 'main' | 'side' | 'child';
  /** The session a side chat or a child belongs to. */
  parentId: string | null;
  /** Parents above a child (0 for the other kinds). */
  depth: number;
}

/**
 * The sessions one process runs. The web server keeps one for its lifetime (sessions go on when a browser tab closes, and end
 * when the server shuts down); `acc run` makes its own for the single session it runs.
 */
export class AcpManager {
  private readonly hosts = new Map<string, AcpHost>();
  private readonly conversations = new Map<string, Conversation>();
  private hooked = false;
  /** Children that work in the same folder take turns writing. */
  private readonly locks = new CwdLock();
  private readonly stopListeners: ((id: string) => void)[] = [];

  async start(options: HostOptions): Promise<AcpHost> {
    this.installShutdownHooks();
    const made: { conversation?: Conversation; id?: string } = {};
    const host = await AcpHost.start({
      ...options,
      onState: (state) => {
        options.onState?.(state);
        if (state === 'stopped' || state === 'error') {
          // The agent that started the session is gone, so the session is over: the agents that joined do not outlive it,
          // and neither do the children it started.
          void made.conversation?.stopJoined('session-ended').catch(() => undefined);
          if (made.id) void this.stopChildren(made.id, 'parent-stopped').catch(() => undefined);
        }
      },
    });
    made.id = host.sessionId;
    // A child that may write, in a folder it shares with others, waits its turn: a read-only child and a child in its own worktree do not.
    const shares = options.kind === 'child' && options.policy !== 'readonly' && !options.worktree;
    made.conversation = new Conversation(host, shares ? { gate: (cwd) => this.locks.acquire(cwd) } : {});
    this.hosts.set(host.sessionId, host);
    this.conversations.set(host.sessionId, made.conversation);
    return host;
  }

  /** The host of the agent that started a session. */
  get(id: string): AcpHost | undefined {
    return this.hosts.get(id);
  }

  /** The agents of a session: the one that started it and the ones that joined. */
  conversation(id: string): Conversation | undefined {
    return this.conversations.get(id);
  }

  list(): HostSummary[] {
    return [...this.hosts.values()].map((host) => ({
      id: host.sessionId,
      agent: host.agent,
      cwd: host.cwd,
      workspaceId: host.workspaceId,
      state: host.status,
      kind: host.kind,
      parentId: host.parentId,
      depth: host.depth,
    }));
  }

  /** Agent processes that run now, in every session, the ones that joined included. */
  liveHostCount(): number {
    let count = 0;
    for (const conversation of this.conversations.values()) count += conversation.allHosts().filter((host) => !DEAD.includes(host.status)).length;
    return count;
  }

  /** The children of a session that this process runs. */
  childrenOf(parentId: string): AcpHost[] {
    return [...this.hosts.values()].filter((host) => host.kind === 'child' && host.parentId === parentId && !DEAD.includes(host.status));
  }

  /** Stop the children of a session, the deepest first, and wait for them. */
  async stopChildren(parentId: string, reason: string): Promise<void> {
    await Promise.all(this.childrenOf(parentId).map((child) => this.stop(child.sessionId, reason)));
  }

  /** Called with the id of every session this manager stops through `stop`. */
  onStopped(listener: (id: string) => void): void {
    this.stopListeners.push(listener);
  }

  /** Stop one session. False when this process does not run it. */
  async stop(id: string, reason = 'user'): Promise<boolean> {
    const host = this.hosts.get(id);
    if (!host) return false;
    // The children go first, then the agents that joined, so their cards and turns are closed before the session ends.
    await this.stopChildren(id, reason === 'user' ? 'parent-stopped' : reason);
    await this.conversations.get(id)?.stopJoined(reason);
    await host.stop(reason);
    this.hosts.delete(id);
    this.conversations.delete(id);
    for (const listener of this.stopListeners) listener(id);
    return true;
  }

  async stopAll(reason = 'server-stop'): Promise<void> {
    await Promise.all([...this.hosts.keys()].map((id) => this.stop(id, reason)));
  }

  /** Wake the host that waits for a card, after another part of this process answered it in the database. */
  wake(permissionId: string): void {
    for (const conversation of this.conversations.values()) for (const host of conversation.allHosts()) host.wake(permissionId);
  }

  killAllSync(): void {
    for (const conversation of this.conversations.values()) for (const host of conversation.allHosts()) host.killSync();
  }

  /**
   * Ends the sessions when the process is told to stop, and kills the agents when it exits anyway. A signal handler replaces
   * the default exit, so after the sessions are stopped the signal is sent again with the handler removed.
   */
  private installShutdownHooks(): void {
    if (this.hooked) return;
    this.hooked = true;
    process.on('exit', () => this.killAllSync());
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      const handler = () => {
        process.off(signal, handler);
        const give = setTimeout(() => process.kill(process.pid, signal), 4000);
        give.unref();
        void this.stopAll().finally(() => process.kill(process.pid, signal));
      };
      process.on(signal, handler);
    }
  }
}

const KEY = Symbol.for('acc.acp.manager');
type Holder = { [KEY]?: AcpManager };

/** One manager per server process, kept across dev hot reloads. */
export function sharedAcpManager(): AcpManager {
  const holder = globalThis as unknown as Holder;
  return (holder[KEY] ??= new AcpManager());
}
