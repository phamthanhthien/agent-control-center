import { normalizeNewlines } from './hash.js';
import type { CanonicalAgent } from './schema.js';
import type { TeamFile } from './team-schema.js';
import type { LintIssue } from '../registry/lint.js';
import {
  CANONICAL_TOOLS,
  ROLE_TOOLS,
  usesShell,
  writesFiles,
  type AdvisorRef,
  type EffortRef,
  type LaunchTool,
  type ModelRef,
  type ModelTier,
  type Position,
  type RoleLayer,
  type RoleOverrides,
  type RoleTool,
  type RoleToolOverride,
  type RoleType,
  type RolesFile,
} from './role-schema.js';

export type { LaunchTool, Position, RoleTool, RoleType, RolesFile, RoleLayer, ModelRef, EffortRef, AdvisorRef, RoleToolOverride, RoleOverrides, ModelTier };

/** First YAML comment line of an exported agent file. Its presence is half of the proof that ACC wrote the file. */
export const MANAGED_AGENT_MARKER = '# Managed by agent-control-center';

export type RoleLayerName = 'default' | 'registry' | 'team' | 'machine' | 'workspace';

export interface RoleWarning {
  code: string;
  message: string;
}

/** Model id per tool and tier. A missing entry means the tier has no model for that tool. */
export type TierMap = Partial<Record<RoleTool, Partial<Record<ModelTier, string>>>>;

/** Built-in tier ids. Claude uses aliases so Claude Code keeps resolving them as models move. Codex and Cursor have none. */
export const DEFAULT_TIERS: TierMap = {
  'claude-code': { fast: 'haiku', balanced: 'sonnet', strong: 'opus' },
  kiro: { fast: 'claude-haiku-5.5', balanced: 'claude-sonnet-5.5', strong: 'claude-opus-5.5' },
};

/**
 * The built-in tiers with the team file's `tiers:` block and then the machine's `tiers:` block laid over them, tool by
 * tool and tier by tier. The machine wins over the team, as it does for roles.
 */
export function mergeTiers(custom?: RolesFile['tiers'], team?: RolesFile['tiers']): TierMap {
  const out: TierMap = {};
  for (const tool of ROLE_TOOLS) {
    const merged = { ...DEFAULT_TIERS[tool], ...team?.[tool], ...custom?.[tool] };
    if (Object.keys(merged).length > 0) out[tool] = merged;
  }
  return out;
}

export interface RoleDefaults {
  model: ModelRef;
  effort: EffortRef;
  readOnly: boolean;
  tools: string[];
  disallowedTools: string[];
  advisorModel: AdvisorRef;
}

const READ_TOOLS = ['read', 'grep', 'glob'];
const READ_AND_WEB = [...READ_TOOLS, 'web-fetch', 'web-search'];

export const ROLE_TYPE_DEFAULTS: Record<RoleType, RoleDefaults> = {
  planner: { model: 'strong', effort: 'high', readOnly: true, tools: READ_AND_WEB, disallowedTools: [], advisorModel: 'none' },
  worker: { model: 'balanced', effort: 'medium', readOnly: false, tools: [], disallowedTools: [], advisorModel: 'strong' },
  explorer: { model: 'fast', effort: 'low', readOnly: true, tools: READ_TOOLS, disallowedTools: [], advisorModel: 'none' },
  researcher: { model: 'fast', effort: 'medium', readOnly: true, tools: READ_AND_WEB, disallowedTools: [], advisorModel: 'none' },
  advisor: { model: 'strong', effort: 'high', readOnly: true, tools: READ_AND_WEB, disallowedTools: [], advisorModel: 'none' },
  reviewer: { model: 'inherit', effort: 'inherit', readOnly: true, tools: READ_TOOLS, disallowedTools: [], advisorModel: 'none' },
  custom: { model: 'inherit', effort: 'inherit', readOnly: false, tools: [], disallowedTools: [], advisorModel: 'none' },
};

/**
 * Default model tier and effort of a position. They replace the defaults of the role type, and only where no layer set
 * `model` or `effort`. `readOnly`, tools and the advisor still come from the role type.
 */
export const POSITION_DEFAULTS: Record<Position, { model: ModelRef; effort: EffortRef }> = {
  chief: { model: 'strong', effort: 'high' },
  director: { model: 'balanced', effort: 'medium' },
  specialist: { model: 'fast', effort: 'low' },
};

export interface ResolvedRole {
  name: string;
  title: string;
  description: string;
  roleType: RoleType;
  /** Team position, or null when the role is not part of a team. */
  position: Position | null;
  enabled: boolean;
  model: ModelRef;
  effort: EffortRef;
  readOnly: boolean;
  tools: string[];
  disallowedTools: string[];
  advisorModel: AdvisorRef;
  body: string;
  overrides: RoleOverrides;
  commands?: string[];
  /** Which layer set each field, for `acc agent show`. */
  sources: Record<string, RoleLayerName>;
}

const TIER_RANK: Record<string, number> = { fast: 0, balanced: 1, strong: 2 };

interface Layer {
  name: RoleLayerName;
  data: RoleLayer;
}

function mergeOverrides(base: RoleOverrides | undefined, next: RoleOverrides | undefined): RoleOverrides {
  const out: RoleOverrides = { ...base };
  for (const [tool, value] of Object.entries(next ?? {}) as [RoleTool, RoleToolOverride | undefined][]) {
    if (value) out[tool] = { ...out[tool], ...value };
  }
  return out;
}

function agentLayer(agent: CanonicalAgent): RoleLayer {
  return {
    description: agent.description,
    roleType: agent.roleType,
    enabled: agent.enabled,
    ...(agent.position ? { position: agent.position } : {}),
    ...(agent.title ? { title: agent.title } : {}),
    ...(agent.model !== undefined ? { model: agent.model } : {}),
    ...(agent.effort !== undefined ? { effort: agent.effort } : {}),
    ...(agent.readOnly !== undefined ? { readOnly: agent.readOnly } : {}),
    // An empty list in an agent file means "not said": the role type decides. A machine layer can still set `tools: []`.
    ...(agent.tools.length > 0 ? { tools: agent.tools } : {}),
    ...(agent.disallowedTools ? { disallowedTools: agent.disallowedTools } : {}),
    ...(agent.advisorModel !== undefined ? { advisorModel: agent.advisorModel } : {}),
    ...(agent.overrides ? { overrides: agent.overrides } : {}),
    ...(agent.commands ? { commands: agent.commands } : {}),
    prompt: agent.body,
  };
}

function merge(name: string, layers: Layer[]): { role: ResolvedRole | null; issues: { message: string; severity: 'error' | 'warn' }[] } {
  const issues: { message: string; severity: 'error' | 'warn' }[] = [];
  const sources: Record<string, RoleLayerName> = {};
  const set: Partial<RoleLayer> = {};
  let overrides: RoleOverrides = {};
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer.data) as [keyof RoleLayer, unknown][]) {
      if (value === undefined) continue;
      if (key === 'overrides') {
        overrides = mergeOverrides(overrides, value as RoleOverrides);
        sources.overrides = layer.name;
      } else {
        (set as Record<string, unknown>)[key] = value;
        sources[key] = layer.name;
      }
    }
  }
  if (!set.description) {
    issues.push({ message: `role ${name} has no description (a role defined in roles.yaml or a team file needs one)`, severity: 'error' });
    return { role: null, issues };
  }
  const roleType = set.roleType ?? 'custom';
  const position = set.position ?? null;
  const defaults: RoleDefaults = { ...ROLE_TYPE_DEFAULTS[roleType], ...(position ? POSITION_DEFAULTS[position] : {}) };
  const pick = <K extends keyof RoleDefaults>(key: K): RoleDefaults[K] => {
    const value = (set as Record<string, unknown>)[key];
    if (value === undefined) {
      sources[key] = 'default';
      return defaults[key];
    }
    return value as RoleDefaults[K];
  };
  const role: ResolvedRole = {
    name,
    title: set.title ?? name,
    description: set.description,
    roleType,
    position,
    enabled: set.enabled ?? true,
    model: pick('model'),
    effort: pick('effort'),
    readOnly: pick('readOnly'),
    tools: [...pick('tools')],
    disallowedTools: [...pick('disallowedTools')],
    advisorModel: pick('advisorModel'),
    body: normalizeNewlines(set.prompt ?? '').replace(/^\n/, ''),
    overrides,
    ...(set.commands ? { commands: [...set.commands] } : {}),
    sources,
  };
  if (role.commands?.length && (!role.readOnly || !usesShell(role.tools)))
    issues.push({ message: `role ${name}: commands requires readOnly: true and a shell tool`, severity: 'error' });
  if (role.readOnly && writesFiles(role.tools)) issues.push({ message: `role ${name}: readOnly: true cannot list edit or write`, severity: 'error' });
  for (const [tool, override] of Object.entries(role.overrides)) {
    if ((override.readOnly ?? role.readOnly) && writesFiles(override.tools ?? []))
      issues.push({ message: `role ${name}: readOnly: true cannot list edit or write in overrides.${tool}.tools`, severity: 'error' });
  }
  if (role.readOnly && (usesShell(role.tools) || Object.values(role.overrides).some((item) => usesShell(item.tools ?? []))))
    issues.push({
      message: `role ${name}: readOnly with shell can still write files; Claude Code and Kiro do not enforce read-only for shell`,
      severity: 'warn',
    });
  const modelRank = TIER_RANK[role.model];
  const advisorRank = TIER_RANK[role.advisorModel];
  if (modelRank !== undefined && advisorRank !== undefined && advisorRank < modelRank)
    issues.push({
      message: `role ${name}: advisorModel ${role.advisorModel} is below model ${role.model}; Claude Code does not attach a weaker advisor`,
      severity: 'warn',
    });
  if (role.roleType === 'advisor' && role.advisorModel !== 'none' && role.advisorModel !== 'inherit')
    issues.push({ message: `role ${name}: an advisor does not get an advisor`, severity: 'warn' });
  if (role.description.length > 200)
    issues.push({ message: `role ${name}: description is over 200 characters; Claude loads every description into context`, severity: 'warn' });
  return { role: issues.some((item) => item.severity === 'error') ? null : role, issues };
}

/**
 * Layers, lowest first: built-in defaults of the role type and position, registry file, team file (`roles:` of the team
 * in use), machine (`roles.yaml` `roles:`), workspace (`roles.yaml` `workspaces.<id>.roles:`). Each layer merges field by
 * field; arrays replace. A person's own layers win over the team, so a team file never takes away a personal choice.
 */
export function resolveRoles(
  registryAgents: readonly CanonicalAgent[],
  overrides: RolesFile | null,
  workspaceId?: string,
  team: TeamFile | null = null
): { roles: ResolvedRole[]; issues: LintIssue[] } {
  const roles: ResolvedRole[] = [];
  const issues: LintIssue[] = [];
  const registryByName = new Map<string, CanonicalAgent>();
  for (const agent of registryAgents) {
    if (registryByName.has(agent.name)) {
      issues.push({ file: agent.sourcePath, message: `duplicate role ${agent.name} (also ${registryByName.get(agent.name)?.sourcePath})` });
      continue;
    }
    registryByName.set(agent.name, agent);
  }
  const teamRoles = team?.roles ?? {};
  const machine = overrides?.roles ?? {};
  const workspace =
    (workspaceId !== undefined && Object.hasOwn(overrides?.workspaces ?? {}, workspaceId) ? overrides?.workspaces?.[workspaceId]?.roles : undefined) ?? {};
  const names = new Set([...registryByName.keys(), ...Object.keys(teamRoles), ...Object.keys(machine), ...Object.keys(workspace)]);
  for (const name of [...names].sort()) {
    const agent = registryByName.get(name);
    const layers: Layer[] = [];
    if (agent) layers.push({ name: 'registry', data: agentLayer(agent) });
    if (Object.hasOwn(teamRoles, name) && teamRoles[name]) layers.push({ name: 'team', data: teamRoles[name] as RoleLayer });
    if (Object.hasOwn(machine, name) && machine[name]) layers.push({ name: 'machine', data: machine[name] as RoleLayer });
    if (Object.hasOwn(workspace, name) && workspace[name]) layers.push({ name: 'workspace', data: workspace[name] as RoleLayer });
    const file = agent?.sourcePath ?? (team && Object.hasOwn(teamRoles, name) && !Object.hasOwn(machine, name) ? `teams/${team.id}.yaml` : 'roles.yaml');
    const result = merge(name, layers);
    for (const issue of result.issues) issues.push({ file, message: issue.message, severity: issue.severity });
    if (result.role) roles.push(result.role);
  }
  return { roles, issues };
}

export function resolveRole(
  name: string,
  registryAgents: readonly CanonicalAgent[],
  overrides: RolesFile | null,
  workspaceId?: string,
  team: TeamFile | null = null
): ResolvedRole | null {
  return resolveRoles(registryAgents, overrides, workspaceId, team).roles.find((role) => role.name === name) ?? null;
}

/** Roles to export for a workspace: enabled, inside the workspace's `only` list, and not switched off for Claude Code. */
export function exportedRoles(roles: readonly ResolvedRole[], overrides: RolesFile | null, workspaceId: string): ResolvedRole[] {
  const entry = Object.hasOwn(overrides?.workspaces ?? {}, workspaceId) ? overrides?.workspaces?.[workspaceId] : undefined;
  const only = entry?.only ? new Set(entry.only) : null;
  return roles.filter((role) => role.enabled && role.overrides['claude-code']?.enabled !== false && (!only || only.has(role.name)));
}

/** Whether `acc sync` writes Claude Code agent files for this workspace. Opt-in per workspace. */
export function claudeExportOn(overrides: RolesFile | null, workspaceId: string): boolean {
  return Object.hasOwn(overrides?.workspaces ?? {}, workspaceId) && overrides?.workspaces?.[workspaceId]?.export?.['claude-code'] === true;
}

export function resolveModel(
  model: ModelRef,
  tool: RoleTool,
  tiers: TierMap
): { value: string | null; from: 'tier' | 'literal' | 'inherit'; warning?: RoleWarning } {
  if (model === 'inherit') return { value: null, from: 'inherit' };
  if (model === 'fast' || model === 'balanced' || model === 'strong') {
    const value = tiers[tool]?.[model];
    if (value) return { value, from: 'tier' };
    return {
      value: null,
      from: 'tier',
      warning: { code: 'tier-unmapped', message: `no ${toolLabel(tool)} model for tier ${model}; set tiers.${tool}.${model} in ~/.acc/roles.yaml.` },
    };
  }
  return { value: model, from: 'literal' };
}

export function resolveEffort(effort: EffortRef, tool: RoleTool): { value: string | null; warning?: RoleWarning } {
  if (effort === 'inherit') return { value: null };
  if (effort === 'max' && tool === 'codex') return { value: 'xhigh', warning: { code: 'effort-clamped', message: 'Codex has no max effort; using xhigh.' } };
  if ((effort === 'max' || effort === 'xhigh') && tool === 'cursor')
    return { value: 'high', warning: { code: 'effort-clamped', message: `Cursor has no ${effort} effort; using high.` } };
  return { value: effort };
}

function toolLabel(tool: RoleTool): string {
  return { 'claude-code': 'Claude Code', kiro: 'Kiro', codex: 'Codex', cursor: 'Cursor', acp: 'ACP' }[tool];
}

const CLAUDE_TOOL_NAMES: Record<string, string> = {
  read: 'Read',
  grep: 'Grep',
  glob: 'Glob',
  edit: 'Edit',
  write: 'Write',
  shell: 'Bash',
  'web-fetch': 'WebFetch',
  'web-search': 'WebSearch',
  task: 'Agent',
};
const KIRO_TOOL_NAMES: Record<string, string> = {
  read: 'fs_read',
  grep: 'grep',
  glob: 'glob',
  edit: 'fs_write',
  write: 'fs_write',
  shell: 'execute_bash',
  'web-fetch': 'web_fetch',
  'web-search': 'web_search',
  task: 'subagent',
};

/** Canonical tool names in the tool's own spelling. A `mcp:<server>` name with `__` in it has no safe spelling and is dropped. */
export function mapTools(tools: readonly string[], tool: RoleTool): string[] {
  const table = tool === 'kiro' ? KIRO_TOOL_NAMES : CLAUDE_TOOL_NAMES;
  const out: string[] = [];
  for (const name of tools) {
    let mapped: string | undefined;
    if (name.startsWith('mcp:')) {
      const server = name.slice('mcp:'.length);
      if (server.includes('__')) continue;
      mapped = tool === 'kiro' ? `@${server}` : `mcp__${server}`;
    } else mapped = (CANONICAL_TOOLS as readonly string[]).includes(name) ? table[name] : undefined;
    if (mapped && !out.includes(mapped)) out.push(mapped);
  }
  return out;
}

export interface LaunchFlags {
  tool: RoleTool;
  /** To append after the tool's own command. Never joined into a shell string here. */
  argv: string[];
  effective: { model: string | null; effort: string | null; advisorModel: string | null; readOnly: 'enforced' | 'advisory' | 'off' };
  warnings: RoleWarning[];
  untested?: true;
}

export interface LaunchContext {
  env?: NodeJS.ProcessEnv;
  tiers?: TierMap;
  /** The role is exported as an agent file in the workspace: Claude then gets `--agent <name>` instead of `--tools`. */
  agentFile?: boolean;
}

const READ_ONLY_FALLBACK = READ_TOOLS;

function claudeEnvWarnings(model: string | null, effort: string | null, env: Record<string, string | undefined>): RoleWarning[] {
  const warnings: RoleWarning[] = [];
  const set = (key: string): string | undefined => (env[key] && env[key] !== '' ? env[key] : undefined);
  const levelEnv = set('CLAUDE_CODE_EFFORT_LEVEL');
  if (levelEnv && effort) warnings.push({ code: 'env-effort-override', message: `CLAUDE_CODE_EFFORT_LEVEL=${levelEnv} overrides effort ${effort}.` });
  const subagentModel = set('CLAUDE_CODE_SUBAGENT_MODEL');
  if (subagentModel) {
    if (set('CLAUDE_CODE_SUBAGENT_MODEL_FORCE') === '1')
      warnings.push({
        code: 'env-subagent-model-forced',
        message: `CLAUDE_CODE_SUBAGENT_MODEL=${subagentModel} with CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1 ignores the model of every subagent.`,
      });
    else
      warnings.push({
        code: 'env-subagent-model',
        message: `CLAUDE_CODE_SUBAGENT_MODEL=${subagentModel} is used only by subagents without a model; ACC always writes one.`,
      });
  }
  const subagentEffort = set('CLAUDE_CODE_SUBAGENT_EFFORT');
  if (subagentEffort && !effort)
    warnings.push({ code: 'env-subagent-effort', message: `CLAUDE_CODE_SUBAGENT_EFFORT=${subagentEffort} applies because this role has effort inherit.` });
  const anthropic = set('ANTHROPIC_MODEL');
  if (anthropic && !model) warnings.push({ code: 'env-model', message: `ANTHROPIC_MODEL=${anthropic} decides what "inherit" means.` });
  const alias = model ? { haiku: 'HAIKU', sonnet: 'SONNET', opus: 'OPUS' }[model] : undefined;
  if (alias && set(`ANTHROPIC_DEFAULT_${alias}_MODEL`))
    warnings.push({
      code: 'env-alias',
      message: `ANTHROPIC_DEFAULT_${alias}_MODEL=${set(`ANTHROPIC_DEFAULT_${alias}_MODEL`)} changes what ${model} resolves to.`,
    });
  return warnings;
}

/** Arguments to add to a tool's command line so a session runs with the role's model, effort and advisor. */
export function buildLaunchFlags(role: ResolvedRole, tool: LaunchTool, ctx: LaunchContext = {}): LaunchFlags {
  const tiers = ctx.tiers ?? mergeTiers();
  const override = role.overrides[tool];
  const warnings: RoleWarning[] = [];
  const argv: string[] = [];
  const result: LaunchFlags = {
    tool,
    argv,
    effective: { model: null, effort: null, advisorModel: null, readOnly: 'off' },
    warnings,
    ...(tool === 'cursor' ? { untested: true as const } : {}),
  };
  if (override?.enabled === false) {
    warnings.push({ code: 'tool-disabled', message: `role ${role.name} is switched off for ${toolLabel(tool)}.` });
    return result;
  }
  const modelRef = override?.model ?? role.model;
  const effortRef = override?.effort ?? role.effort;
  const advisorRef = override?.advisorModel ?? role.advisorModel;
  const readOnly = override?.readOnly ?? role.readOnly;
  const model = resolveModel(modelRef, tool, tiers);
  if (model.warning) warnings.push(model.warning);
  const effort = resolveEffort(effortRef, tool);
  if (effort.warning) warnings.push(effort.warning);
  result.effective.model = model.value;
  result.effective.effort = effort.value;

  let advisor: string | null = null;
  const wantsAdvisor = role.roleType !== 'advisor' && advisorRef !== 'none' && advisorRef !== 'inherit';
  if (wantsAdvisor) {
    if (tool === 'claude-code') {
      const resolved = resolveModel(advisorRef, tool, tiers);
      if (resolved.warning) warnings.push(resolved.warning);
      advisor = resolved.value;
    } else warnings.push({ code: 'advisor-unsupported', message: `${toolLabel(tool)} has no advisor option; advisor ${advisorRef} is not used.` });
  }
  result.effective.advisorModel = advisor;

  if (tool === 'claude-code') {
    if (model.value) argv.push('--model', model.value);
    if (effort.value) argv.push('--effort', effort.value);
    if (advisor) argv.push('--advisor', advisor);
    if (ctx.agentFile) argv.push('--agent', override?.name ?? role.name);
    else {
      const allowed = override?.tools ?? mapTools(role.tools.length > 0 ? role.tools : readOnly ? READ_ONLY_FALLBACK : [], tool);
      const denied = override?.disallowedTools ?? mapTools(role.disallowedTools, tool);
      if (allowed.length > 0) argv.push('--tools', allowed.join(','));
      if (denied.length > 0) argv.push('--disallowedTools', denied.join(','));
    }
    result.effective.readOnly = readOnly ? 'enforced' : 'off';
    warnings.push(...claudeEnvWarnings(model.value, effort.value, ctx.env ?? {}));
  } else if (tool === 'kiro') {
    if (model.value) argv.push('--model', model.value);
    if (effort.value) argv.push('--effort', effort.value);
    if (readOnly) {
      result.effective.readOnly = 'advisory';
      warnings.push({ code: 'read-only-not-enforced', message: 'Kiro has no flag that makes a session read-only; use a Kiro agent with limited tools.' });
    }
  } else if (tool === 'codex') {
    if (model.value) argv.push('-m', model.value);
    if (readOnly) {
      argv.push('-s', 'read-only');
      result.effective.readOnly = 'enforced';
    }
    if (effort.value) argv.push('-c', `model_reasoning_effort="${effort.value}"`);
  } else {
    if (model.value) argv.push('-m', model.value);
    if (effort.value) argv.push('--reasoning-effort', effort.value);
    if (readOnly) {
      result.effective.readOnly = 'advisory';
      warnings.push({ code: 'read-only-not-enforced', message: 'Cursor read-only is advisory here.' });
    }
    warnings.push({ code: 'untested', message: 'Cursor flags are not verified.' });
  }
  return result;
}

const SAFE_WORD = /^[A-Za-z0-9_@+=:,./-]+$/;

/** Arguments quoted for the chosen shell. For printing to a person; ACC itself never runs the result. */
export function formatArgv(argv: readonly string[], shell: 'posix' | 'powershell' | 'cmd'): string {
  return argv
    .map((arg) => {
      if (arg !== '' && SAFE_WORD.test(arg)) return arg;
      if (shell === 'posix') return `'${arg.replace(/'/g, `'\\''`)}'`;
      if (shell === 'powershell') return `'${arg.replace(/'/g, `''`)}'`;
      if (/[%!]/.test(arg)) throw new Error(`cmd cannot quote ${JSON.stringify(arg)} safely (it has % or !); use --shell powershell or posix`);
      // Windows argv parsing doubles runs of backslashes only before a quote (including the closing quote).
      let quoted = '"';
      let slashes = 0;
      for (const char of arg) {
        if (char === '\\') {
          slashes++;
          continue;
        }
        quoted += '\\'.repeat(char === '"' ? 2 * slashes + 1 : slashes) + char;
        slashes = 0;
      }
      return quoted + '\\'.repeat(2 * slashes) + '"';
    })
    .join(' ');
}

/** Agent name Claude Code sees, and the exported file name: the per-tool override, else the role id. */
export function claudeAgentName(role: ResolvedRole): string {
  return role.overrides['claude-code']?.name ?? role.name;
}

/** The text of `.claude/agents/<name>.md` for a role. Pure: same input, same bytes on every platform. */
export function renderClaudeAgent(role: ResolvedRole, tiers: TierMap = mergeTiers()): string {
  const override = role.overrides['claude-code'];
  const model = override?.model ?? role.model;
  const effort = override?.effort ?? role.effort;
  const readOnly = override?.readOnly ?? role.readOnly;
  const modelValue = model === 'inherit' ? 'inherit' : resolveModel(model, 'claude-code', tiers).value;
  const effortValue = resolveEffort(effort, 'claude-code').value;
  const tools = override?.tools ?? mapTools(role.tools, 'claude-code');
  const denied = [...(override?.disallowedTools ?? mapTools(role.disallowedTools, 'claude-code'))];
  if (readOnly) for (const name of ['Edit', 'Write', 'NotebookEdit']) if (!denied.includes(name)) denied.push(name);
  const name = claudeAgentName(role);
  const lines = [
    '---',
    `${MANAGED_AGENT_MARKER} (agent ${role.name}). Change it with \`acc agent set ${role.name}\`; a hand edit here is kept, not synced.`,
    `name: ${name}`,
    `description: ${JSON.stringify(role.description)}`,
    ...(tools.length > 0 ? [`tools: ${tools.join(', ')}`] : []),
    ...(denied.length > 0 ? [`disallowedTools: ${denied.join(', ')}`] : []),
    ...(modelValue ? [`model: ${modelValue}`] : []),
    ...(effortValue ? [`effort: ${effortValue}`] : []),
    '---',
  ];
  const body = normalizeNewlines(role.body).trimEnd();
  return `${lines.join('\n')}\n${body ? `\n${body}\n` : ''}`;
}

/** True when the file starts with the frontmatter marker ACC writes, after CRLF is turned into LF. */
export function hasManagedMarker(text: string): boolean {
  const lines = normalizeNewlines(text).split('\n', 3);
  return lines[0] === '---' && (lines[1] ?? '').startsWith(MANAGED_AGENT_MARKER);
}

/** The `name:` of the frontmatter of an agent file, or null. */
export function agentFileName(text: string): string | null {
  const lines = normalizeNewlines(text).split('\n');
  if (lines[0] !== '---') return null;
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (line === '---') return null;
    const match = /^name:\s*(.*?)\s*$/.exec(line);
    if (match) return (match[1] ?? '').replace(/^(["'])(.*)\1$/, '$2');
  }
  return null;
}
