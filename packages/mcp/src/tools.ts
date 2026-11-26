import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import {
  classifyDisk,
  loadConfig,
  loadRegistry,
  readSpecFeatures,
  resolveArtifactState,
  ruleAppliesTo,
  type ArtifactSwitch,
  type CanonicalRule,
  type CanonicalSkill,
  type SpecFeature,
} from '@acc/core';
import { closeDatabase, managedFiles, mapWorkspace, openDatabase, readSwitches, replaceRegistryIndex, searchRegistryIndex, workspaces } from '@acc/db';

const BODY_LIMIT = 800;

/** Set by `acc mcp serve --workspace <id>`. Without it every artifact is served, as before. */
export interface Scope {
  workspaceId?: string;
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

/** Rules and skills that are on for the scoped workspace. Reads the switches on every call so a change applies without a restart. */
function scopedRegistry(root: string, scope: Scope) {
  const registry = loadRegistry(root);
  const workspaceId = scope.workspaceId;
  if (!workspaceId) return registry;
  const switches = storedSwitches();
  return {
    ...registry,
    rules: registry.rules.filter(
      (rule: CanonicalRule) => resolveArtifactState({ kind: 'rule', id: rule.id, enabled: rule.enabled, locked: rule.locked }, workspaceId, switches).on
    ),
    skills: registry.skills.filter(
      (skill: CanonicalSkill) => resolveArtifactState({ kind: 'skill', id: skill.name, enabled: skill.enabled }, workspaceId, switches).on
    ),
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
  let dir = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(dir, 'acc.config.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`acc.config.yaml not found from ${start}`);
    dir = parent;
  }
}

export function getRules(root: string, query: RuleQuery = {}, scope: Scope = {}) {
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  const registry = scopedRegistry(root, scope);
  const rules = registry.rules
    .filter((rule) => !query.target || ruleAppliesTo(rule, query.target))
    .filter((rule) => !query.tags?.length || query.tags.some((tag) => rule.tags.includes(tag)))
    .filter((rule) => matchesPath(rule, query.path))
    .map((rule) => ({
      id: rule.id,
      title: rule.title,
      activation: rule.activation,
      ...(rule.activation === 'always' || !query.path ? {} : { body: clip(rule.body) }),
    }));
  return { rulesVersion: config.rulesVersion, rules };
}

export function getSkill(root: string, id: string, scope: Scope = {}) {
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  const skill = scopedRegistry(root, scope).skills.find((item) => item.name === id);
  if (!skill) return { rulesVersion: config.rulesVersion, error: `unknown skill ${id}` };
  return { rulesVersion: config.rulesVersion, name: skill.name, description: skill.description, body: clip(skill.body) };
}

export function listPrompts(root: string, scope: Scope = {}) {
  const registry = scopedRegistry(root, scope);
  return {
    prompts: [
      ...registry.prompts.map((prompt) => ({ id: prompt.id, title: prompt.title, description: prompt.description })),
      ...registry.skills.map((skill) => ({ id: skill.name, title: skill.name, description: skill.description })),
    ],
  };
}

export function getPrompt(root: string, id: string, scope: Scope = {}) {
  const registry = scopedRegistry(root, scope);
  const prompt = registry.prompts.find((item) => item.id === id);
  if (prompt) return { id: prompt.id, title: prompt.title, body: clip(prompt.body) };
  const skill = registry.skills.find((item) => item.name === id);
  if (skill) return { id: skill.name, title: skill.name, body: clip(skill.body) };
  return { error: `unknown prompt ${id}` };
}

export function getConstitution(root: string): { path: string; body: string } | { error: string } {
  const file = path.join(root, 'registry', 'speckit', 'preset', 'constitution-template.md');
  if (!existsSync(file)) return { error: 'constitution template is missing' };
  return { path: 'registry/speckit/preset/constitution-template.md', body: clip(readFileSync(file, 'utf8')) };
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
    return rule ? { uri, text: `# ${rule.title}\n\n${clip(rule.body)}` } : { error: `unknown rule ${ruleId}` };
  }
  const skillId = uri.startsWith('acc://skills/') ? uri.slice('acc://skills/'.length) : '';
  if (skillId) {
    const skill = scopedRegistry(root, scope).skills.find((item) => item.name === skillId);
    return skill ? { uri, text: `# ${skill.name}\n\n${clip(skill.body)}` } : { error: `unknown skill ${skillId}` };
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

export function searchContent(root: string, query: string, kind?: string, scope: Scope = {}) {
  const registry = scopedRegistry(root, scope);
  const docs = [
    ...registry.rules.map((rule) => ({ id: rule.id, kind: 'rule', title: rule.title, body: rule.body })),
    ...registry.skills.map((skill) => ({ id: skill.name, kind: 'skill', title: skill.name, body: skill.body })),
    ...registry.prompts.map((prompt) => ({ id: prompt.id, kind: 'prompt', title: prompt.title, body: prompt.body })),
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

/** Spec Kit stage per feature of the workspace around `cwd` (spec-phase1 §12-§13). Read-only. */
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
