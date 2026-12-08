import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { Readable, Writable } from 'node:stream';
import * as acp from '@agentclientprotocol/sdk';
import {
  AcpRecorder,
  cancelAcpPermissions,
  closeDatabase,
  createAcpPermission,
  decideAcpPermission,
  getAcpPermission,
  getResumableAcpSession,
  openDatabase,
  type AccDatabase,
  type AcpPermissionRow,
} from '@acc/db';
import { UpdateMapper, type UpdateLike } from './mapper.js';
import { PathOutsideError, resolveInside } from './pathGuard.js';
import { SessionPolicy, pickOption, type Decision, type PermissionOption, type PolicyMode, type ToolInfo } from './policy.js';
import { checkAgent } from './check.js';
import { captureStart } from './changes.js';
import { needsShell, resolveAgent } from './registry.js';

/** `starting` until the agent answered `session/new`; `running` while a prompt is in flight; `waiting_permission` while a card is open. */
export type HostState = 'starting' | 'running' | 'waiting_permission' | 'idle' | 'stopped' | 'error';

export interface McpStdio {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value: string }[];
}

export interface HostOptions {
  /** `kiro` or `cursor`. */
  agent: string;
  /** Absolute folder the session works in. Reads and writes of the agent through ACC are limited to it. */
  cwd: string;
  workspaceId: string;
  machineId: string;
  accHome: string;
  /** The git worktree this session runs in (`cwd` is its path). Recorded on the session row; `setup` is what the repo setup step printed. */
  worktree?: { path: string; branch: string; baseRef: string; baseSha: string; setup?: { command: string; output: string; ok: boolean } };
  /** Path of acc.db. The host opens its own handle and closes it when the session ends. */
  dbFile: string;
  /** ACC's own MCP server, passed in `session/new`, so the session has ACC memory and tools without per-tool config files. */
  mcpServers?: McpStdio[];
  env?: NodeJS.ProcessEnv;
  /** How often the database is read while a permission card is open and the answer may come from another process. */
  pollMs?: number;
  /** Who answers a card in this process, for the log and the audit column. Default `web`. */
  decidedBy?: string;
  /**
   * A way to answer a card in this process (the terminal prompt of `acc run`). It races with the database: whoever answers first
   * wins, and the other answer is dropped.
   */
  ask?: (card: AcpPermissionRow, signal: AbortSignal) => Promise<Decision | undefined>;
  onState?: (state: HostState) => void;
  /** One short line per thing that happens: for `acc run`. */
  onLog?: (line: string) => void;
  /** Called when a card opens or closes. The web server uses it to wake sessions that wait for the answer. */
  onPermission?: (card: AcpPermissionRow) => void;
  /** The agent's reply or thought text, one piece per message, for a terminal that shows the conversation. */
  onText?: (kind: 'reply' | 'thought', text: string) => void;
  /** Continue this ACC session (one that ended with `server-stop`) with `session/load` instead of starting a new one. */
  resume?: { sessionId: string };
  /** `side` for a side chat: a helper session next to another one, recorded as its own row with `parentSessionId`. Default `main`. */
  kind?: 'main' | 'side';
  /** The session a side chat belongs to. */
  parentSessionId?: string;
  /** `readonly` denies everything but reads inside the folder, with no card (side chats). Default `normal`. */
  policy?: PolicyMode;
  /** Stop the session by itself after this many ms with no turn running and no card open. Default: never. */
  idleMs?: number;
  /** Open a side chat row that ended before (idle stop) with a new agent session. The thread stays on the same row. */
  reuse?: { sessionId: string };
  now?: () => number;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function mapState(waiting: number, busy: boolean): HostState {
  return waiting > 0 ? 'waiting_permission' : busy ? 'running' : 'idle';
}

/**
 * One agent process and one ACP session. ACC is the client: it answers the agent's requests (permission, file read and
 * write), turns the agent's `session/update` notifications into rows of acc.db, and runs one prompt at a time.
 */
export class AcpHost {
  private state: HostState = 'starting';
  private child: ChildProcess | null = null;
  private connection: acp.ClientConnection | null = null;
  private recorder: AcpRecorder | null = null;
  private mapper: UpdateMapper | null = null;
  private policy: SessionPolicy;
  private nativeId = '';
  private busy = false;
  private stopping = false;
  private stderrTail = '';
  private readonly waiters = new Map<string, { wake: () => void; cancel: () => void }>();
  private readonly now: () => number;
  private currentPrompt: Promise<unknown> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  private constructor(private readonly options: HostOptions) {
    this.policy = new SessionPolicy(options.cwd, options.policy ?? 'normal');
    this.now = options.now ?? Date.now;
  }

  /** Start the agent and open the session. Throws, with the agent's own message, when the agent cannot start or refuses `session/new`. */
  static async start(options: HostOptions): Promise<AcpHost> {
    const host = new AcpHost(options);
    try {
      await host.open();
    } catch (error) {
      await host.stop('start-failed', 'error').catch(() => undefined);
      throw error;
    }
    return host;
  }

  get sessionId(): string {
    return this.recorder?.id ?? '';
  }

  get agentSessionId(): string {
    return this.nativeId;
  }

  get status(): HostState {
    return this.state;
  }

  get cwd(): string {
    return this.options.cwd;
  }

  get agent(): string {
    return this.options.agent;
  }

  get workspaceId(): string {
    return this.options.workspaceId;
  }

  get kind(): 'main' | 'side' {
    return this.options.kind ?? 'main';
  }

  private setState(next: HostState): void {
    if (this.state === next) return;
    if (this.state === 'stopped' || this.state === 'error') return;
    this.state = next;
    this.armIdle();
    this.options.onState?.(next);
  }

  /** A host that waits with nothing to do for `idleMs` stops itself. Any other state cancels the wait. */
  private armIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const ms = this.options.idleMs;
    if (!ms || this.state !== 'idle') return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.state === 'idle' && !this.busy) void this.stop('idle');
    }, ms);
    this.idleTimer.unref();
  }

  private log(line: string): void {
    this.options.onLog?.(line);
  }

  private async open(): Promise<void> {
    const env = { ...process.env, ...this.options.env };
    const resolved = resolveAgent(this.options.agent, env);
    // An agent with its own dependency check (`hermes acp --check`) is checked first, so a missing extra gives a clear message.
    const check = await checkAgent(resolved, { env });
    if (check && !check.ok) {
      const hint = resolved.spec.setupHint ? `\n${resolved.spec.setupHint}` : '';
      throw new Error(`${resolved.spec.label} is not ready: \`${[resolved.command, ...(resolved.check ?? [])].join(' ')}\` failed.\n${check.output}${hint}`);
    }
    const child = spawn(resolved.command, resolved.args, { cwd: this.options.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], shell: needsShell(resolved.command) });
    this.child = child;
    child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrTail = (this.stderrTail + chunk.toString('utf8')).slice(-2000);
    });
    const spawned = deferred<void>();
    child.once('spawn', () => spawned.resolve());
    child.once('error', (error) => {
      this.stderrTail += `\n${error.message}`;
      spawned.resolve();
    });
    await spawned.promise;
    if (child.pid === undefined) throw new Error(`Could not start ${resolved.command}: ${this.stderrTail.trim() || 'spawn failed'}`);
    this.log(`${resolved.spec.label}: started ${resolved.command} ${resolved.args.join(' ')} (pid ${child.pid})`);

    const stream = acp.ndJsonStream(Writable.toWeb(child.stdin!), Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>);
    const app = acp
      .client({ name: 'acc' })
      .onNotification(acp.methods.client.session.update, ({ params }) => this.onUpdate(params.sessionId, params.update as unknown as UpdateLike))
      .onRequest(acp.methods.client.session.requestPermission, ({ params, signal }) => this.onPermission(params, signal))
      .onRequest(acp.methods.client.fs.readTextFile, ({ params }) => this.readFile(params))
      .onRequest(acp.methods.client.fs.writeTextFile, ({ params }) => this.writeFile(params));
    const connection = app.connect(stream);
    this.connection = connection;
    void connection.closed.then(() => this.onClosed());
    child.once('exit', (code, signal) => {
      if (!this.stopping && this.state !== 'stopped' && this.state !== 'error') this.onExit(code, signal);
    });

    const init = await connection.agent.request(acp.methods.agent.initialize, {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
      clientInfo: { name: 'acc', version: '0.1.0' },
    });
    const sessionRequest = { cwd: this.options.cwd, mcpServers: (this.options.mcpServers ?? []) as acp.McpServer[] };
    // A failed first call is retried once after signing in, for both `session/new` and `session/load`.
    const withLogin = async <T>(call: () => Promise<T>): Promise<T> => {
      const hint = resolved.spec.setupHint ? ` ${resolved.spec.setupHint}` : '';
      try {
        return await call();
      } catch (error) {
        const method = init.authMethods?.[0];
        if (!method) throw this.describe(error, hint);
        this.log(`${resolved.spec.label}: signing in with ${method.name}`);
        try {
          await connection.agent.request(acp.methods.agent.authenticate, { methodId: method.id });
        } catch (authError) {
          // A terminal sign-in (Hermes' `--setup`) is something the person runs, not a call ACC can make.
          throw this.describe(authError, hint);
        }
        try {
          return await call();
        } catch (retryError) {
          throw this.describe(retryError, hint);
        }
      }
    };
    let created: { sessionId: string; modes?: acp.NewSessionResponse['modes']; models?: unknown };
    const db = openDatabase(this.options.dbFile);
    const resumeId = this.options.resume?.sessionId;
    const reuseId = this.options.reuse?.sessionId;
    if (reuseId) {
      // A side chat that ended: a new agent session, the same row and thread.
      try {
        created = await withLogin(() => connection.agent.request(acp.methods.agent.session.new, sessionRequest));
      } catch (error) {
        closeDatabase(db);
        throw error;
      }
      this.recorder = AcpRecorder.reuse(db, this.options.accHome, reuseId, created.sessionId, this.now());
      if (!this.recorder) {
        closeDatabase(db);
        throw new Error('This side chat cannot be reopened');
      }
    } else if (resumeId) {
      const old = getResumableAcpSession(db, resumeId);
      if (!old) {
        closeDatabase(db);
        throw new Error('This session cannot be resumed: it did not end because the server stopped');
      }
      if (!init.agentCapabilities?.loadSession) {
        closeDatabase(db);
        throw new Error(`${resolved.spec.label} does not support resuming a session`);
      }
      // The agent replays the whole conversation as `session/update` notifications before it answers. The mapper does not exist
      // yet, so the replay is dropped: those rows are already in the database.
      try {
        await withLogin(() => connection.agent.request(acp.methods.agent.session.load, { ...sessionRequest, sessionId: old.nativeId }));
      } catch (error) {
        closeDatabase(db);
        throw error;
      }
      created = { sessionId: old.nativeId };
      this.recorder = AcpRecorder.resume(db, this.options.accHome, resumeId, this.now());
    } else {
      try {
        created = await withLogin(() => connection.agent.request(acp.methods.agent.session.new, sessionRequest));
      } catch (error) {
        closeDatabase(db);
        throw error;
      }
      // HEAD and the files already changed, so the Changes panel can tell the agent's edits from the person's. A folder that
      // is not a git repository, or a git that fails, just leaves the record empty.
      const side = this.kind === 'side';
      const start = side ? null : await captureStart(this.options.cwd);
      this.recorder = AcpRecorder.start(db, this.options.accHome, {
        ...(start ? { start } : {}),
        ...(side ? { kind: 'side' as const, ...(this.options.parentSessionId ? { parentSessionId: this.options.parentSessionId } : {}) } : {}),
        workspaceId: this.options.workspaceId,
        machineId: this.options.machineId,
        target: resolved.spec.target,
        nativeId: created.sessionId,
        cwd: this.options.cwd,
        ...(this.options.worktree
          ? {
              worktree: {
                path: this.options.worktree.path,
                branch: this.options.worktree.branch,
                baseRef: this.options.worktree.baseRef,
                baseSha: this.options.worktree.baseSha,
              },
            }
          : {}),
        mode: created.modes?.currentModeId ?? null,
        model: (created as { models?: { currentModelId?: string } }).models?.currentModelId ?? null,
        now: this.now(),
      });
    }
    this.nativeId = created.sessionId;
    if (!this.recorder) {
      closeDatabase(db);
      throw new Error('The session could not be reopened: another process may have resumed it');
    }
    const setup = this.options.worktree?.setup;
    if (setup && !resumeId && !reuseId) this.recorder.setup(setup.command, setup.output, setup.ok);
    this.mapper = new UpdateMapper(
      {
        reply: (text, now) => {
          this.recorder?.reply(text, now);
          this.options.onText?.('reply', text);
        },
        thought: (text, now) => {
          this.recorder?.thought(text, now);
          this.options.onText?.('thought', text);
        },
        toolStart: (step, now) => this.recorder?.toolStart(step, now),
        tool: (step, now) => this.recorder?.tool(step, now),
      },
      this.now
    );
    this.setState('idle');
    this.log(`session ${this.recorder.id} ready in ${this.options.cwd}`);
  }

  private describe(error: unknown, hint = ''): Error {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'object' && error !== null && 'message' in error
          ? String((error as { message: unknown }).message)
          : String(error);
    const tail = this.stderrTail.trim();
    return new Error(`${tail && !message.includes(tail) ? `${message}\n${tail}` : message}${hint ? `\n${hint.trim()}` : ''}`);
  }

  /* ------------------------------------------------------------------------------------------- agent to client */

  private onUpdate(sessionId: string, update: UpdateLike): void {
    if (sessionId !== this.nativeId || !this.mapper) return;
    this.mapper.update(update);
    if (update.sessionUpdate === 'tool_call' && update.title) this.log(`${update.kind ?? 'tool'}: ${update.title}`);
  }

  private async onPermission(params: acp.RequestPermissionRequest, signal: AbortSignal): Promise<acp.RequestPermissionResponse> {
    const recorder = this.recorder;
    const mapper = this.mapper;
    if (!recorder || !mapper || params.sessionId !== this.nativeId) return { outcome: { outcome: 'cancelled' } };
    mapper.flush();
    const call = params.toolCall;
    const info: ToolInfo = mapper.info(call.toolCallId, { title: call.title, kind: call.kind, rawInput: call.rawInput, locations: call.locations });
    const options = params.options.map((option) => ({ optionId: option.optionId, name: option.name, kind: option.kind })) as PermissionOption[];
    const title = call.title ?? info.title ?? call.toolCallId;
    const detail = info.command ?? info.paths[0] ?? null;
    const verdict = this.policy.evaluate(info);
    const choose = (decision: Decision): acp.RequestPermissionResponse => {
      const option = pickOption(options, decision);
      return option ? { outcome: { outcome: 'selected' as const, optionId: option.optionId } } : { outcome: { outcome: 'cancelled' as const } };
    };

    if (verdict.action === 'deny') {
      // A read-only session never shows a card: the call is refused and kept as an answered row for the record, which the cards list hides.
      createAcpPermission(recorder.db, {
        sessionId: recorder.id,
        toolCallId: call.toolCallId,
        title,
        kind: info.kind ?? null,
        detail,
        options,
        decided: { decision: 'reject', by: 'policy' },
        now: this.now(),
      });
      this.log(`denied: ${title} (${verdict.reason})`);
      return choose('reject');
    }

    if (verdict.action === 'allow') {
      createAcpPermission(recorder.db, {
        sessionId: recorder.id,
        toolCallId: call.toolCallId,
        title,
        kind: info.kind ?? null,
        detail,
        options,
        decided: { decision: 'allow_once', by: verdict.reason.startsWith('always') ? 'session' : 'policy' },
        now: this.now(),
      });
      return choose('allow_once');
    }

    const id = createAcpPermission(recorder.db, {
      sessionId: recorder.id,
      toolCallId: call.toolCallId,
      title,
      kind: info.kind ?? null,
      detail,
      options,
      now: this.now(),
    });
    const card = getAcpPermission(recorder.db, id)!;
    this.log(`waiting for approval: ${title} (${verdict.reason})`);
    this.options.onPermission?.(card);
    const decision = await this.waitForDecision(id, card, signal);
    const finished = getAcpPermission(recorder.db, id);
    if (finished) this.options.onPermission?.(finished);
    if (!decision) return { outcome: { outcome: 'cancelled' } };
    if (decision === 'allow_session') this.policy.remember(info);
    this.log(`${decision === 'reject' ? 'rejected' : decision === 'allow_session' ? 'always allowed' : 'allowed'}: ${title}`);
    return choose(decision);
  }

  private refreshState(): void {
    const recorder = this.recorder;
    const waiting = recorder ? this.waiters.size : 0;
    this.setState(mapState(waiting, this.busy));
  }

  /**
   * Wait until the card is answered. The answer can come from this process (`wake` after a web action, or the `ask` prompt) or
   * from another one that wrote the database row, which the poll finds. No timeout: a card waits for a person.
   */
  private async waitForDecision(id: string, card: AcpPermissionRow, signal: AbortSignal): Promise<Decision | undefined> {
    const recorder = this.recorder!;
    const outcome = deferred<Decision | undefined>();
    const abort = new AbortController();
    const read = (): boolean => {
      const row = getAcpPermission(recorder.db, id);
      if (!row) {
        outcome.resolve(undefined);
        return true;
      }
      if (row.status === 'pending') return false;
      outcome.resolve(row.status === 'cancelled' ? undefined : (row.decision ?? undefined));
      return true;
    };
    this.waiters.set(id, { wake: read, cancel: () => outcome.resolve(undefined) });
    this.refreshState();
    const timer = setInterval(read, this.options.pollMs ?? 400);
    const onAbort = () => {
      decideCancelled();
      outcome.resolve(undefined);
    };
    const decideCancelled = () => {
      try {
        cancelAcpPermissions(recorder.db, recorder.id, 'agent', this.now());
      } catch {
        // The database may be closing: the card is closed with the session anyway.
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (this.options.ask) {
      void this.options
        .ask(card, abort.signal)
        .then((answer) => {
          if (!answer) return;
          // The terminal answered. If the web (or another process) got there first, the row says so and wins.
          decideAcpPermission(recorder.db, id, answer, this.options.decidedBy ?? 'cli', this.now());
          read();
        })
        .catch(() => undefined);
    }
    read();
    try {
      return await outcome.promise;
    } finally {
      clearInterval(timer);
      abort.abort();
      signal.removeEventListener('abort', onAbort);
      this.waiters.delete(id);
      this.refreshState();
    }
  }

  /** Ask the host to look at a card again now instead of at the next poll. Called after a web action answered it. */
  wake(permissionId: string): void {
    this.waiters.get(permissionId)?.wake();
  }

  /** Answer a card of this session from this process. False when it was already answered. */
  decide(permissionId: string, decision: Decision, by = this.options.decidedBy ?? 'web'): boolean {
    const recorder = this.recorder;
    if (!recorder) return false;
    const done = decideAcpPermission(recorder.db, permissionId, decision, by, this.now());
    this.wake(permissionId);
    return done;
  }

  private readFile(params: acp.ReadTextFileRequest): acp.ReadTextFileResponse {
    const file = this.guard(params.path);
    const text = readFileSync(file, 'utf8');
    if (!params.line && !params.limit) return { content: text };
    const lines = text.split('\n');
    const from = Math.max(0, (params.line ?? 1) - 1);
    return { content: lines.slice(from, params.limit ? from + params.limit : undefined).join('\n') };
  }

  private writeFile(params: acp.WriteTextFileRequest): acp.WriteTextFileResponse {
    if (this.policy.readonly) throw new acp.RequestError(-32000, 'This side chat is read-only: it cannot write files');
    writeFileSync(this.guard(params.path), params.content);
    return {};
  }

  private guard(target: string): string {
    try {
      return resolveInside(this.options.cwd, target);
    } catch (error) {
      if (error instanceof PathOutsideError) throw new acp.RequestError(-32602, error.message);
      throw error;
    }
  }

  /* ------------------------------------------------------------------------------------------- client to agent */

  /** Send one prompt and wait for the end of the turn. Resolves with the ACP stop reason. One prompt at a time. */
  async prompt(text: string, options: { context?: string } = {}): Promise<string> {
    const recorder = this.recorder;
    const connection = this.connection;
    const mapper = this.mapper;
    if (!recorder || !connection || !mapper) throw new Error('The session is not open');
    if (this.state === 'stopped' || this.state === 'error') throw new Error(`The session is ${this.state}`);
    if (this.busy) throw new Error('The agent is still working on the last prompt');
    this.busy = true;
    recorder.prompt(text, this.now());
    this.refreshState();
    // The context (the seed of a side chat) goes to the agent in front of the question. The row records only the question.
    const sent = options.context?.trim() ? `${options.context.trim()}\n\nQuestion: ${text}` : text;
    const run = connection.agent.request(acp.methods.agent.session.prompt, { sessionId: this.nativeId, prompt: [{ type: 'text', text: sent }] });
    this.currentPrompt = run;
    try {
      const response = await run;
      mapper.endTurn();
      recorder.stop(response.stopReason, this.now());
      this.log(`turn ended: ${response.stopReason}`);
      return response.stopReason;
    } catch (error) {
      const failure = this.describe(error);
      try {
        mapper.endTurn();
        if (this.stopping) recorder.stop('cancelled', this.now());
        else recorder.error(failure.message, this.now());
      } catch {
        // The session was closed under us by a stop; the stop already wrote the end.
      }
      throw failure;
    } finally {
      this.busy = false;
      this.currentPrompt = null;
      this.refreshState();
    }
  }

  /** Ask the agent to stop the turn in progress. The session stays open. */
  async cancel(): Promise<void> {
    if (!this.connection || !this.busy) return;
    await this.connection.agent.notify(acp.methods.agent.session.cancel, { sessionId: this.nativeId });
    for (const waiter of this.waiters.values()) waiter.cancel();
  }

  private onExit(code: number | null, signal: NodeJS.Signals | null): void {
    const detail = this.stderrTail.trim().split('\n').slice(-3).join(' | ');
    const reason = `agent exited${code === null ? '' : ` with code ${code}`}${signal ? ` (${signal})` : ''}${detail ? `: ${detail}` : ''}`;
    this.log(reason);
    this.finish('agent-exit', 'error', reason);
  }

  private onClosed(): void {
    if (this.stopping || this.state === 'stopped' || this.state === 'error') return;
    this.finish('connection-closed', 'error', 'The connection to the agent closed');
  }

  private finish(reason: string, status: 'ended' | 'error', message?: string): void {
    const recorder = this.recorder;
    for (const waiter of this.waiters.values()) waiter.cancel();
    if (recorder) {
      try {
        cancelAcpPermissions(recorder.db, recorder.id, 'stop', this.now());
        this.mapper?.endTurn();
        if (message && status === 'error') recorder.error(message, this.now());
        recorder.end(reason, this.now(), status);
      } catch {
        // The database may be closed by a racing stop; the first one wins.
      }
    }
    this.setState(status === 'error' ? 'error' : 'stopped');
    this.state = status === 'error' ? 'error' : 'stopped';
    this.closeResources();
  }

  private closeResources(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    try {
      this.connection?.close();
    } catch {
      // Already closed.
    }
    this.killChild();
    if (this.recorder) {
      try {
        closeDatabase(this.recorder.db);
      } catch {
        // Closed by an earlier call.
      }
    }
  }

  private killChild(): void {
    const child = this.child;
    if (!child || child.exitCode !== null || child.killed) return;
    child.kill('SIGTERM');
    const hard = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 2000);
    hard.unref();
  }

  /** Stop the session: cancel the turn, close every open card, end the process, mark the session stopped. Safe to call twice. */
  async stop(reason = 'user', status: 'ended' | 'error' = 'ended'): Promise<void> {
    if (this.stopping || this.state === 'stopped' || this.state === 'error') return;
    this.stopping = true;
    if (this.busy && this.connection) {
      try {
        await this.connection.agent.notify(acp.methods.agent.session.cancel, { sessionId: this.nativeId });
      } catch {
        // The agent is gone already.
      }
    }
    for (const waiter of this.waiters.values()) waiter.cancel();
    if (this.currentPrompt) await Promise.race([this.currentPrompt.catch(() => undefined), sleep(1500)]);
    this.finish(reason, status);
  }

  /** Synchronous kill for a process that is exiting: no await is possible there. */
  killSync(): void {
    if (this.state === 'stopped' || this.state === 'error') return;
    this.stopping = true;
    try {
      if (this.recorder) {
        cancelAcpPermissions(this.recorder.db, this.recorder.id, 'stop', this.now());
        this.recorder.end('server-stop', this.now());
      }
    } catch {
      // Best effort: the ingest closes sessions that stay open.
    }
    this.state = 'stopped';
    const child = this.child;
    if (child && child.exitCode === null) child.kill('SIGKILL');
  }
}

export type { AccDatabase };
