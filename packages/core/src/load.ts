import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { contentHash, normalizeNewlines } from './hash.js';
import { splitFrontmatter } from './frontmatter.js';
import {
  accConfigSchema,
  agentFrontmatterSchema,
  promptFrontmatterSchema,
  ruleFrontmatterSchema,
  skillFrontmatterSchema,
  type AccConfig,
  type CanonicalAgent,
  type CanonicalPrompt,
  type CanonicalRule,
  type CanonicalSkill,
} from './schema.js';

export class RegistryError extends Error {
  constructor(
    message: string,
    readonly filePath: string
  ) {
    super(`${filePath}: ${message}`);
    this.name = 'RegistryError';
  }
}

function walk(dir: string, predicate: (file: string) => boolean, found: string[] = []): string[] {
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, predicate, found);
    else if (predicate(full)) found.push(full);
  }
  return found;
}

function formatZod(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
}

export function parseRule(source: string, sourcePath: string): CanonicalRule {
  const document = splitFrontmatter(source);
  const parsed = ruleFrontmatterSchema.safeParse(document.data);
  if (!parsed.success) throw new RegistryError(formatZod(parsed.error), sourcePath);
  const body = normalizeNewlines(document.body).replace(/^\n/, '');
  return { ...parsed.data, body, sourcePath, contentHash: contentHash(`---\n${JSON.stringify(parsed.data)}\n---\n${body}`) };
}

export function parseSkill(source: string, sourcePath: string): CanonicalSkill {
  const document = splitFrontmatter(source);
  const parsed = skillFrontmatterSchema.safeParse(document.data);
  if (!parsed.success) throw new RegistryError(formatZod(parsed.error), sourcePath);
  const body = normalizeNewlines(document.body).replace(/^\n/, '');
  return { ...parsed.data, body, sourcePath, contentHash: contentHash(body) };
}

export function parsePrompt(source: string, sourcePath: string): CanonicalPrompt {
  const document = splitFrontmatter(source);
  const parsed = promptFrontmatterSchema.safeParse(document.data);
  if (!parsed.success) throw new RegistryError(formatZod(parsed.error), sourcePath);
  return { ...parsed.data, body: normalizeNewlines(document.body).replace(/^\n/, ''), sourcePath };
}

export function parseAgent(source: string, sourcePath: string): CanonicalAgent {
  const document = splitFrontmatter(source);
  const parsed = agentFrontmatterSchema.safeParse(document.data);
  if (!parsed.success) throw new RegistryError(formatZod(parsed.error), sourcePath);
  return { ...parsed.data, body: normalizeNewlines(document.body).replace(/^\n/, ''), sourcePath };
}

/** Project rules live in `registry/project/<workspace-id>/*.md`; the folder name is the workspace id. */
export function projectRuleFiles(root: string): { workspaceId: string; file: string }[] {
  const base = path.join(root, 'registry', 'project');
  let folders: string[] = [];
  try {
    folders = readdirSync(base).filter((name) => statSync(path.join(base, name)).isDirectory());
  } catch {
    return [];
  }
  return folders.sort().flatMap((workspaceId) =>
    walk(path.join(base, workspaceId), (file) => file.endsWith('.md'))
      .sort()
      .map((file) => ({ workspaceId, file }))
  );
}

export function loadProjectRules(root: string): CanonicalRule[] {
  return projectRuleFiles(root).map(({ workspaceId, file }) => ({
    ...parseRule(readFileSync(file, 'utf8'), path.relative(root, file).split(path.sep).join('/')),
    workspaceId,
  }));
}

export function loadRegistry(root: string): { rules: CanonicalRule[]; skills: CanonicalSkill[]; prompts: CanonicalPrompt[]; agents: CanonicalAgent[] } {
  const registry = path.join(root, 'registry');
  const rules = walk(path.join(registry, 'rules'), (file) => file.endsWith('.md')).map((file) =>
    parseRule(readFileSync(file, 'utf8'), path.relative(root, file).split(path.sep).join('/'))
  );
  const skills = walk(path.join(registry, 'skills'), (file) => path.basename(file) === 'SKILL.md').map((file) =>
    parseSkill(readFileSync(file, 'utf8'), path.relative(root, file).split(path.sep).join('/'))
  );
  const prompts = walk(path.join(registry, 'prompts'), (file) => file.endsWith('.md')).map((file) =>
    parsePrompt(readFileSync(file, 'utf8'), path.relative(root, file).split(path.sep).join('/'))
  );
  const agents = walk(path.join(registry, 'agents'), (file) => file.endsWith('.md')).map((file) =>
    parseAgent(readFileSync(file, 'utf8'), path.relative(root, file).split(path.sep).join('/'))
  );
  rules.push(...loadProjectRules(root));
  rules.sort((left, right) => left.priority - right.priority || left.id.localeCompare(right.id));
  skills.sort((left, right) => left.name.localeCompare(right.name));
  prompts.sort((left, right) => left.id.localeCompare(right.id));
  agents.sort((left, right) => left.name.localeCompare(right.name));
  return { rules, skills, prompts, agents };
}

export function loadConfig(filePath: string): AccConfig {
  const raw = parseYaml(readFileSync(filePath, 'utf8')) as unknown;
  const parsed = accConfigSchema.safeParse(raw);
  if (!parsed.success) throw new RegistryError(formatZod(parsed.error), filePath);
  return parsed.data;
}

export function ruleAppliesTo(rule: CanonicalRule, targetId: string): boolean {
  const { include, exclude } = rule.targets;
  if (exclude.includes(targetId) || exclude.includes('*')) return false;
  return include.includes('*') || include.includes(targetId);
}

export interface McpServer {
  id: string;
  command?: string;
  args?: string[];
  url?: string;
}

export interface HookPolicy {
  event: string;
  command: string;
}

export function loadMcpServers(root: string): McpServer[] {
  const file = path.join(root, 'registry', 'mcp', 'servers.yaml');
  if (!statSafe(file)) return [];
  const raw = parseYaml(readFileSync(file, 'utf8')) as { servers?: Record<string, Omit<McpServer, 'id'>> };
  return Object.entries(raw.servers ?? {}).map(([id, server]) => ({ id, ...server }));
}

export function loadHooks(root: string): HookPolicy[] {
  const dir = path.join(root, 'registry', 'hooks');
  if (!statSafe(dir)) return [];
  return walk(dir, (file) => file.endsWith('.json')).flatMap((file) => {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as HookPolicy | HookPolicy[];
    return Array.isArray(raw) ? raw : [raw];
  });
}

function statSafe(file: string): boolean {
  try {
    statSync(file);
    return true;
  } catch {
    return false;
  }
}

export function skillsForMode(skills: CanonicalSkill[], mode: AccConfig['defaults']['contentMode']): CanonicalSkill[] {
  return mode === 'files' ? skills : [];
}

export function rulesForMode(rules: CanonicalRule[], mode: AccConfig['defaults']['contentMode']): CanonicalRule[] {
  if (mode === 'mcp-only') return [];
  if (mode === 'files') return rules;
  return rules.filter((rule) => rule.critical || rule.activation === 'always');
}
