import { Conversation } from './conversation.js';
import { AcpHost, type HostOptions, type HostState } from './host.js';

export interface HostSummary {
  id: string;
  agent: string;
  cwd: string;
  workspaceId: string;
  state: HostState;
  kind: 'main' | 'side';
}

/**
 * The sessions one process runs. The web server keeps one for its lifetime (sessions go on when a browser tab closes, and end
 * when the server shuts down); `acc run` makes its own for the single session it runs.
 */
export class AcpManager {
  private readonly hosts = new Map<string, AcpHost>();
  private readonly conversations = new Map<string, Conversation>();
  private hooked = false;

  async start(options: HostOptions): Promise<AcpHost> {
    this.installShutdownHooks();
    const made: { conversation?: Conversation } = {};
    const host = await AcpHost.start({
      ...options,
      onState: (state) => {
        options.onState?.(state);
        // The agent that started the session is gone, so the session is over: the agents that joined do not outlive it.
        if (state === 'stopped' || state === 'error') void made.conversation?.stopJoined('session-ended').catch(() => undefined);
      },
    });
    made.conversation = new Conversation(host);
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
    }));
  }

  /** Stop one session. False when this process does not run it. */
  async stop(id: string, reason = 'user'): Promise<boolean> {
    const host = this.hosts.get(id);
    if (!host) return false;
    // The agents that joined go first, so their cards and turns are closed before the session ends.
    await this.conversations.get(id)?.stopJoined(reason);
    await host.stop(reason);
    this.hosts.delete(id);
    this.conversations.delete(id);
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
