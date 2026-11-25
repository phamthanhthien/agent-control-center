import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { classifyDisk, loadConfig, loadRegistry, ruleAppliesTo, type CanonicalRule } from '@acc/core';
import { closeDatabase, managedFiles, openDatabase, replaceRegistryIndex, searchRegistryIndex, workspaces } from '@acc/db';

const BODY_LIMIT = 800;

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

export function getRules(root: string, query: RuleQuery = {}) {
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  const registry = loadRegistry(root);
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

export function getSkill(root: string, id: string) {
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  const skill = loadRegistry(root).skills.find((item) => item.name === id);
  if (!skill) return { rulesVersion: config.rulesVersion, error: `unknown skill ${id}` };
  return { rulesVersion: config.rulesVersion, name: skill.name, description: skill.description, body: clip(skill.body) };
}

export function listPrompts(root: string) {
  const registry = loadRegistry(root);
  return {
    prompts: [
      ...registry.prompts.map((prompt) => ({ id: prompt.id, title: prompt.title, description: prompt.description })),
      ...registry.skills.map((skill) => ({ id: skill.name, title: skill.name, description: skill.description })),
    ],
  };
}

export function getPrompt(root: string, id: string) {
  const registry = loadRegistry(root);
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

export function readResource(root: string, uri: string): { uri: string; text: string } | { error: string } {
  if (uri === 'acc://constitution') {
    const constitution = getConstitution(root);
    if ('error' in constitution) return { error: constitution.error };
    return { uri, text: constitution.body };
  }
  const ruleId = uri.startsWith('acc://rules/') ? uri.slice('acc://rules/'.length) : '';
  if (ruleId) {
    const rule = loadRegistry(root).rules.find((item) => item.id === ruleId);
    return rule ? { uri, text: `# ${rule.title}\n\n${clip(rule.body)}` } : { error: `unknown rule ${ruleId}` };
  }
  const skillId = uri.startsWith('acc://skills/') ? uri.slice('acc://skills/'.length) : '';
  if (skillId) {
    const skill = loadRegistry(root).skills.find((item) => item.name === skillId);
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

export function searchContent(root: string, query: string, kind?: string) {
  const registry = loadRegistry(root);
  const docs = [
    ...registry.rules.map((rule) => ({ id: rule.id, kind: 'rule', title: rule.title, body: rule.body })),
    ...registry.skills.map((skill) => ({ id: skill.name, kind: 'skill', title: skill.name, body: skill.body })),
    ...registry.prompts.map((prompt) => ({ id: prompt.id, kind: 'prompt', title: prompt.title, body: prompt.body })),
  ].filter((doc) => !kind || doc.kind === kind);
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  replaceRegistryIndex(file, docs);
  return { hits: searchRegistryIndex(file, query) };
}
