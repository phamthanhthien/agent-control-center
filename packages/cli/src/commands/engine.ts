import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readlinkSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname, platform } from 'node:os';
import path from 'node:path';
import {
  ACC_REGISTRY_ENV,
  ACC_ROOT_ENV,
  classifyDisk,
  ACC_EXCLUDE_ENTRY,
  contentHash,
  ConfigMergeError,
  editConfigJson,
  findAccRoot,
  hiddenByProjectOnly,
  claudeExportOn,
  exportedRoles,
  loadActiveTeam,
  loadRoleOverrides,
  loadWatchdogSettings,
  mergeTiers,
  resolveRoles,
  hooksFileEntryCount,
  loadConfig,
  loadHooks,
  loadMcpServers,
  resolveDelivery,
  heuristicEstimator,
  type DeliveryInput,
  loadTools,
  resolveToolBin,
  homeLayers,
  linkifyRules,
  loadRegistry,
  machineHomes,
  manifestSwitches,
  materialize,
  jsonObject,
  parseConfigJson,
  parseHomeEntries,
  packagedAccRoot,
  parseRule,
  resolveArtifactState,
  ruleSubject,
  describeAccRoot,
  resolveAccRoot,
  runsFromInstalledPackage,
  rulesForMode,
  skillLinkFiles,
  skillSourceFiles,
  skillsForMode,
  hermesHome,
  resolveNativeSecrets,
  secretStore,
  withoutGatewayServers,
  toolEnabled,
  joinInside,
  updateExcludeBlock,
  validateMcpJson,
  writeFileSafe,
  YamlRegionConflict,
  resolveGitExcludePath,
  type ArtifactSwitch,
  type CanonicalRule,
  type CanonicalSkill,
  type HomeEntry,
  type ManifestDefaults,
  type McpServer,
  type OutputFile,
  type ProjectOnlySetting,
  sameLinkTarget,
} from '@acc/core';
import { closeDatabase, openDatabase, readWorkspaceHome, readWorkspaceTools } from '@acc/db';
import { builtShimSource, hookCommand, installShim, shimPath } from '@acc/hooks-runtime';
import { guardRenderOptions } from '../hooks/guard.js';
import { hookNode, readTelemetryConfig } from '../hooks/telemetry.js';
import { adoptToolData, ensureToolData, MCP_JSON_FILES, planTools, pruneToolServers, purgeToolData, toolDataEmpty } from './toolsSync.js';
import { defaultRunner, doctorToolLines, installTool, type InstallResult, type Runner } from './tools.js';
import { planSpeckitCopies, SPECKIT_COPY_PATH, staleSpeckitCopies } from './speckitSync.js';
import { MCP_KEY, OLD_MCP_KEY, cleanAccFile, dropEmptyDirs, planClean, writeAtomic, type CleanResult } from './accFiles.js';
import { renderAgentsMd } from '@acc/adapters-agents-md';
import { renderClaudeAgents, renderClaudeCode, renderClaudeHooks, renderClaudeMcp, renderClaudeSkills } from '@acc/adapters-claude-code';
import { renderCodex, renderCodexHooks, renderCodexMcp, renderCodexSkills } from '@acc/adapters-codex';
import { renderHermes } from '@acc/adapters-hermes';
import { renderCursor, renderCursorHooks, renderCursorMcp, renderCursorSkills } from '@acc/adapters-cursor';
import { renderKiro, renderKiroHooks, renderKiroMcp, renderKiroSkills } from '@acc/adapters-kiro';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { accBinPath } from '../accBin.js';
import { filterTargetIds } from './tool-detect.js';
import { defaultsOf, readHomeSources, resolveHome, type HomeResolution } from './home-match.js';
import { readConfigInput } from './config-writes.js';
import { decideOwned, ownedRemovable, scanUnmanagedAgents } from './agent-files.js';
import { cliDb, EMPTY_SNAPSHOT, hasDatabase, type ManagedRow, type SyncCommit, type SyncSnapshot } from './cli-db.js';
import {
  applyLink,
  inspectLink,
  linkHash,
  linkTargetText,
  manifestText,
  MANIFEST_PATH,
  pointerStatus,
  readManifest,
  type LinkOutcome,
  type SymlinkFn,
} from './links.js';

export interface MachineInfo {
  machineId: string;
  memberId: string;
  platform: string;
  hostname: string;
  accPath: string;
  /** Optional settings kept as the user wrote them. */
  telemetry?: Record<string, unknown>;
  /** kiro-cli agent that receives ACC's hooks (`~/.kiro/agents/<name>.json`). Unset: no kiro-cli hooks are written. */
  kiroCliAgent?: string;
  /** Tools this machine is set up for (detected by `acc init`, or chosen with `--target`). Unset: the config alone decides. */
  targets?: string[];
  /** Personal profiles (display-only), kept as the user wrote them. Merged over `profiles:` of acc.config.yaml by `loadProfiles`. */
  profiles?: Record<string, unknown>;
  /** Home repos added with `acc home add` (docs/design/home-repo.md §4.2). */
  homes?: HomeEntry[];
  /** Features that are still being tried, off unless switched on. `acp`: run Kiro or Cursor over ACP (Agents page, `acc run`). */
  experimental?: {
    acp?: boolean;
    /** Most agent processes ACC runs at once, all sessions together (child sessions count). Default 6. */ acpMaxHosts?: number;
    /** Archive ended Agents-page sessions after this many days. 0 or missing: never. */ acpAutoArchiveDays?: number;
  };
}

const BUILTIN: Record<string, (rules: ReturnType<typeof rulesForMode>, version: string) => OutputFile[]> = {
  cursor: (rules) => renderCursor(rules),
  kiro: (rules) => renderKiro(rules),
  'agents-md': (rules, version) => renderAgentsMd(rules, version),
  'claude-code': (rules) => renderClaudeCode(rules),
  codex: (rules, version) => renderCodex(rules, version),
  hermes: () => renderHermes(),
};

export function accHome(): string {
  return process.env.ACC_HOME ?? path.join(homedir(), '.acc');
}

/** Create `<ACC_HOME>` if needed and keep it mode `0700` (ignored on Windows). */
export function ensureAccHome(): string {
  const dir = accHome();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Windows has no Unix modes, or the folder is not ours to change.
  }
  return dir;
}

export function detectMachine(accPath: string, existingId?: string, telemetry?: Record<string, unknown>): MachineInfo {
  const host = hostname();
  const os = platform();
  const machineId = existingId ?? createHash('sha256').update(`${host}\n${os}\n${homedir()}`).digest('hex').slice(0, 12);
  return { machineId, memberId: 'me', platform: os, hostname: host, accPath, ...(telemetry ? { telemetry } : {}) };
}

export function readMachine(): MachineInfo | null {
  const file = path.join(accHome(), 'machine.yaml');
  if (!existsSync(file)) return null;
  const raw = parseYaml(readFileSync(file, 'utf8')) as Partial<MachineInfo>;
  if (!raw.machineId || !raw.accPath) return null;
  return {
    machineId: raw.machineId,
    memberId: raw.memberId ?? 'me',
    platform: raw.platform ?? platform(),
    hostname: raw.hostname ?? hostname(),
    accPath: raw.accPath,
    ...(raw.telemetry && typeof raw.telemetry === 'object' ? { telemetry: raw.telemetry as Record<string, unknown> } : {}),
    ...(typeof raw.kiroCliAgent === 'string' && raw.kiroCliAgent ? { kiroCliAgent: raw.kiroCliAgent } : {}),
    ...(Array.isArray(raw.targets) ? { targets: raw.targets.filter((item): item is string => typeof item === 'string') } : {}),
    ...(raw.profiles && typeof raw.profiles === 'object' ? { profiles: raw.profiles as Record<string, unknown> } : {}),
    ...(parseHomeEntries(raw.homes).length > 0 ? { homes: parseHomeEntries(raw.homes) } : {}),
    ...(raw.experimental && typeof raw.experimental === 'object' && !Array.isArray(raw.experimental)
      ? {
          experimental: {
            ...((raw.experimental as { acp?: unknown }).acp === undefined ? {} : { acp: (raw.experimental as { acp?: unknown }).acp === true }),
            // The range is checked where the value is read, so a number written by hand is kept and then ignored.
            ...(typeof (raw.experimental as { acpMaxHosts?: unknown }).acpMaxHosts === 'number'
              ? { acpMaxHosts: (raw.experimental as { acpMaxHosts: number }).acpMaxHosts }
              : {}),
            ...(typeof (raw.experimental as { acpAutoArchiveDays?: unknown }).acpAutoArchiveDays === 'number'
              ? { acpAutoArchiveDays: (raw.experimental as { acpAutoArchiveDays: number }).acpAutoArchiveDays }
              : {}),
          },
        }
      : {}),
  };
}

export function writeMachine(info: MachineInfo): void {
  const dir = ensureAccHome();
  writeFileSync(path.join(dir, 'machine.yaml'), stringifyYaml(info));
}

/** True when `experimental.acp` is on in `<ACC_HOME>/machine.yaml`. Off when the file or the key is missing. */
export function acpEnabled(): boolean {
  try {
    return readMachine()?.experimental?.acp === true;
  } catch {
    return false;
  }
}

/** Switch `experimental.acp` on or off. Needs `acc init` to have written machine.yaml. */
export function setAcpEnabled(on: boolean): void {
  const current = readMachine();
  if (!current) throw new Error('Run `acc init` first.');
  writeMachine({ ...current, experimental: { ...current.experimental, acp: on } });
}

/** Fewest and most agent processes the dashboard may run at once, and the default. */
export const ACP_HOSTS_MIN = 1;
export const ACP_HOSTS_MAX = 20;
export const ACP_HOSTS_DEFAULT = 6;

/** The limit on agent processes running at once, all sessions together. Falls back to the default when the key is missing or odd. */
export function acpMaxHosts(): number {
  try {
    const value = readMachine()?.experimental?.acpMaxHosts;
    return typeof value === 'number' && Number.isInteger(value) && value >= ACP_HOSTS_MIN && value <= ACP_HOSTS_MAX ? value : ACP_HOSTS_DEFAULT;
  } catch {
    return ACP_HOSTS_DEFAULT;
  }
}

export function setAcpMaxHosts(value: number): void {
  if (!Number.isInteger(value) || value < ACP_HOSTS_MIN || value > ACP_HOSTS_MAX)
    throw new Error(`Use a whole number from ${ACP_HOSTS_MIN} to ${ACP_HOSTS_MAX}.`);
  const current = readMachine();
  if (!current) throw new Error('Run `acc init` first.');
  writeMachine({ ...current, experimental: { ...current.experimental, acpMaxHosts: value } });
}

/** Most days the auto-archive window can be set to. */
export const ACP_AUTO_ARCHIVE_MAX_DAYS = 365;

/** Days after which an ended Agents-page session is archived. 0 means off, which is the default. */
export function acpAutoArchiveDays(): number {
  try {
    const value = readMachine()?.experimental?.acpAutoArchiveDays;
    return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= ACP_AUTO_ARCHIVE_MAX_DAYS ? value : 0;
  } catch {
    return 0;
  }
}

export function setAcpAutoArchiveDays(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > ACP_AUTO_ARCHIVE_MAX_DAYS)
    throw new Error(`Use a whole number from 0 (off) to ${ACP_AUTO_ARCHIVE_MAX_DAYS}.`);
  const current = readMachine();
  if (!current) throw new Error('Run `acc init` first.');
  writeMachine({ ...current, experimental: { ...current.experimental, acpAutoArchiveDays: value } });
}

export function kiroCliAgent(): string | undefined {
  return readMachine()?.kiroCliAgent;
}

/** Remember which kiro-cli agent gets the hooks. Pass undefined to stop writing kiro-cli hooks. */
export function setKiroCliAgent(name: string | undefined): void {
  const current = readMachine();
  if (!current) throw new Error('Run `acc init` first.');
  const next: MachineInfo = { ...current };
  if (name) next.kiroCliAgent = name;
  else delete next.kiroCliAgent;
  writeMachine(next);
}

export interface InitOptions {
  env?: NodeJS.ProcessEnv;
  /** Module URL the packaged `pack/` is located from. Tests pass a fake package. */
  packagedFrom?: string;
  /** Tools to record in `machine.yaml`. Unset: keep what is there. */
  targets?: string[];
}

/**
 * Which folder `acc init` records as `accPath`: an explicit `ACC_REGISTRY`/`ACC_ROOT`, else the clone found by walking up
 * from `start`, else the `pack/` that ships inside the published package, else the normal lookup.
 */
export function initRoot(start: string, options: InitOptions = {}): string {
  const env = options.env ?? process.env;
  if (env[ACC_REGISTRY_ENV] || env[ACC_ROOT_ENV])
    return resolveAccRoot(start, { env, ...(options.packagedFrom ? { packagedFrom: options.packagedFrom } : {}) });
  try {
    return findAccRoot(start);
  } catch {
    return packagedAccRoot(options.packagedFrom) ?? resolveAccRoot(start, { env, ...(options.packagedFrom ? { packagedFrom: options.packagedFrom } : {}) });
  }
}

export function initAcc(start: string, options: InitOptions = {}): MachineInfo {
  const root = initRoot(start, options);
  const current = readMachine();
  const targets = options.targets ?? current?.targets;
  const info = {
    ...detectMachine(root, current?.machineId, current?.telemetry),
    ...(current?.kiroCliAgent ? { kiroCliAgent: current.kiroCliAgent } : {}),
    ...(targets ? { targets } : {}),
    ...(current?.profiles ? { profiles: current.profiles } : {}),
    ...(current?.homes ? { homes: current.homes } : {}),
    ...(current?.experimental ? { experimental: current.experimental } : {}),
  };
  writeMachine(info);
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  db.$sqlite.close();
  return info;
}

export { accBinPath };

/**
 * `registry/mcp/servers.yaml` says `command: acc`. Agents start MCP servers with their own PATH, where `acc` is
 * usually missing, so the rendered config uses the node binary that runs this sync plus the absolute `acc.js`.
 */
export function resolveMcpServers(servers: McpServer[], node = process.execPath, bin = accBinPath()): McpServer[] {
  const local = servers.map((server) => (server.command === 'acc' ? { ...server, command: node, args: [bin, ...(server.args ?? [])] } : server));
  // Servers the agent starts need their secrets in the file; servers behind the gateway are not written at all (core/secrets/servers.ts).
  return resolveNativeSecrets(local, () => secretStore({ home: accHome() })).servers;
}

/**
 * Files that are committed (`delivery: commit`) must not carry a path of this machine, so they keep the bare `acc` from the
 * registry. Everything ACC leaves out of git gets the absolute command.
 */
export function mcpServersForDelivery(servers: McpServer[], delivery: 'local' | 'commit'): McpServer[] {
  return delivery === 'commit' ? withoutGatewayServers(servers) : resolveMcpServers(servers);
}

/** Where the session-start hook finds the CLI that `acc init` / `acc sync --user` last wrote into the user-level MCP files. */
export function cliPointerPath(): string {
  return path.join(accHome(), 'bin', 'acc-cli.json');
}

/** Remember which node and `acc.js` the user-level MCP entries point at, so the hook can repair them. Rewrites only on change. */
export function writeCliPointer(node = process.execPath, bin = accBinPath()): boolean {
  return writeAtomic(cliPointerPath(), `${JSON.stringify({ node, bin }, null, 2)}\n`);
}

export { findAccRoot, resolveAccRoot };

export function isTracked(repo: string, relativePath: string): boolean {
  try {
    const output = execFileSync('git', ['--literal-pathspecs', 'ls-files', '--', relativePath], { cwd: repo, encoding: 'utf8' });
    return output.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Which of these repo-relative paths git tracks, from one `git ls-files` call per chunk instead of one process per file. A sync
 * checks every managed file, and a process start costs 20 to 40 ms when the machine is idle and far more under load.
 */
export function trackedPaths(repo: string, relativePaths: string[]): Set<string> {
  const tracked = new Set<string>();
  const wanted = new Set(relativePaths.map((file) => file.replace(/\\/g, '/')));
  const unique = [...wanted];
  for (let from = 0; from < unique.length; from += 200) {
    try {
      const output = execFileSync('git', ['--literal-pathspecs', 'ls-files', '-z', '--', ...unique.slice(from, from + 200)], { cwd: repo, encoding: 'utf8' });
      for (const entry of output.split('\0')) if (entry && wanted.has(entry)) tracked.add(entry);
    } catch {
      // Not a git repository, or git is missing: nothing is tracked, as for one file.
    }
  }
  return tracked;
}

export { MCP_KEY, OLD_MCP_KEY, writeAtomic };

function isAccServe(entry: unknown): boolean {
  const args = (entry as { args?: unknown })?.args;
  return Array.isArray(args) && args.includes('mcp') && args.includes('serve');
}

export function withoutOldMcpKey(text: string): string {
  const parsed = parseConfigJson(text);
  const entry = jsonObject(jsonObject(parsed)?.mcpServers)?.[OLD_MCP_KEY];
  if (!isAccServe(entry)) return text;
  const next = editConfigJson(text, ['mcpServers', OLD_MCP_KEY], undefined);
  const after = parseConfigJson(next);
  if (Object.hasOwn(jsonObject(jsonObject(after)?.mcpServers) ?? {}, OLD_MCP_KEY))
    throw new ConfigMergeError(`could not safely remove the old ${OLD_MCP_KEY} MCP entry`);
  validateMcpJson(after, parsed, {}, [OLD_MCP_KEY]);
  return next;
}

/**
 * Drop the old `acc` MCP entry from a config file when it is the ACC server. Keeps a backup, never rewrites an
 * unchanged file. Returns true when the file changed.
 */
export function removeOldMcpKey(file: string, dryRun = false, by = 'acc sync', linkRoots?: string[]): boolean {
  let text: string | null;
  let next: string;
  try {
    text = readConfigInput(file);
    if (text === null) return false;
    next = withoutOldMcpKey(text);
    if (next === text) return false;
  } catch (error) {
    if (!(error instanceof ConfigMergeError)) throw error;
    return false;
  }
  if (dryRun) return true;
  return (
    writeFileSafe(file, next, {
      format: 'jsonc',
      expected: text,
      ...(linkRoots ? { linkRoots } : {}),
      backup: { by, reason: 'remove-old-mcp-key' },
    }).status === 'written'
  );
}

/** What a planned file holds, for callers that measure the plan (`SyncOptions.detail`). Content is what ACC writes, before it is merged into a shared file. */
export interface PlannedDetail {
  scope: 'workspace' | 'user';
  format?: OutputFile['format'];
  content: string;
  linkTo?: string;
  linkKind?: 'file' | 'dir';
  linkAbsolute?: boolean;
}

/** What the plan says about its inputs (`SyncOptions.detail`). */
export interface PlanFacts {
  contentMode: string;
  delivery: 'local' | 'commit';
  /** Enabled targets, as the config lists them. */
  targets: string[];
  /** Ids of the MCP servers written into every target that has an MCP file (the gateway tools are served by the ACC server). */
  servers: string[];
  /** Rule ids that were considered, whether or not they are written. */
  ruleIds: string[];
  /** Rules that cannot be moved or switched off (locked, such as the bootstrap rule). */
  lockedRuleIds: string[];
  /** Skill name to where it comes from: `registry`, `speckit:<source>` or `tool:<id>`. */
  skillBundles: Record<string, string>;
  /** Skills Spec Kit keeps in a target's own folder (ACC writes no copy there). */
  externalSkills: { target: string; name: string; description: string; bundle: string }[];
  /** Rules and skills this workspace loads on demand (their files are not written). */
  gateway?: SyncSnapshot['gateway'];
  gatewayLine?: string;
  inventory?: { kind: DeliveryInput['kind']; id: string; delivery: 'gateway' | 'native' }[];
  onDemand: { kind: 'rule' | 'skill'; id: string }[];
  /** Project-only mode as this plan used it. */
  projectOnly: ProjectOnlySetting;
}

export interface SyncResult {
  workspaceId: string;
  dryRun: boolean;
  files: { path: string; status: string; hash: string; targetId: string; detail?: PlannedDetail }[];
  /** One entry per registry tool when the tool layer ran. */
  tools?: ToolOutcome[];
  /** Only with `SyncOptions.detail`. */
  facts?: PlanFacts;
  /** Only with `SyncOptions.detail`: the rules this workspace receives (after switches, project-only and on-demand choices). */
  selectedRules?: CanonicalRule[];
  /** Things the sync skipped or could not read, one line each. */
  warnings?: string[];
  /** The home workspace manifest this repo matched (docs/design/home-repo.md §4.1). */
  home?: { homeId: string; manifestId: string; matchedBy: 'remote' | 'folder' | 'manual' };
}

export function loadBootstrap(root: string): CanonicalRule | null {
  const file = path.join(root, 'registry', 'bootstrap', 'acc-bootstrap.md');
  if (!existsSync(file)) return null;
  return parseRule(readFileSync(file, 'utf8'), 'registry/bootstrap/acc-bootstrap.md');
}

function withBootstrap(root: string, rules: CanonicalRule[], mode: string): CanonicalRule[] {
  if (mode === 'files') return rules;
  const bootstrap = loadBootstrap(root);
  if (!bootstrap) return rules;
  return [bootstrap, ...rules.filter((rule) => rule.id !== bootstrap.id)];
}

/** `acc mcp serve` gets the workspace it serves, so the MCP tools apply that repo's switches. */
export function mcpServersFor(servers: McpServer[], workspaceId: string): McpServer[] {
  return servers.map((server) => {
    const args = server.args ?? [];
    const isAccServe =
      server.id === 'acc' || server.id === 'agent-control-center' || (args.length >= 2 && args[args.length - 2] === 'mcp' && args[args.length - 1] === 'serve');
    return isAccServe
      ? { ...server, args: [...args.filter((_, index) => args[index - 1] !== '--workspace' && args[index] !== '--workspace'), '--workspace', workspaceId] }
      : server;
  });
}

export function ruleSwitchedOn(rule: CanonicalRule, workspaceId: string, switches: ArtifactSwitch[]): boolean {
  return resolveArtifactState(ruleSubject(rule), workspaceId, switches).on;
}

export function skillSwitchedOn(skill: CanonicalSkill, workspaceId: string, switches: ArtifactSwitch[]): boolean {
  return resolveArtifactState({ kind: 'skill', id: skill.name, enabled: skill.enabled }, workspaceId, switches).on;
}

export function destinationFor(file: OutputFile, repo: string, home = homedir()): string {
  if (file.scope === 'workspace') return joinInside(repo, file.path, { linkLeaf: true });
  if (file.targetId === 'cursor' && file.path.includes('/rules/')) {
    const id = path.posix.basename(file.path).replace(/\.mdc$/, '');
    return path.join(home, '.cursor', 'skills', `acc-${id}`, 'SKILL.md');
  }
  if (file.targetId === 'codex' && file.path === 'AGENTS.override.md') return path.join(home, '.codex', 'AGENTS.md');
  // Hermes keeps its files in its own home (HERMES_HOME, `%LOCALAPPDATA%\\hermes`), not under the home folder as such.
  if (file.targetId === 'hermes') return joinInside(hermesHome(home === homedir() ? {} : { home }), file.path, { linkLeaf: true });
  if (file.targetId === 'claude-code' && file.path === '.mcp.json') return path.join(home, '.claude.json');
  return joinInside(home, file.path, { linkLeaf: true });
}

/** Make sure the hot-path shim exists at its fixed location and return its path. */
export function installShimOnce(): string {
  const file = shimPath(accHome());
  if (!existsSync(file)) installShim(accHome());
  return file;
}

/** Phase 0 wrote `.kiro/hooks/acc-sessionStart.json` with a lowercase trigger Kiro never fired. Remove it when ACC wrote it. */
export function removeLegacyKiroHooks(repo: string): string[] {
  const removed: string[] = [];
  for (const name of ['acc-sessionStart.json']) {
    const file = path.join(repo, '.kiro', 'hooks', name);
    try {
      const text = readFileSync(file, 'utf8');
      if (!text.includes('resync.js') && !text.includes('acc sync') && !text.includes('acc-hook.mjs')) continue;
      rmSync(file, { force: true });
      removed.push(file);
    } catch {
      // Not there: nothing to remove.
    }
  }
  return removed;
}

interface PlannedRemoval {
  file: OutputFile;
  destination: string;
  hash: string;
  /** remove: ACC wrote it and nobody edited it. kept-modified: a hand edit stays on disk. */
  status: 'remove' | 'kept-modified';
}

/** Managed files that only exist because a rule or skill was on before. They are removed unless someone edited them. */
function planRemovals(candidates: OutputFile[], rows: ManagedRow[], repo: string): PlannedRemoval[] {
  if (candidates.length === 0) return [];
  const planned: PlannedRemoval[] = [];
  const manifest = readManifest(repo);
  for (const candidate of candidates) {
    const row = rows.find((item) => item.path === candidate.path && item.status === 'managed');
    if (!row) continue;
    const destination = destinationFor(candidate, repo);
    const pointer = manifest.entries[candidate.path];
    if (pointer?.kind === 'link') {
      // A link ACC made: judged by where it points, never by following it (the target may be a folder or gone).
      const stat = lstatSync(destination, { throwIfNoEntry: false });
      if (!stat || stat.isSymbolicLink()) {
        const intact = !stat || sameLinkTarget(destination, readlinkSync(destination), pointer.target);
        planned.push({ file: candidate, destination, hash: row.hash, status: intact ? 'remove' : 'kept-modified' });
        continue;
      }
      // Something else took the link's place: a folder is never ours, a file is judged by its content below.
      if (stat.isDirectory()) {
        planned.push({ file: candidate, destination, hash: row.hash, status: 'kept-modified' });
        continue;
      }
    }
    if (candidate.ownership === 'marker') {
      // An agent file is deleted only when it is intact and still carries the marker.
      planned.push({ file: candidate, destination, hash: row.hash, status: ownedRemovable(destination, row.hash) ? 'remove' : 'kept-modified' });
      continue;
    }
    const actual = existsSync(/* turbopackIgnore: true */ destination) ? readFileSync(/* turbopackIgnore: true */ destination, 'utf8') : null;
    planned.push({ file: candidate, destination, hash: row.hash, status: actual === null || contentHash(actual) === row.hash ? 'remove' : 'kept-modified' });
  }
  return planned;
}

/** Targets ACC writes files for. A row for any other target id (the `.acc/` sources, tool files) is not ours to judge. */
const KNOWN_TARGETS = new Set(['cursor', 'kiro', 'agents-md', 'claude-code', 'codex']);

interface OffTargetFile {
  path: string;
  targetId: string;
  hash: string;
  result: CleanResult;
  /** A pointer ACC made (manifest entry): removed through `planRemovals`, not by reading it. */
  link: boolean;
}

/**
 * Repo files ACC wrote for an AI tool that is off now (or gone from acc.config.yaml). Turning a tool off stops the
 * render, so without this its rules, MCP entry and hooks would stay in the repo. Paths this render still writes, Spec
 * Kit copies (handled by `staleSpeckitFiles`) and user-level files (shared by every repo) are left alone.
 */
function offTargetFiles(
  rows: ManagedRow[],
  repo: string,
  enabledIds: Set<string>,
  keep: Set<string>,
  manifest: { entries: Record<string, unknown> }
): OffTargetFile[] {
  return rows
    .filter(
      (row) =>
        row.status === 'managed' &&
        row.scope === 'workspace' &&
        KNOWN_TARGETS.has(row.targetId) &&
        !enabledIds.has(row.targetId) &&
        !keep.has(`workspace:${row.path}`) &&
        !SPECKIT_COPY_PATH.test(row.path)
    )
    .map((row) => {
      const link = Boolean(manifest.entries[row.path]);
      return {
        path: row.path,
        targetId: row.targetId,
        hash: row.hash,
        link,
        result: link ? ('missing' as CleanResult) : planClean(repo, row.path, row.hash).result,
      };
    });
}
export interface SyncOptions {
  dryRun?: boolean;
  accRoot?: string;
  delivery?: 'local' | 'commit';
  /** Replaces `fs.symlinkSync`. Tests pass one that throws EPERM to exercise the copy fallback. */
  symlink?: SymlinkFn;
  /** Overrides `defaults.link` of acc.config.yaml. */
  link?: 'auto' | 'copy';
  /** Tool ids that are on for this workspace. Stored for next time; without it the stored choice (or the registry default for a new workspace) is used. */
  tools?: string[];
  /** Leave the tool layer alone: nothing installed, no MCP entries or links added or removed. `ACC_SKIP_TOOLS=1` does the same. */
  skipTools?: boolean;
  /** Install the pinned tools that are missing. Default true. */
  installTools?: boolean;
  /** Tool ids whose data (`.acc/codegraph`) is deleted now that they are off. The caller has asked the owner. */
  purgeToolData?: string[];
  /** Runs the commands of tools (npm, uv, codegraph). Tests pass a fake. */
  run?: Runner;
  /** Add `detail` to every file of the result and `facts` to the result: what the context budget measures. */
  detail?: boolean;
  /** Rules and skills loaded on demand here. Replaces the stored choice; a preview passes the set it wants to measure. */
  gateway?: SyncSnapshot['gateway'];
  assumeDelivery?: 'native';
  loadOverrides?: { kind: 'rule' | 'skill'; id: string }[];
  /** Rules and skills to leave out as if switched off for this workspace (a preview of "Disable"). Nothing is stored. */
  assumeOff?: { kind: 'rule' | 'skill'; id: string }[];
  /** Project-only mode to plan with instead of the stored one (a preview of turning it on or off). Nothing is stored. */
  projectOnly?: ProjectOnlySetting;
  /** Replace an exported agent file that was edited by hand but still carries the managed marker. */
  forceAgents?: boolean;
  /** `false`: ignore the added homes for this run (no match, no manifest values). */
  home?: boolean;
}

export interface ToolOutcome {
  id: string;
  enabled: boolean;
  install?: InstallResult;
  /** The tool's setup command ran or failed (index build). */
  setup?: string;
}

/** A real (not linked) folder at `dir`: ACC must not replace it with a link, so skills are linked one by one instead. */
function realDirExists(repo: string, dir: string): boolean {
  try {
    const stat = lstatSync(joinInside(repo, dir, { linkLeaf: true }));
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

/** True when a configured target is one of the ids a manifest lists (by target id or by its builtin name). */
function targetWanted(target: { id: string; use: string }, ids: string[]): boolean {
  const builtin = target.use.startsWith('builtin:') ? target.use.slice('builtin:'.length) : target.id;
  return ids.includes(target.id) || ids.includes(builtin);
}

/** The switches a manifest asks for that this workspace has no stored choice for. */
export function manifestSwitchGaps(
  values: ManifestDefaults,
  workspaceId: string,
  stored: ArtifactSwitch[]
): { kind: 'rule' | 'skill'; id: string; state: 'on' | 'off' }[] {
  return manifestSwitches(values).filter(
    (item) => !stored.some((own) => own.workspaceId === workspaceId && own.kind === item.kind && own.artifactId === item.id)
  );
}

export async function syncRepo(repoInput: string, options: SyncOptions = {}): Promise<SyncResult> {
  const repo = path.resolve(repoInput);
  const accRoot = options.accRoot ?? resolveAccRoot(repo);
  const config = loadConfig(path.join(accRoot, 'acc.config.yaml'));
  const workspaceId = path.basename(repo);
  // One database read for the whole plan (through the local server with ACC_CLI_MODE=server). A missing database means
  // nothing is stored yet; this never creates the file.
  const stored: SyncSnapshot = hasDatabase(accHome()) ? await cliDb(accHome(), 'syncRead', { workspaceId, repo }) : EMPTY_SNAPSHOT;
  // The home workspace manifest of this repo (docs/design/home-repo.md §4.1): read from the added homes, no git call on them.
  const resolved: HomeResolution = options.home === false ? { match: null, record: undefined, warnings: [] } : resolveHome(repo, stored.home);
  const homeMatch = resolved.match;
  const homeValues: ManifestDefaults | undefined = homeMatch ? defaultsOf(homeMatch) : undefined;
  const registry = loadRegistry(homeMatch ? homeLayers(accRoot, homeMatch.entry, { manifestId: homeMatch.manifest.id, workspaceId }) : accRoot);
  // The manifest's content mode replaces the config default for this workspace only.
  const mode = homeValues?.contentMode ?? config.defaults.contentMode;
  const configProfile = config.workspaces.find((item) => item.id === workspaceId)?.profile;
  const off = stored.disabledId;
  if (off) throw new Error(`${off} is disabled: run acc workspace enable ${off} first`);
  // Manifest switches fill only what this workspace has no choice for; a stored choice (dashboard, CLI) wins.
  const switchDefaults = homeValues ? manifestSwitchGaps(homeValues, workspaceId, stored.switches) : [];
  const switches: ArtifactSwitch[] = [
    ...stored.switches,
    ...switchDefaults.map((item): ArtifactSwitch => ({ kind: item.kind, artifactId: item.id, workspaceId, state: item.state })),
  ];
  const scopedRules = registry.rules.filter((rule) => !rule.workspaceId || rule.workspaceId === workspaceId);
  // On-demand loading is per workspace: the artifact stays reachable through the MCP server, but no file is written for it.
  // Locked rules (the bootstrap rule) are never moved.
  const gateway = options.gateway ?? (stored.registered ? stored.gateway : { ...stored.gateway, mode: config.defaults.gateway ?? 'off' });
  const active = gateway.mode === 'on' || options.assumeDelivery === 'native';
  const baseRules = rulesForMode(scopedRules, mode);
  const baseSkills = skillsForMode(registry.skills, mode);
  const allRules = withBootstrap(
    accRoot,
    active ? scopedRules : scopedRules.filter((r) => baseRules.includes(r) || gateway.choices['rule:' + r.id]),
    active ? 'hybrid' : mode
  );
  const allSkills = active ? registry.skills : registry.skills.filter((s) => baseSkills.includes(s) || gateway.choices['skill:' + s.name]);
  const inventory: NonNullable<PlanFacts['inventory']> = [];
  const routed = (input: DeliveryInput, override?: 'on-demand' | 'pinned'): boolean => {
    const delivery = options.assumeDelivery ?? resolveDelivery(input, gateway.mode, override ?? gateway.choices[input.kind + ':' + input.id]);
    inventory.push({ kind: input.kind, id: input.id, delivery });
    return delivery === 'gateway';
  };
  const onDemand: { kind: 'rule' | 'skill'; id: string }[] = [];
  function deferred(kind: 'rule' | 'skill', id: string, extra: Partial<DeliveryInput> = {}) {
    const move = routed(
      { kind, id, ...extra },
      options.loadOverrides ? (options.loadOverrides.some((x) => x.kind === kind && x.id === id) ? 'on-demand' : 'pinned') : undefined
    );
    if (move) onDemand.push({ kind, id });
    return move;
  }

  const assumedRules = new Set((options.assumeOff ?? []).filter((item) => item.kind === 'rule').map((item) => item.id));
  const assumedSkills = new Set((options.assumeOff ?? []).filter((item) => item.kind === 'skill').map((item) => item.id));
  // Project-only mode: the global rules and skills (and the global memories, in the MCP server) stay out of this workspace.
  // The same removal path as a switched-off rule takes the files ACC wrote for them away; an edited file stays.
  const projectOnly = options.projectOnly ?? stored.projectOnly;
  const selected = allRules.filter(
    (rule) =>
      ruleSwitchedOn(rule, workspaceId, switches) &&
      !(assumedRules.has(rule.id) && !rule.locked) &&
      !hiddenByProjectOnly(
        { kind: 'rule', id: rule.id, locked: rule.locked, ...(rule.workspaceId !== undefined ? { projectWorkspace: rule.workspaceId } : {}) },
        projectOnly
      ) &&
      !deferred('rule', rule.id, { locked: rule.locked, activation: rule.activation })
  );
  const skills = allSkills.filter(
    (skill) =>
      skillSwitchedOn(skill, workspaceId, switches) &&
      !assumedSkills.has(skill.name) &&
      !hiddenByProjectOnly({ kind: 'skill', id: skill.name }, projectOnly) &&
      !deferred('skill', skill.name)
  );
  // An explicit option wins, then what the dashboard or an earlier sync stored for this repo, then the config default.
  const delivery = options.delivery ?? stored.delivery ?? config.defaults.delivery;
  // Tool layer (registry/tools): which tools are on here, installed on demand. A workspace registered before the hub, with
  // no stored choice, is left alone until the owner enables a tool (`acc tools enable`).
  const skipTools = options.skipTools ?? process.env.ACC_SKIP_TOOLS === '1';
  const toolDefs = skipTools ? [] : loadTools(accRoot);
  // Tools of the manifest apply once, to a workspace with no stored tool choice; after that a choice made here wins.
  const toolsOption = options.tools ?? (homeValues?.tools && Object.keys(stored.toolChoices).length === 0 ? homeValues.tools : undefined);
  const toolStored = skipTools ? { choices: {}, registered: true } : { choices: stored.toolChoices, registered: stored.registered };
  const toolsActive = !skipTools && toolDefs.length > 0 && (toolsOption !== undefined || Object.keys(toolStored.choices).length > 0 || !toolStored.registered);
  const toolChoices: Record<string, boolean> = toolsOption
    ? Object.fromEntries(toolDefs.map((def) => [def.id, toolsOption.includes(def.id)]))
    : Object.fromEntries(toolDefs.map((def) => [def.id, toolEnabled(def, toolStored.choices)]));
  const toolOutcomes: ToolOutcome[] = [];
  let readyTools = toolsActive ? toolDefs.filter((def) => toolChoices[def.id]) : [];
  if (toolsActive) {
    for (const def of toolDefs) toolOutcomes.push({ id: def.id, enabled: toolChoices[def.id] === true });
    if (!options.dryRun && options.installTools !== false) {
      for (const def of readyTools) {
        const install = await installTool(def, {
          home: accHome(),
          root: accRoot,
          ...(options.run ? { run: options.run } : {}),
        });
        const outcome = toolOutcomes.find((item) => item.id === def.id);
        if (outcome) outcome.install = install;
      }
      // A tool that could not be installed gets no entry: an MCP server that does not start is worse than none.
      readyTools = readyTools.filter(
        (def) =>
          toolOutcomes.find((item) => item.id === def.id)?.install?.status !== 'failed' &&
          toolOutcomes.find((item) => item.id === def.id)?.install?.status !== 'skipped'
      );
    }
    if (!options.dryRun) adoptToolData(repo, readyTools);
  }
  readyTools = readyTools.map((def) => ({
    ...def,
    ...(def.mcp ? { mcp: { ...def.mcp, gateway: routed({ kind: 'mcp', id: def.id, source: 'tool', registryGateway: def.mcp.gateway }) } } : {}),
    skills: def.skills.filter(
      (s) =>
        s.enabled &&
        !hiddenByProjectOnly({ kind: 'skill', id: s.name }, projectOnly) &&
        resolveArtifactState({ kind: 'skill', id: s.name }, workspaceId, switches).on &&
        !deferred('skill', s.name)
    ),
  }));
  const toolPlan = planTools(readyTools, { home: accHome(), delivery });
  if (toolsActive && !options.dryRun) {
    // Disabled tools are pruned here. Gateway moves use per-entry hashes during the merge.
    const gone = toolDefs.filter((def) => def.mcp && !readyTools.some((t) => t.id === def.id));
    for (const name of gone.length ? MCP_JSON_FILES : []) {
      const file = joinInside(repo, name, { linkLeaf: true });
      if (!existsSync(file) || lstatSync(file).isSymbolicLink()) continue;
      const pruned = pruneToolServers(readFileSync(file, 'utf8'), gone);
      if (pruned !== null) writeAtomic(file, pruned);
    }
    ensureToolData(repo, toolPlan);
  }
  const allToolPlan = planTools(toolsActive ? toolDefs : [], { home: accHome(), delivery });
  const library = loadMcpServers(accRoot).map((server) => ({
    ...server,
    gateway: routed({ kind: 'mcp', id: server.id, source: 'library', registryGateway: !!server.gateway }),
  }));
  const servers = [...mcpServersFor(mcpServersForDelivery(library, options.assumeDelivery ? 'commit' : delivery), workspaceId), ...toolPlan.servers];
  const hooks = loadHooks(accRoot);
  // A manifest narrows the targets of this workspace; the machine's own choice (machine.yaml) still decides what is installed here.
  const machineTargets = filterTargetIds(config.targets, readMachine()?.targets);
  const enabled = homeValues?.targets ? machineTargets.filter((target) => targetWanted(target, homeValues.targets ?? [])) : machineTargets;
  // Telemetry hooks follow the machine switch: `acc hooks install` / `acc telemetry on` turn it on.
  const telemetry = readTelemetryConfig().enabled ? { node: hookNode(), shim: installShimOnce() } : undefined;
  // Per-tool files are links into `.acc/` only when ACC keeps them out of git. Committed files must stay real files.
  const linking = delivery === 'local';
  const linkMode = options.link ?? config.defaults.link;
  const enabledIds = enabled.map((target) => (target.use.startsWith('builtin:') ? target.use.slice('builtin:'.length) : target.id));
  // Role presets: `.claude/agents/<role>.md` is written only for a workspace that opted in (`roles.yaml`).
  const warnings: string[] = [...resolved.warnings];
  for (const id of homeValues?.targets ?? [])
    if (!config.targets.some((target) => targetWanted(target, [id]))) warnings.push(`home: target ${id} of the manifest is not in acc.config.yaml`);
  const rolesLoad = loadRoleOverrides();
  let agentsSelected: OutputFile[] = [];
  let agentsAll: OutputFile[] = [];
  if (rolesLoad.error) warnings.push(`roles.yaml is invalid, so no agent files were written or removed: ${rolesLoad.error}`);
  else {
    const team = loadActiveTeam(rolesLoad.data, workspaceId);
    if (team.error) warnings.push(`team ${team.id ?? ''} is not applied: ${team.error}`);
    const resolved = resolveRoles(registry.agents, rolesLoad.data, workspaceId, team.team);
    const tiers = mergeTiers(rolesLoad.data?.tiers, team.team?.tiers);
    agentsAll = renderClaudeAgents(resolved.roles, tiers);
    if (claudeExportOn(rolesLoad.data, workspaceId))
      agentsSelected = renderClaudeAgents(
        exportedRoles(resolved.roles, rolesLoad.data, workspaceId).filter((role) => !routed({ kind: 'agent', id: role.name })),
        tiers
      );
  }
  const renderAll = (
    ruleSet: CanonicalRule[],
    skillSet: CanonicalSkill[],
    realFiles: OutputFile[],
    toolSkillNames: string[],
    agentFiles: OutputFile[]
  ): OutputFile[] => {
    const out: OutputFile[] = [];
    for (const target of enabled) {
      const builtin = target.use.startsWith('builtin:') ? target.use.slice('builtin:'.length) : target.id;
      const targetHooks = hooks.map((hook) => (hook.event === 'sessionStart' ? { ...hook, command: hookCommand(builtin) } : hook));
      const render = BUILTIN[builtin];
      if (!render) continue;
      // With links, skills are written once to `.acc/skills` and linked below, so the per-tool skill copies are skipped.
      const perToolSkills = linking ? [] : skillSet;
      out.push(
        ...render(ruleSet, config.rulesVersion),
        ...(builtin === 'cursor' ? [...renderCursorSkills(perToolSkills), ...renderCursorMcp(servers), ...renderCursorHooks(targetHooks, { telemetry })] : []),
        ...(builtin === 'kiro'
          ? [
              ...renderKiroSkills(perToolSkills),
              ...renderKiroMcp(servers),
              ...renderKiroHooks(targetHooks, { telemetry, guard: guardRenderOptions(), cliAgent: kiroCliAgent() }),
            ]
          : []),
        ...(builtin === 'claude-code'
          ? [
              ...renderClaudeSkills(perToolSkills),
              ...renderClaudeMcp(servers),
              ...renderClaudeHooks(targetHooks, config.defaults.delivery, { telemetry, guard: guardRenderOptions() }),
              ...agentFiles,
            ]
          : []),
        ...(builtin === 'codex'
          ? [...renderCodexSkills(perToolSkills), ...renderCodexMcp(servers), ...renderCodexHooks(targetHooks, { telemetry, guard: guardRenderOptions() })]
          : [])
      );
    }
    if (!linking) return out;
    const withRuleLinks = linkifyRules(out, ruleSet);
    const real = [...withRuleLinks, ...realFiles].filter((file) => !file.linkTo);
    const occupied = (dir: string): boolean => real.some((file) => file.path.startsWith(`${dir}/`)) || realDirExists(repo, dir);
    return [
      ...withRuleLinks,
      ...skillSourceFiles(skillSet),
      ...skillLinkFiles([...skillSet.map((skill) => skill.name), ...toolSkillNames], enabledIds, occupied),
    ];
  };
  // Spec Kit copies follow the same per-workspace choices: an on-demand or assumed-off skill gets no copy written.
  const speckitSwitches: ArtifactSwitch[] = [
    ...switches,
    ...[...assumedSkills].map((id): ArtifactSwitch => ({ kind: 'skill', artifactId: id, workspaceId, state: 'off' })),
  ];
  const speckit = planSpeckitCopies(repo, workspaceId, enabledIds, speckitSwitches, mode, (name) => deferred('skill', name));
  const moved = inventory.filter((i) => i.delivery === 'gateway');
  const bootstrap = selected.find((rule) => rule.id === 'acc-bootstrap');
  if (bootstrap && !options.assumeDelivery && (gateway.mode === 'on' || moved.length)) {
    bootstrap.body =
      '# ACC bootstrap\n- Before planning or editing, call get_rules with affected paths and follow it. If unavailable, tell the user and follow local critical rules.\n- Before reporting missing skills, tools, roles or rules, use find_skill, find_mcp, find_agent or find_rule, then get_skill, call_tool or get_agent.';
    bootstrap.contentHash = contentHash(bootstrap.body);
  }
  let gatewayLine = '';
  if (!options.assumeDelivery && gateway.mode === 'on' && gateway.stubs) {
    const names = moved.filter((x) => x.kind === 'skill').map((x) => x.id);
    gatewayLine = '[ACC gateway · ' + names.length + ' skills, ' + moved.filter((x) => x.kind === 'mcp').length + ' MCP servers]';
    for (const [i, name] of names.entries()) {
      const next = gatewayLine + (i ? ', ' : ' ') + name;
      if (heuristicEstimator.estimate(next + ' ... (find_skill for the rest)') > 200) {
        gatewayLine += ' ... (find_skill for the rest)';
        break;
      }
      gatewayLine = next;
    }
  }
  // Include a previously rendered bootstrap among cleanup candidates when returning to files mode.
  if (mode === 'files' && !bootstrap && stored.gateway.mode === 'on') {
    const previous = loadBootstrap(accRoot);
    if (previous) allRules.push(previous);
  }
  const files = [...renderAll(selected, skills, speckit.files, toolPlan.skillNames, agentsSelected), ...toolPlan.files, ...speckit.files];
  // Files a switched-off rule or skill used to produce: in the full render but not in this one.
  const keptPaths = new Set(files.map((file) => `${file.scope}:${file.path}`));
  const switchedOffFiles =
    selected.length === allRules.length &&
    skills.length === allSkills.length &&
    toolPlan.skillNames.length === allToolPlan.skillNames.length &&
    agentsSelected.length === agentsAll.length
      ? [...allToolPlan.files].filter((file) => !keptPaths.has(`${file.scope}:${file.path}`))
      : [...renderAll(allRules, allSkills, speckit.files, allToolPlan.skillNames, agentsAll), ...allToolPlan.files].filter(
          (file) => !keptPaths.has(`${file.scope}:${file.path}`)
        );
  const machine = readMachine() ?? detectMachine(accRoot);
  const trackedFiles = trackedPaths(
    repo,
    files.map((file) => file.path)
  );
  const entries: Record<string, string> = {};
  const prior = new Map(stored.managed.map((row) => [row.path, row.hash]));
  const manifest = readManifest(repo);
  const unmanagedAgents = agentsSelected.length > 0 ? scanUnmanagedAgents(repo) : [];
  const mergeInputs = new Map<string, string | null>();
  const planned = files.map((file) => {
    const tracked = trackedFiles.has(file.path.replace(/\\/g, '/'));
    if (file.ownership === 'marker') {
      const decision = decideOwned(repo, file, { priorHash: prior.get(file.path), tracked, force: options.forceAgents === true, unmanaged: unmanagedAgents });
      if (decision.note) warnings.push(`${file.path}: ${decision.status}, ${decision.note}`);
      return {
        file,
        hash: contentHash(file.content),
        actual: decision.actual,
        drifted: decision.drifted,
        status: decision.status,
        state: undefined,
        replaceable: true,
      };
    }
    if (file.linkTo) {
      // A pointer: `hash` is the hash of the source, `actual` what is on disk. A real file that ACC wrote before (its hash
      // is the stored one) or that already holds the source content is migrated; anything else is a hand edit and stays.
      const state = inspectLink(repo, file);
      const hash = linkHash(file);
      let actual: string | null = null;
      let replaceable = true;
      if (state.kind === 'link') actual = state.intact ? hash : contentHash(`link:${state.target}`);
      else if (state.kind === 'file') {
        actual = contentHash(state.content);
        replaceable = actual === hash || actual === prior.get(file.path);
      } else if (state.kind === 'dir') {
        replaceable = manifest.entries[file.path]?.kind === 'copy';
        actual = replaceable ? hash : contentHash('dir');
      }
      const drifted = actual !== null && actual !== hash && !(state.kind === 'file' && replaceable);
      const status = tracked ? 'tracked-skipped' : replaceable ? 'managed' : 'kept-modified';
      return { file, hash, actual, drifted, status, state, replaceable };
    }
    const full = destinationFor(file, repo);
    const merged = file.format && file.format !== 'text';
    let existing = '';
    let content: string;
    try {
      const previous = merged
        ? readConfigInput(full)
        : existsSync(/* turbopackIgnore: true */ full)
          ? readFileSync(/* turbopackIgnore: true */ full, 'utf8')
          : null;
      existing = previous ?? '';
      if (merged) mergeInputs.set(full, previous);
      if (file.mergeKey === 'mcpServers' && previous === '') parseConfigJson(previous);
      let base = existing;
      if (file.mergeKey === 'mcpServers') {
        const patch = JSON.parse(file.content) as Record<string, unknown>;
        const current = existing ? (parseConfigJson(existing) as { mcpServers?: Record<string, unknown> })?.mcpServers : undefined;
        for (const [id, value] of Object.entries(patch)) entries[file.path + ':' + id] = contentHash(JSON.stringify(value));
        for (const server of moved.filter((s) => s.kind === 'mcp')) {
          const entry = current?.[server.id];
          if (!entry) continue;
          const hash = stored.entries[file.path + ':' + server.id];
          if (hash && contentHash(JSON.stringify(entry)) === hash) base = editConfigJson(base, ['mcpServers', server.id], undefined);
          else warnings.push(file.path + ': kept-modified ' + server.id);
        }
      }
      content = materialize(base, file);
      if (file.mergeKey === 'mcpServers' && !Object.hasOwn(JSON.parse(file.content) as object, OLD_MCP_KEY)) content = withoutOldMcpKey(content);
    } catch (error) {
      if (!(error instanceof ConfigMergeError || error instanceof YamlRegionConflict || error instanceof SyntaxError)) throw error;
      warnings.push(`${file.path}: ${error.message}`);
      return { file, hash: contentHash(existing), actual: null, drifted: false, status: 'manual', state: undefined, replaceable: false };
    }
    const hash = contentHash(content);
    const actual = existing ? contentHash(existing) : null;
    const drifted = actual !== null && actual !== hash;
    return { file: { ...file, content }, hash, actual, drifted, status: tracked ? 'tracked-skipped' : 'managed', state: undefined, replaceable: true };
  });

  const stale = staleSpeckitCopies(stored.managed, new Set(files.map((file) => file.path)), repo);
  const offRows = offTargetFiles(stored.managed, repo, new Set(enabledIds), keptPaths, manifest);
  // Links ACC made (a manifest entry) are judged by where they point, never by reading through them.
  const offLinks = offRows.filter((item) => item.link);
  const removals = planRemovals(
    [...switchedOffFiles, ...stale, ...offLinks.map((item) => ({ path: item.path, scope: 'workspace' as const, targetId: item.targetId, content: '' }))],
    stored.managed,
    repo
  );
  const removalPaths = new Set(removals.map((item) => item.file.path));
  const offTarget = offRows.filter((item) => !item.link && !removalPaths.has(item.path));

  if (!options.dryRun) {
    for (const item of offTarget) {
      // The MCP entries of tools (CodeGraph, ...) are ACC's too: take them out before ACC's own entry, so a file that held
      // nothing else goes away with them. An entry of the owner's with the same name stays (see `pruneToolServers`).
      const file = joinInside(repo, item.path, { linkLeaf: true });
      if (toolsActive && MCP_JSON_FILES.includes(item.path) && existsSync(file) && !lstatSync(file).isSymbolicLink()) {
        const pruned = pruneToolServers(
          readFileSync(file, 'utf8'),
          toolDefs.filter((def) => def.mcp)
        );
        if (pruned !== null) writeAtomic(file, pruned);
      }
      item.result = cleanAccFile(repo, item.path, item.hash);
    }
    for (const item of removals) {
      if (item.status !== 'remove') continue;
      rmSync(item.destination, { force: true });
      // A Spec Kit copy lives in its own folder; drop the folders when ACC emptied them.
      if (SPECKIT_COPY_PATH.test(item.file.path) || offLinks.some((link) => link.path === item.file.path)) dropEmptyDirs(repo, item.file.path);
    }
    const writable = planned.filter((item) => item.status === 'managed');
    // Sources first: a link made before its source exists would dangle.
    for (const item of writable.filter((entry) => !entry.file.linkTo)) {
      const destination = destinationFor(item.file, repo);
      const expected = mergeInputs.get(destination);
      if (expected === undefined) {
        writeAtomic(destination, item.file.content);
        continue;
      }
      const result = writeFileSafe(destination, item.file.content, {
        expected,
        format:
          item.file.format === 'json-merge' ? 'jsonc' : item.file.format === 'hooks-merge' ? 'json' : item.file.format === 'yaml-region' ? 'yaml' : 'text',
        linkRoots: [repo, homedir()],
        backup: { by: 'acc sync', reason: 'workspace-config' },
      });
      if (result.status === 'refused') {
        item.status = 'manual';
        item.drifted = false;
        warnings.push(`${item.file.path}: ${result.detail}`);
      }
    }
    const outcomes = new Map<string, LinkOutcome>();
    for (const item of writable.filter((entry) => entry.file.linkTo && entry.state))
      outcomes.set(
        item.file.path,
        applyLink(repo, item.file, item.state as NonNullable<typeof item.state>, {
          mode: linkMode,
          replaceable: item.replaceable,
          ...(options.symlink ? { symlink: options.symlink } : {}),
        })
      );
    const links = planned.filter((entry) => entry.file.linkTo);
    if (links.length > 0 || Object.keys(manifest.entries).length > 0) {
      const entries: typeof manifest.entries = {};
      for (const item of links) {
        const outcome = outcomes.get(item.file.path);
        const before = manifest.entries[item.file.path];
        const kind = outcome === 'copied' ? 'copy' : outcome === 'linked' || outcome === 'unchanged' ? 'link' : (before?.kind ?? 'link');
        if (item.status === 'managed' || before) entries[item.file.path] = { kind, target: linkTargetText(item.file) };
      }
      writeAtomic(path.join(repo, MANIFEST_PATH), manifestText({ version: 1, link: linkMode, entries }));
    }
    removeLegacyKiroHooks(repo);
    const excludePath = resolveGitExcludePath(repo);
    if (excludePath && delivery === 'local') {
      const current = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : '';
      mkdirSync(path.dirname(excludePath), { recursive: true });
      writeAtomic(
        excludePath,
        updateExcludeBlock(current, [
          ...(planned.some((item) => item.file.path.startsWith('.acc/')) ? [ACC_EXCLUDE_ENTRY] : []),
          ...writable.filter((item) => item.file.scope === 'workspace' && !item.file.path.startsWith('.acc/')).map((item) => item.file.path),
        ])
      );
    }
    // One database write for the whole sync (through the local server with ACC_CLI_MODE=server).
    await cliDb(accHome(), 'syncCommit', {
      commit: {
        workspaceId,
        repo,
        delivery,
        gateway,
        gatewayLine,
        entries,
        contentMode: mode,
        profileId: configProfile ?? homeValues?.profile ?? null,
        ...(homeValues?.profile && !configProfile ? { profileDefault: homeValues.profile } : {}),
        ...(switchDefaults.length > 0 ? { switchDefaults } : {}),
        ...(resolved.record === undefined
          ? {}
          : {
              home: resolved.record
                ? {
                    homeId: resolved.record.entry.id,
                    manifestId: resolved.record.manifest.id,
                    matchedBy: resolved.record.matchedBy,
                    sha: resolved.record.entry.sha ?? null,
                  }
                : null,
            }),
        speckitInstall: speckit.install,
        // A new workspace keeps the registry defaults it was started with; an explicit list is the owner's choice.
        tools: toolsActive && (toolsOption !== undefined || !toolStored.registered) ? toolChoices : null,
        machineId: machine.machineId,
        rulesVersion: config.rulesVersion,
        planned: planned
          .filter((item) => item.status !== 'manual')
          .map((item) => ({
            path: item.file.path,
            targetId: item.file.targetId,
            scope: item.file.scope,
            hash: item.hash,
            actual: item.actual,
            drifted: item.drifted,
            status: item.status,
            ...(item.file.ownership === 'marker' ? { marker: true } : {}),
          })),
        // A hand-edited file stays on disk and keeps its row, so the next sync reports it again.
        dropPaths: [
          ...removals.filter((entry) => entry.status === 'remove').map((item) => item.file.path),
          ...offTarget.filter((entry) => entry.result !== 'kept-modified').map((item) => item.path),
        ],
      } satisfies SyncCommit,
    });
    for (const def of toolDefs.filter((item) => toolsActive && !toolChoices[item.id] && options.purgeToolData?.includes(item.id))) purgeToolData(repo, def);
    // Build what a tool needs once (CodeGraph's index) into its `.acc/` data folder, through the link. Failure is reported, not fatal.
    for (const def of readyTools.filter((item) => item.setup.length > 0 && toolDataEmpty(repo, item))) {
      const bin = resolveToolBin(def, accHome());
      const outcome = toolOutcomes.find((item) => item.id === def.id);
      if (!bin || !outcome) continue;
      const messages: string[] = [];
      for (const args of def.setup) {
        const result = (options.run ?? defaultRunner)(bin, args, { cwd: repo, env: def.privacy.env });
        messages.push(
          result.status === 0 ? `${def.id} ${args.join(' ')}: ok` : `${def.id} ${args.join(' ')} failed: ${result.stderr.trim().split('\n').pop() ?? ''}`
        );
      }
      outcome.setup = messages.join('; ');
    }
  }

  const detailOf = (file: OutputFile): { detail: PlannedDetail } | Record<string, never> =>
    options.detail
      ? {
          detail: {
            scope: file.scope,
            ...(file.format ? { format: file.format } : {}),
            content: file.content,
            ...(file.linkTo ? { linkTo: file.linkTo } : {}),
            ...(file.linkKind ? { linkKind: file.linkKind } : {}),
            ...(file.linkAbsolute ? { linkAbsolute: true } : {}),
          },
        }
      : {};
  const bundles: Record<string, string> = {};
  for (const skill of registry.skills) bundles[skill.name] = 'registry';
  for (const def of readyTools) for (const skill of def.skills.filter((item) => item.enabled)) bundles[skill.name] = `tool:${def.id}`;
  for (const skill of speckit.install?.skills ?? []) bundles[skill.name] = `speckit:${skill.source}`;
  const facts: PlanFacts | undefined = options.detail
    ? {
        contentMode: mode,
        delivery,
        gateway,
        gatewayLine,
        inventory,
        targets: enabledIds,
        servers: servers.map((server) => server.id),
        ruleIds: allRules.map((rule) => rule.id),
        lockedRuleIds: allRules.filter((rule) => rule.locked).map((rule) => rule.id),
        skillBundles: bundles,
        externalSkills: (speckit.install?.skills ?? []).flatMap((skill) =>
          speckit.managedBySpeckit.map((target) => ({ target, name: skill.name, description: skill.description, bundle: `speckit:${skill.source}` }))
        ),
        onDemand: onDemand.map((item) => ({ kind: item.kind, id: item.id })),
        projectOnly,
      }
    : undefined;
  return {
    workspaceId,
    dryRun: Boolean(options.dryRun),
    ...(toolsActive ? { tools: toolOutcomes } : {}),
    ...(facts ? { facts, selectedRules: selected } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(homeMatch ? { home: { homeId: homeMatch.entry.id, manifestId: homeMatch.manifest.id, matchedBy: homeMatch.matchedBy } } : {}),
    files: [
      ...planned.map((item, index) => ({
        path: item.file.path,
        status: item.status,
        hash: item.hash,
        targetId: item.file.targetId,
        // `files[index]` is the content before it was merged into a shared file: only ACC's part.
        ...detailOf(files[index] as OutputFile),
      })),
      ...removals.map((item) => ({ path: item.file.path, status: item.status, hash: item.hash, targetId: item.file.targetId })),
      // deleted -> remove, cleaned -> clean (ACC's part taken out of a shared file), kept-modified, missing.
      ...offTarget.map((item) => ({
        path: item.path,
        status: item.result === 'deleted' ? 'remove' : item.result === 'cleaned' ? 'clean' : item.result,
        hash: item.hash,
        targetId: item.targetId,
      })),
    ],
  };
}

export async function statusRepo(repoInput: string): Promise<{ path: string; status: string; hash: string }[]> {
  const repo = path.resolve(repoInput);
  const workspaceId = path.basename(repo);
  const rows = await cliDb(accHome(), 'managedRows', { workspaceId });
  const manifest = readManifest(repo);
  return rows.map((row) => {
    if (manifest.entries[row.path])
      return { path: row.path, status: row.status === 'tracked-skipped' ? row.status : pointerStatus(repo, row, manifest.entries[row.path]), hash: row.hash };
    const full = path.join(repo, row.path);
    const actual = existsSync(full) ? readFileSync(full, 'utf8') : null;
    const status = row.status === 'tracked-skipped' ? row.status : classifyDisk(row.hash, actual);
    return { path: row.path, status, hash: row.hash };
  });
}

export async function restoreRepo(repoInput: string, options: { forceAgents?: boolean } = {}): Promise<SyncResult> {
  return syncRepo(repoInput, { dryRun: false, ...(options.forceAgents ? { forceAgents: true } : {}) });
}

const ROOT_SOURCE_LABEL = {
  env: 'environment',
  'machine.yaml': 'machine.yaml accPath',
  packaged: 'packaged pack/',
  cwd: 'current directory',
  clone: 'clone',
} as const;

function sameDir(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
}

function rootOptions(options: { packagedFrom?: string; env?: NodeJS.ProcessEnv }): { packagedFrom?: string; env?: NodeJS.ProcessEnv } {
  return { ...(options.packagedFrom ? { packagedFrom: options.packagedFrom } : {}), ...(options.env ? { env: options.env } : {}) };
}

/** Which registry is in use and where it came from; warns when an installed package reads a registry that is not its own. */
export function doctorRoot(start: string, options: { packagedFrom?: string; env?: NodeJS.ProcessEnv } = {}): string[] {
  const found = describeAccRoot(start, rootOptions(options));
  const label = found.source === 'env' ? `${found.envName ?? 'environment'}` : ROOT_SOURCE_LABEL[found.source];
  const line = `root ${found.root} (from ${label})`;
  if (found.source === 'packaged' || found.source === 'env' || !runsFromInstalledPackage(options.packagedFrom)) return [`ok ${line}`];
  const own = packagedAccRoot(options.packagedFrom);
  // `acc init` from the package records its own pack/ as accPath; that is the packaged registry, maybe behind a symlink.
  if (own && sameDir(own, found.root)) return [`ok ${line}, the registry packaged with this install`];
  const hint =
    found.source === 'machine.yaml'
      ? 'accPath in machine.yaml points at it; to use the packaged registry remove accPath from machine.yaml or set it to the packaged pack/ folder'
      : 'run acc from outside that folder, or pass --registry';
  return [`warn ${line}, not the registry packaged with this install${own ? ` (${own})` : ''}: ${hint}`];
}

/** Tool lines for `acc doctor`: every tool a registered workspace has on (a stored choice, or the default for one that has none stored is not counted). */
export function doctorTools(start: string, options: { packagedFrom?: string; env?: NodeJS.ProcessEnv } = {}): string[] {
  try {
    const root = describeAccRoot(start, rootOptions(options)).root;
    const defs = loadTools(root);
    if (defs.length === 0) return [];
    const wanted = new Set<string>();
    const file = path.join(accHome(), 'acc.db');
    if (existsSync(file)) {
      const db = openDatabase(file);
      try {
        const ids = (db.$sqlite.prepare('SELECT id FROM workspaces WHERE disabled_at IS NULL').all() as { id: string }[]).map((row) => row.id);
        for (const id of ids) {
          const stored = readWorkspaceTools(db, id);
          if (Object.keys(stored).length === 0) continue;
          for (const def of defs) if (toolEnabled(def, stored)) wanted.add(def.id);
        }
      } finally {
        closeDatabase(db);
      }
    }
    return doctorToolLines(defs, wanted, accHome(), root);
  } catch (error) {
    return [`warn tools could not be checked: ${error instanceof Error ? error.message : String(error)}`];
  }
}

/** `roles.yaml` validity for `acc doctor`. A missing file is fine: nothing is overridden. */
export function doctorRoles(): string[] {
  const load = loadRoleOverrides();
  if (load.error) return [`warn roles.yaml is invalid and ignored: ${load.error}`];
  return [
    load.data ? `ok roles.yaml ${Object.keys(load.data.roles ?? {}).length} role overrides` : 'ok roles.yaml not present (built-in and registry roles only)',
  ];
}

/** Homes for `acc doctor`: silent without homes. A repo that matches several homes is an error: none is applied to it. */
export function doctorHomes(): string[] {
  const sources = readHomeSources();
  const added = machineHomes();
  if (added.length === 0) return [];
  const lines = [`ok homes ${sources.length} of ${added.length} readable`];
  for (const entry of added) if (!sources.some((source) => source.entry.id === entry.id)) lines.push(`warn home ${entry.id} cannot be read (acc home list)`);
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return lines;
  try {
    const db = openDatabase(file);
    try {
      for (const workspace of doctorWorkspaces()) {
        const resolution = resolveHome(workspace.path, readWorkspaceHome(db, workspace.id), sources);
        if (resolution.problem === 'ambiguous') lines.push(`fail workspace ${workspace.id}: ${resolution.warnings.join(' ')}`);
        else if (resolution.problem === 'unavailable') lines.push(`warn workspace ${workspace.id}: ${resolution.warnings.join(' ')}`);
      }
    } finally {
      db.$sqlite.close();
    }
  } catch {
    // No readable database: nothing recorded to check.
  }
  return lines;
}

export function doctor(start: string, options: { packagedFrom?: string; env?: NodeJS.ProcessEnv } = {}): string[] {
  const lines: string[] = [];
  const major = Number(process.versions.node.split('.')[0]);
  const minor = Number(process.versions.node.split('.')[1]);
  lines.push(major > 22 || (major === 22 && minor >= 16) ? `ok node ${process.versions.node}` : `fail node ${process.versions.node} needs >=22.16`);
  try {
    lines.push(...doctorRoot(start, options));
    const root = describeAccRoot(start, rootOptions(options)).root;
    const config = loadConfig(path.join(root, 'acc.config.yaml'));
    const registry = loadRegistry(root);
    lines.push(`ok config rules@${config.rulesVersion}`);
    lines.push(`ok registry ${registry.rules.length} rules, ${registry.skills.length} skills`);
  } catch (error) {
    lines.push(`fail ${error instanceof Error ? error.message : String(error)}`);
  }
  lines.push(...doctorRoles());
  lines.push(...doctorHomes());
  const watchdog = loadWatchdogSettings(accHome());
  if (watchdog.error) lines.push('warn ' + watchdog.error);
  lines.push(...doctorTools(start, options));
  lines.push(readMachine() ? `ok machine ${readMachine()?.machineId}` : 'warn machine not initialized (acc init)');
  lines.push(...doctorHooks());
  return lines;
}

interface DoctorWorkspace {
  id: string;
  path: string;
  delivery: string;
}

function doctorWorkspaces(): DoctorWorkspace[] {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return [];
  try {
    const db = openDatabase(file);
    try {
      return db.$sqlite.prepare('SELECT id, path, delivery FROM workspaces').all() as unknown as DoctorWorkspace[];
    } finally {
      db.$sqlite.close();
    }
  } catch {
    return [];
  }
}

function accEntries(file: string, format: 'cursor-v1' | 'claude-settings'): number {
  try {
    return existsSync(file) ? hooksFileEntryCount(readFileSync(file, 'utf8'), format) : 0;
  } catch {
    return 0;
  }
}

/** Hook checks: shim version, Cursor and Claude both firing, Cursor user scope only. */
function doctorHooks(): string[] {
  const lines: string[] = [];
  const installed = shimPath(accHome());
  if (!existsSync(installed)) {
    lines.push('warn hook script not installed (acc hooks install)');
  } else {
    try {
      const same = readFileSync(builtShimSource(), 'utf8') === readFileSync(installed, 'utf8');
      lines.push(same ? 'ok hook script matches this CLI' : 'warn hook script is outdated (acc hooks install)');
    } catch {
      lines.push('warn hook script version could not be compared');
    }
  }
  const home = homedir();
  const userCursor = accEntries(path.join(home, '.cursor', 'hooks.json'), 'cursor-v1') > 0;
  const userClaude = accEntries(path.join(home, '.claude', 'settings.json'), 'claude-settings') > 0;
  const workspaces = doctorWorkspaces();
  let duplicates = 0;
  let userOnly = 0;
  for (const workspace of workspaces) {
    const projectCursor = accEntries(path.join(workspace.path, '.cursor', 'hooks.json'), 'cursor-v1') > 0;
    const projectClaude = ['settings.json', 'settings.local.json'].some(
      (name) => accEntries(path.join(workspace.path, '.claude', name), 'claude-settings') > 0
    );
    if ((projectCursor || userCursor) && (projectClaude || userClaude)) {
      duplicates += 1;
      lines.push(
        `warn ${workspace.id}: ACC hooks are installed for Cursor and Claude Code, and Cursor also reads Claude hook files, so events and re-sync run twice (acc hooks uninstall ${workspace.id} --target claude-code)`
      );
    }
    if (userCursor && !projectCursor) {
      userOnly += 1;
      lines.push(
        `warn ${workspace.id}: Cursor hooks are only in ~/.cursor/hooks.json; sessions are recorded, but the re-sync hook needs the project file (acc hooks install ${workspace.id} --target cursor)`
      );
    }
  }
  if (workspaces.length === 0 && userCursor)
    lines.push(
      'warn Cursor hooks are only in ~/.cursor/hooks.json; sessions are recorded, but no repo has the re-sync hook (acc hooks install --all --target cursor)'
    );
  if (duplicates === 0) lines.push('ok no duplicate Cursor and Claude Code hooks');
  if (userOnly === 0 && !(workspaces.length === 0 && userCursor)) lines.push('ok Cursor hooks are not user-scope only');
  return lines;
}
