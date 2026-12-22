import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { joinInside } from '../fs/safe-path.js';
import { parseSpecFeature, type SpecStage } from './stage.js';

/**
 * The per-spec Spec Kit flow. The core steps are fixed and never reordered. Extension hooks and
 * workflow steps are read from the workspace's `.specify/` and shown around them. Everything here only reads: ACC keeps its
 * own switches and assignments in acc.db and never writes `.specify/` or `specs/`.
 */

export const FLOW_CORE_STEPS = ['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge'] as const;
export type FlowCoreStep = (typeof FLOW_CORE_STEPS)[number];

/** Agents a flow or a step can be assigned to (the ACP agent ids). */
export const FLOW_AGENTS = ['kiro', 'cursor', 'claude', 'codex', 'hermes'] as const;
export type FlowAgent = (typeof FLOW_AGENTS)[number];

export type FlowSwitch = 'on' | 'off';

export type FlowNodeKind = 'core' | 'hook' | 'extra' | 'gate';

export interface FlowNode {
  /** `specify`, `hook:<before|after>:<anchor>:<extension>:<command>` or `workflow:<workflow>:<step>`. Gates have no key that is stored. */
  key: string;
  kind: FlowNodeKind;
  label: string;
  /** Spec Kit command of a hook or workflow step. */
  command?: string;
  extension?: string;
  /** Hook: `enabled` in extensions.yml. Read only. */
  specKitEnabled?: boolean;
  /** Hook: `optional` in extensions.yml. Read only. */
  optional?: boolean;
  description?: string;
  /** Workflow step: the hook it duplicated, so it shows once, at the workflow position. */
  hookNote?: string;
  /** Workflow step: id of its workflow. */
  workflowId?: string;
  /** Gate: the approval text. */
  message?: string;
  /** Hook: which side of its core step it sits on. */
  side?: 'before' | 'after';
  /** Hook, workflow step: the core step it hangs on (a workflow step: the core step before it). */
  anchor?: FlowCoreStep | null;
}

export function coreKey(step: FlowCoreStep): string {
  return step;
}

export function hookKey(side: 'before' | 'after', anchor: FlowCoreStep, extension: string, command: string): string {
  return `hook:${side}:${anchor}:${extension}:${command}`;
}

export function workflowKey(workflowId: string, stepId: string): string {
  return `workflow:${workflowId}:${stepId}`;
}

/* ------------------------------------------------------------------ reading .specify */

export interface ExtensionHook {
  side: 'before' | 'after';
  anchor: FlowCoreStep;
  extension: string;
  command: string;
  enabled: boolean;
  optional: boolean;
  priority: number;
  description: string | null;
}

function readYaml(file: string): unknown {
  try {
    return parseYaml(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const HOOK_POINT = new RegExp(`^(before|after)_(${FLOW_CORE_STEPS.join('|')})$`);

/**
 * Hooks of `.specify/extensions.yml` that hang on a core step, in file order within a point, then by `priority`.
 * Points that do not belong to a feature (constitution, init, checklist, analyze, taskstoissues) are left out.
 */
export function readExtensionHooks(repo: string): ExtensionHook[] {
  const doc = readYaml(path.join(repo, '.specify', 'extensions.yml'));
  const hooks = isRecord(doc) && isRecord(doc.hooks) ? doc.hooks : {};
  const found: ExtensionHook[] = [];
  for (const [point, list] of Object.entries(hooks)) {
    const match = HOOK_POINT.exec(point);
    if (!match || !Array.isArray(list)) continue;
    for (const item of list) {
      if (!isRecord(item) || typeof item.extension !== 'string' || typeof item.command !== 'string') continue;
      found.push({
        side: match[1] as 'before' | 'after',
        anchor: match[2] as FlowCoreStep,
        extension: item.extension,
        command: item.command,
        enabled: item.enabled !== false,
        optional: item.optional === true,
        priority: typeof item.priority === 'number' ? item.priority : 100,
        description: typeof item.description === 'string' ? item.description : null,
      });
    }
  }
  // Array.prototype.sort is stable: equal priorities keep their file order.
  return found.sort((a, b) => a.priority - b.priority);
}

export interface WorkflowStepInfo {
  id: string;
  command: string | null;
  type: 'step' | 'gate';
  message: string | null;
}

export interface WorkflowInfo {
  id: string;
  name: string;
  bundled: boolean;
  steps: WorkflowStepInfo[];
}

const CORE_COMMAND = new RegExp(`^speckit[.-](${FLOW_CORE_STEPS.join('|')})$`);

/** The core step a workflow command stands for, or null for an extension command (`speckit.red-team.run`). */
export function coreStepOfCommand(command: string | null | undefined): FlowCoreStep | null {
  const match = command ? CORE_COMMAND.exec(command) : null;
  return match ? (match[1] as FlowCoreStep) : null;
}

/** Every workflow under `.specify/workflows/<id>/workflow.yml`, with its steps. */
export function readWorkflows(repo: string): WorkflowInfo[] {
  const root = path.join(repo, '.specify', 'workflows');
  if (!existsSync(root)) return [];
  const registry = readJsonRecord(path.join(root, 'workflow-registry.json'));
  const registered = isRecord(registry?.workflows) ? registry.workflows : {};
  const out: WorkflowInfo[] = [];
  let entries: string[] = [];
  try {
    entries = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
  for (const dir of entries) {
    const doc = readYaml(path.join(root, dir, 'workflow.yml'));
    if (!isRecord(doc) || !Array.isArray(doc.steps)) continue;
    const meta = isRecord(doc.workflow) ? doc.workflow : {};
    const id = typeof meta.id === 'string' && meta.id ? meta.id : dir;
    const entry = registered[id];
    const bundled = id === 'speckit' || (isRecord(entry) && entry.source === 'bundled');
    const steps: WorkflowStepInfo[] = [];
    for (const raw of doc.steps) {
      if (!isRecord(raw) || typeof raw.id !== 'string') continue;
      steps.push({
        id: raw.id,
        command: typeof raw.command === 'string' ? raw.command : null,
        type: raw.type === 'gate' ? 'gate' : 'step',
        message: typeof raw.message === 'string' ? raw.message : null,
      });
    }
    out.push({ id, name: typeof meta.name === 'string' && meta.name ? meta.name : id, bundled, steps });
  }
  return out;
}

function readJsonRecord(file: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The workflow whose extra steps ACC shows: the first one that is not the bundled `speckit` workflow and has a step that is
 * neither a core command nor a gate. Null when there is none, and then only hooks are shown.
 */
export function pickWorkflow(workflows: WorkflowInfo[]): WorkflowInfo | null {
  const hasExtra = (workflow: WorkflowInfo) => workflow.steps.some((step) => step.type === 'step' && coreStepOfCommand(step.command ?? step.id) === null);
  return workflows.find((workflow) => !workflow.bundled && hasExtra(workflow)) ?? null;
}

/* ------------------------------------------------------------------ the node list */

/**
 * The nodes of one flow in display order. Per core step: `before` hooks, the step, `after` hooks, then the workflow steps and
 * gates that follow that step in the workflow file (up to the next core step). A workflow step whose command is already a
 * hook is shown once, here, and removed from the hook list.
 */
export function buildFlowNodes(hooks: ExtensionHook[], workflow: WorkflowInfo | null): FlowNode[] {
  const insertedCommands = new Set<string>();
  const trailing = new Map<FlowCoreStep | null, FlowNode[]>();
  if (workflow) {
    let anchor: FlowCoreStep | null = null;
    for (const step of workflow.steps) {
      const core = step.type === 'step' ? coreStepOfCommand(step.command ?? step.id) : null;
      if (core) {
        anchor = core;
        continue;
      }
      const list = trailing.get(anchor) ?? [];
      trailing.set(anchor, list);
      if (step.type === 'gate') {
        list.push({
          key: `gate:${workflow.id}:${step.id}`,
          kind: 'gate',
          label: step.id,
          ...(step.message ? { message: step.message } : {}),
          workflowId: workflow.id,
          anchor,
        });
        continue;
      }
      const command = step.command ?? step.id;
      insertedCommands.add(command);
      const duplicate = hooks.find((hook) => hook.command === command);
      list.push({
        key: workflowKey(workflow.id, step.id),
        kind: 'extra',
        label: step.id,
        command,
        workflowId: workflow.id,
        anchor,
        ...(duplicate ? { hookNote: `${duplicate.side}_${duplicate.anchor}` } : {}),
      });
    }
  }
  const nodes: FlowNode[] = [...(trailing.get(null) ?? [])];
  const hookNode = (hook: ExtensionHook): FlowNode => ({
    key: hookKey(hook.side, hook.anchor, hook.extension, hook.command),
    kind: 'hook',
    label: hook.extension,
    command: hook.command,
    extension: hook.extension,
    specKitEnabled: hook.enabled,
    optional: hook.optional,
    side: hook.side,
    anchor: hook.anchor,
    ...(hook.description ? { description: hook.description } : {}),
  });
  const shown = hooks.filter((hook) => !insertedCommands.has(hook.command));
  for (const step of FLOW_CORE_STEPS) {
    nodes.push(...shown.filter((hook) => hook.anchor === step && hook.side === 'before').map(hookNode));
    nodes.push({ key: coreKey(step), kind: 'core', label: step, command: `speckit.${step}`, anchor: step });
    nodes.push(...shown.filter((hook) => hook.anchor === step && hook.side === 'after').map(hookNode));
    nodes.push(...(trailing.get(step) ?? []));
  }
  return nodes;
}

/* ------------------------------------------------------------------ on/off */

export type SwitchSource = 'override' | 'default' | 'implicit';

export interface ResolvedNode extends FlowNode {
  enabled: boolean;
  /** Where the value came from: this spec's own choice, the Settings default, or nothing stored (on). */
  source: SwitchSource;
}

/** Spec override, else the Settings default, else on. Gates have no switch and are always on. */
export function effectiveSwitch(
  key: string,
  defaults: Record<string, FlowSwitch>,
  overrides: Record<string, FlowSwitch>
): { enabled: boolean; source: SwitchSource } {
  const own = overrides[key];
  if (own) return { enabled: own === 'on', source: 'override' };
  const general = defaults[key];
  if (general) return { enabled: general === 'on', source: 'default' };
  return { enabled: true, source: 'implicit' };
}

export function resolveFlow(nodes: FlowNode[], defaults: Record<string, FlowSwitch>, overrides: Record<string, FlowSwitch>): ResolvedNode[] {
  return nodes.map((node) =>
    node.kind === 'gate' ? { ...node, enabled: true, source: 'implicit' as const } : { ...node, ...effectiveSwitch(node.key, defaults, overrides) }
  );
}

/* ------------------------------------------------------------------ progress */

export type StepStatus = 'done' | 'running' | 'not_started';

/**
 * File-based status of each core step from the inferred stage. The stage is the furthest step whose output exists, so the steps
 * up to it are done. Only implement and converge stay `running` while the stage points at them: they have work left. `done` is a
 * state of the whole spec.
 */
export function coreStatus(stage: SpecStage | undefined): Record<FlowCoreStep, StepStatus> {
  const index = !stage ? -1 : stage === 'done' ? FLOW_CORE_STEPS.length : FLOW_CORE_STEPS.indexOf(stage);
  const out = {} as Record<FlowCoreStep, StepStatus>;
  FLOW_CORE_STEPS.forEach((step, i) => {
    const open = step === 'implement' || step === 'converge';
    out[step] = i < index || (i === index && !open) ? 'done' : i === index ? 'running' : 'not_started';
  });
  return out;
}

/**
 * The status of every step node. Core steps come from the stage. A workflow step has no file of its own: it counts as done
 * once the core step after it has started, which is when its gate was passed. Hooks and gates have no status.
 */
export function nodeStatuses(nodes: FlowNode[], stage: SpecStage | undefined): Record<string, StepStatus | null> {
  const core = coreStatus(stage);
  const result: Record<string, StepStatus | null> = {};
  nodes.forEach((node, index) => {
    if (node.kind === 'core') result[node.key] = core[node.label as FlowCoreStep];
    else if (node.kind === 'extra') {
      const next = nodes.slice(index + 1).find((item) => item.kind === 'core');
      result[node.key] = next ? (core[next.label as FlowCoreStep] === 'not_started' ? 'not_started' : 'done') : 'done';
    } else result[node.key] = null;
  });
  return result;
}

/** The first node that is on, has a status and is not done, in display order (core steps and workflow steps). */
export function nextRequiredNode(nodes: ResolvedNode[], stage: SpecStage | undefined): ResolvedNode | null {
  if (stage === 'done') return null;
  const status = nodeStatuses(nodes, stage);
  return nodes.find((node) => (node.kind === 'core' || node.kind === 'extra') && node.enabled && status[node.key] !== 'done') ?? null;
}

/* ------------------------------------------------------------------ assignment */

export interface EffectiveAssignment {
  agent: string | null;
  source: 'step' | 'flow' | 'none';
}

/** A step's own assignment wins, then the one of the whole flow (stored under the empty key), then none. */
export function effectiveAssignment(key: string, assignments: Record<string, string>): EffectiveAssignment {
  const own = assignments[key];
  if (own) return { agent: own, source: 'step' };
  const flow = assignments[''];
  if (flow) return { agent: flow, source: 'flow' };
  return { agent: null, source: 'none' };
}

/* ------------------------------------------------------------------ observed agents */

/** What a session did, as far as ACC recorded it. Paths are repo-relative or absolute. */
export interface SessionFact {
  id: string;
  /** Tool of the session (`kiro`, `cursor`, ...). */
  tool: string;
  specFeature: string | null;
  files: string[];
}

export interface ObserveInput {
  featureId: string;
  stage: SpecStage | undefined;
  hasClarifications: boolean;
  hasConvergence: boolean;
  sessions: SessionFact[];
}

export interface ObservedAgents {
  /** Every tool that worked on the spec. */
  flow: string[];
  /** Tools by node key. A session that cannot be placed on a step is in `flow` only. */
  steps: Record<string, string[]>;
  sessionIds: string[];
  stepSessions?: Record<string, string[]>;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The part of a path under `specs/<feature>/`, or null. Kiro's own `.kiro/specs/` folders are not Spec Kit specs. */
export function specFileOf(file: string, featureId: string): string | null {
  const normal = file.replace(/\\/g, '/');
  if (normal.includes('.kiro/specs/')) return null;
  const match = new RegExp(`(?:^|/)specs/${escapeRegExp(featureId)}/(.+)$`).exec(normal);
  return match?.[1] ?? null;
}

function stepsOfSpecFile(rest: string, input: ObserveInput): FlowCoreStep[] {
  const name = rest.split('/')[0] ?? '';
  if (name === 'spec.md') return input.hasClarifications ? ['specify', 'clarify'] : ['specify'];
  if (name === 'tasks.md') return input.hasConvergence ? ['tasks', 'converge'] : ['tasks'];
  if (['plan.md', 'research.md', 'data-model.md', 'quickstart.md', 'contracts'].includes(name)) return ['plan'];
  return [];
}

function isCode(file: string): boolean {
  const normal = file.replace(/\\/g, '/');
  return !/(?:^|\/)specs\//.test(normal) && !/(?:^|\/)\.specify\//.test(normal);
}

/**
 * Which tools worked on a spec, and on which step. A session belongs to the spec when its `spec_feature` is the feature or it
 * edited a file under `specs/<feature>/`. A step comes from the file: spec.md is specify (and clarify when the spec has a
 * Clarifications section), plan files are plan, tasks.md is tasks (and converge when it has a Convergence section). Code edits
 * outside `specs/` count as implement only once the spec reached implement. A session that fits no step stays on the flow.
 */
export function observeAgents(input: ObserveInput): ObservedAgents {
  const flow = new Set<string>();
  const steps = new Map<string, Set<string>>();
  const ids: string[] = [];
  const stepSessions: Record<string, string[]> = {};
  const implementReached = input.stage === 'implement' || input.stage === 'converge' || input.stage === 'done';
  for (const session of input.sessions) {
    const rest = session.files.map((file) => specFileOf(file, input.featureId)).filter((item): item is string => item !== null);
    if (session.specFeature !== input.featureId && rest.length === 0) continue;
    ids.push(session.id);
    flow.add(session.tool);
    const placed = new Set<FlowCoreStep>();
    for (const item of rest) for (const step of stepsOfSpecFile(item, input)) placed.add(step);
    if (implementReached && session.files.some((file) => specFileOf(file, input.featureId) === null && isCode(file))) placed.add('implement');
    for (const step of placed) {
      const set = steps.get(coreKey(step)) ?? new Set<string>();
      set.add(session.tool);
      (stepSessions[coreKey(step)] ??= []).push(session.id);
      steps.set(coreKey(step), set);
    }
  }
  return {
    flow: [...flow].sort(),
    steps: Object.fromEntries([...steps].map(([key, set]) => [key, [...set].sort()])),
    sessionIds: ids,
    stepSessions,
  };
}

/**
 * The one agent to show for a spec: the flow assignment when there is one, else the tool of the latest session linked to the
 * spec (`sessionIds` come from `observeAgents`). `startedAt` is an ISO string.
 */
export function specHeadlineAgent(
  assignments: Record<string, string>,
  sessions: { id: string; tool: string; startedAt: string }[],
  sessionIds: string[]
): { agent: string; source: 'assigned' | 'session' } | null {
  const assigned = assignments[''];
  if (assigned) return { agent: assigned, source: 'assigned' };
  const linked = new Set(sessionIds);
  let latest: { tool: string; startedAt: string } | null = null;
  for (const session of sessions) if (linked.has(session.id) && (!latest || session.startedAt >= latest.startedAt)) latest = session;
  return latest ? { agent: latest.tool, source: 'session' } : null;
}

/** True when the spec has a `## Clarifications` or `### Clarifications` section. */
export function hasClarifications(specMarkdown: string): boolean {
  return /^#{2,3}\s+Clarifications?\b/im.test(specMarkdown);
}

/** True when tasks.md has a `## Phase N: Convergence` section. */
export function hasConvergence(tasksMarkdown: string): boolean {
  return /^##\s+Phase\s+\d+\s*:\s*Convergence\b/im.test(tasksMarkdown);
}

/* ------------------------------------------------------------------ one spec's flow */

export interface FlowRow extends ResolvedNode {
  /** File-based status of a core step, a guess for a workflow step, null for hooks and gates. */
  status: StepStatus | null;
  /** Tools seen working on this node. */
  sessionIds?: string[];
  observed: string[];
  assigned: EffectiveAssignment;
  /** True when this spec has its own choice for the node (so "Use default" does something). */
  hasOverride: boolean;
}

export interface SpecFlowInput {
  repoPath: string;
  featureId: string;
  /** ACC defaults per node key. */
  defaults: Record<string, FlowSwitch>;
  /** This spec's own choices per node key. */
  overrides: Record<string, FlowSwitch>;
  /** Agent per node key, `''` for the whole flow. */
  assignments: Record<string, string>;
  sessions: SessionFact[];
}

export interface SpecFlow {
  feature: { id: string; name: string; stage: SpecStage; tasksDone: number; tasksTotal: number } | null;
  workflow: { id: string; name: string } | null;
  rows: FlowRow[];
  /** The first node that is on and not done. Null when the spec is done or has no feature folder. */
  nextRequired: string | null;
  /** The flow went past clarify and spec.md has no Clarifications section. A note only: clarify is not switched off. */
  skipClarify: boolean;
  observedFlow: string[];
  flowAssignment: EffectiveAssignment;
}

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** Everything the spec screen shows, from the repo files and the ACC choices passed in. Reads only. */
export function readSpecFlow(input: SpecFlowInput): SpecFlow {
  const specsRoot = path.join(input.repoPath, 'specs');
  // `featureId` comes from the URL: one folder name, never a path.
  const dir = /^[\w.-]+$/.test(input.featureId) && input.featureId !== '..' ? joinInside(specsRoot, input.featureId) : path.join(specsRoot, '.no-such-feature');
  const feature = parseSpecFeature(dir, input.featureId);
  const spec = readText(path.join(dir, 'spec.md'));
  const tasks = readText(path.join(dir, 'tasks.md'));
  const clarified = hasClarifications(spec);
  const stage = feature?.stage;
  const workflow = pickWorkflow(readWorkflows(input.repoPath));
  const nodes = buildFlowNodes(readExtensionHooks(input.repoPath), workflow);
  const resolved = resolveFlow(nodes, input.defaults, input.overrides);
  const status = nodeStatuses(nodes, stage);
  const observed = observeAgents({
    featureId: input.featureId,
    stage,
    hasClarifications: clarified,
    hasConvergence: hasConvergence(tasks),
    sessions: input.sessions,
  });
  const next = nextRequiredNode(resolved, stage);
  const rows: FlowRow[] = resolved.map((node) => ({
    ...node,
    status: status[node.key] ?? null,
    sessionIds: observed.stepSessions?.[node.key] ?? [],
    observed: observed.steps[node.key] ?? [],
    assigned: effectiveAssignment(node.key, input.assignments),
    hasOverride: node.key in input.overrides,
  }));
  return {
    feature: feature ? { id: feature.featureId, name: feature.name, stage: feature.stage, tasksDone: feature.tasksDone, tasksTotal: feature.tasksTotal } : null,
    workflow: workflow ? { id: workflow.id, name: workflow.name } : null,
    rows,
    nextRequired: next?.key ?? null,
    skipClarify: Boolean(feature) && ['plan', 'tasks', 'implement', 'converge', 'done'].includes(feature?.stage ?? '') && !clarified,
    observedFlow: observed.flow,
    flowAssignment: input.assignments[''] ? { agent: input.assignments[''], source: 'flow' } : { agent: null, source: 'none' },
  };
}

/* ------------------------------------------------------------------ chat context */

const MAX_CONTEXT_NODES = 60;

function describeNode(row: FlowRow): string {
  const place =
    row.kind === 'hook'
      ? `extension ${row.side} ${row.anchor}: ${row.extension} (${row.command})`
      : row.kind === 'extra'
        ? `workflow step: ${row.label} (${row.command})`
        : row.kind === 'gate'
          ? `approval gate: ${row.label}`
          : `step: ${row.label}`;
  if (row.kind === 'gate') return `- ${place}`;
  const parts = [
    row.enabled ? 'on' : 'off',
    row.source === 'override' ? 'own choice for this spec' : row.source === 'default' ? 'ACC default' : 'not set, on',
    ...(row.status ? [row.status.replace('_', ' ')] : []),
    ...(row.kind === 'hook' ? [`Spec Kit ${row.specKitEnabled ? 'enabled' : 'disabled'}`, row.optional ? 'optional' : 'required'] : []),
    ...(row.observed.length > 0 ? [`seen: ${row.observed.join(', ')}`] : []),
    ...(row.assigned.agent ? [`assigned: ${row.assigned.agent}${row.assigned.source === 'flow' ? ' (whole flow)' : ''}`] : []),
  ];
  return `- ${place} - ${parts.join('; ')}`;
}

/**
 * The first message of a chat started from the spec screen: where the spec stands and what the reader switched, so the agent
 * knows it. The chat shows this text too. It states that the switches are ACC's own and do not license edits to Spec Kit files.
 */
export function specChatContext(input: { workspaceId: string; featureId: string; flow: SpecFlow }): string {
  const { flow } = input;
  const feature = flow.feature;
  const lines = [
    `Context from Agent Control Center. Workspace: ${input.workspaceId}. Spec Kit feature: ${input.featureId}${feature ? ` (${feature.name})` : ''}.`,
    feature
      ? `Stage inferred from specs/${input.featureId}/: ${feature.stage}. Tasks: ${feature.tasksDone}/${feature.tasksTotal} done.`
      : `specs/${input.featureId}/ has no Spec Kit file yet.`,
    `Next required step: ${flow.nextRequired ?? 'none'}.`,
    'Flow, in order. "off" means the owner switched the step off for this spec in ACC; Spec Kit commands still work if asked:',
    ...flow.rows.slice(0, MAX_CONTEXT_NODES).map(describeNode),
    ...(flow.rows.length > MAX_CONTEXT_NODES ? [`- ... ${flow.rows.length - MAX_CONTEXT_NODES} more`] : []),
    `Agents seen on this spec: ${flow.observedFlow.join(', ') || 'none'}. Assigned to the whole flow: ${flow.flowAssignment.agent ?? 'nobody'}.`,
    ...(flow.skipClarify ? ['Note: the spec went past clarify and spec.md has no Clarifications section.'] : []),
    'Do not edit .specify/ or specs/ because of ACC settings alone. Edit them only when the owner asks you to.',
  ];
  return lines.join('\n');
}
