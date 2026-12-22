import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { homeSourceFile, loadConfig, loadRegistryWithHomes } from '@acc/core';
import type { ApplySwitchesReport, RuleDetailReport, SkillDetailReport, SkillFileReport, SwitchChangeInput } from '@acc/server/dashboard';
import { loadBootstrap, readMachine, resolveAccRoot } from './engine.js';
import { filterTargetIds } from './tool-detect.js';
import { ruleExtras, skillExtras } from './library-detail.js';
import { applySwitchChanges, SwitchValidationError } from './switches.js';

/*
 * Rule and skill detail for the dashboard (GET /api/v1/library/rules/:id and /skills/:id) and the switch write
 * (POST /api/v1/library/switches). Detail is read per request so the switch list stays small: a skill body and its
 * file tree are only loaded when its page opens. Mirrors apps/web features/library/server/registry.ts.
 */

function rel(root: string, file: string): string {
  return (path.isAbsolute(file) ? path.relative(root, file) : file).split(path.sep).join('/');
}

/** The file behind a sourcePath: a path inside the ACC root, an absolute path, or home:<id>/... in an added home. */
function sourceFile(root: string, sourcePath: string): string {
  return homeSourceFile(sourcePath) ?? (path.isAbsolute(sourcePath) ? sourcePath : path.join(root, sourcePath));
}

/** The raw text between the first pair of `---` lines, or ''. */
export function rawFrontmatter(text: string): string {
  return /^---\n([\s\S]*?)\n---/.exec(text.replace(/\r\n/g, '\n'))?.[1] ?? '';
}

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function enabledTargetIds(root: string): string[] {
  try {
    return loadConfig(path.join(root, 'acc.config.yaml'))
      .targets.filter((target) => filterTargetIds([target], readMachine()?.targets).length > 0)
      .map((target) => target.id);
  } catch {
    return [];
  }
}

function rulesVersionOf(root: string): string {
  try {
    return loadConfig(path.join(root, 'acc.config.yaml')).rulesVersion;
  } catch {
    return '';
  }
}

export function readRuleDetailCore(id: string, start: string = process.cwd()): RuleDetailReport | null {
  const root = resolveAccRoot(start);
  const bootstrap = loadBootstrap(root);
  const rules = [...(bootstrap ? [bootstrap] : []), ...loadRegistryWithHomes(root).rules.filter((rule) => rule.id !== bootstrap?.id)];
  const rule = rules.find((item) => item.id === id);
  if (!rule) return null;
  const file = sourceFile(root, rule.sourcePath);
  return {
    id: rule.id,
    title: rule.title,
    description: rule.description ?? null,
    activation: rule.activation,
    globs: rule.globs ?? [],
    tags: rule.tags,
    scope: rule.scope,
    critical: rule.critical,
    locked: rule.locked,
    priority: rule.priority,
    owner: rule.owner ?? null,
    since: rule.since ?? null,
    path: rel(root, rule.sourcePath),
    editorUrl: `vscode://file/${file.split(path.sep).join('/')}`,
    frontmatter: rawFrontmatter(readText(file)),
    body: rule.body.trimEnd(),
    ...ruleExtras(rule, root, enabledTargetIds(root), rulesVersionOf(root)),
  };
}

export function roleOf(file: string): SkillFileReport['role'] {
  if (file === 'SKILL.md') return 'instructions';
  if (file.startsWith('templates/')) return 'template';
  if (file.startsWith('scripts/')) return 'script';
  if (file.startsWith('references/')) return 'reference';
  return 'asset';
}

function walkFiles(dir: string, base = ''): { path: string; bytes: number }[] {
  const found: { path: string; bytes: number }[] = [];
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const relative = base ? `${base}/${entry}` : entry;
    const stat = statSync(full);
    if (stat.isDirectory()) found.push(...walkFiles(full, relative));
    else found.push({ path: relative, bytes: stat.size });
  }
  return found;
}

export function readSkillDetailCore(name: string, start: string = process.cwd()): SkillDetailReport | null {
  const root = resolveAccRoot(start);
  const skill = loadRegistryWithHomes(root).skills.find((item) => item.name === name);
  if (!skill) return null;
  const file = sourceFile(root, skill.sourcePath);
  const files = walkFiles(path.dirname(file))
    .sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path)))
    .map((item) => ({ path: item.path, role: roleOf(item.path), bytes: item.bytes }));
  return {
    name: skill.name,
    description: skill.description,
    invocation: skill.invocation,
    tags: skill.tags,
    scope: skill.scope,
    path: rel(root, skill.sourcePath),
    editorUrl: `vscode://file/${file.split(path.sep).join('/')}`,
    body: skill.body.trimEnd(),
    files,
    totalBytes: files.reduce((sum, item) => sum + item.bytes, 0),
    ...skillExtras(skill, enabledTargetIds(root), rulesVersionOf(root), path.dirname(file)),
  };
}

/** Same as the Next.js action: validate all, write in one transaction, then sync the workspaces it touched. */
export async function applySwitchesCore(changes: SwitchChangeInput[], start: string = process.cwd()): Promise<ApplySwitchesReport> {
  try {
    const result = await applySwitchChanges(changes, { source: 'api', start });
    return { ok: true, applied: result.applied.length, syncs: result.syncs };
  } catch (error) {
    if (error instanceof SwitchValidationError) return { ok: false, errors: error.errors };
    throw error;
  }
}
