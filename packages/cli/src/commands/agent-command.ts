import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  LAUNCH_TOOLS,
  advisorRefSchema,
  effortRefSchema,
  modelRefSchema,
  ROLE_TOOLS,
  buildLaunchFlags,
  claudeAgentName,
  claudeExportOn,
  exportedRoles,
  formatArgv,
  hasManagedMarker,
  joinInside,
  loadActiveTeam,
  loadRegistry,
  loadRoleOverrides,
  mergeTiers,
  renderClaudeAgent,
  resolveRoles,
  setRoleFields,
  setWorkspaceExport,
  unsetRoleFields,
  type LaunchTool,
  type ResolvedRole,
  type RoleTool,
  type RolesFile,
  type TeamFile,
} from '@acc/core';
import { flagValues, parseArgs, type ParsedArgs } from '../args.js';
import { resolveAccRoot, syncRepo } from './engine.js';
import { workspacePath } from './rulesScan.js';

export const AGENT_USAGE = `Usage:
  acc agent list [--workspace <id>] [--json]
  acc agent show <name> [--workspace <id>] [--tool <tool>] [--json]
  acc agent new <id> [--role <roleType>]
  acc agent set <name> [--model <m>] [--effort <e>] [--advisor <m>|--no-advisor] [--read-only|--no-read-only] [--tool <tool>] [--workspace <id>]
  acc agent unset <name> [<field>...] [--tool <tool>] [--workspace <id>]
  acc agent flags <name> --tool <claude-code|kiro|codex|cursor> [--workspace <id>] [--model <m>] [--effort <e>] [--shell posix|powershell|cmd] [--json]
  acc agent export <name>|--all --tool claude-code [--out <dir>] [--dry-run]
  acc agent enable|disable [--workspace <id>] [--tool claude-code] [--only <a,b>] [--no-sync]
  acc agent sync [repo] [--dry-run] [--force-agents]
`;

export interface AgentOutput {
  stdout: string;
  stderr: string;
  code: number;
}

const FIELD_ALIASES: Record<string, string> = { advisor: 'advisorModel', 'read-only': 'readOnly' };
const VALUE_FLAGS = ['workspace', 'tool', 'model', 'effort', 'advisor', 'shell', 'out', 'only', 'role'];

class UsageError extends Error {}

function fail(message: string, usage = false): never {
  throw new UsageError(usage ? `${message}\n${AGENT_USAGE}` : message);
}

function flag(parsed: ParsedArgs, name: string): string | undefined {
  const value = parsed.flags[name];
  return Array.isArray(value) ? value[value.length - 1] : undefined;
}

export interface Loaded {
  root: string;
  /** The team file in use for the workspace, when there is one and it is valid. */
  team: TeamFile | null;
  registryAgents: ReturnType<typeof loadRegistry>['agents'];
  load: ReturnType<typeof loadRoleOverrides>;
  roles: ResolvedRole[];
  issues: ReturnType<typeof resolveRoles>['issues'];
  tiers: ReturnType<typeof mergeTiers>;
}

/** Roles of a workspace with every layer applied, including the team file in use. Shared with `acc team`. */
export function loadRoleContext(cwd: string, workspaceId?: string): Loaded {
  const root = resolveAccRoot(cwd);
  const registryAgents = loadRegistry(root).agents;
  const load = loadRoleOverrides();
  const active = loadActiveTeam(load.data, workspaceId);
  const { roles, issues } = resolveRoles(registryAgents, load.data, workspaceId, active.team);
  // A team that is named but unreadable is reported, and the roles resolve without it.
  if (active.error) issues.push({ file: 'roles.yaml', message: `team ${active.id ?? ''} is not applied: ${active.error}`, severity: 'warn' });
  return { root, team: active.team, registryAgents, load, roles, issues, tiers: mergeTiers(load.data?.tiers, active.team?.tiers) };
}
const loadAll = loadRoleContext;

function parseRef<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, value: string, label: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) fail(`Not a valid ${label}: ${JSON.stringify(value)}`);
  return parsed.data;
}

function toolFlag(parsed: ParsedArgs, allowed: readonly string[], required: boolean): string | undefined {
  const value = flag(parsed, 'tool');
  if (value === undefined) {
    if (required) fail(`--tool is required: ${allowed.join(', ')}`, true);
    return undefined;
  }
  if (!allowed.includes(value)) fail(`Unknown tool ${value}. Use one of: ${allowed.join(', ')}`);
  return value;
}

function defaultShell(): 'posix' | 'powershell' | 'cmd' {
  return process.platform === 'win32' ? 'powershell' : 'posix';
}

function describeFlags(role: ResolvedRole, tool: LaunchTool, tiers: Loaded['tiers'], agentFile: boolean): ReturnType<typeof buildLaunchFlags> {
  return buildLaunchFlags(role, tool, { env: process.env, tiers, agentFile });
}

function layerNote(role: ResolvedRole, field: string): string {
  const source = role.sources[field];
  return source === 'team' || source === 'machine' || source === 'workspace' ? ` [${source}]` : '';
}

function list(parsed: ParsedArgs, cwd: string): AgentOutput {
  const workspaceId = flag(parsed, 'workspace');
  const all = loadAll(cwd, workspaceId);
  const json = parsed.flags.json === true;
  const rows = all.roles.map((role) => {
    const perTool = Object.fromEntries(
      LAUNCH_TOOLS.map((tool) => {
        const result = buildLaunchFlags(role, tool, { tiers: all.tiers });
        return [tool, { model: result.effective.model, effort: result.effective.effort }];
      })
    );
    return {
      name: role.name,
      roleType: role.roleType,
      position: role.position,
      model: role.model,
      effort: role.effort,
      readOnly: role.readOnly,
      enabled: role.enabled,
      tools: perTool,
      sources: role.sources,
    };
  });
  if (json) {
    const body = { roles: rows, issues: all.issues, ...(all.load.error ? { error: all.load.error } : {}) };
    return { stdout: `${JSON.stringify(body, null, 2)}\n`, stderr: '', code: all.load.error ? 1 : 0 };
  }
  const lines: string[] = [];
  const header = ['NAME', 'TYPE', 'POSITION', 'MODEL', 'EFFORT', 'READ-ONLY', 'ENABLED', 'CLAUDE-CODE', 'KIRO'];
  const table = all.roles.map((role) => {
    const row = rows.find((item) => item.name === role.name);
    const show = (tool: LaunchTool): string => {
      const value = row?.tools[tool];
      return `${value?.model ?? 'inherit'}/${value?.effort ?? 'inherit'}`;
    };
    return [
      role.name,
      role.roleType,
      role.position ? `${role.position}${layerNote(role, 'position')}` : '-',
      `${role.model}${layerNote(role, 'model')}`,
      `${role.effort}${layerNote(role, 'effort')}`,
      `${role.readOnly}${layerNote(role, 'readOnly')}`,
      String(role.enabled),
      show('claude-code'),
      show('kiro'),
    ];
  });
  const widths = header.map((title, index) => Math.max(title.length, ...table.map((row) => (row[index] ?? '').length)));
  const format = (row: string[]): string =>
    row
      .map((cell, index) => cell.padEnd(widths[index] ?? 0))
      .join('  ')
      .trimEnd();
  lines.push(format(header), ...table.map(format));
  let stderr = '';
  for (const issue of all.issues) stderr += `${issue.severity === 'warn' ? 'warn ' : 'error '}${issue.file}: ${issue.message}\n`;
  if (all.load.error) stderr += `error ${all.load.error}\n`;
  return { stdout: `${lines.join('\n')}\n`, stderr, code: all.load.error ? 1 : 0 };
}

function exportedHere(all: Loaded, role: ResolvedRole, workspaceId: string | undefined): boolean {
  if (!workspaceId || !all.load.data || !claudeExportOn(all.load.data, workspaceId)) return false;
  return exportedRoles(all.roles, all.load.data, workspaceId).some((item) => item.name === role.name);
}

function show(parsed: ParsedArgs, cwd: string): AgentOutput {
  const name = parsed.positional[1];
  if (!name) fail('acc agent show needs a role name', true);
  const workspaceId = flag(parsed, 'workspace');
  const all = loadAll(cwd, workspaceId);
  const role = all.roles.find((item) => item.name === name);
  if (!role) fail(`Unknown role ${name}. Run acc agent list.`);
  const only = toolFlag(parsed, LAUNCH_TOOLS, false) as LaunchTool | undefined;
  const tools = only ? [only] : [...LAUNCH_TOOLS];
  const perTool = tools.map((tool) => {
    const flags = describeFlags(role, tool, all.tiers, exportedHere(all, role, workspaceId));
    if (tool === 'claude-code' && existsSync(path.join(homedir(), '.claude', 'agents', `${claudeAgentName(role)}.md`)))
      flags.warnings.push({
        code: 'shadows-user-agent',
        message: `a project file .claude/agents/${claudeAgentName(role)}.md shadows your ~/.claude/agents file of the same name.`,
      });
    return flags;
  });
  if (parsed.flags.json === true) return { stdout: `${JSON.stringify({ role, tools: perTool }, null, 2)}\n`, stderr: '', code: 0 };
  const lines = [
    `${role.name} (${role.roleType}${role.position ? `, ${role.position}` : ''})${role.enabled ? '' : ' [disabled]'}`,
    `  description: ${role.description}`,
    ...(['position', 'model', 'effort', 'readOnly', 'advisorModel', 'tools', 'disallowedTools', 'enabled'] as const)
      .filter((field) => field !== 'position' || role.position !== null)
      .map((field) => {
        const value = role[field];
        return `  ${field}: ${Array.isArray(value) ? `[${value.join(', ')}]` : String(value)} (${role.sources[field] ?? 'registry'})`;
      }),
  ];
  for (const flags of perTool) {
    lines.push(
      `  ${flags.tool}: model=${flags.effective.model ?? 'inherit'} effort=${flags.effective.effort ?? 'inherit'} advisor=${flags.effective.advisorModel ?? 'none'} read-only=${flags.effective.readOnly}${flags.untested ? ' (untested)' : ''}`,
      `    ${formatArgv(flags.argv, defaultShell()) || '(no flags)'}`
    );
    for (const warning of flags.warnings) lines.push(`    warning ${warning.code}: ${warning.message}`);
  }
  return { stdout: `${lines.join('\n')}\n`, stderr: '', code: 0 };
}

/** Message when the roles of the changed file do not all resolve: the edit is refused and the file stays as it was. */
function checkRoles(all: Loaded, name: string, workspaceId: string | undefined): (data: RolesFile) => string | null {
  return (data) => {
    const result = resolveRoles(all.registryAgents, data, workspaceId, all.team);
    const problem = result.issues.find((issue) => issue.severity !== 'warn' && issue.message.includes(`role ${name}`));
    return problem ? problem.message : null;
  };
}

function assertKnownRole(all: Loaded, name: string): void {
  const known =
    all.registryAgents.some((agent) => agent.name === name) ||
    Object.keys(all.load.data?.roles ?? {}).includes(name) ||
    Object.keys(all.team?.roles ?? {}).includes(name);
  if (!known) fail(`Unknown role ${name}. Run acc agent list.`);
}

function layerTarget(parsed: ParsedArgs): { workspaceId?: string; tool?: RoleTool } {
  const workspaceId = flag(parsed, 'workspace');
  const tool = toolFlag(parsed, ROLE_TOOLS, false) as RoleTool | undefined;
  return { ...(workspaceId ? { workspaceId } : {}), ...(tool ? { tool } : {}) };
}

function set(parsed: ParsedArgs, cwd: string): AgentOutput {
  const name = parsed.positional[1];
  if (!name) fail('acc agent set needs a role name', true);
  const fields: Record<string, unknown> = {};
  const model = flag(parsed, 'model');
  const effort = flag(parsed, 'effort');
  const advisor = flag(parsed, 'advisor');
  if (model !== undefined) fields.model = parseRef(modelRefSchema, model, 'model');
  if (effort !== undefined) fields.effort = parseRef(effortRefSchema, effort, 'effort');
  if (advisor !== undefined) fields.advisorModel = parseRef(advisorRefSchema, advisor, 'advisor model');
  if (parsed.flags['no-advisor'] === true) fields.advisorModel = 'none';
  if (parsed.flags['read-only'] === true) fields.readOnly = true;
  if (parsed.flags['no-read-only'] === true) fields.readOnly = false;
  if (Object.keys(fields).length === 0) fail('Nothing to set: pass --model, --effort, --advisor, --no-advisor, --read-only or --no-read-only', true);
  const target = layerTarget(parsed);
  const all = loadAll(cwd, target.workspaceId);
  if (all.load.error) fail(all.load.error);
  assertKnownRole(all, name);
  const result = setRoleFields(name, fields, target, { check: checkRoles(all, name, target.workspaceId) });
  const where = target.workspaceId ? `workspace ${target.workspaceId}` : 'machine';
  const lines = Object.entries(fields).map(
    ([key, value]) => `set ${name}.${target.tool ? `overrides.${target.tool}.` : ''}${key} = ${String(value)} (${where})`
  );
  if (!result.changed) lines.push('unchanged');
  return { stdout: `${lines.join('\n')}\n`, stderr: '', code: 0 };
}

function unset(parsed: ParsedArgs, cwd: string): AgentOutput {
  const name = parsed.positional[1];
  if (!name) fail('acc agent unset needs a role name', true);
  const fields = parsed.positional.slice(2).map((field) => FIELD_ALIASES[field] ?? field);
  const target = layerTarget(parsed);
  const all = loadAll(cwd, target.workspaceId);
  if (all.load.error) fail(all.load.error);
  const result = unsetRoleFields(name, fields, target, { check: checkRoles(all, name, target.workspaceId) });
  const where = target.workspaceId ? `workspace ${target.workspaceId}` : 'machine';
  return { stdout: `${result.changed ? 'unset' : 'unchanged'} ${name}${fields.length > 0 ? ` ${fields.join(' ')}` : ''} (${where})\n`, stderr: '', code: 0 };
}

function flagsCommand(parsed: ParsedArgs, cwd: string): AgentOutput {
  const name = parsed.positional[1];
  if (!name) fail('acc agent flags needs a role name', true);
  const tool = toolFlag(parsed, LAUNCH_TOOLS, true) as LaunchTool;
  const workspaceId = flag(parsed, 'workspace');
  const all = loadAll(cwd, workspaceId);
  const found = all.roles.find((item) => item.name === name);
  if (!found) fail(`Unknown role ${name}. Run acc agent list.`);
  // Runtime layer: the flags of this command beat every stored layer, for this tool.
  const runtime: Record<string, unknown> = {};
  const model = flag(parsed, 'model');
  const effort = flag(parsed, 'effort');
  if (model !== undefined) runtime.model = parseRef(modelRefSchema, model, 'model');
  if (effort !== undefined) runtime.effort = parseRef(effortRefSchema, effort, 'effort');
  const role: ResolvedRole = { ...found, overrides: { ...found.overrides, [tool]: { ...found.overrides[tool], ...runtime } } };
  const shell = flag(parsed, 'shell') ?? defaultShell();
  if (shell !== 'posix' && shell !== 'powershell' && shell !== 'cmd') fail(`Unknown shell ${shell}. Use posix, powershell or cmd.`);
  const result = describeFlags(role, tool, all.tiers, exportedHere(all, role, workspaceId));
  const stderr = result.warnings.map((warning) => `warning ${warning.code}: ${warning.message}\n`).join('');
  if (parsed.flags.json === true) return { stdout: `${JSON.stringify(result, null, 2)}\n`, stderr, code: 0 };
  return { stdout: `${formatArgv(result.argv, shell)}\n`, stderr, code: 0 };
}

type ExportStatus = 'written' | 'unchanged' | 'kept-unmanaged' | 'would-write';

/** Write one rendered agent file into a folder the person manages. Only a file that carries the marker is replaced. */
function exportOne(dir: string, role: ResolvedRole, tiers: Loaded['tiers'], dryRun: boolean): { file: string; status: ExportStatus } {
  const content = renderClaudeAgent(role, tiers);
  let file: string;
  try {
    file = joinInside(dir, `${claudeAgentName(role)}.md`, { linkLeaf: true });
  } catch {
    return { file: path.join(dir, `${claudeAgentName(role)}.md`), status: 'kept-unmanaged' };
  }
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat) {
    if (stat.isSymbolicLink() || !stat.isFile()) return { file, status: 'kept-unmanaged' };
    const existing = readFileSync(file, 'utf8');
    if (!hasManagedMarker(existing)) return { file, status: 'kept-unmanaged' };
    if (existing.replace(/\r\n/g, '\n') === content) return { file, status: 'unchanged' };
  }
  if (dryRun) return { file, status: 'would-write' };
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, content);
  return { file, status: 'written' };
}

function exportCommand(parsed: ParsedArgs, cwd: string): AgentOutput {
  toolFlag(parsed, ['claude-code'], true);
  const all = loadAll(cwd);
  if (all.load.error) fail(all.load.error);
  const name = parsed.positional[1];
  const selected = parsed.flags.all === true ? all.roles.filter((role) => role.enabled) : all.roles.filter((role) => role.name === name);
  if (parsed.flags.all !== true && !name) fail('acc agent export needs a role name or --all', true);
  if (selected.length === 0) fail(name ? `Unknown role ${name}. Run acc agent list.` : 'No enabled roles to export.');
  const out = flag(parsed, 'out');
  if (!out) {
    const text = selected.map((role) => (selected.length > 1 ? `==> ${claudeAgentName(role)}.md <==\n` : '') + renderClaudeAgent(role, all.tiers)).join('\n');
    return { stdout: text, stderr: '', code: 0 };
  }
  const dir = path.resolve(cwd, out);
  const results = selected.map((role) => exportOne(dir, role, all.tiers, parsed.flags['dry-run'] === true));
  return { stdout: `${results.map((item) => `${item.status} ${item.file}`).join('\n')}\n`, stderr: '', code: 0 };
}

const AGENT_PATH = /^\.claude\/agents\//;

async function syncAgents(repo: string, options: { dryRun: boolean; forceAgents: boolean }): Promise<string> {
  const result = await syncRepo(repo, { dryRun: options.dryRun, forceAgents: options.forceAgents });
  const files = result.files.filter((file) => AGENT_PATH.test(file.path.replace(/\\/g, '/')));
  const lines = [`${result.dryRun ? 'dry-run' : 'synced'} ${result.workspaceId} (${files.length} agent files)`];
  for (const file of files) lines.push(`  ${file.status} ${file.path}`);
  for (const warning of result.warnings ?? []) lines.push(`  warn ${warning}`);
  return `${lines.join('\n')}\n`;
}

async function enableCommand(parsed: ParsedArgs, cwd: string, on: boolean): Promise<AgentOutput> {
  toolFlag(parsed, ['claude-code'], false);
  const workspaceFlag = flag(parsed, 'workspace');
  const workspaceId = workspaceFlag ?? path.basename(path.resolve(cwd));
  const only = parsed.flags.only !== undefined ? flagValues(parsed, 'only') : undefined;
  const all = loadAll(cwd, workspaceId);
  if (all.load.error) fail(all.load.error);
  for (const role of only ?? []) if (!all.roles.some((item) => item.name === role)) fail(`Unknown role ${role}. Run acc agent list.`);
  setWorkspaceExport(workspaceId, on, only);
  let stdout = `${on ? 'enabled' : 'disabled'} claude-code agent export for ${workspaceId}\n`;
  if (parsed.flags['no-sync'] !== true)
    stdout += await syncAgents(workspaceFlag ? workspacePath(cwd, workspaceFlag) : path.resolve(cwd), { dryRun: false, forceAgents: false });
  return { stdout, stderr: '', code: 0 };
}

/** `acc agent <sub>` except `new`, which stays with the registry scaffolder. */
export async function agentCommand(args: string[], options: { cwd?: string } = {}): Promise<AgentOutput> {
  const cwd = options.cwd ?? process.cwd();
  const parsed = parseArgs(args, VALUE_FLAGS);
  const sub = parsed.positional[0];
  try {
    switch (sub) {
      case 'list':
        return list(parsed, cwd);
      case 'show':
        return show(parsed, cwd);
      case 'set':
        return set(parsed, cwd);
      case 'unset':
        return unset(parsed, cwd);
      case 'flags':
        return flagsCommand(parsed, cwd);
      case 'export':
        return exportCommand(parsed, cwd);
      case 'enable':
        return await enableCommand(parsed, cwd, true);
      case 'disable':
        return await enableCommand(parsed, cwd, false);
      case 'sync': {
        const repo = path.resolve(cwd, parsed.positional[1] ?? '.');
        const forceAgents = parsed.flags['force-agents'] === true;
        return { stdout: await syncAgents(repo, { dryRun: parsed.flags['dry-run'] === true, forceAgents }), stderr: '', code: 0 };
      }
      default:
        return { stdout: '', stderr: AGENT_USAGE, code: 1 };
    }
  } catch (error) {
    return { stdout: '', stderr: `${error instanceof Error ? error.message : String(error)}\n`, code: 1 };
  }
}
