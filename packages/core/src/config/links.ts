import path from 'node:path';
import type { CanonicalRule, CanonicalSkill } from './schema.js';
import type { OutputFile } from './delivery.js';

/** The folder in a repo that holds everything ACC owns there. It is excluded through `.git/info/exclude`. */
export const ACC_DIR = '.acc';
export const ACC_EXCLUDE_ENTRY = '.acc/';

const yamlString = (value: string): string => JSON.stringify(value);

const INCLUSION = { always: 'always', glob: 'fileMatch', auto: 'auto', manual: 'manual' } as const;

/**
 * One source file for a rule that Cursor, Kiro and Claude Code all read. The frontmatter is the union of their keys:
 * each tool reads its own and ignores the rest (Cursor and Kiro tested, Claude Code per its docs).
 */
export function unionRuleContent(rule: CanonicalRule): string {
  const lines = ['---', `name: ${rule.id}`];
  const description = rule.activation === 'manual' ? undefined : (rule.description ?? (rule.activation === 'auto' ? rule.title : undefined));
  if (description) lines.push(`description: ${yamlString(description)}`);
  lines.push(`alwaysApply: ${rule.activation === 'always' ? 'true' : 'false'}`, `inclusion: ${INCLUSION[rule.activation]}`);
  if (rule.activation === 'glob' && rule.globs) {
    lines.push(`globs: ${yamlString(rule.globs.join(', '))}`);
    lines.push('paths:', ...rule.globs.map((glob) => `  - ${yamlString(glob)}`));
    lines.push('fileMatchPattern:', ...rule.globs.map((glob) => `  - ${yamlString(glob)}`));
  }
  lines.push('---', '', rule.body.trimEnd(), '');
  return lines.join('\n');
}

/** Relative target of a link at `linkPath` pointing at `sourcePath` (both repo-relative, posix). */
export function linkTargetFor(linkPath: string, sourcePath: string): string {
  const relative = path.posix.relative(path.posix.dirname(linkPath), sourcePath);
  return relative || '.';
}

/** `.acc/` source path of a rule. */
export const linkSourceFor = (ruleId: string): string => `${ACC_DIR}/rules/${ruleId}.md`;

const RULE_LINK_PATTERNS: { targetId: string; pattern: RegExp }[] = [
  { targetId: 'cursor', pattern: /^\.cursor\/rules\/acc\/(.+)\.mdc$/ },
  { targetId: 'kiro', pattern: /^\.kiro\/steering\/acc-(.+)\.md$/ },
  { targetId: 'claude-code', pattern: /^\.claude\/rules\/acc\/(.+)\.md$/ },
];

/**
 * Turn the per-tool rule files into links to one `.acc/rules/<id>.md`. Only workspace rules that exist in `rules`
 * change. Claude Code rules that become skills (auto, manual) and every user-scope file stay as they are.
 */
export function linkifyRules(files: OutputFile[], rules: CanonicalRule[]): OutputFile[] {
  const byId = new Map(rules.filter((rule) => rule.scope === 'workspace').map((rule) => [rule.id, rule]));
  const out: OutputFile[] = [];
  const sources = new Map<string, OutputFile>();
  for (const file of files) {
    const match = file.scope === 'workspace' ? RULE_LINK_PATTERNS.find((item) => item.targetId === file.targetId && item.pattern.test(file.path)) : undefined;
    const id = match ? match.pattern.exec(file.path)?.[1] : undefined;
    const rule = id ? byId.get(id) : undefined;
    if (!match || !rule) {
      out.push(file);
      continue;
    }
    const content = unionRuleContent(rule);
    const source = linkSourceFor(rule.id);
    if (!sources.has(source)) sources.set(source, { path: source, scope: 'workspace', targetId: 'acc', content });
    out.push({ ...file, content, linkTo: source, linkKind: 'file' });
  }
  return [...sources.values(), ...out];
}

export function skillSourceContent(skill: CanonicalSkill): string {
  return `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${skill.body.trimEnd()}\n`;
}

/** One `.acc/skills/<name>/SKILL.md` per skill. */
export function skillSourceFiles(skills: CanonicalSkill[]): OutputFile[] {
  return skills.map((skill) => ({ path: `${ACC_DIR}/skills/${skill.name}/SKILL.md`, scope: 'workspace', targetId: 'acc', content: skillSourceContent(skill) }));
}

const SKILL_LINK_DIRS: { targetId: string; dir: string }[] = [
  { targetId: 'kiro', dir: '.kiro/skills' },
  { targetId: 'claude-code', dir: '.claude/skills' },
  { targetId: 'codex', dir: '.agents/skills' },
];

/**
 * Links from each tool's skills folder to `.acc/skills`. One link for the whole folder, unless `occupied` says a real
 * file will be written inside that folder (Spec Kit copies, Claude skills made from rules): then one link per skill, so
 * those writes do not land in `.acc/skills`.
 * Cursor reads `.agents/skills` too, so it needs no link of its own; `.agents/skills` is linked when Cursor or Codex is on.
 */
export function skillLinkFiles(skillNames: string[], enabledTargets: string[], occupied: (dir: string) => boolean): OutputFile[] {
  if (skillNames.length === 0) return [];
  const out: OutputFile[] = [];
  const dirs = SKILL_LINK_DIRS.filter((item) => enabledTargets.includes(item.targetId) || (item.targetId === 'codex' && enabledTargets.includes('cursor')));
  for (const { targetId: wanted, dir } of dirs) {
    // `.agents/skills` belongs to Codex, or to Cursor when only Cursor is on, so turning a target off never removes the other's link.
    const targetId = wanted === 'codex' && !enabledTargets.includes('codex') ? 'cursor' : wanted;
    if (!occupied(dir)) {
      out.push({ path: dir, scope: 'workspace', targetId, content: `${ACC_DIR}/skills`, linkTo: `${ACC_DIR}/skills`, linkKind: 'dir' });
      continue;
    }
    for (const name of skillNames)
      out.push({
        path: `${dir}/${name}`,
        scope: 'workspace',
        targetId,
        content: `${ACC_DIR}/skills/${name}`,
        linkTo: `${ACC_DIR}/skills/${name}`,
        linkKind: 'dir',
      });
  }
  return out;
}
