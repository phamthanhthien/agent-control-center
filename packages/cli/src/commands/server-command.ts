import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWatchdogActions, sharedAcpManager } from '@acc/acp';
import { loadWatchdogSettings } from '@acc/core';
import { closeDatabase, evaluateWatchdog, ingestModeOf, openDatabase } from '@acc/db';
import { createDatabaseContainer } from '@acc/server/container';
import { serverStatus, stopServer, waitForServer } from '@acc/server/control';
import { nodeIndexFs, nodeIndexWatch } from '@acc/server/indexer/node';
import { combineGeneration, createDataVersionProbe, createReadCache } from '@acc/server/cache';
import { createLiveHub, createLiveSource, createLiveStream } from '@acc/server/live';
import { createReadServices } from '@acc/server/reads';
import { INSTALL_MAX_BODY_BYTES } from '@acc/server/install';
import { runServer } from '@acc/server/lifecycle';
import {
  createGatewayService,
  findRepos,
  freshenLocked,
  isDbOp,
  runDbOp,
  memoryForgetTool,
  memorySaveTool,
  memorySearchTool,
  recordCallRow,
  resumeContextTool,
  saveHandoffTool,
} from '@acc/mcp';
import { createConsoleServices } from '../acp/console-services.js';
import { createDashboardAcp } from '../acp/dashboard-acp.js';
import { accBinPath } from '../accBin.js';
import { isCliDbOp, runCliDbOp } from './cli-db.js';
import { spoolDir } from '../hooks/telemetry.js';
import { ingestNow } from '../sessions/sessions.js';
import { readMachinesCore, readOnboardingCore, runInitCore } from './setup-data.js';
import { readHookHealthCore, readOverviewCore } from './dashboard-data.js';
import { createFlowServices } from './flow-data.js';
import { createHomeServices } from './home-data.js';
import { applySwitchesCore, readRuleDetailCore, readSkillDetailCore } from './library-data.js';
import { acpEnabled, accHome, ensureAccHome, resolveAccRoot } from './engine.js';
import { createPackageServices } from './packages-data.js';
import { createInstallServices } from './install-data.js';
import { readMcpDataCore, readSpeckitDataCore, readSpeckitExtensionsCore, readTargetsDataCore } from './integrations-data.js';
import { readPrivacyCore, setContentCore, setTelemetryCore } from './privacy-data.js';
import { createConfigFileServices } from './config-files-data.js';
import { readSystemCore } from './system-data.js';
import { pageSwitchData, readSwitchDataForServer } from './switch-data.js';
import { doctorReport } from './switches.js';
import { createWriteServices } from './writes-data.js';
import { createAuditServices } from './audit-data.js';

export const DEFAULT_IDLE_EXIT_MINUTES = 10;

export const SERVER_HELP = `acc server - the local ACC server (one per ACC home)

Usage:
  acc server start [--idle-exit <minutes>]   start it in the background (default idle exit: ${DEFAULT_IDLE_EXIT_MINUTES} minutes, 0 = never)
  acc server stop                            stop it through its authenticated shutdown endpoint
  acc server status                          show whether it runs
  acc server run [--idle-exit <minutes>]     run it in the foreground (what start launches)
`;

export function parseServerArgs(args: string[]): { sub: string; idleExitMinutes: number } {
  const [sub = 'status', ...rest] = args;
  let idleExitMinutes = DEFAULT_IDLE_EXIT_MINUTES;
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i] ?? '';
    if (arg === '--idle-exit' || arg.startsWith('--idle-exit=')) {
      const raw = arg === '--idle-exit' ? rest[++i] : arg.slice('--idle-exit='.length);
      const value = Number(raw);
      if (!raw || !Number.isFinite(value) || value < 0) throw new Error(`--idle-exit needs minutes (0 or more), got ${raw ?? 'nothing'}`);
      idleExitMinutes = value;
    } else throw new Error(`Unknown option for acc server: ${arg}\n\n${SERVER_HELP}`);
  }
  return { sub, idleExitMinutes };
}

/** Version of the installed package: `package.json` sits next to `bin/` in a clone and in the published package. */
export function appVersion(from: string = accBinPath()): string {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(fromPath(from))), 'package.json'), 'utf8')) as { version?: string };
    return manifest.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function fromPath(value: string): string {
  return value.startsWith('file:') ? fileURLToPath(value) : value;
}

async function runForeground(idleExitMinutes: number): Promise<void> {
  const home = ensureAccHome();
  const db = openDatabase(path.join(home, 'acc.db'));
  const version = appVersion();
  // Read results are cached per generation: the database data version (any other connection's commit) plus the file index.
  const probe = createDataVersionProbe(path.join(home, 'acc.db'));
  let indexGeneration = 0;
  const readCache = createReadCache({ generation: combineGeneration({ dataVersion: probe.read, indexGeneration: () => indexGeneration }) });
  try {
    const hub = createLiveHub(createLiveSource(home));
    const live = { hub, stream: createLiveStream(hub) };
    const container = createDatabaseContainer({ home, appVersion: version, sqlite: db.$sqlite });
    const actions = createWatchdogActions({ manager: sharedAcpManager(), db, onError: (message) => process.stderr.write(message + '\n') });
    await runServer(container, {
      home,
      appVersion: version,
      idleExitMs: idleExitMinutes * 60_000,
      cacheStats: () => readCache.stats(),
      live,
      onIndexChange: (event) => {
        indexGeneration = event.generation;
      },
      // File index of the spool and the registry: watcher plus periodic reconcile, status shown in /health.
      index: {
        roots: [
          { id: 'spool', dir: spoolDir() },
          { id: 'registry', dir: path.join(resolveAccRoot(process.cwd()), 'registry') },
        ],
        fs: nodeIndexFs,
        watch: nodeIndexWatch,
      },
      // Read routes (summary, shell, health report, search). The web app calls them in ACC_READ_MODE=server.
      reads: createReadServices({
        home,
        cache: readCache,
        root: resolveAccRoot(process.cwd()),
        doctor: () => doctorReport(resolveAccRoot(process.cwd())),
        acp: acpEnabled,
        switches: (offset, limit) => pageSwitchData(readSwitchDataForServer(process.cwd()), offset, limit),
        integrations: {
          targets: (dash) => readTargetsDataCore({ root: resolveAccRoot(process.cwd()), home, dash }),
          mcp: (dash) => readMcpDataCore({ root: resolveAccRoot(process.cwd()), home, dash }),
          speckit: (dash) => readSpeckitDataCore({ root: resolveAccRoot(process.cwd()), home, dash }),
          extensions: () => readSpeckitExtensionsCore(resolveAccRoot(process.cwd())),
        },
      }),
      // MCP hot calls (resume_context, save_handoff, find_repo). The server never asks itself to ingest: it runs the locked pass.
      mcp: {
        gateway: createGatewayService(resolveAccRoot(process.cwd())),
        resumeContext: ({ cwd, scope, branch, spec, client }) => resumeContextTool(cwd, scope, { branch, spec }, client, { freshen: freshenLocked }),
        saveHandoff: ({ cwd, scope, args, client }) => saveHandoffTool(cwd, scope, args, client, { freshen: freshenLocked }),
        findRepos: async (query) => findRepos(query),
        memorySearch: ({ scope, args, client }) => memorySearchTool(scope, args, client, { freshen: freshenLocked }),
        // The calling connection tracks its own saved ids; the server only needs them to judge a later forget.
        memorySave: ({ scope, args, client }) => memorySaveTool(scope, args, new Set<string>(), client, { freshen: freshenLocked }),
        memoryForget: async ({ scope, args, created }) => memoryForgetTool(scope, args, new Set(created)),
        recordTelemetry: async (row) => recordCallRow(row),
        // The server owns the database: the tools' plain reads and writes run here, not in the agent's MCP process.
        dbOp: async (op, args) => (isDbOp(op) ? { result: runDbOp(op, args, home) ?? null } : null),
      },
      // The sync, status and workspace commands: their database steps run here when the CLI is in ACC_CLI_MODE=server.
      cli: { dbOp: async (op, args) => (isCliDbOp(op) ? { result: (await runCliDbOp(op, args, home)) ?? null } : null) },
      // The dashboard's mutations (Memory, Workspaces, Settings) and the reads their dialogs need.
      writes: createWriteServices(home),
      // Dashboard view routes (apps/dashboard): the Overview reduced on the server, and hook health for Sessions.
      dashboard: {
        overview: () => readOverviewCore({ home }),
        hookHealth: () => readHookHealthCore(),
        ruleDetail: async (id) => readRuleDetailCore(id),
        skillDetail: async (name) => readSkillDetailCore(name),
        applySwitches: (changes) => applySwitchesCore(changes),
        privacy: async () => readPrivacyCore(),
        setContent: async (workspaceId, on) => setContentCore(workspaceId, on),
        setTelemetry: async (on) => setTelemetryCore(on),
        system: async () => readSystemCore({ version }),
      },
      // Settings > Config files of apps/dashboard: the copies kept before each config write, their diff and restore.
      configFiles: createConfigFileServices(home),
      // The Audit tab of Library > Rules (apps/dashboard): findings, a run, dismiss, corrections and the actions on a finding.
      audit: createAuditServices(home),
      // Library > Packages (Installed, Versions, Trash) of apps/dashboard.
      packages: createPackageServices(),
      // Library Quick install (prepare + confirm) of apps/dashboard.
      install: createInstallServices(),
      // Uploads for Quick install prepare (folder / zip); other routes stay under this cap.
      maxBodyBytes: INSTALL_MAX_BODY_BYTES,
      // Settings > Machines and Onboarding of apps/dashboard.
      setup: {
        machines: () => readMachinesCore({ version }),
        onboarding: () => readOnboardingCore(),
        init: async () => runInitCore(),
      },
      // Architecture (Archify) and the Spec Kit flow screens of apps/dashboard.
      flow: createFlowServices(),
      // Settings > Homes and the Home line of a workspace (acc home add|pull|remove|status|reset without the prompts).
      homes: createHomeServices({ onChange: () => readCache.invalidate() }),
      // The Agents page of apps/dashboard: this process hosts the agents it starts (sessions, cards, the stream).
      acp: createDashboardAcp(),
      // Console of the Agents page: Changes, Run dock, Children, Side chat and worktree actions.
      console: createConsoleServices(),
      // In server mode the server owns ingest: a reconcile timer plus POST /api/v1/ingest/once.
      ingest: ingestModeOf() === 'server' ? () => ingestNow({ autoPrune: false }) : undefined,
      // Alerts first, then the actions the person allowed on the sessions this server hosts (nudge, stop).
      watchdog: (now) => {
        const { settings } = loadWatchdogSettings(home);
        if (!settings) return false;
        const { opened, closed, updated } = evaluateWatchdog(db, now, { home, settings });
        return opened + closed + updated + actions.tick(now).acted > 0;
      },
    });
  } finally {
    probe.close();
    closeDatabase(db);
  }
}

/** Start the server in the background unless it already runs (prints one line either way). */
export async function startBackground(idleExitMinutes: number): Promise<void> {
  const existing = await serverStatus(accHome());
  if (existing.running) {
    process.stdout.write(`ACC server already running (pid ${existing.info.pid}, port ${existing.info.port})\n`);
    return;
  }
  const home = ensureAccHome();
  const logs = path.join(home, 'logs');
  fs.mkdirSync(logs, { recursive: true, mode: 0o700 });
  const log = fs.openSync(path.join(logs, 'server.log'), 'a', 0o600);
  try {
    const child = spawn(process.execPath, [accBinPath(), 'server', 'run', '--idle-exit', String(idleExitMinutes)], {
      detached: true,
      stdio: ['ignore', log, log],
      windowsHide: true,
      env: process.env,
    });
    child.unref();
  } finally {
    fs.closeSync(log);
  }
  const state = await waitForServer(home);
  process.stdout.write(`ACC server started (pid ${state.info.pid}, port ${state.info.port})\n`);
}

/** `acc server start|stop|status|run`. */
export async function serverCommand(args: string[]): Promise<void> {
  if (args.includes('--help') || args.includes('-h') || args[0] === 'help') {
    process.stdout.write(SERVER_HELP);
    return;
  }
  const { sub, idleExitMinutes } = parseServerArgs(args);
  if (sub === 'run') return runForeground(idleExitMinutes);
  if (sub === 'start') return startBackground(idleExitMinutes);
  if (sub === 'stop') {
    const stopped = await stopServer(accHome());
    process.stdout.write(stopped ? 'ACC server stopped\n' : 'ACC server is not running\n');
    return;
  }
  if (sub === 'status') {
    const state = await serverStatus(accHome());
    if (state.running) {
      process.stdout.write(`running pid=${state.info.pid} port=${state.info.port} started=${state.info.startedAt} version=${state.info.version}\n`);
    } else {
      process.stdout.write(`not running${state.reason === 'stale' ? ' (stale server.json)' : ''}\n`);
      process.exitCode = 3;
    }
    return;
  }
  throw new Error(`Unknown acc server command: ${sub}\n\n${SERVER_HELP}`);
}
