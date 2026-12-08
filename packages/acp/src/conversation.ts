import { composeHandoffPrompt } from '@acc/db';
import { AGENTS, isAgentId } from './registry.js';
import { AcpHost, type HostOptions, type HostState, type ModelOption } from './host.js';

/**
 * One ACC session with one or more agents. The agent that started it is the first member; any other agent joins when a message is
 * sent to it (one agent process each, created on first use, all in the same folder). The conversation decides when a message may
 * run:
 *
 * - An agent works on one message at a time.
 * - Only one message that may change files runs at a time, whichever agent it goes to. A second one waits, and `snapshot()` says
 *   who it waits for. A read-only message (ACC refuses every change and command it asks for) runs next to anything.
 * - Before a message reaches an agent that missed turns, the handoff block is put in front of it (`AcpHost.handoffBlock`). The block
 *   is built when the message starts, after any wait, so it holds the turns that ran in the meantime.
 */

export interface SendInput {
  /** The agent that answers. Default: the one that answered last. */
  agent?: string;
  text: string;
  /** Model to ask the agent for before this message, when it offers a choice. */
  model?: string;
  /** Refuse every change and command of this message, so it needs no turn of its own. */
  readOnly?: boolean;
}

export interface SendResult {
  agent: string;
  /** True when the message waits for another agent's turn to end. */
  queued: boolean;
  /** The agent whose turn it waits for. */
  waitingFor: string | null;
  /** Settles with the ACP stop reason when the turn ends; rejects when the turn fails or is dropped. */
  done: Promise<string>;
}

export interface MemberState {
  agent: string;
  label: string;
  state: HostState;
  model: string | null;
  models: ModelOption | null;
  /** False for the agent that started the session. */
  joined: boolean;
  /** True while its turn is read-only. */
  working: boolean;
}

export interface ConversationSnapshot {
  /** The agent that answered last: the picker starts on it. */
  last: string;
  /** The agent whose write turn is running. */
  writer: string | null;
  members: MemberState[];
  queue: { agent: string; waitingFor: string | null }[];
  /** True from the moment a message is accepted until its turn ends, including the short step before the agent gets it. */
  busy: boolean;
}

interface Entry {
  agent: string;
  text: string;
  model?: string;
  readOnly: boolean;
  started: boolean;
  resolve: (reason: string) => void;
  reject: (error: Error) => void;
}

const labelOf = (agent: string): string => AGENTS[agent]?.label ?? agent;
const DEAD: HostState[] = ['stopped', 'error'];

export type HostFactory = (agent: string) => HostOptions;

/**
 * Called before a message that may change files reaches its agent. It resolves, possibly later, with a function that ends the hold
 * (or null when nothing is held). Sessions that share one folder use it to take turns writing: see `WriteGate`.
 */
export type WriteGate = (cwd: string) => Promise<(() => void) | null>;

export interface ConversationOptions {
  gate?: WriteGate;
}

export class Conversation {
  private readonly hosts = new Map<string, AcpHost>();
  private readonly starting = new Map<string, Promise<AcpHost>>();
  private entries: Entry[] = [];
  private writer: Entry | null = null;
  private lastAgent: string;
  private stopped = false;

  constructor(
    readonly primary: AcpHost,
    private readonly options: ConversationOptions = {}
  ) {
    this.lastAgent = primary.agent;
    this.hosts.set(primary.agent, primary);
  }

  get sessionId(): string {
    return this.primary.sessionId;
  }

  /** The running host of an agent, when there is one. */
  host(agent: string): AcpHost | undefined {
    const host = this.hosts.get(agent);
    return host && !DEAD.includes(host.status) ? host : undefined;
  }

  /** Every agent process of the session, the first agent's included. */
  allHosts(): AcpHost[] {
    return [...this.hosts.values()];
  }

  /** The agent processes that joined, not the one that started the session. */
  joinedHosts(): AcpHost[] {
    return [...this.hosts.values()].filter((host) => host !== this.primary);
  }

  private async hostFor(agent: string, open: HostFactory | undefined): Promise<AcpHost> {
    const known = this.host(agent);
    if (known) return known;
    const pending = this.starting.get(agent);
    if (pending) return pending;
    if (!open) throw new Error(`${labelOf(agent)} is not part of this session and cannot be started here`);
    const start = AcpHost.start({ ...open(agent), agent, join: { sessionId: this.sessionId } }).then(
      (host) => {
        this.starting.delete(agent);
        if (this.stopped) {
          void host.stop('server-stop');
          throw new Error('The session was stopped');
        }
        this.hosts.set(agent, host);
        return host;
      },
      (error: unknown) => {
        this.starting.delete(agent);
        throw error;
      }
    );
    this.starting.set(agent, start);
    return start;
  }

  /**
   * Send a message to an agent. Starts the agent first when it has not taken part yet. Returns as soon as the message is accepted
   * (running or queued); `done` settles when its turn ends.
   */
  async send(input: SendInput, open?: HostFactory): Promise<SendResult> {
    if (this.stopped) throw new Error('The session was stopped');
    const agent = input.agent ?? this.lastAgent;
    if (!isAgentId(agent)) throw new Error(`Unknown agent "${agent}"`);
    const text = input.text.trim();
    if (!text) throw new Error('Write a message first');
    this.assertFree(agent);
    const host = await this.hostFor(agent, open);
    // Another message may have been accepted for this agent while its process started.
    this.assertFree(agent);
    if (host.working) throw new Error(`${labelOf(agent)} is still working on the last message`);

    let resolve!: (reason: string) => void;
    let reject!: (error: Error) => void;
    const done = new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // A caller that does not wait for `done` must not make a failed turn an unhandled rejection.
    done.catch(() => undefined);
    const entry: Entry = { agent, text, ...(input.model ? { model: input.model } : {}), readOnly: input.readOnly === true, started: false, resolve, reject };
    this.entries.push(entry);
    this.lastAgent = agent;
    this.pump();
    return { agent, queued: !entry.started, waitingFor: entry.started ? null : this.waitingFor(entry), done };
  }

  private assertFree(agent: string): void {
    if (this.entries.some((entry) => entry.agent === agent)) throw new Error(`${labelOf(agent)} is still working on the last message`);
  }

  /** The agent a waiting entry waits for: the one writing now, or the one ahead of it in the line. */
  private waitingFor(entry: Entry): string | null {
    if (this.writer && this.writer !== entry) {
      const ahead = this.entries.filter((other) => !other.started && !other.readOnly);
      const at = ahead.indexOf(entry);
      return at > 0 ? ahead[at - 1]!.agent : this.writer.agent;
    }
    return null;
  }

  /** Start every message that may start now. */
  private pump(): void {
    for (const entry of this.entries) {
      if (entry.started) continue;
      if (entry.readOnly) {
        this.begin(entry);
        continue;
      }
      if (this.writer) continue;
      this.begin(entry);
    }
  }

  private begin(entry: Entry): void {
    entry.started = true;
    if (!entry.readOnly) this.writer = entry;
    void this.run(entry);
  }

  private async run(entry: Entry): Promise<void> {
    const host = this.hosts.get(entry.agent);
    let release: (() => void) | null = null;
    try {
      if (!host || DEAD.includes(host.status)) throw new Error(`${labelOf(entry.agent)} is not running`);
      // The message waits here for the other sessions that write in the same folder; the agent has not been told anything yet.
      if (!entry.readOnly && this.options.gate) release = await this.options.gate(host.cwd);
      if (DEAD.includes(host.status)) throw new Error(`${labelOf(entry.agent)} is not running`);
      if (entry.model) await host.setModel(entry.model).catch(() => undefined);
      const block = await host.handoffBlock();
      // Only this line sends the message: a message leaves the queue exactly once, here.
      const reason = await host.prompt(composeHandoffPrompt(block, entry.text), {
        record: entry.text,
        ...(block ? { handoff: Buffer.byteLength(block) } : {}),
        ...(entry.readOnly ? { readOnly: true } : {}),
      });
      entry.resolve(reason);
    } catch (error) {
      entry.reject(error instanceof Error ? error : new Error(String(error)));
    } finally {
      release?.();
      this.entries = this.entries.filter((item) => item !== entry);
      if (this.writer === entry) this.writer = null;
      this.pump();
    }
  }

  /** Cancel the turns in progress and drop the messages that wait. The session stays open. */
  async cancel(): Promise<void> {
    const waiting = this.entries.filter((entry) => !entry.started);
    this.entries = this.entries.filter((entry) => entry.started);
    for (const entry of waiting) entry.reject(new Error('Cancelled before it started'));
    await Promise.all(this.allHosts().map((host) => host.cancel()));
  }

  /** The agent processes that joined are stopped first; the one that started the session is stopped by its manager afterwards. */
  async stopJoined(reason = 'user'): Promise<void> {
    this.stopped = true;
    const waiting = this.entries.filter((entry) => !entry.started);
    this.entries = this.entries.filter((entry) => entry.started);
    for (const entry of waiting) entry.reject(new Error('The session was stopped'));
    const starting = [...this.starting.values()].map((start) => start.catch(() => undefined));
    await Promise.all(starting);
    await Promise.all(this.joinedHosts().map((host) => host.stop(reason)));
  }

  snapshot(): ConversationSnapshot {
    const members = [...this.hosts.values()].map((host) => ({
      agent: host.agent,
      label: labelOf(host.agent),
      state: host.status,
      model: host.model,
      models: host.models,
      joined: host !== this.primary,
      working: host.working,
    }));
    return {
      last: this.lastAgent,
      writer: this.writer?.agent ?? null,
      members,
      queue: this.entries.filter((entry) => !entry.started).map((entry) => ({ agent: entry.agent, waitingFor: this.waitingFor(entry) })),
      busy: this.entries.length > 0,
    };
  }
}
