import { chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, writeSync } from 'node:fs';
import path from 'node:path';
import {
  closeDatabase,
  finishSmartRun,
  getSmartRun,
  insertSmartRun,
  listSmartRuns,
  newRunId,
  updateSmartRun,
  type AccDatabase,
  type RunRequester,
  type SmartRun,
} from '@acc/db';
import { openAcpDatabase } from '../acp-database.js';
import { PathOutsideError, isInside, resolveInside } from '../pathGuard.js';
import { failureBlock } from './block.js';
import { timeoutOf, type RunCommand } from './detect.js';
import { isAlive, killCommand, killCommandSync, spawnGroup, type GroupRun } from './group.js';
import { pickPort } from './ports.js';
import { RingBuffer } from './ring.js';

/*
 * Starts, watches and stops the commands of a session. The process that starts a run owns it: it keeps the output in memory,
 * writes the log file and records the end in `session_runs`. Any other process (the dashboard looking at a run the agent started
 * through MCP) reads the log file and stops the run by its process group, as long as the owner is still alive.
 */

/** Log files stop growing at this size; the run goes on. */
const LOG_CAP_BYTES = 50 * 1024 * 1024;
/** Most of the log a process that does not own the run reads back. */
const READ_BACK_BYTES = 2 * 1024 * 1024;
const PAGE_LINES = 1000;
const URL_PATTERN = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d{2,5}[^\s"'<>)]*/i;

export interface RunManagerOptions {
  /** `ACC_HOME`: logs go to `<accHome>/runs/<session>/<run>.log`. */
  accHome: string;
  dbFile: string;
  /** Seconds-to-kill after SIGTERM, in ms. */
  graceMs?: number;
  now?: () => number;
}

export interface StartRun {
  sessionId: string;
  /** The session folder. The command's own folder is taken from it and must stay inside. */
  cwd: string;
  command: RunCommand;
  requestedBy: RunRequester;
  /** Called once when the run ends, in the owning process. */
  onFinish?: (run: SmartRun) => void;
}

export interface OutputPage {
  lines: string[];
  /** Ask with this next time. */
  next: number;
  /** The unfinished last line. */
  partial: string;
  /** True when `lines` replaces what the reader had, false when it continues it. */
  reset: boolean;
}

interface Handle {
  run: GroupRun;
  ring: RingBuffer;
  fd: number;
  written: number;
  port: number | null;
  stopRequested: boolean;
  timedOut: boolean;
  timer: NodeJS.Timeout | null;
  sawUrl: boolean;
}

export class RunManager {
  private readonly handles = new Map<string, Handle>();
  private readonly rings = new Map<string, RingBuffer>();
  private readonly reserved = new Set<number>();
  private readonly now: () => number;

  constructor(private readonly options: RunManagerOptions) {
    this.now = options.now ?? Date.now;
  }

  private withDb<T>(fn: (db: AccDatabase) => T): T {
    const db = openAcpDatabase(this.options.dbFile);
    try {
      return fn(db);
    } finally {
      closeDatabase(db);
    }
  }

  private get runsDir(): string {
    return path.join(this.options.accHome, 'runs');
  }

  /** Start a command. Throws when its folder leaves the session folder or no port is free. */
  async start(input: StartRun): Promise<SmartRun> {
    let folder: string;
    try {
      folder = resolveInside(input.cwd, input.command.cwd);
    } catch (error) {
      if (error instanceof PathOutsideError) throw new Error(`The folder of "${input.command.id}" is outside the session folder`);
      throw error;
    }
    const id = newRunId(this.now());
    let port: number | null = null;
    if (input.command.port) {
      port = await pickPort({ reserved: this.reserved });
      this.reserved.add(port);
    }
    try {
      const dir = resolveInside(this.runsDir, input.sessionId);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const logPath = path.join(dir, `${id}.log`);
      const fd = openSync(logPath, 'a', 0o600);
      try {
        chmodSync(logPath, 0o600);
      } catch {
        // Windows has no file modes.
      }
      const run = spawnGroup({ cmd: input.command.cmd, cwd: folder, env: port === null ? undefined : { PORT: String(port) } });
      if (run.pid === undefined) {
        closeSync(fd);
        throw new Error(`Could not start "${input.command.cmd}"`);
      }
      const row = this.withDb((db) =>
        insertSmartRun(db, {
          id,
          sessionId: input.sessionId,
          commandId: input.command.id,
          cmd: input.command.cmd,
          cwd: folder,
          logPath,
          pid: run.pid ?? null,
          ownerPid: process.pid,
          port,
          requestedBy: input.requestedBy,
          now: this.now(),
        })
      );
      const handle: Handle = { run, ring: new RingBuffer(), fd, written: 0, port, stopRequested: false, timedOut: false, timer: null, sawUrl: false };
      this.handles.set(id, handle);
      this.rings.set(id, handle.ring);
      run.onOutput((text) => this.onOutput(id, handle, text));
      const limit = timeoutOf(input.command);
      if (limit !== null) {
        handle.timer = setTimeout(() => {
          handle.timedOut = true;
          killCommand(run.pid as number, { graceMs: this.options.graceMs });
        }, limit);
        handle.timer.unref();
      }
      void run.exited.then((info) => this.onExit(id, handle, info, input.onFinish));
      return row;
    } catch (error) {
      if (port !== null) this.reserved.delete(port);
      throw error;
    }
  }

  private onOutput(id: string, handle: Handle, text: string): void {
    handle.ring.push(text);
    if (handle.written < LOG_CAP_BYTES) {
      try {
        handle.written += writeSync(handle.fd, text);
      } catch {
        // The log is a convenience: a full disk does not stop the run.
      }
    }
    if (!handle.sawUrl) {
      const found = URL_PATTERN.exec(text);
      if (found) {
        handle.sawUrl = true;
        try {
          this.withDb((db) => updateSmartRun(db, id, { url: found[0].replace(/[.,;]+$/, '') }));
        } catch {
          // Not recording the URL only hides a link.
        }
      }
    }
  }

  private onExit(id: string, handle: Handle, info: { code: number | null; signal: NodeJS.Signals | null }, onFinish?: (run: SmartRun) => void): void {
    if (handle.timer) clearTimeout(handle.timer);
    if (handle.port !== null) this.reserved.delete(handle.port);
    try {
      closeSync(handle.fd);
    } catch {
      // Closed already.
    }
    this.handles.delete(id);
    const status = handle.timedOut ? 'timeout' : handle.stopRequested || info.signal !== null ? 'stopped' : info.code === 0 ? 'passed' : 'failed';
    try {
      const finished = this.withDb((db) => {
        finishSmartRun(db, id, { status, exitCode: info.code, signal: info.signal, now: this.now() });
        return getSmartRun(db, id);
      });
      if (finished) onFinish?.(finished);
    } catch {
      // The database may be gone while the process shuts down.
    }
  }

  get(id: string): SmartRun | null {
    return this.withDb((db) => this.reconcile(db, getSmartRun(db, id)));
  }

  /** The runs of a session, newest first. A run whose owner process is gone is closed as stopped. */
  list(sessionId: string, limit = 50): SmartRun[] {
    return this.withDb((db) => listSmartRuns(db, sessionId, limit).map((run) => this.reconcile(db, run) as SmartRun));
  }

  private reconcile(db: AccDatabase, run: SmartRun | null): SmartRun | null {
    if (!run || run.status !== 'running' || this.handles.has(run.id)) return run;
    if (run.ownerPid !== null && isAlive(run.ownerPid)) return run;
    finishSmartRun(db, run.id, { status: 'stopped', exitCode: null, signal: null, now: this.now() });
    return getSmartRun(db, run.id);
  }

  /** True when this process runs it. */
  owns(id: string): boolean {
    return this.handles.has(id);
  }

  /**
   * Stop a run: this process kills its own group, another process's run is signalled by its pid while its owner is alive.
   * False when the run is not running.
   */
  stop(id: string): boolean {
    const handle = this.handles.get(id);
    if (handle) {
      handle.stopRequested = true;
      killCommand(handle.run.pid as number, { graceMs: this.options.graceMs });
      return true;
    }
    const run = this.get(id);
    if (!run || run.status !== 'running' || run.pid === null) return false;
    killCommand(run.pid, { graceMs: this.options.graceMs });
    return true;
  }

  /** Stop every running command of a session, for when the session ends. */
  stopSession(sessionId: string): number {
    let stopped = 0;
    for (const run of this.list(sessionId)) if (run.status === 'running' && this.stop(run.id)) stopped += 1;
    return stopped;
  }

  /** Stop the run if it runs, then start the same command again in the same folder. */
  async restart(id: string, requestedBy: RunRequester = 'user'): Promise<SmartRun> {
    const old = this.get(id);
    if (!old) throw new Error('That run no longer exists');
    if (old.status === 'running') {
      this.stop(id);
      await this.waitEnded(id, 8000);
    }
    return this.start({
      sessionId: old.sessionId,
      cwd: old.cwd,
      command: { id: old.commandId, label: old.commandId, cmd: old.cmd, cwd: '.', port: old.port !== null, source: 'run.json' },
      requestedBy,
    });
  }

  private async waitEnded(id: string, ms: number): Promise<void> {
    const end = this.now() + ms;
    while (this.now() < end) {
      if (this.get(id)?.status !== 'running') return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  /** Output of a run from line `after`. A run of another process is read back from its log file. */
  output(id: string, after: number): OutputPage | null {
    const ring = this.rings.get(id);
    if (ring && this.handles.has(id)) return this.page(ring, after);
    const run = this.get(id);
    if (!run) return null;
    if (ring) return this.page(ring, after);
    return this.readLog(run, after);
  }

  private page(ring: RingBuffer, after: number): OutputPage {
    if (after > 0 && after >= ring.first && after <= ring.total) {
      const part = ring.from(after);
      return { ...part, reset: false };
    }
    const all = ring.from(0);
    return { lines: all.lines.slice(-PAGE_LINES), next: all.next, partial: all.partial, reset: true };
  }

  private readLog(run: SmartRun, after: number): OutputPage {
    const file = path.resolve(run.logPath);
    // The path comes from the database: only a file under our own runs folder is read.
    if (!isInside(this.runsDir, file) || !existsSync(file)) return { lines: [], next: 0, partial: '', reset: true };
    const fd = openSync(file, 'r');
    try {
      const size = fstatSync(fd).size;
      if (after > 0 && after === size) return { lines: [], next: size, partial: '', reset: false };
      const length = Math.min(size, READ_BACK_BYTES);
      const buffer = Buffer.alloc(length);
      readSync(fd, buffer, 0, length, size - length);
      const ring = new RingBuffer();
      let text = buffer.toString('utf8');
      // A read that starts mid-file begins in the middle of a line.
      if (size > length) text = text.slice(text.indexOf('\n') + 1);
      ring.push(text);
      const all = ring.from(0);
      return { lines: all.lines.slice(-PAGE_LINES), next: size, partial: all.partial, reset: true };
    } finally {
      closeSync(fd);
    }
  }

  /** The last `count` lines of a run, including the unfinished one. */
  tail(id: string, count: number): string[] {
    const page = this.output(id, 0);
    if (!page) return [];
    const all = page.partial ? [...page.lines, page.partial] : page.lines;
    return all.slice(-count);
  }

  /** The block "Send to agent" puts in the composer. Null for a run that is still going, passed, or unknown. */
  failure(id: string): string | null {
    const run = this.get(id);
    if (!run || run.status === 'running' || run.status === 'passed') return null;
    return failureBlock({ cmd: run.cmd, exitCode: run.exitCode, status: run.status, lines: this.tail(id, 400) });
  }

  /** For a process that is exiting: end every group this process started. */
  killAllSync(): void {
    for (const handle of this.handles.values()) {
      handle.stopRequested = true;
      if (handle.run.pid !== undefined) killCommandSync(handle.run.pid);
    }
  }
}

const KEY = Symbol.for('acc.runs.manager');
type Holder = { [KEY]?: { manager: RunManager; key: string } };

/** One manager per server process, kept across dev hot reloads. A different ACC_HOME gives a new one. */
export function sharedRunManager(options: RunManagerOptions): RunManager {
  const holder = globalThis as unknown as Holder;
  const key = `${options.accHome}|${options.dbFile}`;
  if (holder[KEY]?.key === key) return holder[KEY].manager;
  const manager = new RunManager(options);
  holder[KEY] = { manager, key };
  process.on('exit', () => manager.killAllSync());
  return manager;
}
