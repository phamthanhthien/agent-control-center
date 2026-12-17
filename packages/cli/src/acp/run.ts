import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { loadMcpServers, trimTrailingSlashes } from '@acc/core';
import { AGENT_IDS, AcpHost, isAgentId, isGlobalWorkspace, type Decision, type HostOptions, type McpStdio } from '@acc/acp';
import { closeDatabase, ensureWorkspace, isGitRepo, openDatabase, repoRootOf, type AcpPermissionRow } from '@acc/db';
import { flagValues, parseArgs } from '../args.js';
import { acpEnabled, accHome, detectMachine, mcpServersFor, readMachine, resolveAccRoot, resolveMcpServers, setAcpEnabled } from '../commands/engine.js';

export const RUN_USAGE = 'Usage: acc run <kiro|cursor|claude|codex|hermes> "<prompt>" [--workspace <path>]\n       acc experimental acp on|off|status';
export const OFF_MESSAGE = 'ACP sessions are off. Turn on experimental.acp in the dashboard (Settings > Display) or run: acc experimental acp on';

/** Where the dashboard listens, for the "approve it here" line. `ACC_WEB_URL` overrides it. */
export function dashboardUrl(env: NodeJS.ProcessEnv = process.env): string {
  return trimTrailingSlashes(env.ACC_WEB_URL ?? 'http://127.0.0.1:3456');
}

/** True when something answers on the dashboard URL within a second. */
export async function dashboardUp(url = dashboardUrl()): Promise<boolean> {
  try {
    const response = await fetch(`${url}/api/live`, { signal: AbortSignal.timeout(1000) });
    return response.status > 0;
  } catch {
    return false;
  }
}

/** The link that opens one session on the Agents page. */
export function sessionLink(sessionId: string, url = dashboardUrl()): string {
  return `${trimTrailingSlashes(url)}/console?session=${encodeURIComponent(sessionId)}`;
}

/**
 * ACC's own MCP server as an ACP `mcpServers` entry: the same command `acc init` writes to the user-level files, plus the repo it
 * serves. `ACC_SESSION_CWD` tells the server which session it belongs to, so `run_command` can find it. `ACC_SESSION_ID`, when the
 * session id is known before the agent starts, names it exactly: a child session and its parent share a folder.
 */
export function acpMcpServers(workspaceId: string, start: string = process.cwd(), sessionId?: string): McpStdio[] {
  let servers;
  try {
    const listed = resolveMcpServers(loadMcpServers(resolveAccRoot(start)));
    // A Global session serves no single repo: the server runs without --workspace, like the user-level entry, and its tools
    // reach every registered repo.
    servers = isGlobalWorkspace(workspaceId) ? withoutWorkspaceFlag(listed) : mcpServersFor(listed, workspaceId);
  } catch {
    // No registry to read (not initialised): the session still runs, without the ACC MCP server.
    return [];
  }
  return servers
    .filter((server) => server.command && (server.id === 'agent-control-center' || server.id === 'acc'))
    .map((server) => ({
      name: 'agent-control-center',
      command: server.command!,
      args: server.args ?? [],
      env: [{ name: 'ACC_SESSION_CWD', value: path.resolve(start) }, ...(sessionId ? [{ name: 'ACC_SESSION_ID', value: sessionId }] : [])],
    }));
}

/** The servers with any --workspace <id> pair removed from their arguments. */
export function withoutWorkspaceFlag<T extends { args?: string[] }>(servers: T[]): T[] {
  return servers.map((server) => {
    if (!server.args) return server;
    const args = server.args.filter((arg, index, all) => arg !== '--workspace' && all[index - 1] !== '--workspace');
    return { ...server, args };
  });
}

export interface PreparedSession {
  options: HostOptions;
  workspaceId: string;
  cwd: string;
}

/**
 * Everything a session needs that is not the agent: the folder (must be inside a git repository, which is registered as a
 * workspace when it is not yet), the machine, the database and ACC's MCP server. Web and CLI both call this, so a session
 * starts the same way from either. With the Global workspace id the folder is not checked for a repository: a Global session
 * runs in a neutral folder (`~/.acc/scratch`) with ACC's MCP server serving every registered repo.
 */
export function prepareAcpSession(input: {
  agent: string;
  cwd: string;
  workspaceId?: string;
  env?: NodeJS.ProcessEnv;
  /** The id the session row will get. Given to the ACC MCP server of the session and to the host. */
  sessionId?: string;
}): PreparedSession {
  if (!isAgentId(input.agent)) throw new Error(`Unknown agent "${input.agent}". Known agents: ${AGENT_IDS.join(', ')}`);
  const cwd = path.resolve(input.cwd);
  if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error(`${cwd} is not a folder`);
  const dbFile = path.join(accHome(), 'acc.db');
  let workspaceId = input.workspaceId;
  const db = openDatabase(dbFile);
  try {
    if (!workspaceId) {
      const root = repoRootOf(cwd);
      if (!root || !isGitRepo(root)) throw new Error(`${cwd} is not inside a git repository`);
      workspaceId = ensureWorkspace(db, root).id;
    }
  } finally {
    closeDatabase(db);
  }
  const machine = readMachine() ?? detectMachine(accHome());
  return {
    workspaceId,
    cwd,
    options: {
      agent: input.agent,
      cwd,
      workspaceId,
      machineId: machine.machineId,
      accHome: accHome(),
      dbFile,
      mcpServers: acpMcpServers(workspaceId, cwd, input.sessionId),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.env ? { env: input.env } : {}),
    },
  };
}

/**
 * Ask y/a/n on the terminal. `y` allow once, `a` always in this session, anything else (or Enter) rejects. Ctrl-D (end of input)
 * rejects too, and Ctrl-C stops the session like it does outside a prompt: readline would otherwise close without ever calling
 * the answer, and the card (and `acc run`) would wait forever.
 */
function askTerminal(card: AcpPermissionRow, signal: AbortSignal): Promise<Decision | undefined> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    let settled = false;
    const done = (value: Decision | undefined) => {
      if (settled) return;
      settled = true;
      rl.close();
      resolve(value);
    };
    signal.addEventListener('abort', () => done(undefined), { once: true });
    rl.on('close', () => done('reject'));
    rl.on('SIGINT', () => {
      done(undefined);
      process.emit('SIGINT');
    });
    const what = card.detail ? `${card.title} [${card.detail}]` : card.title;
    rl.question(`Allow ${what}? [y]es once / [a]lways in this session / [N]o: `, (answer) => {
      const letter = answer.trim().toLowerCase()[0];
      done(letter === 'y' ? 'allow_once' : letter === 'a' ? 'allow_session' : 'reject');
    });
  });
}

export interface RunDeps {
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  isTTY?: boolean;
  dashboardUp?: () => Promise<boolean>;
  env?: NodeJS.ProcessEnv;
  /** Answers cards instead of the terminal prompt. For tests. */
  ask?: (card: AcpPermissionRow, signal: AbortSignal) => Promise<Decision | undefined>;
}

/** `acc run <agent> "<prompt>"`: one prompt through the same engine as the dashboard, in this process. Returns the exit code. */
export async function runCommand(args: string[], deps: RunDeps = {}): Promise<number> {
  const out = deps.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const err = deps.stderr ?? ((line: string) => process.stderr.write(`${line}\n`));
  const parsed = parseArgs(args, ['workspace']);
  const [agent, ...promptWords] = parsed.positional;
  const prompt = promptWords.join(' ').trim();
  if (!agent || !prompt) {
    err(RUN_USAGE);
    return 2;
  }
  if (!acpEnabled()) {
    err(OFF_MESSAGE);
    return 2;
  }
  const tty = deps.isTTY ?? Boolean(process.stdin.isTTY && process.stderr.isTTY);
  const web = deps.dashboardUp ?? (() => dashboardUp());
  let prepared: PreparedSession;
  try {
    prepared = prepareAcpSession({ agent, cwd: flagValues(parsed, 'workspace')[0] ?? process.cwd(), ...(deps.env ? { env: deps.env } : {}) });
  } catch (error) {
    err(error instanceof Error ? error.message : String(error));
    return 2;
  }

  let sessionId = '';
  const ask: NonNullable<HostOptions['ask']> =
    deps.ask ??
    (async (card, signal) => {
      if (tty) return askTerminal(card, signal);
      if (await web()) {
        out(`Waiting for approval of "${card.title}". Approve it at ${sessionLink(sessionId)}`);
        // No answer here: the answer is written to the database from the dashboard, and the host reads it.
        return undefined;
      }
      err(
        `No terminal to ask and the dashboard is not running at ${dashboardUrl()}: rejected "${card.title}". Start it (acc dashboard) or run this in a terminal.`
      );
      return 'reject';
    });

  let host: AcpHost;
  try {
    host = await AcpHost.start({
      ...prepared.options,
      decidedBy: 'cli',
      ask,
      onLog: (line) => out(`· ${line}`),
      onText: (kind, text) => {
        if (kind === 'reply') out(text.trimEnd());
      },
    });
  } catch (error) {
    err(`Could not start ${agent}: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  sessionId = host.sessionId;
  out(`session ${sessionId} · ${sessionLink(sessionId)}`);

  const interrupt = () => {
    err('Stopping the session...');
    void host.stop('user').finally(() => process.exit(130));
  };
  process.once('SIGINT', interrupt);
  try {
    const stop = await host.prompt(prompt);
    out(`done: ${stop}`);
    return stop === 'end_turn' ? 0 : 1;
  } catch (error) {
    err(`The turn failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    process.off('SIGINT', interrupt);
    await host.stop('exit');
  }
}

/** `acc experimental acp on|off|status`. */
export function experimentalCommand(args: string[], out: (line: string) => void = (line) => process.stdout.write(`${line}\n`)): number {
  const [feature, action = 'status'] = args;
  if (feature !== 'acp' || !['on', 'off', 'status'].includes(action)) {
    process.stderr.write(`${RUN_USAGE}\n`);
    return 2;
  }
  if (action === 'status') {
    out(`experimental.acp ${acpEnabled() ? 'on' : 'off'}`);
    return 0;
  }
  setAcpEnabled(action === 'on');
  out(`experimental.acp ${action}`);
  return 0;
}
