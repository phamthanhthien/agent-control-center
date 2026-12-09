import { homedir } from 'node:os';
import path from 'node:path';
import { detectCommands, RunManager } from '@acc/acp/runs';
import {
  cancelAcpPermission,
  closeDatabase,
  createAcpPermission,
  findOpenAcpSessionByCwd,
  getAcpPermission,
  openDatabase,
  type AccDatabase,
  type SmartRun,
} from '@acc/db';
import { redactText } from '@acc/hooks-runtime';

/*
 * `run_command` and `read_run_output`: the agent asks ACC to run one of the repo's commands (test, lint, dev server) and to read
 * the output. Running a command is as risky as any shell command, so it goes through the same approval card: the card is a row of
 * `acp_permissions` that the dashboard answers. The session is found from `ACC_SESSION_CWD`, which the Agents page puts in the
 * MCP entry it hands to the agent, so an agent started anywhere else gets a plain refusal.
 */

export interface RunToolEnv {
  accHome: string;
  /** Folder of the session this MCP server belongs to (`ACC_SESSION_CWD`). */
  sessionCwd: string | undefined;
  /** The session itself (`ACC_SESSION_ID`). Preferred: two sessions can share a folder, a child and its parent do. */
  sessionId?: string | undefined;
  manager: RunManager;
  /** Command ids the person allowed for the rest of the session. Lives as long as this connection. */
  remembered: Set<string>;
  /** How long a card waits for an answer before it is closed. */
  approvalMs: number;
  pollMs: number;
  /** How long a call waits for a command to end before it answers "running". */
  waitMs: number;
}

const OUTPUT_LINES = 80;
const OUTPUT_BYTES = 6000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function withDb<T>(env: RunToolEnv, fn: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(env.accHome, 'acc.db'));
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

export function runToolEnv(manager: RunManager): RunToolEnv {
  const accHome = process.env.ACC_HOME ?? path.join(homedir(), '.acc');
  return {
    accHome,
    sessionCwd: process.env.ACC_SESSION_CWD,
    sessionId: process.env.ACC_SESSION_ID,
    manager,
    remembered: new Set(),
    approvalMs: 5 * 60_000,
    pollMs: 400,
    waitMs: 120_000,
  };
}

function sessionOf(env: RunToolEnv): { id: string; cwd: string } | { error: string } {
  if (env.sessionId) {
    const own = withDb(
      env,
      (db) =>
        db.$sqlite
          .prepare("SELECT id, origin_path AS cwd FROM agent_sessions WHERE id = ? AND source = 'acp' AND ended_at IS NULL")
          .get(env.sessionId as string) as { id: string; cwd: string | null } | undefined
    );
    if (own?.cwd) return { id: own.id, cwd: own.cwd };
  }
  if (!env.sessionCwd) return { error: 'run_command works in a session started from the ACC Agents page. This MCP server was not started by one.' };
  const found = withDb(env, (db) => findOpenAcpSessionByCwd(db, env.sessionCwd as string));
  if (!found) return { error: 'There is no open session of the ACC Agents page in this folder, so there is nothing to run for.' };
  return { id: found.id, cwd: found.cwd };
}

const tailText = (lines: string[]): string => {
  let text = redactText(lines.slice(-OUTPUT_LINES).join('\n'));
  if (Buffer.byteLength(text) > OUTPUT_BYTES) text = text.slice(-OUTPUT_BYTES);
  return text;
};

function summary(run: SmartRun, env: RunToolEnv, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    runId: run.id,
    command: run.cmd,
    status: run.status,
    exitCode: run.exitCode,
    ...(run.port ? { port: run.port } : {}),
    ...(run.url ? { url: run.url } : {}),
    output: tailText(env.manager.tail(run.id, OUTPUT_LINES)),
    ...extra,
  };
}

type Verdict = 'allowed' | 'rejected' | 'not-answered';

/** Open the approval card of a run and wait for the person. "Always allow" is remembered by this connection only. */
async function approve(env: RunToolEnv, sessionId: string, id: string, cmd: string, folder: string): Promise<Verdict> {
  if (env.remembered.has(id)) return 'allowed';
  const cardId = withDb(env, (db) =>
    createAcpPermission(db, {
      sessionId,
      toolCallId: `run:${id}:${Date.now()}`,
      title: `Run ${id}`,
      kind: 'execute',
      detail: `${cmd}   (in ${folder})`,
      options: [
        { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'allow_always', name: 'Always allow in this session', kind: 'allow_always' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    })
  );
  const end = Date.now() + env.approvalMs;
  while (Date.now() < end) {
    const card = withDb(env, (db) => getAcpPermission(db, cardId));
    if (!card) return 'rejected';
    if (card.status === 'allowed') {
      if (card.decision === 'allow_session') env.remembered.add(id);
      return 'allowed';
    }
    if (card.status === 'rejected' || card.status === 'cancelled') return 'rejected';
    await sleep(env.pollMs);
  }
  withDb(env, (db) => cancelAcpPermission(db, cardId, 'timeout'));
  return 'not-answered';
}

export async function runCommandTool(args: { id?: unknown; wait?: unknown }, env: RunToolEnv): Promise<unknown> {
  const found = sessionOf(env);
  if ('error' in found) return found;
  const id = typeof args.id === 'string' ? args.id : '';
  const { commands, warnings } = detectCommands({ cwd: found.cwd });
  const command = commands.find((item) => item.id === id);
  if (!command) {
    return {
      error: `Unknown command "${id}". Pass one of the ids in "available".`,
      available: commands.map((item) => item.id),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }
  const verdict = await approve(env, found.id, command.id, command.cmd, path.resolve(found.cwd, command.cwd));
  if (verdict === 'rejected') return { status: 'rejected', message: 'The person rejected running this command. Do not try again unless they ask.' };
  if (verdict === 'not-answered')
    return { status: 'not-answered', message: 'Nobody answered the approval card in time, so nothing ran. Ask the person to approve it, then call again.' };
  let run: SmartRun;
  try {
    run = await env.manager.start({ sessionId: found.id, cwd: found.cwd, command, requestedBy: 'agent' });
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Could not start the command' };
  }
  // A command that does not end by itself (a dev server) answers at once; the rest wait for the result.
  const wait = typeof args.wait === 'boolean' ? args.wait : !command.port;
  if (!wait) return summary(run, env, { note: 'Started. Read its output with read_run_output.' });
  const end = Date.now() + env.waitMs;
  let current: SmartRun | null = run;
  while (current && current.status === 'running' && Date.now() < end) {
    await sleep(Math.min(env.pollMs, 100));
    current = env.manager.get(run.id);
  }
  const last = current ?? run;
  return summary(last, env, last.status === 'running' ? { note: 'Still running. Read its output with read_run_output.' } : {});
}

export async function readRunOutputTool(args: { runId?: unknown; tail?: unknown }, env: RunToolEnv): Promise<unknown> {
  const found = sessionOf(env);
  if ('error' in found) return found;
  const runId = typeof args.runId === 'string' ? args.runId : '';
  const run = runId ? env.manager.get(runId) : null;
  // Only the runs of this session: an agent does not read what another session printed.
  if (!run || run.sessionId !== found.id) return { error: `No run "${runId}" in this session.` };
  const count = typeof args.tail === 'number' && Number.isFinite(args.tail) ? Math.min(Math.max(Math.floor(args.tail), 1), 1000) : 100;
  return {
    runId: run.id,
    command: run.cmd,
    status: run.status,
    exitCode: run.exitCode,
    ...(run.url ? { url: run.url } : {}),
    lines: env.manager.tail(run.id, count).map((line) => redactText(line)),
  };
}

let shared: RunManager | null = null;

/** The run manager of this MCP process. Its commands end when the agent ends the connection. */
export function mcpRunManager(): RunManager {
  if (shared) return shared;
  const accHome = process.env.ACC_HOME ?? path.join(homedir(), '.acc');
  const manager = new RunManager({ accHome, dbFile: path.join(accHome, 'acc.db') });
  shared = manager;
  const stopAll = () => manager.killAllSync();
  process.on('exit', stopAll);
  // A signal skips 'exit' unless the process is told to leave, and the agent closing our stdin leaves the process waiting on the children.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.once(signal, () => {
      stopAll();
      process.exit(0);
    });
  }
  process.stdin.once('close', () => {
    stopAll();
    process.exit(0);
  });
  return manager;
}
