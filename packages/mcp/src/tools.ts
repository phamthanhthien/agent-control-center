import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { requestServerIngest } from '@acc/server/control';
import { execFileSync } from 'node:child_process';
import {
  classifyDisk,
  hiddenByProjectOnly,
  homeLayers,
  machineHomes,
  loadConfig,
  loadRegistry,
  buildRuleBrief,
  readSpecFeatures,
  readSpeckitSkillFile,
  resolveAccRoot,
  resolveArtifactState,
  ruleAppliesTo,
  ruleSubject,
  type ArtifactSwitch,
  type CanonicalRule,
  type ProjectOnlySetting,
  type SpecFeature,
} from '@acc/core';
import {
  closeDatabase,
  ingestContent,
  ingestRecallSpool,
  ingestModeOf,
  ingestSpool,
  withIngestLock,
  getHandoff,
  getProjectProfile,
  latestActiveSession,
  managedFiles,
  MEMORY_BLOCK_ITEMS,
  memorySettings,
  profileText,
  agentStatuses,
  rankMemories,
  recordRecalls,
  threadQuery,
  resumeContext,
  saveNarrative,
  mapWorkspace,
  ensureWorkspace,
  trashedAt,
  handoffSettings,
  openDatabase,
  readLoadOverrides,
  readProjectOnly,
  readSwitches,
  readWorkspaceHome,
  repoRootOf,
  readWorkspaceSpeckitSkills,
  replaceRegistryIndex,
  searchRegistryIndex,
  workspaces,
} from '@acc/db';

const BODY_LIMIT = 800;

/**
 * What one request is about. `acc mcp serve --workspace <id>` fixes `workspaceId` for the whole process. Without that flag
 * the server works out the repo per request (`resolveRepoContext`): `global` means no repo was found, `off` means ACC is
 * switched off for the repo found. With neither `workspaceId` nor `global` every artifact is served, as before.
 */
export interface Scope {
  workspaceId?: string;
  /** No git repository here: only content that is not tied to a repo. */
  global?: boolean;
  /** ACC is switched off for this repo (per-repo handoff switch): every tool answers empty. */
  off?: boolean;
}

export interface RepoContext {
  /** Folder the request is about: the MCP root, else the process folder. */
  cwd: string;
  scope: Scope;
  mode: 'repo' | 'none' | 'off';
  /** Git top folder, when there is one. */
  repo?: string;
}

/**
 * Work out the repo of one request from a folder: git top level, then the registered workspace of that folder. A repo
 * that was never synced is registered on the spot (ACC records every repo); nothing is written into it. No git repo
 * means global-only. A repo whose handoff switch is off means ACC is off there.
 */
export function resolveRepoContext(start: string): RepoContext {
  const top = repoRootOf(start);
  const file = accDbFile();
  if (!top || !existsSync(file)) return { cwd: start, scope: { global: true }, mode: 'none' };
  const db = openDatabase(file);
  try {
    // A deleted workspace is not registered again by an agent call; the agent gets the global scope.
    if (trashedAt(path.dirname(file), top)) return { cwd: start, scope: { global: true }, mode: 'none' };
    const workspace = ensureWorkspace(db, top);
    if (!handoffSettings(db, workspace.id).enabled) return { cwd: start, scope: { workspaceId: workspace.id, off: true }, mode: 'off', repo: top };
    return { cwd: start, scope: { workspaceId: workspace.id }, mode: 'repo', repo: top };
  } finally {
    closeDatabase(db);
  }
}

function accDbFile(): string {
  return path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
}

function storedSwitches(): ArtifactSwitch[] {
  const file = accDbFile();
  if (!existsSync(file)) return [];
  const db = openDatabase(file);
  try {
    return readSwitches(db);
  } finally {
    closeDatabase(db);
  }
}

/** Project-only mode of a workspace: off for an unknown workspace or a missing database. */
export function storedProjectOnly(workspaceId: string | undefined): ProjectOnlySetting {
  const file = accDbFile();
  if (!workspaceId || !existsSync(file)) return { on: false, keep: [] };
  const db = openDatabase(file);
  try {
    return readProjectOnly(db, workspaceId);
  } finally {
    closeDatabase(db);
  }
}

/** Rule ids this workspace loads on demand: no file is written for them, so the server hands out their full text. */
function onDemandRules(workspaceId: string | undefined): Set<string> {
  const file = accDbFile();
  if (!workspaceId || !existsSync(file)) return new Set();
  const db = openDatabase(file);
  try {
    return new Set(
      readLoadOverrides(db, workspaceId)
        .filter((item) => item.kind === 'rule')
        .map((item) => item.artifactId)
    );
  } finally {
    closeDatabase(db);
  }
}

/** A skill the server hands out. Registry skills and the Spec Kit skills of the scoped repo look the same to a client. */
export interface ServedSkill {
  name: string;
  description: string;
  /** Full text, read when asked for. */
  read: () => string;
  speckit?: { source: string; version: string | null; sourcePath: string };
}

function repoPathOf(workspaceId: string): string | null {
  const file = accDbFile();
  if (!existsSync(file)) return null;
  const db = openDatabase(file);
  try {
    const row = db.$sqlite.prepare('SELECT path FROM workspaces WHERE id = ?').get(workspaceId) as { path: string } | undefined;
    return row?.path ?? null;
  } finally {
    closeDatabase(db);
  }
}

/**
 * Spec Kit skills of one repo, from the index `acc sync` and `acc speckit status` keep in acc.db. Spec Kit owns the
 * files; they are read from the repo at call time, so an upgrade shows up without a restart.
 */
function speckitSkills(workspaceId: string, switches: ArtifactSwitch[]): ServedSkill[] {
  const file = accDbFile();
  const repo = repoPathOf(workspaceId);
  if (!repo || !existsSync(file)) return [];
  const db = openDatabase(file);
  let rows;
  try {
    rows = readWorkspaceSpeckitSkills(db, workspaceId);
  } finally {
    closeDatabase(db);
  }
  return rows
    .filter((row) => resolveArtifactState({ kind: 'skill', id: row.name }, workspaceId, switches).on)
    .map((row) => ({
      name: row.name,
      description: row.description,
      speckit: { source: row.source, version: row.version, sourcePath: row.sourcePath },
      read: () => readSpeckitSkillFile(repo, row)?.body.trim() ?? `Source file ${row.sourcePath} is missing. Run acc sync.`,
    }));
}

/** Rules and skills that are on for the scoped workspace. Reads the switches on every call so a change applies without a restart. */
/** The home layer of a workspace: the home `acc sync` recorded for it, when that home is still added. Else the root alone. */
function registrySource(root: string, workspaceId: string | undefined): string | ReturnType<typeof homeLayers> {
  const file = accDbFile();
  if (!workspaceId || !existsSync(file)) return root;
  const db = openDatabase(file);
  try {
    const row = readWorkspaceHome(db, workspaceId);
    const entry = row ? machineHomes().find((item) => item.id === row.homeId) : undefined;
    return row && entry ? homeLayers(root, entry, { manifestId: row.manifestId, workspaceId }) : root;
  } finally {
    closeDatabase(db);
  }
}

function scopedRegistry(root: string, scope: Scope) {
  const registry = loadRegistry(registrySource(root, scope.workspaceId));
  const workspaceId = scope.workspaceId;
  const own: ServedSkill[] = registry.skills.map((skill) => ({ name: skill.name, description: skill.description, read: () => skill.body.trim() }));
  if (scope.off) return { ...registry, rules: [], prompts: [], skills: [] };
  if (scope.global && !workspaceId) return { ...registry, rules: registry.rules.filter((rule: CanonicalRule) => !rule.workspaceId), skills: own };
  if (!workspaceId) return { ...registry, skills: own };
  const switches = storedSwitches();
  const projectOnly = storedProjectOnly(workspaceId);
  const known = new Set(own.map((skill) => skill.name));
  // Project-only mode: the repo's own rules and Spec Kit skills stay; global rules, skills and prompts go unless kept.
  const globalGone = (kind: 'rule' | 'skill' | 'prompt', id: string, locked?: boolean): boolean =>
    hiddenByProjectOnly({ kind, id, ...(locked ? { locked } : {}) }, projectOnly);
  return {
    ...registry,
    rules: registry.rules.filter(
      (rule: CanonicalRule) =>
        resolveArtifactState(ruleSubject(rule), workspaceId, switches).on && (rule.workspaceId !== undefined || !globalGone('rule', rule.id, rule.locked))
    ),
    prompts: registry.prompts.filter((prompt) => !globalGone('prompt', prompt.id)),
    skills: [
      ...own.filter(
        (skill) =>
          resolveArtifactState(
            { kind: 'skill', id: skill.name, enabled: registry.skills.find((item) => item.name === skill.name)?.enabled },
            workspaceId,
            switches
          ).on && !globalGone('skill', skill.name)
      ),
      ...speckitSkills(workspaceId, switches).filter((skill) => !known.has(skill.name)),
    ],
  };
}

export { scopedRegistry };

export interface RuleQuery {
  path?: string;
  tags?: string[];
  target?: string;
}

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > BODY_LIMIT ? `${trimmed.slice(0, BODY_LIMIT)}…` : trimmed;
}

function globMatches(glob: string, filePath: string): boolean {
  const normalized = filePath.split(path.sep).join('/');
  const source = glob.split(path.sep).join('/');
  const expression = source
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*');
  return new RegExp(`(?:^|/)${expression}$`).test(normalized) || new RegExp(`^${expression}$`).test(normalized);
}

function matchesPath(rule: CanonicalRule, filePath: string | undefined): boolean {
  if (!filePath) return rule.activation !== 'manual';
  if (rule.activation === 'always' || rule.activation === 'auto') return true;
  if (rule.activation === 'glob') return (rule.globs ?? []).some((glob) => globMatches(glob, filePath));
  return false;
}

export function findRoot(start: string): string {
  return resolveAccRoot(start);
}

export function getRules(root: string, query: RuleQuery = {}, scope: Scope = {}) {
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  const registry = scopedRegistry(root, scope);
  const onDemand = onDemandRules(scope.workspaceId);
  const rules = registry.rules
    .filter((rule) => !query.target || ruleAppliesTo(rule, query.target))
    .filter((rule) => !query.tags?.length || query.tags.some((tag) => rule.tags.includes(tag)))
    .filter((rule) => matchesPath(rule, query.path))
    .map((rule) => ({
      id: rule.id,
      title: rule.title,
      activation: rule.activation,
      ...(rule.workspaceId ? { project: rule.workspaceId } : {}),
      // A rule moved to on-demand loading has no file in the repo, so this is the only place its text reaches the agent.
      ...(onDemand.has(rule.id)
        ? { loading: 'on-demand' as const, body: rule.body.trim() }
        : rule.activation === 'always' || !query.path
          ? {}
          : { body: clip(rule.body) }),
    }));
  return { rulesVersion: config.rulesVersion, rules };
}

export function getSkill(root: string, id: string, scope: Scope = {}) {
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  const skill = scopedRegistry(root, scope).skills.find((item) => item.name === id);
  if (!skill) return { rulesVersion: config.rulesVersion, error: `unknown skill ${id}` };
  // A single item is returned whole. Only lists and search results are clipped.
  return {
    rulesVersion: config.rulesVersion,
    name: skill.name,
    description: skill.description,
    ...(skill.speckit ? { speckit: skill.speckit } : {}),
    body: skill.read(),
  };
}

export function listPrompts(root: string, scope: Scope = {}) {
  const registry = scopedRegistry(root, scope);
  return {
    prompts: [
      ...registry.prompts.map((prompt) => ({ id: prompt.id, title: prompt.title, description: prompt.description })),
      ...registry.skills.map((skill) => ({
        id: skill.name,
        title: skill.name,
        description: skill.description,
        ...(skill.speckit ? { source: `speckit:${skill.speckit.source}` } : {}),
      })),
    ],
  };
}

export function getPrompt(root: string, id: string, scope: Scope = {}) {
  const registry = scopedRegistry(root, scope);
  const prompt = registry.prompts.find((item) => item.id === id);
  if (prompt) return { id: prompt.id, title: prompt.title, body: prompt.body.trim() };
  const skill = registry.skills.find((item) => item.name === id);
  if (skill) return { id: skill.name, title: skill.name, body: skill.read() };
  return { error: `unknown prompt ${id}` };
}

/** `generate_repo_rules`: facts, constitution headings, existing project rules, template and instructions for one workspace. */
export function generateRepoRules(root: string, workspaceId: string) {
  const repo = repoPathOf(workspaceId);
  // Same rule as `acc rules brief`: a workspace registered in acc.db (by `acc sync`) is enough; the yaml list is optional.
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  if (!repo && !config.workspaces.some((item) => item.id === workspaceId)) return { error: `unknown workspace ${workspaceId}` };
  if (!repo || !existsSync(/* turbopackIgnore: true */ repo))
    return { error: `${workspaceId} has not been synced on this machine. Run acc sync in that repo first.` };
  return buildRuleBrief(root, workspaceId, repo);
}

export function getConstitution(root: string): { path: string; body: string } | { error: string } {
  const file = path.join(root, 'registry', 'speckit', 'preset', 'constitution-template.md');
  if (!existsSync(file)) return { error: 'constitution template is missing' };
  return { path: 'registry/speckit/preset/constitution-template.md', body: readFileSync(file, 'utf8').trim() };
}

export function getWorkflow(root: string) {
  const registry = loadRegistry(root);
  const steps = ['plan', 'implement', 'review', 'finalize'];
  return {
    steps,
    skills: registry.skills.map((skill) => ({ id: skill.name, description: skill.description })),
  };
}

export function readResource(root: string, uri: string, scope: Scope = {}): { uri: string; text: string } | { error: string } {
  if (uri === 'acc://constitution') {
    const constitution = getConstitution(root);
    if ('error' in constitution) return { error: constitution.error };
    return { uri, text: constitution.body };
  }
  const ruleId = uri.startsWith('acc://rules/') ? uri.slice('acc://rules/'.length) : '';
  if (ruleId) {
    const rule = scopedRegistry(root, scope).rules.find((item) => item.id === ruleId);
    return rule ? { uri, text: `# ${rule.title}\n\n${rule.body.trim()}` } : { error: `unknown rule ${ruleId}` };
  }
  const skillId = uri.startsWith('acc://skills/') ? uri.slice('acc://skills/'.length) : '';
  if (skillId) {
    const skill = scopedRegistry(root, scope).skills.find((item) => item.name === skillId);
    return skill ? { uri, text: `# ${skill.name}\n\n${skill.read()}` } : { error: `unknown skill ${skillId}` };
  }
  return { error: `unknown resource ${uri}` };
}

export async function syncStatus(start: string) {
  const root = findRoot(start);
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  if (!existsSync(file)) return { rulesVersion: config.rulesVersion, workspaces: [] };
  const db = openDatabase(file);
  const repos = await db.select().from(workspaces);
  const files = await db.select().from(managedFiles);
  closeDatabase(db);
  const workspacesStatus = repos.map((repo) => {
    const owned = files.filter((item) => item.workspaceId === repo.id);
    const drifted = owned.filter((item) => {
      const full = path.join(repo.path, item.path);
      const actual = existsSync(full) ? readFileSync(full, 'utf8') : null;
      return item.status !== 'tracked-skipped' && classifyDisk(item.hash, actual) === 'drift';
    });
    return { id: repo.id, managed: owned.length, drift: drifted.length };
  });
  return { rulesVersion: config.rulesVersion, workspaces: workspacesStatus };
}

function firstLine(text: string): string {
  return (
    text
      .split('\n')
      .map((line) => line.replace(/^[#>*\-\s]+/, '').trim())
      .find(Boolean) ?? ''
  );
}

export function searchContent(root: string, query: string, kind?: string, scope: Scope = {}) {
  const registry = scopedRegistry(root, scope);
  const docs = [
    ...registry.rules.map((rule) => ({ id: rule.id, kind: 'rule', title: rule.title, description: rule.description ?? firstLine(rule.body), body: rule.body })),
    ...registry.skills.map((skill) => ({
      id: skill.name,
      kind: 'skill',
      title: skill.name,
      description: skill.description,
      body: skill.read(),
    })),
    ...registry.prompts.map((prompt) => ({ id: prompt.id, kind: 'prompt', title: prompt.title, description: prompt.description ?? '', body: prompt.body })),
  ].filter((doc) => !kind || doc.kind === kind);
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  replaceRegistryIndex(file, docs);
  return { hits: searchRegistryIndex(file, query) };
}

export interface WorkflowStatus {
  workspace: string | null;
  branch: string | null;
  /** The feature the branch points at (`005-account-address` or a branch ending in it), when there is one. */
  current: string | null;
  features: Pick<SpecFeature, 'featureId' | 'name' | 'stage' | 'tasksDone' | 'tasksTotal' | 'updatedAt'>[];
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim() || null;
  } catch {
    return null;
  }
}

/** Spec Kit stage per feature of the workspace around `cwd`. Read-only. */
export function workflowStatus(cwd: string): WorkflowStatus {
  let id: string | null = null;
  let root = git(cwd, ['rev-parse', '--show-toplevel']) ?? cwd;
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  if (existsSync(file)) {
    const db = openDatabase(file);
    try {
      const rows = db.$sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[];
      const mapped = mapWorkspace(cwd, rows);
      if (mapped) {
        id = mapped.workspace.id;
        root = mapped.workspace.path;
      }
    } finally {
      closeDatabase(db);
    }
  }
  const branch = git(cwd, ['symbolic-ref', '--short', 'HEAD']);
  const features = readSpecFeatures(root).map((feature) => ({
    featureId: feature.featureId,
    name: feature.name,
    stage: feature.stage,
    tasksDone: feature.tasksDone,
    tasksTotal: feature.tasksTotal,
    updatedAt: feature.updatedAt,
  }));
  const tail = branch?.split('/').pop() ?? '';
  const current = features.find((feature) => feature.featureId === tail)?.featureId ?? null;
  return { workspace: id, branch, current, features };
}

/* ------------------------------------------------------------------ handoff */

export function accHomeDir(): string {
  return process.env.ACC_HOME ?? path.join(homedir(), '.acc');
}

interface HandoffThread {
  workspaceId: string;
  branch: string;
}

function threadOf(db: ReturnType<typeof openDatabase>, cwd: string, scope: Scope, branch?: string): HandoffThread | { error: string } {
  const rows = db.$sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[];
  const mapped = scope.workspaceId ? rows.find((row) => row.id === scope.workspaceId) : mapWorkspace(cwd, rows)?.workspace;
  if (!mapped) return { error: 'This folder is not a registered ACC workspace.' };
  const name = branch ?? git(mapped.path, ['symbolic-ref', '--short', 'HEAD']) ?? git(cwd, ['symbolic-ref', '--short', 'HEAD']);
  if (!name) return { error: 'Cannot tell the git branch. Pass branch.' };
  return { workspaceId: mapped.id, branch: name };
}

/** The hooks may have spooled events the dashboard or the periodic agent has not ingested yet. Best effort. */
export async function freshen(db: ReturnType<typeof openDatabase>): Promise<void> {
  try {
    const home = accHomeDir();
    // Server mode: the local server runs the spool pass. Without an answer, ingest here under the advisory lock.
    if (ingestModeOf() === 'server') {
      if (await requestServerIngest(home)) return;
      withIngestLock(home, () => ingestHere(db, home));
      return;
    }
    ingestHere(db, home);
  } catch {
    // Reading a slightly older brief is better than failing.
  }
}

/** The ingest the local server runs for a call it serves: it owns the spool, so the pass is only skipped while another process holds the lock. */
export async function freshenLocked(db: ReturnType<typeof openDatabase>): Promise<void> {
  try {
    const home = accHomeDir();
    withIngestLock(home, () => ingestHere(db, home));
  } catch {
    // Reading a slightly older brief is better than failing.
  }
}

/** Options of the handoff tools; the local server passes `freshenLocked` so it never asks itself. */
export interface HandoffToolOptions {
  freshen?: (db: ReturnType<typeof openDatabase>) => Promise<void>;
}

function ingestHere(db: ReturnType<typeof openDatabase>, home: string): void {
  const machine = /^machineId:\s*(\S+)/m.exec(readFileSync(path.join(home, 'machine.yaml'), 'utf8'))?.[1] ?? 'local';
  ingestSpool(db, { spoolDir: path.join(home, 'spool'), machineId: machine, autoPrune: false, stateDir: home });
  ingestContent(db, { accHome: home, machineId: machine });
  ingestRecallSpool(db, home, { machineId: machine });
}

export function toolOf(client: string | undefined): { tool?: string; surface?: string } {
  const name = (client ?? '').toLowerCase();
  // kiro-cli still reports the name of its predecessor, "Q DEV CLI", as its MCP client name.
  if (name.includes('kiro') || name.includes('q dev') || name.includes('amazon q')) return { tool: 'kiro', surface: name.includes('cli') ? 'cli' : undefined };
  if (name.includes('cursor')) return { tool: 'cursor' };
  if (name.includes('claude')) return { tool: 'claude-code' };
  if (name.includes('codex')) return { tool: 'codex' };
  return {};
}

/**
 * `resume_context`: the handoff of the current repo and branch plus what happened since the agent last wrote it, the project
 * profile and the best memories for the thread (the same ranker as the session-start block). Empty when handoff is off.
 */
export async function resumeContextTool(
  cwd: string,
  scope: Scope,
  args: { branch?: string; spec?: string } = {},
  client?: string,
  options: HandoffToolOptions = {}
) {
  if (scope.off) return { found: false, reason: 'ACC is off for this repo.' };
  if (scope.global && !scope.workspaceId) return { found: false, reason: 'No git repository here, so there is no repo handoff.' };
  const file = accDbFile();
  if (!existsSync(file)) return { found: false, reason: 'ACC database not found. Run acc init.' };
  const db = openDatabase(file);
  try {
    const thread = threadOf(db, cwd, scope, args.branch);
    if ('error' in thread) return { found: false, reason: thread.error };
    await (options.freshen ?? freshen)(db);
    const handoff = resumeContext(db, accHomeDir(), { workspaceId: thread.workspaceId, branch: thread.branch, spec: args.spec });
    return { ...handoff, ...memoryContext(db, thread, client) };
  } finally {
    closeDatabase(db);
  }
}

/** Profile and top memories of a thread for `resume_context`; empty when memory is off for the repo. Logged as recalls of path `resume_context`. */
function memoryContext(db: ReturnType<typeof openDatabase>, thread: HandoffThread, client?: string): { profile?: string; memories?: unknown[] } {
  try {
    if (!memorySettings(db, thread.workspaceId).enabled) return {};
    const row = getHandoff(db, thread.workspaceId, thread.branch);
    const hits = rankMemories(db, {
      query: threadQuery(row, thread.branch),
      workspace: thread.workspaceId,
      status: agentStatuses(db, thread.workspaceId),
      fill: true,
      skipProfileFacts: true,
      limit: MEMORY_BLOCK_ITEMS,
    });
    const sessionId = latestActiveSession(db, thread.workspaceId, toolOf(client).tool)?.sessionId ?? null;
    recordRecalls(
      db,
      hits.map((hit) => ({ memoryId: hit.memory.id, sessionId, path: 'resume_context' as const, rank: hit.rank, score: hit.score }))
    );
    const profile = profileText(getProjectProfile(db, thread.workspaceId)).trim();
    return {
      ...(profile ? { profile } : {}),
      memories: hits.map((hit) => ({
        id: hit.memory.id,
        type: hit.memory.type,
        text: hit.memory.text,
        status: hit.memory.status,
        ...(hit.unconfirmed ? { unconfirmed: true, label: 'chưa xác nhận' } : {}),
        ...(hit.memory.originWorkspace ? { repo: hit.memory.originWorkspace } : {}),
        source: hit.memory.originMethod,
      })),
    };
  } catch {
    return {};
  }
}

export interface SaveHandoffArgs {
  goal?: string;
  done?: string;
  decisions?: string;
  next?: string;
  notes?: string;
}

/** `save_handoff`: the agent's own words for goal, done, decisions and next. The thread is the repo and branch the server runs in. */
export async function saveHandoffTool(cwd: string, scope: Scope, args: SaveHandoffArgs, client?: string, options: HandoffToolOptions = {}) {
  if (scope.off) return { saved: false, reason: 'ACC is off for this repo.' };
  if (scope.global && !scope.workspaceId) return { saved: false, reason: 'No git repository here, so there is no repo handoff to save.' };
  const file = accDbFile();
  if (!existsSync(file)) return { saved: false, reason: 'ACC database not found. Run acc init.' };
  const db = openDatabase(file);
  try {
    const thread = threadOf(db, cwd, scope);
    if ('error' in thread) return { saved: false, reason: thread.error };
    await (options.freshen ?? freshen)(db);
    const row = saveNarrative(db, accHomeDir(), { ...thread, narrative: { ...args }, ...toolOf(client) });
    if (!row) return { saved: false, reason: 'handoff is off for this workspace' };
    return { saved: true, workspace: row.workspaceId, branch: row.branch, updatedAt: row.updatedAt };
  } finally {
    closeDatabase(db);
  }
}
