import { readFileSync } from 'node:fs';
import path from 'node:path';
import { homeSourcePath, isMarkdown, isSkillFile, scanHome } from '../config/home-files.js';
import { inspectHome, type HomeEntry } from '../config/home.js';
import { loadRegistry, lockedRuleIds, parseAgent, parsePrompt, parseRule, parseSkill } from '../config/load.js';
import type { LintIssue } from './lint.js';

/**
 * Lint for one registered home repo (docs/design/home-repo.md §3.1, §7.2): a broken `acc.home.yaml`, files that do not
 * parse, a rule that tries to replace a locked base rule, and folders a home may not hold.
 */
export function lintHome(root: string, entry: HomeEntry): LintIssue[] {
  const issues: LintIssue[] = [];
  const label = `home:${entry.id}`;
  const summary = inspectHome(entry.dir);
  if (!summary.exists) return [{ file: label, message: `folder not found: ${entry.dir}. Run acc home remove ${entry.id} or restore the folder` }];
  if (!summary.config.ok) issues.push({ file: label, message: summary.config.error });
  else if (summary.config.config.id !== entry.id)
    issues.push({ file: `${label}/acc.home.yaml`, message: `id ${summary.config.config.id} differs from the registered id ${entry.id}` });
  for (const sub of summary.forbidden) issues.push({ file: `${label}/${sub}`, message: `a home repo cannot hold ${sub.split('/')[1]}: the folder is ignored` });
  for (const link of summary.skipped)
    issues.push({ file: `${label}/${link}`, message: 'link leads outside the home folder or is not a file: ignored', severity: 'warn' });

  let locked = new Set<string>();
  try {
    locked = lockedRuleIds(root, loadRegistry(root).rules);
  } catch {
    // A broken base registry is reported by the base lint.
  }
  const seen = new Map<string, string>();
  const check = (
    sub: string,
    match: (file: string) => boolean,
    parse: (source: string, display: string) => { id?: string; name?: string; locked?: boolean }
  ): void => {
    for (const file of scanHome(entry.dir, sub, match).files) {
      const display = homeSourcePath(entry.id, entry.dir, file);
      try {
        const item = parse(readFileSync(file, 'utf8'), display);
        const folder = sub === 'project' ? path.relative(path.join(entry.dir, 'project'), file).split(path.sep)[0] : '';
        const key = `${sub}:${folder}:${(item.id ?? item.name ?? '').toLowerCase()}`;
        const previous = seen.get(key);
        if (previous) issues.push({ file: display, message: `duplicate id ${item.id ?? item.name} (also ${previous})` });
        else seen.set(key, display);
        if (sub === 'registry/rules' || sub.startsWith('project')) {
          if (item.locked) issues.push({ file: display, message: 'a home rule cannot be locked: only packaged rules are' });
          if (sub === 'registry/rules' && item.id && locked.has(item.id))
            issues.push({ file: display, message: `rule ${item.id} is locked in the base registry and cannot be replaced by a home` });
        }
        if (sub === 'registry/skills' && item.name?.startsWith('speckit-'))
          issues.push({ file: display, message: `skill name ${item.name} is reserved: speckit-* skills belong to Spec Kit` });
      } catch (error) {
        issues.push({ file: display, message: error instanceof Error ? error.message.replace(`${display}: `, '') : String(error) });
      }
    }
  };
  check('registry/rules', isMarkdown, parseRule);
  check('registry/skills', isSkillFile, parseSkill);
  check('registry/prompts', isMarkdown, parsePrompt);
  check('registry/agents', isMarkdown, parseAgent);
  check('project', isMarkdown, parseRule);
  return issues;
}

/** Lint of every registered home. */
export function lintHomes(root: string, entries: HomeEntry[]): LintIssue[] {
  return entries.flatMap((entry) => lintHome(root, entry));
}
