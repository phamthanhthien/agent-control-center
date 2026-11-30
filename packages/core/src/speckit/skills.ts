import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { contentHash } from '../config/hash.js';
import { splitFrontmatter } from '../config/frontmatter.js';

/**
 * What Spec Kit installed in one repo. Spec Kit owns these files: ACC reads them, hashes them and may render a
 * copy for other tools, but never edits the originals.
 */
export interface SpeckitSkill {
  /** Skill id, always `speckit-...` (a command `speckit.bug.fix` is `speckit-bug-fix`). */
  name: string;
  description: string;
  /** `core` or the extension id that registered it. */
  source: string;
  /** Repo-relative path of the file Spec Kit wrote. */
  sourcePath: string;
  contentHash: string;
  /** Integration whose folder holds it (`cursor-agent`, `generic`, ...). */
  integration: string;
  /** `skill` = `<dir>/<name>/SKILL.md`. `command` = a single command file (generic integration). */
  format: 'skill' | 'command';
}

export interface SpeckitInstall {
  version: string | null;
  integrations: string[];
  defaultIntegration: string | null;
  /** `.` or `-` between `speckit` and the command name in the source files. */
  invokeSeparator: Record<string, string>;
  extensions: string[];
  skills: SpeckitSkill[];
}

/** Integration key in Spec Kit to the ACC target that reads the same skill folder. */
export const SPECKIT_INTEGRATION_TARGET: Record<string, string> = {
  'cursor-agent': 'cursor',
  'kiro-cli': 'kiro',
  claude: 'claude-code',
  codex: 'codex',
};

export const SPECKIT_NOT_SET_UP = 'Spec Kit not set up in this repo';

function readJson(file: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function skillNameOf(commandOrSkill: string): string {
  return commandOrSkill.replace(/\./g, '-');
}

/** Extension id per skill name, from `.specify/extensions/.registry`. Anything not listed is core. */
function extensionOwners(repo: string): Map<string, string> {
  const owners = new Map<string, string>();
  const registry = readJson(path.join(repo, '.specify', 'extensions', '.registry'));
  const extensions = registry?.extensions;
  if (!extensions || typeof extensions !== 'object') return owners;
  for (const [id, entry] of Object.entries(extensions as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    for (const name of stringList(record.registered_skills)) owners.set(skillNameOf(name), id);
    const commands = record.registered_commands;
    if (commands && typeof commands === 'object') {
      for (const list of Object.values(commands as Record<string, unknown>)) for (const name of stringList(list)) owners.set(skillNameOf(name), id);
    }
  }
  return owners;
}

function installedExtensionIds(repo: string): string[] {
  try {
    const parsed = parseYaml(readFileSync(path.join(repo, '.specify', 'extensions.yml'), 'utf8')) as { installed?: unknown } | null;
    return stringList(parsed?.installed).sort();
  } catch {
    return [];
  }
}

export function manifestSkillDirs(repo: string, key: string): string[] {
  const manifest = readJson(path.join(repo, '.specify', 'integrations', `${key}.manifest.json`));
  const files = manifest?.files && typeof manifest.files === 'object' ? Object.keys(manifest.files as object) : [];
  const dirs = new Set<string>();
  for (const file of files) {
    const match = /^(.*)\/[^/]+\/SKILL\.md$/.exec(file);
    if (match?.[1]) dirs.add(match[1]);
  }
  return [...dirs];
}

function describe(markdown: string): { description: string; name: string | null } {
  try {
    const { data } = splitFrontmatter(markdown);
    return {
      description: typeof data.description === 'string' ? data.description : '',
      name: typeof data.name === 'string' ? data.name : null,
    };
  } catch {
    return { description: '', name: null };
  }
}

function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => statSync(path.join(dir, name)).isDirectory())
      .sort();
  } catch {
    return [];
  }
}

/** Returns null when `.specify/integration.json` is missing: the repo has no Spec Kit. */
export function readSpeckitInstall(repo: string): SpeckitInstall | null {
  const state = readJson(path.join(repo, '.specify', 'integration.json'));
  if (!state) return null;
  const installed = stringList(state.installed_integrations);
  const defaultIntegration =
    typeof state.default_integration === 'string' ? state.default_integration : typeof state.integration === 'string' ? state.integration : null;
  const integrations = installed.length > 0 ? installed : defaultIntegration ? [defaultIntegration] : [];
  const settings = (state.integration_settings && typeof state.integration_settings === 'object' ? state.integration_settings : {}) as Record<
    string,
    Record<string, unknown>
  >;
  const owners = extensionOwners(repo);
  const skills = new Map<string, SpeckitSkill>();
  const invokeSeparator: Record<string, string> = {};
  for (const key of integrations) {
    const setting = settings[key] ?? {};
    invokeSeparator[key] = typeof setting.invoke_separator === 'string' ? setting.invoke_separator : '-';
    const add = (name: string, sourcePath: string, format: SpeckitSkill['format']) => {
      if (skills.has(name)) return;
      const text = readFileSync(path.join(repo, sourcePath), 'utf8');
      skills.set(name, {
        name,
        description: describe(text).description,
        source: owners.get(name) ?? 'core',
        sourcePath,
        contentHash: contentHash(text),
        integration: key,
        format,
      });
    };
    for (const dir of manifestSkillDirs(repo, key)) {
      for (const folder of subdirs(path.join(repo, dir))) {
        if (!folder.startsWith('speckit') || !existsSync(path.join(repo, dir, folder, 'SKILL.md'))) continue;
        add(skillNameOf(folder), `${dir}/${folder}/SKILL.md`, 'skill');
      }
    }
    const parsed = setting.parsed_options && typeof setting.parsed_options === 'object' ? (setting.parsed_options as Record<string, unknown>) : {};
    const commandsDir = typeof parsed.commands_dir === 'string' ? parsed.commands_dir.replace(/\/+$/, '') : null;
    if (commandsDir && existsSync(path.join(repo, commandsDir))) {
      for (const file of readdirSync(path.join(repo, commandsDir)).sort()) {
        if (file.startsWith('speckit') && file.endsWith('.md')) add(skillNameOf(file.replace(/\.md$/, '')), `${commandsDir}/${file}`, 'command');
      }
    }
  }
  return {
    version: typeof state.version === 'string' ? state.version : null,
    integrations,
    defaultIntegration,
    invokeSeparator,
    extensions: installedExtensionIds(repo),
    skills: [...skills.values()].sort((left, right) => left.name.localeCompare(right.name)),
  };
}

/** `/speckit.bug.fix` becomes `/speckit-bug-fix`: the form Agent Skills tools list. Only the invocation syntax changes. */
export function normalizeInvocation(text: string): string {
  return text.replace(
    /(^|[^\w.])(\/?)speckit\.([a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*)/g,
    (_match, lead: string, slash: string, rest: string) => `${lead}${slash}speckit-${rest.replace(/\./g, '-')}`
  );
}

export interface SpeckitSkillFile {
  name: string;
  description: string;
  /** Body without frontmatter, as the source wrote it (invocation syntax normalised for command files). */
  body: string;
  /** A complete `SKILL.md`: the source file unchanged for `skill` sources, a built one for command files. */
  skillMarkdown: string;
}

/** Read the live source file of an indexed skill. Returns null when the file is gone. */
export function readSpeckitSkillFile(repo: string, skill: Pick<SpeckitSkill, 'name' | 'sourcePath' | 'format'>): SpeckitSkillFile | null {
  let text: string;
  try {
    text = readFileSync(path.join(repo, skill.sourcePath), 'utf8');
  } catch {
    return null;
  }
  const info = describe(text);
  const document = splitFrontmatter(text);
  if (skill.format === 'skill') return { name: skill.name, description: info.description, body: document.body, skillMarkdown: text };
  const body = normalizeInvocation(document.body);
  const skillMarkdown = `---\nname: ${JSON.stringify(skill.name)}\ndescription: ${JSON.stringify(info.description)}\n---\n\n${body.replace(/^\n+/, '')}`;
  return { name: skill.name, description: info.description, body, skillMarkdown };
}

/** A Spec Kit skill ready to be written into another tool's skill folder. The markdown is Spec Kit's text. */
export interface SpeckitSkillCopy {
  name: string;
  markdown: string;
}

/** Skill folders Spec Kit manages in this repo (from its integration manifests). ACC never writes or deletes inside them. */
export function speckitManagedDirs(repo: string): string[] {
  const install = readSpeckitInstall(repo);
  if (!install) return [];
  return [...new Set(install.integrations.flatMap((key) => manifestSkillDirs(repo, key)))];
}

/** How one AI tool gets the Spec Kit skills of a repo. MCP serves them to every tool on top of this. */
export type SpeckitDelivery = 'native (Spec Kit)' | 'native (ACC)' | 'MCP';

export const SPECKIT_NATIVE_TARGETS = ['cursor', 'kiro', 'claude-code', 'codex'] as const;

export function speckitDelivery(install: Pick<SpeckitInstall, 'integrations'>, target: string, contentMode: string): SpeckitDelivery {
  if (!(SPECKIT_NATIVE_TARGETS as readonly string[]).includes(target)) return 'MCP';
  if (install.integrations.some((key) => SPECKIT_INTEGRATION_TARGET[key] === target)) return 'native (Spec Kit)';
  return contentMode === 'mcp-only' ? 'MCP' : 'native (ACC)';
}
