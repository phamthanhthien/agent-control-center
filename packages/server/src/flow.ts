/*
 * Payloads of the Architecture (Archify) and Spec Kit flow routes:
 *   GET  /api/v1/archify, POST /api/v1/archify/build, GET /api/v1/archify/files/:file
 *   GET  /api/v1/speckit/defaults, POST /api/v1/speckit/defaults
 *   GET  /api/v1/speckit/specs/:workspace/:feature and POST .../switch, .../reset, .../agent
 * This file holds types and request parsers only, so browser code (apps/dashboard) can import it without pulling in Node
 * modules. The shaping lives in the CLI package, which this one cannot import; the host injects it as FlowServices.
 */

/** The result of a write, shown to the person as one line. */
export interface FlowActionResult {
  ok: boolean;
  message: string;
}

export interface ArchifyEntry {
  id: string;
  /** Plain `.html` file name in the cache folder, served by GET /api/v1/archify/files/:file. */
  file: string;
  /** ISO time the diagram was built, or null when there is none. */
  builtAt: string | null;
}

/** What is built under `<ACC_HOME>/archify/repos/` for each registered workspace, and the overview. */
export interface ArchifyPage {
  overview: { file: string; builtAt: string } | null;
  repos: ArchifyEntry[];
  /** Where the files live, shown as text. */
  cacheDir: string;
}

/** ACC's default switch of one core Spec Kit step. */
export interface FlowDefaultRow {
  step: string;
  enabled: boolean;
  /** False when nothing is stored, so the step is on by default. */
  stored: boolean;
}

export interface FlowDefaults {
  rows: FlowDefaultRow[];
}

export type FlowStepStatus = 'done' | 'running' | 'not_started';
export type FlowNodeKind = 'core' | 'hook' | 'extra' | 'gate';

/** One node of a spec's flow: a core step, an extension hook, a workflow step or a gate. Mirrors `FlowRow` of @acc/core. */
export interface SpecFlowRow {
  key: string;
  kind: FlowNodeKind;
  label: string;
  command?: string;
  extension?: string;
  specKitEnabled?: boolean;
  optional?: boolean;
  description?: string;
  hookNote?: string;
  workflowId?: string;
  message?: string;
  side?: 'before' | 'after';
  anchor?: string | null;
  enabled: boolean;
  source: 'override' | 'default' | 'implicit';
  status: FlowStepStatus | null;
  sessionIds?: string[];
  observed: string[];
  assigned: { agent: string | null; source: 'step' | 'flow' | 'none' };
  hasOverride: boolean;
}

export interface SpecFlowData {
  feature: { id: string; name: string; stage: string; tasksDone: number; tasksTotal: number } | null;
  workflow: { id: string; name: string } | null;
  rows: SpecFlowRow[];
  nextRequired: string | null;
  skipClarify: boolean;
  observedFlow: string[];
  flowAssignment: { agent: string | null; source: 'step' | 'flow' | 'none' };
}

/** The spec screen: the flow, the first message the chat sends, and the agents a step can be given. */
export interface SpecFlowPage {
  workspaceId: string;
  featureId: string;
  flow: SpecFlowData;
  /** The first message the chat sends with the reader's own text. */
  context: string;
  agents: string[];
  /** Flow agents whose ACP adapter is marked untested in the registry; the picker badges them. */
  untestedAgents: string[];
}

/** Handlers of the flow routes. Reads resolve null when there is nothing to show; writes never throw, they answer `ok: false`. */
export interface FlowServices {
  archify(): Promise<ArchifyPage>;
  /** Builds one workspace (`workspaceId`) or every workspace and the overview. Runs the vendored Archify. */
  buildArchify(workspaceId?: string): Promise<FlowActionResult>;
  /** The HTML of one built diagram, or null when the name is not a file of the cache. */
  archifyFile(name: string): Promise<string | null>;
  defaults(): Promise<FlowDefaults>;
  setDefault(step: string, enabled: boolean): Promise<FlowActionResult>;
  /** Null when the workspace is not registered or has no such folder under `specs/`. */
  specFlow(workspaceId: string, featureId: string): Promise<SpecFlowPage | null>;
  setNodeSwitch(input: { workspaceId: string; featureId: string; nodeKey: string; enabled: boolean }): Promise<FlowActionResult>;
  resetNodeSwitch(input: { workspaceId: string; featureId: string; nodeKey: string }): Promise<FlowActionResult>;
  /** `nodeKey` empty is the whole flow. `agent: null` removes the assignment. Nothing is started. */
  assignAgent(input: { workspaceId: string; featureId: string; nodeKey: string; agent: string | null }): Promise<FlowActionResult>;
}

/** The six core steps, in order (same list as FLOW_CORE_STEPS of @acc/core). */
export const FLOW_STEP_IDS = ['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge'] as const;

/** Workspace ids as stored by acc sync (repo folder names). */
export const FLOW_WORKSPACE_ID = /^[A-Za-z0-9._-]{1,120}$/;
/** One folder name under `specs/`. */
export const FLOW_FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
/** A plain `.html` name at the top of the Archify cache. */
export const ARCHIFY_FILE = /^[A-Za-z0-9][A-Za-z0-9_-]*\.html$/;

const NODE_KEY_MAX = 400;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Body of POST /archify/build: an optional workspace id. Null when malformed. */
export function parseArchifyBuild(body: unknown): { workspaceId?: string } | null {
  if (body === null || body === undefined) return {};
  const v = record(body);
  if (!v) return null;
  if (v.workspaceId === undefined || v.workspaceId === null) return {};
  return typeof v.workspaceId === 'string' && FLOW_WORKSPACE_ID.test(v.workspaceId) ? { workspaceId: v.workspaceId } : null;
}

/** Body of POST /speckit/defaults. */
export function parseDefaultChange(body: unknown): { step: string; enabled: boolean } | null {
  const v = record(body);
  if (!v || typeof v.step !== 'string' || typeof v.enabled !== 'boolean') return null;
  return (FLOW_STEP_IDS as readonly string[]).includes(v.step) ? { step: v.step, enabled: v.enabled } : null;
}

/** The node key of a body: a string up to 400 characters (empty is the whole flow). */
function nodeKeyOf(v: Record<string, unknown>): string | null {
  return typeof v.nodeKey === 'string' && v.nodeKey.length <= NODE_KEY_MAX ? v.nodeKey : null;
}

/** Body of POST .../switch, .../reset and .../agent. `enabled` and `agent` are read only for the routes that need them. */
export function parseNodeChange(body: unknown, kind: 'switch'): { nodeKey: string; enabled: boolean } | null;
export function parseNodeChange(body: unknown, kind: 'reset'): { nodeKey: string } | null;
export function parseNodeChange(body: unknown, kind: 'agent'): { nodeKey: string; agent: string | null } | null;
export function parseNodeChange(body: unknown, kind: 'switch' | 'reset' | 'agent'): { nodeKey: string; enabled?: boolean; agent?: string | null } | null {
  const v = record(body);
  if (!v) return null;
  const nodeKey = nodeKeyOf(v);
  if (nodeKey === null) return null;
  if (kind === 'reset') return { nodeKey };
  if (kind === 'switch') return typeof v.enabled === 'boolean' ? { nodeKey, enabled: v.enabled } : null;
  if (v.agent === null) return { nodeKey, agent: null };
  return typeof v.agent === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(v.agent) ? { nodeKey, agent: v.agent } : null;
}
