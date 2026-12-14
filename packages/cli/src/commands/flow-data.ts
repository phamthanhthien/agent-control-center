import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { AGENTS } from '@acc/acp';
import { FLOW_AGENTS, FLOW_CORE_STEPS, readSpecFlow, specChatContext } from '@acc/core';
import {
  clearFlowOverride,
  closeDatabase,
  listSpecSessionFacts,
  openDatabase,
  readFlowAssignments,
  readFlowDefaults,
  readFlowOverrides,
  setFlowAssignment,
  setFlowDefault,
  setFlowOverride,
  type AccDatabase,
} from '@acc/db';
import type { ArchifyPage, FlowActionResult, FlowDefaults, FlowServices, SpecFlowPage } from '@acc/server/flow';
import { archifyBinPath, archifyCacheDir, archifyRunner, buildArchify, listArchify, resolveArchifyFile, type ArchifyRunner } from '../archify/build.js';
import { listWorkspaces } from '../hooks/hooks.js';
import { accHome, resolveAccRoot } from './engine.js';

/*
 * The Architecture (Archify) page and the Spec Kit flow screens of the dashboard (GET/POST /api/v1/archify*,
 * /api/v1/speckit/defaults and /api/v1/speckit/specs/*). Mirrors apps/web features/library/server/{archify,actions,speckit-flow}.ts
 * and features/settings/server/speckit-defaults.ts. Only acc.db, the Archify cache under ACC_HOME and the workspace files are
 * read; ACC's own choices are stored in acc.db and nothing is written to `.specify/` or `specs/`.
 */

const FEATURE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

function dbFile(): string {
  return path.join(accHome(), 'acc.db');
}

/** Run `fn` on the database, or answer `fallback` when it is missing or the read fails. */
function withFlowDb<T>(fn: (db: AccDatabase) => T, fallback: T): T {
  if (!existsSync(dbFile())) return fallback;
  const db = openDatabase(dbFile());
  try {
    return fn(db);
  } catch {
    return fallback;
  } finally {
    closeDatabase(db);
  }
}

/** Run a write on the database. It throws when the database cannot be opened, and the caller turns that into a message. */
function writeFlowDb<T>(fn: (db: AccDatabase) => T): T {
  const db = openDatabase(dbFile());
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

const failed = (error: unknown, fallback: string): FlowActionResult => ({ ok: false, message: error instanceof Error ? error.message : fallback });

/** The registered workspace and the spec folder it must have, or the reason there is none. */
async function specTarget(workspaceId: string, featureId: string): Promise<{ path: string } | string> {
  const workspace = (await listWorkspaces()).find((item) => item.id === workspaceId);
  if (!workspace) return 'Unknown workspace';
  if (!FEATURE.test(featureId)) return 'The request is not valid';
  return { path: workspace.path };
}

/** Checks that the workspace is registered and the node key is one of the spec's nodes (or `''` for the whole flow). */
async function checkedNode(workspaceId: string, featureId: string, nodeKey: string, allowFlow: boolean): Promise<string | null> {
  const target = await specTarget(workspaceId, featureId);
  if (typeof target === 'string') return target;
  if (nodeKey === '' && allowFlow) return null;
  const flow = readSpecFlow({ repoPath: target.path, featureId, defaults: {}, overrides: {}, assignments: {}, sessions: [] });
  const node = flow.rows.find((row) => row.key === nodeKey);
  return !node || node.kind === 'gate' ? 'Unknown step' : null;
}

export interface FlowOptions {
  /** Replaces the vendored Archify run (tests). */
  runner?: ArchifyRunner;
}

export function createFlowServices(options: FlowOptions = {}): FlowServices {
  return {
    archify: () => readArchifyPage(),
    buildArchify: (workspaceId) => buildArchifyDiagrams(workspaceId, options.runner),
    archifyFile: async (name) => {
      const file = resolveArchifyFile(accHome(), name);
      if (!file) return null;
      try {
        return readFileSync(file, 'utf8');
      } catch {
        return null;
      }
    },
    defaults: async () => readFlowDefaultRows(),
    setDefault: async (step, enabled) => setFlowDefaultSwitch(step, enabled),
    specFlow: (workspaceId, featureId) => readSpecFlowPage(workspaceId, featureId),
    setNodeSwitch: (input) => setSpecNodeSwitch(input),
    resetNodeSwitch: (input) => resetSpecNodeSwitch(input),
    assignAgent: (input) => assignSpecAgent(input),
  };
}

/** What is built under `<ACC_HOME>/archify/repos/` for each registered workspace, and the overview. */
export async function readArchifyPage(): Promise<ArchifyPage> {
  const home = accHome();
  const workspaces = (await listWorkspaces()).map((item) => ({ id: item.id, path: item.path })).sort((a, b) => a.id.localeCompare(b.id));
  return { ...listArchify(home, workspaces), cacheDir: archifyCacheDir(home) };
}

/** Build the Archify diagrams: one workspace, or all of them and the overview. Runs the vendored Archify, writes into ACC_HOME only. */
export async function buildArchifyDiagrams(workspaceId?: string, runner?: ArchifyRunner): Promise<FlowActionResult> {
  try {
    const workspaces = (await listWorkspaces()).map((item) => ({ id: item.id, path: item.path }));
    if (workspaceId !== undefined && !workspaces.some((item) => item.id === workspaceId)) return { ok: false, message: 'Unknown workspace' };
    const result = await buildArchify(workspaces, {
      home: accHome(),
      runner: runner ?? archifyRunner(archifyBinPath(resolveAccRoot(process.cwd()))),
      ...(workspaceId === undefined ? {} : { only: [workspaceId] }),
    });
    const bad = result.repos.filter((repo) => !repo.ok);
    const lines = bad.map((repo) => `${repo.id}: ${repo.message}`);
    if (!result.overview.ok) lines.push(`overview: ${result.overview.message}`);
    return lines.length === 0
      ? { ok: true, message: `Built ${result.repos.length} diagram${result.repos.length === 1 ? '' : 's'} and the overview` }
      : { ok: false, message: `Built ${result.repos.length - bad.length} of ${result.repos.length}. ${lines.join('\n')}` };
  } catch (error) {
    return failed(error, 'Could not build the diagrams');
  }
}

/** ACC's default switch of each core Spec Kit step. A step with no stored default is on. */
export function readFlowDefaultRows(): FlowDefaults {
  const defaults = withFlowDb((db) => readFlowDefaults(db), {} as Record<string, 'on' | 'off'>);
  return { rows: FLOW_CORE_STEPS.map((step) => ({ step, enabled: defaults[step] !== 'off', stored: step in defaults })) };
}

/** Change ACC's default for one core step. Specs with their own choice keep it. Stored in acc.db only. */
export function setFlowDefaultSwitch(step: string, enabled: boolean): FlowActionResult {
  if (!(FLOW_CORE_STEPS as readonly string[]).includes(step)) return { ok: false, message: 'The request is not valid' };
  try {
    writeFlowDb((db) => setFlowDefault(db, step, enabled ? 'on' : 'off'));
    return { ok: true, message: enabled ? `${step} is on by default` : `${step} is off by default` };
  } catch (error) {
    return failed(error, 'Could not save');
  }
}

/** Null when the workspace is not registered or has no such folder under `specs/`. */
export async function readSpecFlowPage(workspaceId: string, featureId: string): Promise<SpecFlowPage | null> {
  const workspace = (await listWorkspaces()).find((item) => item.id === workspaceId);
  if (!workspace || !FEATURE.test(featureId)) return null;
  if (!existsSync(path.join(workspace.path, 'specs', featureId))) return null;
  const stored = withFlowDb(
    (db) => ({
      defaults: readFlowDefaults(db),
      overrides: readFlowOverrides(db, workspaceId, featureId),
      assignments: readFlowAssignments(db, workspaceId, featureId),
      sessions: listSpecSessionFacts(db, workspaceId).map((session) => ({
        id: session.id,
        tool: session.tool,
        specFeature: session.specFeature,
        files: session.files,
      })),
    }),
    { defaults: {}, overrides: {}, assignments: {}, sessions: [] }
  );
  const flow = readSpecFlow({ repoPath: workspace.path, featureId, ...stored });
  return {
    workspaceId,
    featureId,
    flow,
    context: specChatContext({ workspaceId, featureId, flow }),
    agents: [...FLOW_AGENTS],
    untestedAgents: FLOW_AGENTS.filter((id) => Boolean(AGENTS[id]?.untested)),
  };
}

/** Switch a node on or off for one spec. Stores ACC's choice only; Spec Kit files are not touched. */
export async function setSpecNodeSwitch(input: { workspaceId: string; featureId: string; nodeKey: string; enabled: boolean }): Promise<FlowActionResult> {
  try {
    const problem = await checkedNode(input.workspaceId, input.featureId, input.nodeKey, false);
    if (problem) return { ok: false, message: problem };
    writeFlowDb((db) => setFlowOverride(db, input.workspaceId, input.featureId, input.nodeKey, input.enabled ? 'on' : 'off'));
    return { ok: true, message: input.enabled ? 'On for this spec' : 'Off for this spec' };
  } catch (error) {
    return failed(error, 'Could not save');
  }
}

/** "Use default": removes this spec's own choice for a node. */
export async function resetSpecNodeSwitch(input: { workspaceId: string; featureId: string; nodeKey: string }): Promise<FlowActionResult> {
  try {
    const problem = await checkedNode(input.workspaceId, input.featureId, input.nodeKey, false);
    if (problem) return { ok: false, message: problem };
    writeFlowDb((db) => clearFlowOverride(db, input.workspaceId, input.featureId, input.nodeKey));
    return { ok: true, message: 'Back to the default' };
  } catch (error) {
    return failed(error, 'Could not save');
  }
}

/** Assign an agent to the whole flow (`nodeKey` empty) or to one node. `agent: null` removes the assignment. Nothing is started. */
export async function assignSpecAgent(input: { workspaceId: string; featureId: string; nodeKey: string; agent: string | null }): Promise<FlowActionResult> {
  try {
    const problem = await checkedNode(input.workspaceId, input.featureId, input.nodeKey, true);
    if (problem) return { ok: false, message: problem };
    if (input.agent !== null && !(FLOW_AGENTS as readonly string[]).includes(input.agent)) return { ok: false, message: 'Unknown agent' };
    writeFlowDb((db) => setFlowAssignment(db, input.workspaceId, input.featureId, input.nodeKey, input.agent));
    return { ok: true, message: input.agent ? `Assigned to ${input.agent}` : 'Not assigned' };
  } catch (error) {
    return failed(error, 'Could not save');
  }
}
