import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  LAUNCH_TOOLS,
  MAX_TEAM_FILE_BYTES,
  POSITIONS,
  buildLaunchFlags,
  contentHash,
  installTeamText,
  listTeams,
  loadRoleOverrides,
  loadTeam,
  mergeTiers,
  parseTeamText,
  resolveRoles,
  roleNameSchema,
  setActiveTeam,
  teamsDir,
  type LaunchTool,
  type ResolvedRole,
  type TeamFile,
} from '@acc/core';
import { parseArgs, type ParsedArgs } from '../args.js';
import { assertAllowedUrl, type Fetcher } from '../install/fetch.js';
import { loadRoleContext } from './agent-command.js';

export const TEAM_USAGE = `Usage:
  acc team list [--json]
  acc team use <id|file|url> [--workspace <id>] [--yes] [--dry-run]
  acc team show [--workspace <id>] [--tool <tool>] [--json]
`;

export interface TeamOutput {
  stdout: string;
  stderr: string;
  code: number;
}

export interface TeamOptions {
  cwd?: string;
  /** Answers "apply this team?". The default asks on the terminal and refuses without one. */
  confirm?: (question: string) => Promise<boolean>;
  /** Replaces `fetch` for a URL source (tests). */
  fetcher?: Fetcher;
  /** Where the preview goes before the question. Defaults to stdout. */
  write?: (text: string) => void;
}

const VALUE_FLAGS = ['workspace', 'tool'];
const FETCH_TIMEOUT_MS = 30_000;

class UsageError extends Error {}

function fail(message: string, usage = false): never {
  throw new UsageError(usage ? `${message}\n${TEAM_USAGE}` : message);
}

function flag(parsed: ParsedArgs, name: string): string | undefined {
  const value = parsed.flags[name];
  return Array.isArray(value) ? value[value.length - 1] : undefined;
}

function table(header: string[], rows: string[][]): string[] {
  const widths = header.map((title, index) => Math.max(title.length, ...rows.map((row) => (row[index] ?? '').length)));
  const format = (row: string[]): string =>
    row
      .map((cell, index) => cell.padEnd(widths[index] ?? 0))
      .join('  ')
      .trimEnd();
  return [format(header), ...rows.map(format)];
}

const positionRank = (role: ResolvedRole): number => (role.position ? POSITIONS.indexOf(role.position) : POSITIONS.length);

/** The roles a team is about: those it defines and those that have a position (the starter roles). */
function teamRoles(roles: readonly ResolvedRole[], team: TeamFile): ResolvedRole[] {
  const own = new Set(Object.keys(team.roles ?? {}));
  return roles
    .filter((role) => role.position !== null || own.has(role.name))
    .sort((left, right) => positionRank(left) - positionRank(right) || left.name.localeCompare(right.name));
}

interface ToolView {
  model: string | null;
  note: string | null;
}

function toolView(role: ResolvedRole, tool: LaunchTool, tiers: ReturnType<typeof mergeTiers>): ToolView {
  const flags = buildLaunchFlags(role, tool, { tiers });
  const unmapped = flags.warnings.find((warning) => warning.code === 'tier-unmapped');
  return { model: flags.effective.model, note: unmapped ? unmapped.message : null };
}

function rolesTable(
  roles: readonly ResolvedRole[],
  tools: readonly LaunchTool[],
  tiers: ReturnType<typeof mergeTiers>
): { lines: string[]; warnings: string[] } {
  const warnings: string[] = [];
  const header = ['ROLE', 'POSITION', 'MODEL', 'EFFORT', 'READ-ONLY', ...tools.map((tool) => tool.toUpperCase())];
  const rows = roles.map((role) => [
    role.name,
    role.position ?? '-',
    role.model,
    role.effort,
    String(role.readOnly),
    ...tools.map((tool) => {
      const view = toolView(role, tool, tiers);
      if (view.note) warnings.push(`${role.name} on ${tool}: ${view.note}`);
      return view.model ?? 'inherit';
    }),
  ]);
  return { lines: table(header, rows), warnings: [...new Set(warnings)] };
}

function summarize(role: ResolvedRole): string {
  return `${role.position ?? '-'} ${role.model}/${role.effort}${role.readOnly ? ' read-only' : ''}${role.enabled ? '' : ' disabled'}`;
}

/** What applying a team changes: roles added, roles gone and fields that differ. */
export function diffRoles(before: readonly ResolvedRole[], after: readonly ResolvedRole[]): string[] {
  const lines: string[] = [];
  const old = new Map(before.map((role) => [role.name, role]));
  const next = new Map(after.map((role) => [role.name, role]));
  for (const role of after) {
    const prior = old.get(role.name);
    if (!prior) {
      lines.push(`+ ${role.name}: ${summarize(role)}`);
      continue;
    }
    const changes: string[] = [];
    for (const field of ['position', 'model', 'effort', 'readOnly', 'enabled', 'roleType', 'advisorModel'] as const) {
      if (prior[field] !== role[field]) changes.push(`${field} ${String(prior[field])} -> ${String(role[field])}`);
    }
    if (prior.tools.join(',') !== role.tools.join(',')) changes.push(`tools [${prior.tools.join(', ')}] -> [${role.tools.join(', ')}]`);
    if (prior.body !== role.body) changes.push('prompt changed');
    if (changes.length > 0) lines.push(`~ ${role.name}: ${changes.join('; ')}`);
  }
  for (const role of before) if (!next.has(role.name)) lines.push(`- ${role.name}`);
  return lines;
}

async function readBounded(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > MAX_TEAM_FILE_BYTES) throw new Error(`the team file is larger than ${MAX_TEAM_FILE_BYTES / 1024} KB`);
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_TEAM_FILE_BYTES) {
      await reader.cancel();
      throw new Error(`the team file is larger than ${MAX_TEAM_FILE_BYTES / 1024} KB`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchTeamText(url: string, fetcher: Fetcher | undefined): Promise<string> {
  assertAllowedUrl(url);
  const run = fetcher ?? ((target, init) => fetch(target, init));
  const response = await run(url, { redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: 'text/yaml, text/plain, */*' } });
  // A redirect must not lead somewhere the first check would have refused.
  if (response.url) assertAllowedUrl(response.url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return readBounded(response);
}

interface Source {
  kind: 'id' | 'file' | 'url';
  label: string;
  text: string;
}

async function readSource(arg: string, cwd: string, options: TeamOptions): Promise<Source> {
  if (/^https?:\/\//i.test(arg)) return { kind: 'url', label: arg, text: await fetchTeamText(arg, options.fetcher) };
  const looksLikePath = /[\\/]/.test(arg) || /\.ya?ml$/i.test(arg);
  if (looksLikePath) {
    const file = path.resolve(cwd, arg);
    if (!existsSync(file)) fail(`No such file: ${file}`);
    const text = readFileSync(file, 'utf8');
    if (Buffer.byteLength(text, 'utf8') > MAX_TEAM_FILE_BYTES) fail(`${file}: larger than ${MAX_TEAM_FILE_BYTES / 1024} KB`);
    return { kind: 'file', label: file, text };
  }
  if (!roleNameSchema.safeParse(arg).success) fail(`Not a team id, file or URL: ${JSON.stringify(arg)}`);
  const load = loadTeam(arg);
  if (!load.data)
    fail(
      load.error?.includes('no such file')
        ? `No team ${arg} in ${teamsDir()}. Run acc team list, or pass a file or URL.`
        : (load.error ?? `team ${arg} is not available`)
    );
  return { kind: 'id', label: load.file, text: readFileSync(load.file, 'utf8') };
}

async function defaultConfirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
  } finally {
    rl.close();
  }
}

async function use(parsed: ParsedArgs, cwd: string, options: TeamOptions): Promise<TeamOutput> {
  const arg = parsed.positional[1];
  if (!arg) fail('acc team use needs a team id, a file or a URL', true);
  const workspaceId = flag(parsed, 'workspace');
  const current = loadRoleContext(cwd, workspaceId);
  if (current.load.error) fail(current.load.error);
  const source = await readSource(arg, cwd, options);
  const parsedTeam = parseTeamText(source.text, source.label);
  if ('error' in parsedTeam) fail(parsedTeam.error);
  const team = parsedTeam.data;
  const sha256 = contentHash(source.text);
  const after = resolveRoles(current.registryAgents, current.load.data, workspaceId, team);
  // Only problems the team brings: an error already in your own roles is not the team's to answer for.
  const existing = new Set(current.issues.map((issue) => issue.message));
  const errors = after.issues.filter((issue) => issue.severity !== 'warn' && !existing.has(issue.message));
  if (errors.length > 0) fail(`The team does not resolve to valid roles:\n${errors.map((issue) => `  ${issue.file}: ${issue.message}`).join('\n')}`);
  const tiers = mergeTiers(current.load.data?.tiers, team.tiers);
  const shown = rolesTable(teamRoles(after.roles, team), [...LAUNCH_TOOLS], tiers);
  const lines = [
    `Team ${team.id}${team.title ? ` (${team.title})` : ''}`,
    `  source: ${source.label}`,
    `  sha256: ${sha256}`,
    `  scope: ${workspaceId ? `workspace ${workspaceId}` : 'this machine (every workspace without its own team)'}`,
    '',
    ...shown.lines,
  ];
  if (team.limits?.maxLive !== undefined) lines.push('', `limits: at most ${team.limits.maxLive} live children per session`);
  if (team.watchdog?.stuckMinutes !== undefined) lines.push(`watchdog: stuck after ${team.watchdog.stuckMinutes} minutes`);
  const diff = diffRoles(current.roles, after.roles);
  lines.push('', diff.length > 0 ? 'Changes to your roles:' : 'No change to your roles.', ...diff.map((line) => `  ${line}`));
  const prompts = Object.entries(team.roles ?? {}).filter(([, role]) => role.prompt !== undefined && role.prompt !== '');
  if (prompts.length > 0) {
    lines.push('', 'Prompts this team adds (they become the prompt of a child session):');
    for (const [name, role] of prompts) lines.push(`  --- ${name} ---`, ...(role.prompt ?? '').split(/\r?\n/).map((line) => `  ${line}`));
  }
  const stderr = shown.warnings.map((warning) => `warning ${warning}\n`).join('');
  if (parsed.flags['dry-run'] === true) return { stdout: `${lines.join('\n')}\n\ndry-run: nothing written\n`, stderr, code: 0 };
  // Without --yes the person reads the preview first, so it is printed before the question, not returned after it.
  const preview = `${lines.join('\n')}\n\n`;
  let head = preview;
  if (parsed.flags.yes !== true) {
    (options.write ?? ((text: string) => void process.stdout.write(text)))(preview);
    head = '';
    const ok = await (options.confirm ?? defaultConfirm)(`Use team ${team.id} for ${workspaceId ? `workspace ${workspaceId}` : 'this machine'}?`);
    if (!ok)
      return { stdout: '', stderr: `${stderr}Not applied. Pass --yes to apply without a prompt (there is no terminal to ask on when piped).\n`, code: 1 };
  }
  const saved = installTeamText(source.text, { label: source.label });
  const result = setActiveTeam(team.id, workspaceId ? { workspaceId } : {});
  const out = [
    `${saved.changed ? 'saved' : 'unchanged'} ${saved.file}`,
    `${result.changed ? 'using' : 'already using'} team ${team.id} for ${workspaceId ? `workspace ${workspaceId}` : 'this machine'}`,
    'run acc sync <repo> to write the changed roles into a repo (Claude Code agent files, when export is on)',
  ];
  return { stdout: `${head}${out.join('\n')}\n`, stderr, code: 0 };
}

function list(parsed: ParsedArgs): TeamOutput {
  const loads = listTeams();
  const overrides = loadRoleOverrides();
  const usedBy = (id: string): string[] => [
    ...(overrides.data?.team === id ? ['machine'] : []),
    ...Object.entries(overrides.data?.workspaces ?? {})
      .filter(([, entry]) => entry.team === id)
      .map(([workspace]) => `ws:${workspace}`),
  ];
  const rows = loads.map((load) => {
    const id = path.basename(load.file, '.yaml');
    return {
      id,
      title: load.data?.title ?? '',
      roles: Object.keys(load.data?.roles ?? {}).length,
      usedBy: usedBy(id),
      sha256: load.sha256,
      ...(load.error ? { error: load.error } : {}),
    };
  });
  const broken = rows.filter((row) => row.error);
  if (parsed.flags.json === true) {
    return { stdout: `${JSON.stringify({ dir: teamsDir(), teams: rows }, null, 2)}\n`, stderr: '', code: broken.length > 0 ? 1 : 0 };
  }
  if (rows.length === 0) return { stdout: `No team files in ${teamsDir()}. Add one with acc team use <file|url>.\n`, stderr: '', code: 0 };
  const lines = table(
    ['ID', 'TITLE', 'ROLES', 'IN USE'],
    rows.map((row) => [row.id, row.title, row.error ? 'invalid' : String(row.roles), row.usedBy.join(', ') || '-'])
  );
  return { stdout: `${lines.join('\n')}\n`, stderr: broken.map((row) => `error ${row.error}\n`).join(''), code: broken.length > 0 ? 1 : 0 };
}

function show(parsed: ParsedArgs, cwd: string): TeamOutput {
  const workspaceId = flag(parsed, 'workspace');
  const toolFlag = flag(parsed, 'tool');
  if (toolFlag !== undefined && !(LAUNCH_TOOLS as readonly string[]).includes(toolFlag))
    fail(`Unknown tool ${toolFlag}. Use one of: ${LAUNCH_TOOLS.join(', ')}`);
  const tools = toolFlag ? [toolFlag as LaunchTool] : [...LAUNCH_TOOLS];
  const all = loadRoleContext(cwd, workspaceId);
  if (all.load.error) fail(all.load.error);
  const warnIssues = all.issues.filter((issue) => issue.message.includes('is not applied'));
  if (!all.team) {
    const stderr = warnIssues.map((issue) => `warning ${issue.message}\n`).join('');
    if (parsed.flags.json === true) return { stdout: `${JSON.stringify({ team: null }, null, 2)}\n`, stderr, code: warnIssues.length > 0 ? 1 : 0 };
    return { stdout: 'No team in use. Run acc team use <id|file|url>.\n', stderr, code: warnIssues.length > 0 ? 1 : 0 };
  }
  const team = all.team;
  const roles = teamRoles(all.roles, team);
  const shown = rolesTable(roles, tools, all.tiers);
  if (parsed.flags.json === true) {
    const body = {
      team: { id: team.id, title: team.title ?? null, limits: team.limits ?? {}, watchdog: team.watchdog ?? {}, scope: workspaceId ?? 'machine' },
      roles: roles.map((role) => ({
        name: role.name,
        position: role.position,
        roleType: role.roleType,
        model: role.model,
        effort: role.effort,
        readOnly: role.readOnly,
        enabled: role.enabled,
        sources: role.sources,
        tools: Object.fromEntries(tools.map((tool) => [tool, toolView(role, tool, all.tiers).model])),
      })),
      warnings: shown.warnings,
    };
    return { stdout: `${JSON.stringify(body, null, 2)}\n`, stderr: '', code: 0 };
  }
  const lines = [`Team ${team.id}${team.title ? ` (${team.title})` : ''} for ${workspaceId ? `workspace ${workspaceId}` : 'this machine'}`, '', ...shown.lines];
  if (team.limits?.maxLive !== undefined) lines.push('', `limits: at most ${team.limits.maxLive} live children per session`);
  if (team.watchdog?.stuckMinutes !== undefined) lines.push(`watchdog: stuck after ${team.watchdog.stuckMinutes} minutes`);
  return { stdout: `${lines.join('\n')}\n`, stderr: shown.warnings.map((warning) => `warning ${warning}\n`).join(''), code: 0 };
}

/** `acc team <sub>`: list, use and show. Phase 1 of team mode: roles only; no session or MCP change. */
export async function teamCommand(args: string[], options: TeamOptions = {}): Promise<TeamOutput> {
  const cwd = options.cwd ?? process.cwd();
  const parsed = parseArgs(args, VALUE_FLAGS);
  try {
    switch (parsed.positional[0]) {
      case 'list':
        return list(parsed);
      case 'use':
        return await use(parsed, cwd, options);
      case 'show':
        return show(parsed, cwd);
      default:
        return { stdout: '', stderr: TEAM_USAGE, code: 1 };
    }
  } catch (error) {
    return { stdout: '', stderr: `${error instanceof Error ? error.message : String(error)}\n`, code: 1 };
  }
}
