import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import path from 'node:path';
import {
  clearHandoffs,
  computeHandoffs,
  getHandoff,
  ingestModeOf,
  withIngestLock,
  gitBranch,
  handoffSettings,
  listHandoffSettings,
  listHandoffs,
  openDatabase,
  renderHandoff,
  renderResumePrompt,
  setHandoffSetting,
  setHandoffSummarizeTool,
  summarizeHandoff,
  threadToolsLabel,
  writeHandoffFiles,
  type AccDatabase,
  type HandoffRow,
} from '@acc/db';
import { builtShimSource, installShim, shimPath } from '@acc/hooks-runtime';
import { flagValues, parseArgs } from '../args.js';
import { accHome, ensureAccHome } from '../commands/engine.js';
import { selectWorkspaces } from './hooks.js';
import { memoryHousekeeping } from '../memory/memoryExtract.js';
import { requestServerIngest } from '@acc/server/control';
import { accEntry, ingestNow } from '../sessions/sessions.js';
import { hookNode } from './telemetry.js';
import { accBinPath } from '../accBin.js';

/*
 * `acc handoff`. Everything automatic happens in ingest and in the hook; these commands are for
 * looking at a handoff, copying the resume prompt and switching it on or off.
 * PRIVACY: handoffs stay on this machine.
 */

function withDb<T>(fn: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  try {
    return fn(db);
  } finally {
    db.$sqlite.close();
  }
}

/** Branch checked out in `repo`, or null. */
export function currentBranch(repo: string): string | null {
  // Only the branch: the full probe also ran `git log` against an empty ref, two extra processes that always failed.
  return gitBranch(repo);
}

interface Thread {
  workspaceId: string;
  repo: string;
  branch: string;
}

async function resolveThread(flags: { workspace?: string; branch?: string }, cwd: string): Promise<Thread> {
  const found = flags.workspace ? (await selectWorkspaces([flags.workspace], false, cwd))[0] : (await selectWorkspaces([], false, cwd))[0];
  if (!found) throw new Error('Pass --workspace <id>, or run this inside a registered repo.');
  const branch = flags.branch ?? currentBranch(found.path);
  if (!branch) throw new Error('Cannot tell the branch. Pass --branch <name>.');
  return { workspaceId: found.id, repo: found.path, branch };
}

/** Copy text to the system clipboard. Returns false when no clipboard tool is available. */
export function copyToClipboard(text: string): boolean {
  if (process.env.ACC_NO_CLIPBOARD) return false;
  const candidates: [string, string[]][] =
    platform() === 'darwin'
      ? [['pbcopy', []]]
      : platform() === 'win32'
        ? [['clip', []]]
        : [
            ['wl-copy', []],
            ['xclip', ['-selection', 'clipboard']],
            ['xsel', ['--clipboard', '--input']],
          ];
  for (const [command, args] of candidates) {
    const result = spawnSync(/* turbopackIgnore: true */ command, args, { input: text, stdio: ['pipe', 'ignore', 'ignore'] });
    if (result.status === 0) return true;
  }
  return false;
}

function when(iso: string): string {
  return iso.slice(0, 16).replace('T', ' ');
}

export function formatHandoffList(rows: HandoffRow[]): string {
  if (rows.length === 0) return 'no handoffs yet';
  return rows
    .map(
      (row) =>
        `${row.status.padEnd(11)} ${row.workspaceId} · ${row.branch}${row.spec ? ` · ${row.spec}` : ''} · ${when(row.updatedAt)} · ${threadToolsLabel(row)}`
    )
    .join('\n');
}

/* ------------------------------------------------------------------ the periodic agent */

export const AGENT_LABEL = 'com.acc.ingest';

export function agentPlistPath(home = homedir()): string {
  return path.join(home, 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`);
}

function optOutFile(): string {
  return path.join(accHome(), 'ingest-agent.off');
}

function xml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * macOS LaunchAgent that runs `acc handoff tick` every minute and when a new spool file appears. It is why handoffs stay
 * current with the dashboard closed.
 */
export function renderAgentPlist(options: { node: string; acc: string; home: string }): string {
  const spool = path.join(options.home, 'spool');
  const content = path.join(options.home, 'content-spool');
  const log = path.join(options.home, 'ingest-agent.log');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(options.node)}</string>
    <string>${xml(options.acc)}</string>
    <string>handoff</string>
    <string>tick</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>ACC_HOME</key>
    <string>${xml(options.home)}</string>
  </dict>
  <key>StartInterval</key>
  <integer>60</integer>
  <key>WatchPaths</key>
  <array>
    <string>${xml(spool)}</string>
    <string>${xml(content)}</string>
  </array>
  <key>ThrottleInterval</key>
  <integer>20</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>ProcessType</key>
  <string>Background</string>
  <key>Nice</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${xml(log)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(log)}</string>
</dict>
</plist>
`;
}

export interface AgentStatus {
  supported: boolean;
  installed: boolean;
  optedOut: boolean;
  plist: string;
}

export function agentStatus(home = homedir()): AgentStatus {
  return { supported: platform() === 'darwin', installed: existsSync(agentPlistPath(home)), optedOut: existsSync(optOutFile()), plist: agentPlistPath(home) };
}

function launchctl(args: string[]): void {
  spawnSync('launchctl', args, { stdio: 'ignore' });
}

function domain(): string {
  return `gui/${process.getuid?.() ?? 501}`;
}

/** Install and load the agent. `load: false` only writes the file (tests). Returns false when it is not supported or the user opted out. */
export function installIngestAgent(options: { home?: string; node?: string; acc?: string; load?: boolean; force?: boolean } = {}): boolean {
  if (platform() !== 'darwin' && !options.home) return false;
  if (existsSync(optOutFile()) && !options.force) return false;
  const plist = agentPlistPath(options.home ?? homedir());
  const text = renderAgentPlist({
    node: hookNode(options.node),
    acc: options.acc ?? accBinPath(),
    home: accHome(),
  });
  if (options.force) rmSync(optOutFile(), { force: true });
  let current: string | null = null;
  try {
    current = readFileSync(plist, 'utf8');
  } catch {
    // Not installed yet.
  }
  if (current === text) return true;
  mkdirSync(path.dirname(plist), { recursive: true });
  writeFileSync(plist, text);
  if (options.load !== false) {
    launchctl(['bootout', `${domain()}/${AGENT_LABEL}`]);
    launchctl(['bootstrap', domain(), plist]);
  }
  return true;
}

export function uninstallIngestAgent(options: { home?: string; load?: boolean; optOut?: boolean } = {}): boolean {
  const plist = agentPlistPath(options.home ?? homedir());
  if (options.optOut !== false) {
    ensureAccHome();
    writeFileSync(optOutFile(), 'The ingest agent is off. Run `acc handoff agent on` to turn it back on.\n');
  }
  if (!existsSync(plist)) return false;
  if (options.load !== false) launchctl(['bootout', `${domain()}/${AGENT_LABEL}`]);
  rmSync(plist, { force: true });
  return true;
}

/**
 * Called by `acc sync` and `acc hooks install`: brings the handoff files up to date, refreshes the hook script when the
 * installed copy lacks the handoff code, and installs the periodic agent unless the user opted out. Never throws.
 */
export function ensureHandoff(): void {
  try {
    if (!existsSync(path.join(accHome(), 'acc.db'))) return;
    withDb((db) => writeHandoffFiles(db, accHome(), Date.now(), accEntry()));
    const shim = shimPath(accHome());
    if (existsSync(shim) && readFileSync(shim, 'utf8') !== readFileSync(builtShimSource(), 'utf8')) installShim(accHome());
    // Only the real home gets a LaunchAgent: a scratch ACC_HOME (tests, trials) must not install anything on the machine.
    if (accHome() === path.join(homedir(), '.acc') && !process.env.VITEST) installIngestAgent();
  } catch {
    // Handoff is best effort: a sync must not fail because of it.
  }
}

/* ------------------------------------------------------------------ tick */

const TICK_STALE_MS = 120_000;

type IngestOptions = Parameters<typeof ingestNow>[0];
export type IngestRoute = (options: IngestOptions) => Promise<void>;

/**
 * Ingest for a tick. In server mode (ACC_INGEST_MODE=server) the local server runs the spool pass; the tick then only
 * recomputes handoffs, so the clock can still turn a quiet turn into an interrupted one. Without a server answer it ingests itself
 * under the advisory lock.
 */
export const routeIngest: IngestRoute = async (options) => {
  if (ingestModeOf() === 'server') {
    if (await requestServerIngest(accHome())) {
      const db = openDatabase(path.join(accHome(), 'acc.db'));
      try {
        computeHandoffs(db, { accHome: accHome(), tick: accEntry() });
      } catch {
        // A handoff problem must not stop the tick.
      } finally {
        db.$sqlite.close();
      }
      return;
    }
    withIngestLock(accHome(), () => ingestNow(options));
    return;
  }
  ingestNow(options);
};

/**
 * Ingest what the hooks spooled and recompute every thread. Hooks start it after a turn, a session end or a session start
 * (they leave `tick.dirty`), and a LaunchAgent starts it every minute where one can be installed. Only one runs at a time:
 * a running tick keeps looping while the hooks keep marking the spool dirty.
 */
export async function tick(route: IngestRoute = routeIngest): Promise<string> {
  const dir = accHome();
  const lock = path.join(dir, 'tick.run');
  const dirty = path.join(dir, 'tick.dirty');
  try {
    if (Date.now() - statSync(lock).mtimeMs < TICK_STALE_MS) return '';
  } catch {
    // No tick is running.
  }
  ensureAccHome();
  writeFileSync(lock, String(process.pid));
  try {
    for (let round = 0; round < 5; round += 1) {
      rmSync(dirty, { force: true });
      await route({ autoPrune: round === 0, handoff: 'always', memory: round === 0 ? 'always' : 'auto' });
      if (round === 0) memoryHousekeeping();
      writeFileSync(lock, String(process.pid));
      if (!existsSync(dirty)) break;
    }
  } finally {
    rmSync(lock, { force: true });
  }
  return '';
}

/* ------------------------------------------------------------------ command */

export const HANDOFF_USAGE =
  'Usage: acc handoff show|copy|list|write|clear|status|tick [--workspace <id>] [--branch <name>]\n' +
  '       acc handoff write --summarize [--tool kiro|cursor]   an LLM writes the narrative (goal, done, decisions, next); uses one credit of the tool\n' +
  '       acc handoff summarizer kiro|cursor|off|inherit [--workspace <id> | --all]   tool for --summarize (default kiro)\n' +
  '       acc handoff on|off|inject on|inject off [--workspace <id> | --all]\n' +
  '       acc handoff agent on|off|status';

export async function handoffCommand(args: string[], cwd: string = process.cwd()): Promise<string> {
  const parsed = parseArgs(args, ['workspace', 'branch', 'tool']);
  const sub = parsed.positional[0] ?? 'show';
  const flags = { workspace: flagValues(parsed, 'workspace')[0], branch: flagValues(parsed, 'branch')[0] };
  const all = parsed.flags.all === true;

  if (sub === 'tick') {
    // The periodic entry point: ingest what the hooks spooled, then look at every thread again (the clock can turn a quiet turn into an interrupted one).
    return await tick();
  }
  if (sub === 'agent') {
    const mode = parsed.positional[1] ?? 'status';
    if (mode === 'on') {
      try {
        return installIngestAgent({ force: true }) ? 'ingest agent on' : 'ingest agent is only available on macOS';
      } catch (error) {
        return `cannot install the LaunchAgent: ${error instanceof Error ? error.message : String(error)}. Handoffs still refresh from the hooks after each turn.`;
      }
    }
    if (mode === 'off') {
      uninstallIngestAgent();
      return 'ingest agent off';
    }
    const status = agentStatus();
    return `ingest agent: ${!status.supported ? 'not supported on this system' : status.installed ? 'installed' : status.optedOut ? 'off (opted out)' : 'not installed'} (${status.plist})`;
  }
  if (sub === 'on' || sub === 'off' || sub === 'inject') {
    const value = sub === 'inject' ? parsed.positional[1] : sub;
    if (value !== 'on' && value !== 'off' && value !== 'inherit') return HANDOFF_USAGE;
    const key = sub === 'inject' ? 'inject' : 'enabled';
    const target = all ? '*' : (await resolveThread({ workspace: flags.workspace, branch: 'x' }, cwd)).workspaceId;
    withDb((db) => setHandoffSetting(db, target, key, value));
    ingestNow({ autoPrune: false, handoff: 'always' });
    return `handoff ${key === 'inject' ? 'inject ' : ''}${value} for ${target === '*' ? 'every workspace' : target}${value === 'off' && key === 'enabled' ? ' (stored handoffs were removed)' : ''}`;
  }
  if (sub === 'summarizer') {
    const value = parsed.positional[1];
    if (value !== 'kiro' && value !== 'cursor' && value !== 'off' && value !== 'inherit') return HANDOFF_USAGE;
    const target = all ? '*' : (await resolveThread({ workspace: flags.workspace, branch: 'x' }, cwd)).workspaceId;
    withDb((db) => setHandoffSummarizeTool(db, target, value));
    return `handoff summarize tool: ${value === 'inherit' ? 'default (kiro)' : value} for ${target === '*' ? 'every workspace' : target}`;
  }
  if (sub === 'list') {
    ingestNow({ autoPrune: false });
    return withDb((db) => {
      const rows = listHandoffs(db, flags.workspace ? { workspaceId: flags.workspace } : {});
      return parsed.flags.json === true ? JSON.stringify(rows, null, 2) : formatHandoffList(rows);
    });
  }
  if (sub === 'status') {
    const agent = agentStatus();
    return withDb((db) =>
      [
        ...listHandoffSettings(db).map(
          (row) => `${row.workspaceId}: handoff ${row.enabled ? 'on' : 'off'}, inject ${row.inject ? 'on' : 'off'}, summarize ${row.summarizeTool}`
        ),
        `ingest agent: ${agent.installed ? 'installed' : agent.optedOut ? 'off (opted out)' : 'not installed'}`,
      ].join('\n')
    );
  }
  const thread = await resolveThread(flags, cwd);
  if (sub === 'write') {
    ingestNow({ autoPrune: false, handoff: 'never' });
    const result = withDb((db) => computeHandoffs(db, { accHome: accHome(), workspaceId: thread.workspaceId, branch: thread.branch, force: true }));
    const line = `handoff recomputed for ${thread.workspaceId} · ${thread.branch} (${result.updated} updated)`;
    if (parsed.flags.summarize !== true) return line;
    const tool = flagValues(parsed, 'tool')[0];
    if (tool !== undefined && tool !== 'kiro' && tool !== 'cursor') return `${line}\nunknown --tool ${tool}: use kiro or cursor`;
    const summary = withDb((db) =>
      summarizeHandoff(db, { accHome: accHome(), workspaceId: thread.workspaceId, branch: thread.branch, ...(tool ? { tool } : {}) })
    );
    if (summary.status === 'ok') return `${line}\nnarrative written by ${summary.tool}`;
    return `${line}\nsummarize skipped (${summary.status}${summary.reason ? `: ${summary.reason}` : ''}): kept the automatic summary`;
  }
  if (sub === 'clear') {
    const removed = withDb((db) => clearHandoffs(db, accHome(), thread.workspaceId, flags.branch));
    return `cleared ${removed} handoff${removed === 1 ? '' : 's'} of ${thread.workspaceId}${flags.branch ? ` · ${flags.branch}` : ''}`;
  }
  if (sub === 'show' || sub === 'copy') {
    ingestNow({ autoPrune: false, handoff: 'never' });
    const row = withDb((db) => {
      if (!handoffSettings(db, thread.workspaceId).enabled) return 'off' as const;
      computeHandoffs(db, { accHome: accHome(), workspaceId: thread.workspaceId, branch: thread.branch });
      return getHandoff(db, thread.workspaceId, thread.branch);
    });
    if (row === 'off') return `handoff is off for ${thread.workspaceId}`;
    if (!row) return `no handoff for ${thread.workspaceId} · ${thread.branch} yet`;
    if (sub === 'show') return renderHandoff(row).trimEnd();
    const prompt = renderResumePrompt(row);
    return copyToClipboard(prompt) ? `copied the resume prompt (${prompt.length} characters)` : `no clipboard tool found, here it is:\n\n${prompt}`;
  }
  return HANDOFF_USAGE;
}
