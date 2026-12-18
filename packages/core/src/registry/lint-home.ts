import { readFileSync } from 'node:fs';
import path from 'node:path';
import { homeSourcePath, isMarkdown, isSkillFile, scanHome } from '../config/home-files.js';
import { readHomeManifests } from '../config/home-manifest.js';
import { normalizeRemote } from '../config/remote.js';
import { inspectHome, type HomeEntry } from '../config/home.js';
import { loadRegistry, lockedRuleIds, parseAgent, parsePrompt, parseRule, parseSkill } from '../config/load.js';
import type { HomeConfig } from '../config/home-schema.js';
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
  issues.push(...lintManifests(entry, summary.config.ok ? summary.config.config : undefined, locked));
  return issues;
}

/** Workspace manifests of one home: files that do not parse, names, groups, and remotes claimed twice. */
function lintManifests(entry: HomeEntry, config: HomeConfig | undefined, locked: Set<string>): LintIssue[] {
  const issues: LintIssue[] = [];
  const label = `home:${entry.id}`;
  const { manifests, errors } = readHomeManifests(entry.dir);
  for (const error of errors) issues.push({ file: `${label}/${error.file}`, message: error.message });
  const claimed = new Map<string, string>();
  const known = new Set(manifests.map((item) => item.manifest.id));
  for (const { file, manifest } of manifests) {
    const where = `${label}/${file}`;
    if (file !== `workspaces/${manifest.id}.yaml`)
      issues.push({ file: where, message: `id ${manifest.id} must match the file name (workspaces/${manifest.id}.yaml)` });
    if (manifest.group && config && !(config.groups && manifest.group in config.groups))
      issues.push({ file: where, message: `group ${manifest.group} is not listed under groups in acc.home.yaml`, severity: 'warn' });
    for (const id of manifest.rules?.off ?? [])
      if (locked.has(id)) issues.push({ file: where, message: `rule ${id} is locked and cannot be switched off`, severity: 'warn' });
    for (const remote of manifest.match.remotes) {
      const key = normalizeRemote(remote);
      if (!key) continue;
      const other = claimed.get(key);
      if (other && other !== file)
        issues.push({ file: where, message: `remote ${key} is also claimed by ${other}: a repo with it matches both, so neither is applied` });
      else claimed.set(key, file);
    }
  }
  for (const [group, ids] of Object.entries(config?.groups ?? {}))
    for (const id of ids)
      if (!known.has(id))
        issues.push({ file: `${label}/acc.home.yaml`, message: `group ${group} lists ${id}, which has no workspace manifest`, severity: 'warn' });
  return issues;
}

/** Remotes that more than one added home claims: a repo with one of them is matched by none until it is attached to one home. */
export function homeRemoteClashes(entries: HomeEntry[]): { remote: string; homes: string[] }[] {
  const owners = new Map<string, Set<string>>();
  for (const entry of entries)
    for (const { manifest } of readHomeManifests(entry.dir).manifests)
      for (const remote of manifest.match.remotes) {
        const key = normalizeRemote(remote);
        if (key) owners.set(key, (owners.get(key) ?? new Set<string>()).add(entry.id));
      }
  return [...owners.entries()]
    .filter(([, homes]) => homes.size > 1)
    .map(([remote, homes]) => ({ remote, homes: [...homes].sort() }))
    .sort((left, right) => left.remote.localeCompare(right.remote));
}

/** Lint of every registered home. */
export function lintHomes(root: string, entries: HomeEntry[]): LintIssue[] {
  const issues = entries.flatMap((entry) => lintHome(root, entry));
  for (const clash of homeRemoteClashes(entries))
    issues.push({
      file: 'homes',
      message: `remote ${clash.remote} is claimed by homes ${clash.homes.join(' and ')}: a repo with it is matched by none until acc home attach picks one`,
    });
  return issues;
}
