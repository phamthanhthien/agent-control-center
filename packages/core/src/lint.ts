import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseRule, parseSkill } from './load.js';

export interface LintIssue {
  file: string;
  message: string;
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
    if (statSync(full).isDirectory()) walk(full, predicate, found);
    else if (predicate(full)) found.push(full);
  }
  return found;
}

export function lintRegistry(root: string): LintIssue[] {
  const issues: LintIssue[] = [];
  const seen = new Map<string, string>();
  const rulesDir = path.join(root, 'registry', 'rules');
  for (const file of walk(rulesDir, (item) => item.endsWith('.md'))) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    try {
      const rule = parseRule(readFileSync(file, 'utf8'), relative);
      const key = rule.id.toLowerCase();
      const previous = seen.get(key);
      if (previous) issues.push({ file: relative, message: `duplicate id ${rule.id} (also ${previous})` });
      else seen.set(key, relative);
      for (const glob of rule.globs ?? []) {
        if (!glob.trim() || glob.includes('***')) issues.push({ file: relative, message: `invalid glob ${glob}` });
      }
      for (const match of rule.body.matchAll(/\{\{ref "([^"]+)"\}\}/g)) {
        const target = match[1] ?? '';
        if (!existsSync(path.join(root, target))) issues.push({ file: relative, message: `broken reference ${target}` });
      }
    } catch (error) {
      issues.push({ file: relative, message: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const file of walk(path.join(root, 'registry', 'skills'), (item) => path.basename(item) === 'SKILL.md')) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    try {
      parseSkill(readFileSync(file, 'utf8'), relative);
    } catch (error) {
      issues.push({ file: relative, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return issues;
}
