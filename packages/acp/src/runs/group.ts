import { spawn, type ChildProcess } from 'node:child_process';

/*
 * One command and everything it starts, as a unit. On macOS and Linux the command leads its own process group, so one signal to
 * the group ends it with its children. On Windows there are no groups: `taskkill /T` walks the tree of the pid.
 */

const WINDOWS = process.platform === 'win32';

export interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface GroupRun {
  pid: number | undefined;
  child: ChildProcess;
  onOutput(listener: (text: string) => void): void;
  /** Resolves once the process ended and its output was read. */
  exited: Promise<ExitInfo>;
}

export interface SpawnOptions {
  cmd: string;
  cwd: string;
  env?: Record<string, string>;
}

/** Start a command through the shell, as its own process group. */
export function spawnGroup(options: SpawnOptions): GroupRun {
  const child = spawn(options.cmd, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    shell: true,
    detached: !WINDOWS,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const listeners: ((text: string) => void)[] = [];
  const feed = (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    for (const listener of listeners) listener(text);
  };
  child.stdout?.on('data', feed);
  child.stderr?.on('data', feed);
  const exited = new Promise<ExitInfo>((resolve) => {
    let info: ExitInfo | null = null;
    const finish = () => info && resolve(info);
    child.once('error', (error) => {
      feed(Buffer.from(`${error.message}\n`));
      info ??= { code: 127, signal: null };
      finish();
    });
    child.once('exit', (code, signal) => {
      info = { code, signal };
      // A grandchild may keep the pipes open after the shell is gone: wait briefly for the last output, not for ever.
      const timer = setTimeout(finish, 400);
      timer.unref();
      child.once('close', () => {
        clearTimeout(timer);
        finish();
      });
    });
  });
  return { pid: child.pid, child, onOutput: (listener) => listeners.push(listener), exited };
}

export const waitExit = (run: GroupRun): Promise<ExitInfo> => run.exited;

/** True when a process with this pid exists (and may be signalled by us, or by someone else). */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export const taskkillArgs = (pid: number): string[] => ['/pid', String(pid), '/T', '/F'];

export interface KillOptions {
  /** How long the group has to end after SIGTERM before it is killed. */
  graceMs?: number;
}

/**
 * End the process group led by `pid`: SIGTERM first, SIGKILL for whatever is still there after the grace period. It only
 * signals this one group, never a process outside it.
 */
export function killCommand(pid: number, options: KillOptions = {}): void {
  if (!Number.isInteger(pid) || pid <= 1) return;
  if (WINDOWS) {
    spawn('taskkill', taskkillArgs(pid), { windowsHide: true, stdio: 'ignore' }).once('error', () => undefined);
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    return;
  }
  const timer = setTimeout(() => {
    if (!groupAlive(pid)) return;
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // Ended between the check and the signal.
    }
  }, options.graceMs ?? 3000);
  timer.unref();
}

/** Kill at once, for a process that is exiting and cannot wait for a grace period. */
export function killCommandSync(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 1) return;
  if (WINDOWS) {
    spawn('taskkill', taskkillArgs(pid), { windowsHide: true, stdio: 'ignore' }).once('error', () => undefined);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}
