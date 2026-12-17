import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readlinkSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname, platform } from 'node:os';
import path from 'node:path';
import {
  ACC_REGISTRY_ENV,
  ACC_ROOT_ENV,
  classifyDisk,
  ACC_EXCLUDE_ENTRY,
  contentHash,
  findAccRoot,
  hiddenByProjectOnly,
  claudeExportOn,
  exportedRoles,
  loadRoleOverrides,
  mergeTiers,
  resolveRoles,
  hooksFileEntryCount,
  loadConfig,
  loadHooks,
  loadMcpServers,
  loadTools,
  resolveToolBin,
  linkifyRules,
  loadRegistry,
  materialize,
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
  toolEnabled,
  joinInside,
  updateExcludeBlock,
  type ArtifactSwitch,
  type CanonicalRule,
  type CanonicalSkill,
  type McpServer,
  type OutputFile,
  type ProjectOnlySetting,
  sameLinkTarget,
} from '@acc/core';
import {
  closeDatabase,
  driftEvents,
  managedFiles,
  openDatabase,
  readLoadOverrides,
  readProjectOnly,
  readSwitches,
  readWorkspaceTools,
  setWorkspaceTools,
  replaceSpeckitIndex,
  syncRuns,
  workspaces,
  writeContentRoots,
} from '@acc/db';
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
import { and, eq, type InferSelectModel } from 'drizzle-orm';
import { accBinPath } from '../accBin.js';
import { decideOwned, ownedRemovable, scanUnmanagedAgents } from './agent-files.js';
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
  /** Personal profiles (display-only), kept as the user wrote them. Merged over `profiles:` of acc.config.yaml by `loadProfiles`. */
  profiles?: Record<string, unknown>;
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
    ...(raw.profiles && typeof raw.profiles === 'object' ? { profiles: raw.profiles as Record<string, unknown> } : {}),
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
  const info = {
    ...detectMachine(root, current?.machineId, current?.telemetry),
    ...(current?.kiroCliAgent ? { kiroCliAgent: current.kiroCliAgent } : {}),
    ...(current?.profiles ? { profiles: current.profiles } : {}),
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
  return servers.map((server) => (server.command === 'acc' ? { ...server, command: node, args: [bin, ...(server.args ?? [])] } : server));
}

/**
 * Files that are committed (`delivery: commit`) must not carry a path of this machine, so they keep the bare `acc` from the
 * registry. Everything ACC leaves out of git gets the absolute command.
 */
export function mcpServersForDelivery(servers: McpServer[], delivery: 'local' | 'commit'): McpServer[] {
  return delivery === 'commit' ? servers : resolveMcpServers(servers);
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

/** Copy the file to `~/.acc/backups/` once, before ACC changes a file that already exists. Nothing is added next to the file, so a repo stays clean. */
export function backupOnce(file: string): void {
  if (!existsSync(file)) return;
  ensureAccHome();
  const dir = path.join(accHome(), 'backups');
  const backup = path.join(dir, `${contentHash(path.resolve(file)).slice(0, 10)}-${path.basename(file)}.bak`);
  if (existsSync(backup)) return;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  copyFileSync(file, backup);
}

/**
 * Drop the old `acc` MCP entry from a config file when it is the ACC server. Keeps a backup, never rewrites an
 * unchanged file. Returns true when the file changed.
 */
export function removeOldMcpKey(file: string, dryRun = false): boolean {
  if (!existsSync(file)) return false;
  let parsed: { mcpServers?: Record<string, unknown> };
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8')) as { mcpServers?: Record<string, unknown> };
  } catch {
    return false;
  }
  const entry = parsed.mcpServers?.[OLD_MCP_KEY];
  if (!entry || !isAccServe(entry)) return false;
  if (dryRun) return true;
  delete parsed.mcpServers?.[OLD_MCP_KEY];
  backupOnce(file);
  return writeAtomic(file, `${JSON.stringify(parsed, null, 2)}\n`);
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
  /** Things the sync skipped or could not read, one line each. */
  warnings?: string[];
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

/** Switches stored in acc.db. A missing database means no switches; this never creates the file. */
export function readStoredSwitches(): ArtifactSwitch[] {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return [];
  const db = openDatabase(file);
  try {
    return readSwitches(db);
  } finally {
    closeDatabase(db);
  }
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
async function planRemovals(candidates: OutputFile[], workspaceId: string, repo: string): Promise<PlannedRemoval[]> {
  const file = path.join(accHome(), 'acc.db');
  if (candidates.length === 0 || !existsSync(file)) return [];
  const db = openDatabase(file);
  try {
    const rows = await db.select().from(managedFiles).where(eq(managedFiles.workspaceId, workspaceId));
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
  } finally {
    db.$sqlite.close();
  }
}

/** Managed files that were Spec Kit copies and are not in this render any more. */
async function staleSpeckitFiles(workspaceId: string, keep: Set<string>, repo: string): Promise<OutputFile[]> {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return [];
  const db = openDatabase(file);
  try {
    const rows = await db.select().from(managedFiles).where(eq(managedFiles.workspaceId, workspaceId));
    return staleSpeckitCopies(rows, keep, repo);
  } finally {
    db.$sqlite.close();
  }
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
async function offTargetFiles(
  workspaceId: string,
  repo: string,
  enabledIds: Set<string>,
  keep: Set<string>,
  manifest: { entries: Record<string, unknown> }
): Promise<OffTargetFile[]> {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return [];
  const db = openDatabase(file);
  try {
    const rows = await db.select().from(managedFiles).where(eq(managedFiles.workspaceId, workspaceId));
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
  } finally {
    db.$sqlite.close();
  }
}

/** Id of the registered workspace at this folder when the owner turned it off. */
function disabledAt(repo: string): string | null {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return null;
  const db = openDatabase(file);
  try {
    const rows = db.$sqlite.prepare('SELECT id, path FROM workspaces WHERE disabled_at IS NOT NULL').all() as { id: string; path: string }[];
    return rows.find((row) => path.resolve(row.path) === repo)?.id ?? null;
  } finally {
    db.$sqlite.close();
  }
}
/** Delivery stored for a registered workspace, or undefined when the repo is not registered yet. */
function storedDelivery(workspaceId: string): 'local' | 'commit' | undefined {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return undefined;
  const db = openDatabase(file);
  try {
    const row = db.$sqlite.prepare('SELECT delivery FROM workspaces WHERE id = ?').get(workspaceId) as { delivery?: string } | undefined;
    return row?.delivery === 'commit' || row?.delivery === 'local' ? row.delivery : undefined;
  } finally {
    db.$sqlite.close();
  }
}

/** Load overrides stored for a workspace. A missing database means none; this never creates the file. */
function storedLoadOverrides(workspaceId: string): { kind: 'rule' | 'skill'; id: string }[] {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return [];
  const db = openDatabase(file);
  try {
    return readLoadOverrides(db, workspaceId).map((item) => ({ kind: item.kind, id: item.artifactId }));
  } finally {
    closeDatabase(db);
  }
}

/** Project-only mode stored for a workspace. A missing database or workspace means off; this never creates the file. */
export function storedProjectOnly(workspaceId: string): ProjectOnlySetting {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return { on: false, keep: [] };
  const db = openDatabase(file);
  try {
    return readProjectOnly(db, workspaceId);
  } finally {
    closeDatabase(db);
  }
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
  loadOverrides?: { kind: 'rule' | 'skill'; id: string }[];
  /** Rules and skills to leave out as if switched off for this workspace (a preview of "Disable"). Nothing is stored. */
  assumeOff?: { kind: 'rule' | 'skill'; id: string }[];
  /** Project-only mode to plan with instead of the stored one (a preview of turning it on or off). Nothing is stored. */
  projectOnly?: ProjectOnlySetting;
  /** Replace an exported agent file that was edited by hand but still carries the managed marker. */
  forceAgents?: boolean;
}

export interface ToolOutcome {
  id: string;
  enabled: boolean;
  install?: InstallResult;
  /** The tool's setup command ran or failed (index build). */
  setup?: string;
}

/** Hash ACC stored for each managed path of a workspace, read before this sync changes anything. */
async function priorHashes(workspaceId: string): Promise<Map<string, string>> {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return new Map();
  const db = openDatabase(file);
  try {
    const rows = await db.select().from(managedFiles).where(eq(managedFiles.workspaceId, workspaceId));
    return new Map(rows.map((row: InferSelectModel<typeof managedFiles>) => [row.path, row.hash]));
  } finally {
    db.$sqlite.close();
  }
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

/** Stored tool choices of a workspace, and whether the workspace is registered at all. Never creates the database. */
function storedToolState(workspaceId: string): { choices: Record<string, boolean>; registered: boolean } {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return { choices: {}, registered: false };
  const db = openDatabase(file);
  try {
    const registered = db.$sqlite.prepare('SELECT 1 AS one FROM workspaces WHERE id = ?').get(workspaceId) !== undefined;
    return { choices: readWorkspaceTools(db, workspaceId), registered };
  } finally {
    closeDatabase(db);
  }
}

export async function syncRepo(repoInput: string, options: SyncOptions = {}): Promise<SyncResult> {
  const repo = path.resolve(repoInput);
  const accRoot = options.accRoot ?? resolveAccRoot(repo);
  const config = loadConfig(path.join(accRoot, 'acc.config.yaml'));
  const registry = loadRegistry(accRoot);
  const mode = config.defaults.contentMode;
  const workspaceId = path.basename(repo);
  const off = disabledAt(repo);
  if (off) throw new Error(`${off} is disabled: run acc workspace enable ${off} first`);
  const switches = readStoredSwitches();
  const scopedRules = registry.rules.filter((rule) => !rule.workspaceId || rule.workspaceId === workspaceId);
  const allRules = withBootstrap(accRoot, rulesForMode(scopedRules, mode), mode);
  const allSkills = skillsForMode(registry.skills, mode);
  // On-demand loading is per workspace: the artifact stays reachable through the MCP server, but no file is written for it.
  // Locked rules (the bootstrap rule) are never moved.
  const onDemand = options.loadOverrides ?? storedLoadOverrides(workspaceId);
  const demandRules = new Set(onDemand.filter((item) => item.kind === 'rule').map((item) => item.id));
  const demandSkills = new Set(onDemand.filter((item) => item.kind === 'skill').map((item) => item.id));
  const assumedRules = new Set((options.assumeOff ?? []).filter((item) => item.kind === 'rule').map((item) => item.id));
  const assumedSkills = new Set((options.assumeOff ?? []).filter((item) => item.kind === 'skill').map((item) => item.id));
  // Project-only mode: the global rules and skills (and the global memories, in the MCP server) stay out of this workspace.
  // The same removal path as a switched-off rule takes the files ACC wrote for them away; an edited file stays.
  const projectOnly = options.projectOnly ?? storedProjectOnly(workspaceId);
  const selected = allRules.filter(
    (rule) =>
      ruleSwitchedOn(rule, workspaceId, switches) &&
      !(demandRules.has(rule.id) && !rule.locked) &&
      !(assumedRules.has(rule.id) && !rule.locked) &&
      !hiddenByProjectOnly(
        { kind: 'rule', id: rule.id, locked: rule.locked, ...(rule.workspaceId !== undefined ? { projectWorkspace: rule.workspaceId } : {}) },
        projectOnly
      )
  );
  const skills = allSkills.filter(
    (skill) =>
      skillSwitchedOn(skill, workspaceId, switches) &&
      !demandSkills.has(skill.name) &&
      !assumedSkills.has(skill.name) &&
      !hiddenByProjectOnly({ kind: 'skill', id: skill.name }, projectOnly)
  );
  // An explicit option wins, then what the dashboard or an earlier sync stored for this repo, then the config default.
  const delivery = options.delivery ?? storedDelivery(workspaceId) ?? config.defaults.delivery;
  // Tool layer (registry/tools): which tools are on here, installed on demand. A workspace registered before the hub, with
  // no stored choice, is left alone until the owner enables a tool (`acc tools enable`).
  const skipTools = options.skipTools ?? process.env.ACC_SKIP_TOOLS === '1';
  const toolDefs = skipTools ? [] : loadTools(accRoot);
  const toolStored = skipTools ? { choices: {}, registered: true } : storedToolState(workspaceId);
  const toolsActive =
    !skipTools && toolDefs.length > 0 && (options.tools !== undefined || Object.keys(toolStored.choices).length > 0 || !toolStored.registered);
  const toolChoices: Record<string, boolean> = options.tools
    ? Object.fromEntries(toolDefs.map((def) => [def.id, options.tools?.includes(def.id) === true]))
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
  const toolPlan = planTools(readyTools, { home: accHome(), delivery });
  if (toolsActive && !options.dryRun) {
    // Switched off, or served through the gateway now: take the tool's entry out of the repo MCP files. Merging never removes a key.
    const direct = new Set(readyTools.filter((def) => def.mcp && !def.mcp.gateway).map((def) => def.id));
    const gone = toolDefs.filter((def) => def.mcp && !direct.has(def.id));
    for (const name of MCP_JSON_FILES) {
      const file = joinInside(repo, name, { linkLeaf: true });
      if (!existsSync(file) || lstatSync(file).isSymbolicLink()) continue;
      const pruned = pruneToolServers(readFileSync(file, 'utf8'), gone);
      if (pruned !== null) writeAtomic(file, pruned);
    }
    ensureToolData(repo, toolPlan);
  }
  const allToolPlan = planTools(toolsActive ? toolDefs : [], { home: accHome(), delivery });
  const servers = [...mcpServersFor(mcpServersForDelivery(loadMcpServers(accRoot), delivery), workspaceId), ...toolPlan.servers];
  const hooks = loadHooks(accRoot);
  const enabled = config.targets.filter((target) => target.enabled);
  // Telemetry hooks follow the machine switch: `acc hooks install` / `acc telemetry on` turn it on.
  const telemetry = readTelemetryConfig().enabled ? { node: hookNode(), shim: installShimOnce() } : undefined;
  // Per-tool files are links into `.acc/` only when ACC keeps them out of git. Committed files must stay real files.
  const linking = delivery === 'local';
  const linkMode = options.link ?? config.defaults.link;
  const enabledIds = enabled.map((target) => (target.use.startsWith('builtin:') ? target.use.slice('builtin:'.length) : target.id));
  // Role presets: `.claude/agents/<role>.md` is written only for a workspace that opted in (`roles.yaml`).
  const warnings: string[] = [];
  const rolesLoad = loadRoleOverrides();
  let agentsSelected: OutputFile[] = [];
  let agentsAll: OutputFile[] = [];
  if (rolesLoad.error) warnings.push(`roles.yaml is invalid, so no agent files were written or removed: ${rolesLoad.error}`);
  else {
    const resolved = resolveRoles(registry.agents, rolesLoad.data, workspaceId);
    const tiers = mergeTiers(rolesLoad.data?.tiers);
    agentsAll = renderClaudeAgents(resolved.roles, tiers);
    if (claudeExportOn(rolesLoad.data, workspaceId)) agentsSelected = renderClaudeAgents(exportedRoles(resolved.roles, rolesLoad.data, workspaceId), tiers);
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
    ...[...demandSkills, ...assumedSkills].map((id): ArtifactSwitch => ({ kind: 'skill', artifactId: id, workspaceId, state: 'off' })),
  ];
  const speckit = planSpeckitCopies(repo, workspaceId, enabledIds, speckitSwitches, mode);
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
  const prior = await priorHashes(workspaceId);
  const manifest = readManifest(repo);
  const unmanagedAgents = agentsSelected.length > 0 ? scanUnmanagedAgents(repo) : [];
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
    const existing = existsSync(/* turbopackIgnore: true */ full) ? readFileSync(/* turbopackIgnore: true */ full, 'utf8') : '';
    const content = materialize(existing, file);
    const hash = contentHash(content);
    const actual = existing ? contentHash(existing) : null;
    const drifted = actual !== null && actual !== hash;
    return { file: { ...file, content }, hash, actual, drifted, status: tracked ? 'tracked-skipped' : 'managed', state: undefined, replaceable: true };
  });

  const stale = await staleSpeckitFiles(workspaceId, new Set(files.map((file) => file.path)), repo);
  const offRows = await offTargetFiles(workspaceId, repo, new Set(enabledIds), keptPaths, manifest);
  // Links ACC made (a manifest entry) are judged by where they point, never by reading through them.
  const offLinks = offRows.filter((item) => item.link);
  const removals = await planRemovals(
    [...switchedOffFiles, ...stale, ...offLinks.map((item) => ({ path: item.path, scope: 'workspace' as const, targetId: item.targetId, content: '' }))],
    workspaceId,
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
    for (const item of writable.filter((entry) => !entry.file.linkTo)) writeAtomic(destinationFor(item.file, repo), item.file.content);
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
    // The MCP server key was `acc` before the rename: drop the old entry next to the new one.
    for (const item of writable.filter(
      (entry) =>
        entry.file.format === 'json-merge' &&
        entry.file.mergeKey === 'mcpServers' &&
        !(OLD_MCP_KEY in ((JSON.parse(entry.file.content) as { mcpServers?: object }).mcpServers ?? {}))
    ))
      removeOldMcpKey(destinationFor(item.file, repo));
    removeLegacyKiroHooks(repo);
    const gitDir = path.join(repo, '.git');
    if (existsSync(gitDir) && delivery === 'local') {
      const excludePath = path.join(gitDir, 'info', 'exclude');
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
    const db = openDatabase(path.join(accHome(), 'acc.db'));
    const now = new Date().toISOString();
    const runId = randomUUID();
    await db
      .insert(workspaces)
      .values({
        id: workspaceId,
        path: repo,
        profileId: config.workspaces.find((item) => item.id === workspaceId)?.profile ?? null,
        delivery,
        contentMode: mode,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: workspaces.id,
        set: { path: repo, contentMode: mode, updatedAt: now },
      });
    replaceSpeckitIndex(db, workspaceId, speckit.install);
    // A new workspace keeps the registry defaults it was started with; an explicit list is the owner's choice.
    if (toolsActive && (options.tools !== undefined || !toolStored.registered)) setWorkspaceTools(db, workspaceId, toolChoices);
    // A newly registered workspace records session content by default (owner decision 2, 26/11/2026).
    try {
      writeContentRoots(db, accHome());
    } catch {
      // Non-fatal: the next ingest rewrites it.
    }
    await db.insert(syncRuns).values({
      id: runId,
      workspaceId,
      machineId: machine.machineId,
      rulesVersion: config.rulesVersion,
      contentMode: mode,
      result: 'ok',
      startedAt: now,
      finishedAt: now,
    });
    for (const item of planned.filter((entry) => entry.drifted)) {
      await db.insert(driftEvents).values({
        id: randomUUID(),
        workspaceId,
        machineId: machine.machineId,
        path: item.file.path,
        expectedHash: item.hash,
        actualHash: item.actual,
        detectedBy: 'detected',
        resolvedAt: null,
      });
      if (item.status === 'managed') {
        await db.insert(driftEvents).values({
          id: randomUUID(),
          workspaceId,
          machineId: machine.machineId,
          path: item.file.path,
          expectedHash: item.hash,
          actualHash: item.actual,
          detectedBy: 'restored',
          resolvedAt: now,
        });
      }
    }
    for (const item of planned) {
      if (item.file.ownership === 'marker') {
        // Only a file ACC wrote gets a row. A kept (edited) one keeps the hash of what ACC wrote, so reverting the edit heals it.
        if (item.status === 'kept-modified')
          await db
            .update(managedFiles)
            .set({ status: 'drift' })
            .where(and(eq(managedFiles.workspaceId, workspaceId), eq(managedFiles.path, item.file.path)));
        if (item.status !== 'managed') continue;
      }
      await db
        .insert(managedFiles)
        .values({
          workspaceId,
          path: item.file.path,
          targetId: item.file.targetId,
          syncRunId: runId,
          scope: item.file.scope,
          hash: item.hash,
          status: item.status === 'kept-modified' ? 'drift' : item.status,
        })
        .onConflictDoUpdate({
          target: [managedFiles.workspaceId, managedFiles.path],
          set: { hash: item.hash, status: item.status === 'kept-modified' ? 'drift' : item.status, syncRunId: runId, targetId: item.file.targetId },
        });
    }
    for (const item of removals.filter((entry) => entry.status === 'remove')) {
      await db.delete(managedFiles).where(and(eq(managedFiles.workspaceId, workspaceId), eq(managedFiles.path, item.file.path)));
    }
    // A hand-edited file stays on disk and keeps its row, so the next sync reports it again.
    for (const item of offTarget.filter((entry) => entry.result !== 'kept-modified')) {
      await db.delete(managedFiles).where(and(eq(managedFiles.workspaceId, workspaceId), eq(managedFiles.path, item.path)));
    }
    db.$sqlite.close();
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
    ...(facts ? { facts } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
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
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  const rows = await db.select().from(managedFiles).where(eq(managedFiles.workspaceId, workspaceId));
  db.$sqlite.close();
  const manifest = readManifest(repo);
  return rows.map((row: InferSelectModel<typeof managedFiles>) => {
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
