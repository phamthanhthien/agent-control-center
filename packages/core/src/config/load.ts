import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { contentHash, normalizeNewlines } from './hash.js';
import { splitFrontmatter } from './frontmatter.js';
import { homeSourcePath, isMarkdown, isSkillFile, scanHome } from './home-files.js';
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

/**
 * Project rules describe one machine's repos, so they live under the machine's ACC home:
 * `<ACC_HOME>/project/<workspace-id>/*.md` (default `~/.acc`). The folder name is the workspace id.
 * ACC_HOME is already the folder for machine.yaml and acc.db, so it follows the same temp-dir isolation in tests.
 */
export function projectRulesDir(env: Record<string, string | undefined> = process.env): string {
  return path.join(env.ACC_HOME ?? path.join(homedir(), '.acc'), 'project');
}

export interface ProjectRuleFile {
  workspaceId: string;
  file: string;
  /** Path shown in lint messages and the dashboard. */
  display: string;
  /** True when the file is read from the old `<root>/registry/project/` folder. */
  legacy: boolean;
}

function projectFolderFiles(base: string): { workspaceId: string; file: string; name: string }[] {
  let folders: string[] = [];
  try {
    folders = readdirSync(base).filter((name) => statSync(path.join(base, name)).isDirectory());
  } catch {
    return [];
  }
  return folders.sort().flatMap((workspaceId) =>
    walk(path.join(base, workspaceId), (file) => file.endsWith('.md'))
      .sort()
      .map((file) => ({ workspaceId, file, name: path.relative(path.join(base, workspaceId), file).split(path.sep).join('/') }))
  );
}

/**
 * Project rule files: the machine folder first, then the old `<root>/registry/project/` folder (read for one
 * release; a file with the same workspace and name in the machine folder wins).
 */
export function projectRuleFiles(root: string): ProjectRuleFile[] {
  const current = projectFolderFiles(projectRulesDir()).map(({ workspaceId, file, name }) => ({
    workspaceId,
    file,
    display: `project/${workspaceId}/${name}`,
    legacy: false,
  }));
  const taken = new Set(current.map((item) => `${item.workspaceId}/${item.display.split('/').slice(2).join('/')}`));
  const old = projectFolderFiles(path.join(root, 'registry', 'project'))
    .filter(({ workspaceId, name }) => !taken.has(`${workspaceId}/${name}`))
    .map(({ workspaceId, file }) => ({
      workspaceId,
      file,
      display: path.relative(root, file).split(path.sep).join('/'),
      legacy: true,
    }));
  return [...current, ...old];
}

export function loadProjectRules(root: string): CanonicalRule[] {
  return projectRuleFiles(root).map(({ workspaceId, file, display }) => ({
    ...parseRule(readFileSync(file, 'utf8'), display),
    workspaceId,
  }));
}

export interface ProjectRulesMigration {
  copied: string[];
  skipped: string[];
}

/** Copies `<root>/registry/project/**` into the machine folder. Never overwrites and never deletes the source. */
export function migrateProjectRules(root: string): ProjectRulesMigration {
  const source = path.join(root, 'registry', 'project');
  const target = projectRulesDir();
  const result: ProjectRulesMigration = { copied: [], skipped: [] };
  for (const file of walk(source, () => true).sort()) {
    const relative = path.relative(source, file).split(path.sep).join('/');
    const destination = path.join(target, ...relative.split('/'));
    if (existsSync(destination)) {
      result.skipped.push(relative);
      continue;
    }
    mkdirSync(path.dirname(destination), { recursive: true });
    copyFileSync(file, destination);
    result.copied.push(relative);
  }
  return result;
}

/**
 * Content installed with `acc install` or the Library quick install lives in `<ACC_HOME>/library/{rules,skills,prompts,mcp}`,
 * next to acc.db, because the registry can sit inside a read-only npm package. The registry wins on an id clash.
 */
export function libraryDir(env: Record<string, string | undefined> = process.env): string {
  return path.join(env.ACC_HOME ?? path.join(homedir(), '.acc'), 'library');
}

function libraryItems<T>(sub: string, match: (file: string) => boolean, parse: (source: string, display: string) => T): T[] {
  const base = path.join(libraryDir(), sub);
  const found: T[] = [];
  for (const file of walk(base, match).sort()) {
    try {
      found.push(parse(readFileSync(file, 'utf8'), file));
    } catch {
      // A hand-edited or damaged file must not stop every sync; `acc install --check` reports it.
    }
  }
  return found;
}

/**
 * Where the registry is read from. A string is the ACC root alone (today's behavior). With `home`, a home repo is a
 * layer on top of the root (docs/design/home-repo.md §3.1).
 */
export interface RegistryLayers {
  /** The ACC root, as today. */
  base: string;
  home?: {
    id: string;
    /** The home folder: a local folder or the checkout of a clone. */
    dir: string;
    /** Manifest id of the workspace being read. Its `project/<manifest id>/` rules join the project rules. */
    manifestId?: string;
    /** ACC workspace id that the home project rules apply to. Default: `manifestId`. */
    workspaceId?: string;
  };
}

export type LoadedRegistry = { rules: CanonicalRule[]; skills: CanonicalSkill[]; prompts: CanonicalPrompt[]; agents: CanonicalAgent[] };

/** Ids of the base rules a home can never replace: every `locked` rule and the bootstrap rule. */
export function lockedRuleIds(root: string, rules: CanonicalRule[]): Set<string> {
  const ids = new Set(rules.filter((rule) => rule.locked).map((rule) => rule.id));
  const bootstrap = path.join(root, 'registry', 'bootstrap', 'acc-bootstrap.md');
  try {
    if (existsSync(bootstrap)) ids.add(parseRule(readFileSync(bootstrap, 'utf8'), 'registry/bootstrap/acc-bootstrap.md').id);
  } catch {
    // A damaged bootstrap file is reported by `acc lint`.
  }
  return ids;
}

/** A home item, read with its `home:` source path. A damaged file is left out; `acc lint` reports it. */
function homeItems<T>(
  layer: NonNullable<RegistryLayers['home']>,
  sub: string,
  match: (file: string) => boolean,
  parse: (source: string, display: string) => T
): T[] {
  const items: T[] = [];
  for (const file of scanHome(layer.dir, sub, match).files) {
    try {
      items.push(parse(readFileSync(file, 'utf8'), homeSourcePath(layer.id, layer.dir, file)));
    } catch {
      // Left out here, reported by lintHome.
    }
  }
  return items;
}

/** A home rule never locks itself: only the packaged registry can make a rule impossible to switch off. */
const unlocked = (rule: CanonicalRule): CanonicalRule => (rule.locked ? { ...rule, locked: false } : rule);

/** `incoming` replaces the item with the same key in `into`, or is added. `keep` names keys that stay as they are. */
function overlay<T>(into: T[], incoming: T[], key: (item: T) => string, keep: Set<string> = new Set()): void {
  for (const item of incoming) {
    const name = key(item);
    if (keep.has(name)) continue;
    const at = into.findIndex((existing) => key(existing) === name);
    if (at === -1) into.push(item);
    else into[at] = item;
  }
}

/** Project rules of the home for one manifest, minus the ones the person's own project folder already has. */
function homeProjectRules(layer: NonNullable<RegistryLayers['home']>, personal: CanonicalRule[], personalNames: Set<string>): CanonicalRule[] {
  if (!layer.manifestId) return [];
  const workspaceId = layer.workspaceId ?? layer.manifestId;
  const folder = `project/${layer.manifestId}`;
  const mine = new Set(personal.filter((rule) => rule.workspaceId === workspaceId).map((rule) => rule.id));
  const found: CanonicalRule[] = [];
  for (const file of scanHome(layer.dir, folder, isMarkdown).files) {
    const name = path.relative(path.join(layer.dir, folder), file).split(path.sep).join('/');
    if (personalNames.has(`${workspaceId}/${name}`)) continue;
    try {
      const rule = unlocked(parseRule(readFileSync(file, 'utf8'), homeSourcePath(layer.id, layer.dir, file)));
      if (!mine.has(rule.id)) found.push({ ...rule, workspaceId });
    } catch {
      // Left out here, reported by lintHome.
    }
  }
  return found;
}

export function loadRegistry(source: string | RegistryLayers): LoadedRegistry {
  const layers: RegistryLayers = typeof source === 'string' ? { base: source } : source;
  const root = layers.base;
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
  const home = layers.home;
  if (home) {
    overlay(rules, homeItems(home, 'registry/rules', isMarkdown, parseRule).map(unlocked), (rule) => rule.id, lockedRuleIds(root, rules));
    overlay(skills, homeItems(home, 'registry/skills', isSkillFile, parseSkill), (skill) => skill.name);
    overlay(prompts, homeItems(home, 'registry/prompts', isMarkdown, parsePrompt), (prompt) => prompt.id);
    overlay(agents, homeItems(home, 'registry/agents', isMarkdown, parseAgent), (agent) => agent.name);
  }
  const personal = loadProjectRules(root);
  if (home) {
    const names = new Set(projectRuleFiles(root).map((item) => `${item.workspaceId}/${item.display.split('/').slice(2).join('/')}`));
    rules.push(...homeProjectRules(home, personal, names));
  }
  rules.push(...personal);
  const display = (file: string): string => path.relative(root, file).split(path.sep).join('/');
  const addNew = <T>(into: T[], more: T[], key: (item: T) => string): void => {
    const taken = new Set(into.map(key));
    for (const item of more) if (!taken.has(key(item))) into.push(item);
  };
  addNew(
    rules,
    libraryItems(
      'rules',
      (file) => file.endsWith('.md'),
      (source, file) => parseRule(source, display(file))
    ),
    (rule) => rule.id
  );
  addNew(
    skills,
    libraryItems(
      'skills',
      (file) => path.basename(file) === 'SKILL.md',
      (source, file) => parseSkill(source, display(file))
    ),
    (skill) => skill.name
  );
  addNew(
    prompts,
    libraryItems(
      'prompts',
      (file) => file.endsWith('.md'),
      (source, file) => parsePrompt(source, display(file))
    ),
    (prompt) => prompt.id
  );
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
  /** Environment of the server process, e.g. the telemetry switches of a registry tool. */
  env?: Record<string, string>;
  /** HTTP headers of a URL server. A value may hold a `${secret:<name>}` reference. */
  headers?: Record<string, string>;
  /** Served behind the gateway (`find_mcp`, `call_tool`) instead of being started by the agent. */
  gateway?: boolean;
}

export interface HookPolicy {
  event: string;
  command: string;
}

function readServers(file: string): McpServer[] {
  if (!statSafe(file)) return [];
  const raw = parseYaml(readFileSync(file, 'utf8')) as { servers?: Record<string, Omit<McpServer, 'id'>> } | null;
  return Object.entries(raw?.servers ?? {}).map(([id, server]) => ({ id, ...server }));
}

/** Registry servers first, then the ones installed into `<ACC_HOME>/library/mcp/servers.yaml` (an id in the registry wins). */
export function loadMcpServers(root: string): McpServer[] {
  const servers = readServers(path.join(root, 'registry', 'mcp', 'servers.yaml'));
  let installed: McpServer[] = [];
  try {
    installed = readServers(path.join(libraryDir(), 'mcp', 'servers.yaml'));
  } catch {
    // A damaged installed list must not hide the registry servers.
  }
  const taken = new Set(servers.map((server) => server.id));
  return [...servers, ...installed.filter((server) => !taken.has(server.id))];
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
