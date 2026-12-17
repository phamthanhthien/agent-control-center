import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { THRESHOLD_KEYS } from '@acc/core';
import {
  MemoryError,
  applyMemoryBulk,
  closeDatabase,
  ingestModeOf,
  openDatabase,
  resetBudgetThresholds,
  runMemoryItemOp,
  runMemoryMaintenanceOp,
  archiveSessions,
  deleteSessions,
  unarchiveSessions,
  setHandoffSetting,
  setHandoffSummarizeTool,
  setBudgetThreshold,
  setMemorySetting,
  setWorkspaceDisabled,
} from '@acc/db';
import { createDatabaseContainer } from '@acc/server/container';
import { serverStatus, stopServer, waitForServer } from '@acc/server/control';
import { nodeIndexFs, nodeIndexWatch } from '@acc/server/indexer/node';
import { combineGeneration, createDataVersionProbe, createReadCache } from '@acc/server/cache';
import { createLiveHub, createLiveSource, createLiveStream } from '@acc/server/live';
import { createReadServices } from '@acc/server/reads';
import { runServer } from '@acc/server/lifecycle';
import {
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
import { createDashboardAcp } from '../acp/dashboard-acp.js';
import { accBinPath } from '../accBin.js';
import { isCliDbOp, runCliDbOp } from './cli-db.js';
import { spoolDir } from '../hooks/telemetry.js';
import { ingestNow } from '../sessions/sessions.js';
import { readMachinesCore, readOnboardingCore, runInitCore } from './setup-data.js';
import { readHookHealthCore, readOverviewCore } from './dashboard-data.js';
import { createFlowServices } from './flow-data.js';
import { applySwitchesCore, readRuleDetailCore, readSkillDetailCore } from './library-data.js';
import { acpEnabled, accHome, ensureAccHome, resolveAccRoot } from './engine.js';
import { createPackageServices } from './packages-data.js';
import { readMcpDataCore, readSpeckitDataCore, readSpeckitExtensionsCore, readTargetsDataCore } from './integrations-data.js';
import { readPrivacyCore, setContentCore, setTelemetryCore } from './privacy-data.js';
import { readSystemCore } from './system-data.js';
import { pageSwitchData, readSwitchDataForServer } from './switch-data.js';
import { doctorReport } from './switches.js';
import { applyProjectOnly } from '../project-only/service.js';
import { addWorkspace } from '../workspace-add/add.js';
import { applyWorkspaceTools } from './toolsCommand.js';
import { deleteWorkspace } from './workspace.js';
import { applyMerge } from './workspace-merge.js';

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
      // Mutations the dashboard sends in ACC_WRITE_MODE=server (budget limits first).
      writes: {
        saveBudgetLimits: async (limits) => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            for (const key of THRESHOLD_KEYS) setBudgetThreshold(write, key, limits[key]);
          } finally {
            closeDatabase(write);
          }
        },
        resetBudgetLimits: async () => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            resetBudgetThresholds(write);
          } finally {
            closeDatabase(write);
          }
        },
        setMemorySwitch: async (workspace, key, on) => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            setMemorySetting(write, workspace, key, on ? 'on' : 'off');
          } finally {
            closeDatabase(write);
          }
        },
        setMemorySetting: async (workspace, key, value) => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            setMemorySetting(write, workspace, key, value);
          } finally {
            closeDatabase(write);
          }
        },
        memoryBulk: async (op, ids) => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            return { ok: true, count: applyMemoryBulk(write, op, ids) };
          } catch (error) {
            if (error instanceof MemoryError) return { ok: false, message: error.message };
            throw error;
          } finally {
            closeDatabase(write);
          }
        },
        memoryItem: async (change) => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            return runMemoryItemOp(write, change);
          } finally {
            closeDatabase(write);
          }
        },
        memoryMaintenance: async (change) => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            return runMemoryMaintenanceOp(write, change);
          } finally {
            closeDatabase(write);
          }
        },
        saveSetting: async (change) => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            if (change.op === 'handoff-switch') setHandoffSetting(write, change.workspaceId, change.key, change.value);
            else setHandoffSummarizeTool(write, '*', change.value);
          } finally {
            closeDatabase(write);
          }
        },
        archiveSessions: async (op, ids) => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            return op === 'archive' ? archiveSessions(write, ids) : unarchiveSessions(write, ids);
          } finally {
            closeDatabase(write);
          }
        },
        deleteSessions: async (ids) => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            return deleteSessions(write, home, ids);
          } finally {
            closeDatabase(write);
          }
        },
        mergeWorkspace: async (input) => {
          try {
            const outcome = applyMerge(input);
            return {
              ok: true as const,
              summary: {
                moved: outcome.result.moved,
                folded: outcome.result.folded.memories,
                rewritten: outcome.result.rewritten.paths,
                backup: outcome.result.backup,
                disabledSource: outcome.result.disabledSource,
                removed: outcome.removed !== null,
                purgeAfter: outcome.removed?.trash.purgeAfter ?? null,
              },
            };
          } catch (error) {
            return { ok: false as const, message: error instanceof Error ? error.message : 'Could not merge the workspaces' };
          }
        },
        deleteWorkspace: async (id) => {
          try {
            const result = deleteWorkspace(id);
            return {
              ok: true as const,
              removed: result.files.filter((file) => file.result === 'deleted' || file.result === 'cleaned').length,
              kept: result.files.filter((file) => file.result === 'kept-modified').length,
              purgeAfter: result.trash.purgeAfter,
            };
          } catch (error) {
            return { ok: false as const, message: error instanceof Error ? error.message : 'Could not delete the workspace' };
          }
        },
        saveWorkspaceTools: async (id, tools, purge) => {
          try {
            const result = await applyWorkspaceTools(id, tools, purge);
            return {
              ok: true as const,
              messages: (result.tools ?? []).flatMap((tool) =>
                tool.install && tool.install.status !== 'present' ? [tool.install.message] : tool.setup ? [tool.setup] : []
              ),
            };
          } catch (error) {
            return { ok: false as const, message: error instanceof Error ? error.message : 'Could not change the tools' };
          }
        },
        addWorkspace: async (input) => {
          try {
            return await addWorkspace(input);
          } catch (error) {
            return { ok: false, code: 'sync-failed', message: error instanceof Error ? error.message : 'Could not add the workspace' };
          }
        },
        applyProjectOnly: async (id, next) => {
          try {
            const applied = await applyProjectOnly(id, next);
            return { ok: true as const, message: applied.message };
          } catch (error) {
            return { ok: false as const, message: error instanceof Error ? error.message : 'Could not change the mode' };
          }
        },
        setWorkspaceEnabled: async (id, enabled) => {
          const write = openDatabase(path.join(home, 'acc.db'));
          try {
            setWorkspaceDisabled(write, id, !enabled);
            return true;
          } catch (error) {
            if (error instanceof Error && error.message.startsWith('Unknown workspace')) return false;
            throw error;
          } finally {
            closeDatabase(write);
          }
        },
      },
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
      // Library > Packages (Installed, Versions, Trash) of apps/dashboard.
      packages: createPackageServices(),
      // Settings > Machines and Onboarding of apps/dashboard.
      setup: {
        machines: () => readMachinesCore({ version }),
        onboarding: () => readOnboardingCore(),
        init: async () => runInitCore(),
      },
      // Architecture (Archify) and the Spec Kit flow screens of apps/dashboard.
      flow: createFlowServices(),
      // The Agents page of apps/dashboard: this process hosts the agents it starts (sessions, cards, the stream).
      acp: createDashboardAcp(),
      // In server mode the server owns ingest: a reconcile timer plus POST /api/v1/ingest/once.
      ingest: ingestModeOf() === 'server' ? () => ingestNow({ autoPrune: false }) : undefined,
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
