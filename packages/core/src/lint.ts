import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { constitutionOverlaps, readConstitution } from './constitution.js';
import { loadConfig, parseRule, parseSkill, projectRuleFiles } from './load.js';

export interface LintIssue {
  file: string;
  message: string;
  /** Missing means error. Warnings are printed but do not fail `acc lint`. */
  severity?: 'error' | 'warn';
}

export interface LintOptions {
  /** Workspace id to repo path, from acc.db. Used to read each repo's constitution for the overlap warning. */
  workspacePaths?: Record<string, string>;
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

export function lintRegistry(root: string, options: LintOptions = {}): LintIssue[] {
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
  issues.push(...lintProjectRules(root, seen, options));
  for (const file of walk(path.join(root, 'registry', 'skills'), (item) => path.basename(item) === 'SKILL.md')) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    try {
      const skill = parseSkill(readFileSync(file, 'utf8'), relative);
      if (skill.name.startsWith('speckit-'))
        issues.push({ file: relative, message: `skill name ${skill.name} is reserved: speckit-* skills belong to Spec Kit` });
    } catch (error) {
      issues.push({ file: relative, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return issues;
}

function lintProjectRules(root: string, shared: Map<string, string>, options: LintOptions): LintIssue[] {
  const issues: LintIssue[] = [];
  const bootstrap = path.join(root, 'registry', 'bootstrap', 'acc-bootstrap.md');
  if (existsSync(bootstrap)) {
    try {
      const rule = parseRule(readFileSync(bootstrap, 'utf8'), 'registry/bootstrap/acc-bootstrap.md');
      shared.set(rule.id.toLowerCase(), 'registry/bootstrap/acc-bootstrap.md');
    } catch {
      // The bootstrap file is not part of this lint.
    }
  }
  // The packaged config lists no workspaces, so any folder name is accepted. A local `workspaces:` list in the yaml
  // still turns the check on, and ids registered in acc.db (passed as `workspacePaths`) always count as registered.
  let registered = new Set<string>();
  let enforce = false;
  try {
    const listed = loadConfig(path.join(root, 'acc.config.yaml')).workspaces.map((workspace) => workspace.id);
    enforce = listed.length > 0;
    registered = new Set([...listed, ...Object.keys(options.workspacePaths ?? {})]);
  } catch (error) {
    issues.push({ file: 'acc.config.yaml', message: error instanceof Error ? error.message : String(error) });
  }
  const projectIds = new Map<string, string>();
  const reportedFolders = new Set<string>();
  const constitutions = new Map<string, string | null>();
  for (const { workspaceId, file } of projectRuleFiles(root)) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    if (enforce && !registered.has(workspaceId) && !reportedFolders.has(workspaceId)) {
      reportedFolders.add(workspaceId);
      issues.push({
        file: `registry/project/${workspaceId}`,
        message: `folder name ${workspaceId} is not a registered workspace id (acc.config.yaml workspaces or acc.db)`,
      });
    }
    try {
      const rule = parseRule(readFileSync(file, 'utf8'), relative);
      const key = rule.id.toLowerCase();
      const sharedFile = shared.get(key);
      const projectFile = projectIds.get(key);
      if (sharedFile) issues.push({ file: relative, message: `project rule id ${rule.id} collides with the shared rule in ${sharedFile}` });
      else if (projectFile) issues.push({ file: relative, message: `duplicate id ${rule.id} (also ${projectFile})` });
      else projectIds.set(key, relative);
      for (const glob of rule.globs ?? []) {
        if (!glob.trim() || glob.includes('***')) issues.push({ file: relative, message: `invalid glob ${glob}` });
      }
      for (const match of rule.body.matchAll(/\{\{ref "([^"]+)"\}\}/g)) {
        const target = match[1] ?? '';
        const repo = options.workspacePaths?.[workspaceId];
        if (!existsSync(path.join(root, target)) && !(repo && existsSync(path.join(repo, target))))
          issues.push({ file: relative, message: `broken reference ${target}` });
      }
      const repo = options.workspacePaths?.[workspaceId];
      if (repo) {
        if (!constitutions.has(workspaceId)) constitutions.set(workspaceId, readConstitution(repo));
        const constitution = constitutions.get(workspaceId);
        if (constitution) {
          for (const overlap of constitutionOverlaps(rule.body, constitution)) {
            issues.push({
              file: relative,
              severity: 'warn',
              message: `repeats the constitution (${overlap.kind}: ${overlap.text}). Link to it instead, for example "see constitution §<heading>"`,
            });
          }
        }
      }
    } catch (error) {
      issues.push({ file: relative, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return issues;
}
