import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { detectCommands, sharedRunManager, timeoutOf, type OutputPage, type RunManager } from '@acc/acp';
import { listWorkspaces } from '@acc/cli';
import type { SmartRun } from '@acc/db';
import { resolveTarget } from './changes';

/* What the Run buttons and the Run dock show: the commands of a session folder and its runs. Nothing here starts a process; the
 * actions are in runs-actions.ts. The run manager is the one of this server process, so a run the agent started through MCP is read
 * from its log file and database row. */

export const accHomeDir = (): string => process.env.ACC_HOME ?? path.join(homedir(), '.acc');

export function runManager(): RunManager {
  const home = accHomeDir();
  return sharedRunManager({ accHome: home, dbFile: path.join(home, 'acc.db') });
}

export interface RunCommandView {
  id: string;
  label: string;
  cmd: string;
  port: boolean;
  source: 'package.json' | 'run.json';
  /** Milliseconds, or null for no limit. */
  timeoutMs: number | null;
}

export interface RunView {
  id: string;
  commandId: string;
  cmd: string;
  status: SmartRun['status'];
  exitCode: number | null;
  signal: string | null;
  startedAt: string;
  endedAt: string | null;
  port: number | null;
  /** The URL the command printed, else the one its port implies. Null when it has none. */
  url: string | null;
  requestedBy: SmartRun['requestedBy'];
}

export interface RunsData {
  ok: true;
  sessionId: string;
  commands: RunCommandView[];
  warnings: string[];
  runs: RunView[];
}

export type RunsResult = RunsData | { ok: false; message: string };

const toView = (run: SmartRun): RunView => ({
  id: run.id,
  commandId: run.commandId,
  cmd: run.cmd,
  status: run.status,
  exitCode: run.exitCode,
  signal: run.signal,
  startedAt: run.startedAt,
  endedAt: run.endedAt,
  port: run.port,
  url: run.url ?? (run.port && run.status === 'running' ? `http://127.0.0.1:${run.port}` : null),
  requestedBy: run.requestedBy,
});

/** The folder of a session and the repo it came from, or null when the session has no folder on disk. */
export async function runTarget(sessionId: string): Promise<{ cwd: string; origin: string | null } | null> {
  const found = resolveTarget(sessionId);
  if (!found || !existsSync(found.target.ctx.cwd)) return null;
  const workspace = (await listWorkspaces().catch(() => [])).find((item) => item.id === found.target.ctx.workspaceId);
  return { cwd: found.target.ctx.cwd, origin: workspace?.path ?? null };
}

export async function readCommands(sessionId: string): Promise<{ commands: RunCommandView[]; warnings: string[] } | null> {
  const target = await runTarget(sessionId);
  if (!target) return null;
  const found = detectCommands({ cwd: target.cwd, originCwd: target.origin });
  return {
    warnings: found.warnings,
    commands: found.commands.map((c) => ({ id: c.id, label: c.label, cmd: c.cmd, port: c.port, source: c.source, timeoutMs: timeoutOf(c) })),
  };
}

export async function readRunsAsync(sessionId: string): Promise<RunsResult> {
  const commands = await readCommands(sessionId);
  if (!commands) return { ok: false, message: 'This session has no folder on disk' };
  return { ok: true, sessionId, ...commands, runs: runManager().list(sessionId).map(toView) };
}

/** Only the runs, for the poll that runs while the dock is open: no folder or package.json is read. */
export function readRunList(sessionId: string): RunView[] {
  return runManager().list(sessionId).map(toView);
}

export type OutputResult = { ok: true; page: OutputPage; run: RunView } | { ok: false; message: string };

/** Output of one run of this session from line `after`. A run of another session is reported as missing. */
export function readRunOutput(sessionId: string, runId: string, after: number): OutputResult {
  const manager = runManager();
  const run = manager.get(runId);
  if (!run || run.sessionId !== sessionId) return { ok: false, message: 'That run does not exist' };
  const page = manager.output(runId, after);
  return page ? { ok: true, page, run: toView(run) } : { ok: false, message: 'That run does not exist' };
}
