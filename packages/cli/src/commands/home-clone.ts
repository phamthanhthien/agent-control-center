import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { HOME_FORBIDDEN_DIRS, homeConfigSchema, lintHome, type HomeEntry, type LintIssue } from '@acc/core';
import { parse as parseYaml } from 'yaml';
import { clonesDir, previewHomeFolder, updateHomeEntry, type HomePreview } from './home.js';
import { git, printable, runGit, urlHasSecret, validRef } from './home-git.js';
import { resolveAccRoot } from './engine.js';

/** A clone waiting for the person's answer. Exactly one of `keep` and `discard` must be called. */
export interface PendingClone {
  preview: HomePreview;
  /** Moves the checkout to `<ACC_HOME>/home/<id>` and returns the entry to register. */
  keep(): HomeEntry;
  /** Deletes the staging checkout. Safe to call more than once. */
  discard(): void;
}

/**
 * Clones `url` (`git clone --depth 1`) into a staging folder inside `<ACC_HOME>/home/`, checks it like a local folder
 * and returns what adding it would do. Nothing is registered. The clone is moved into place by `keep()`.
 */
export function cloneHome(url: string, ref: string | undefined, existing: HomeEntry[], start: string = process.cwd()): PendingClone {
  if (url.startsWith('-')) throw new Error(`${url} is not a git remote.`);
  if (urlHasSecret(url))
    throw new Error('The URL holds a password or token. Remove it and use a git credential helper or an SSH key instead: ACC writes the URL to machine.yaml.');
  if (ref !== undefined && !validRef(ref)) throw new Error(`Not a usable branch or tag name: ${ref}`);
  const same = existing.find((item) => item.url === url);
  if (same) throw new Error(`${url} is already added as ${same.id}.`);

  const parent = clonesDir();
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(path.join(parent, '.cloning-'));
  let moved = false;
  const discard = (): void => {
    if (!moved) rmSync(staging, { recursive: true, force: true });
  };
  try {
    git(['clone', '--depth', '1', '--quiet', ...(ref ? ['--branch', ref] : []), '--', url, staging]);
    const sha = git(['rev-parse', 'HEAD'], staging);
    const branch = runGit(['symbolic-ref', '--short', '-q', 'HEAD'], staging);
    const usedRef = ref ?? (branch.status === 0 ? branch.stdout.trim() : '');
    const preview = previewHomeFolder(staging, existing, start, (id) => path.join(parent, id));
    preview.entry = { ...preview.entry, url, ...(usedRef ? { ref: usedRef } : {}), sha };
    return {
      preview,
      keep: (): HomeEntry => {
        if (existsSync(preview.entry.dir)) throw new Error(`${preview.entry.dir} already exists. Move or delete it, then run acc home add again.`);
        renameSync(staging, preview.entry.dir);
        moved = true;
        return preview.entry;
      },
      discard,
    };
  } catch (error) {
    discard();
    throw error;
  }
}

export interface PullPreview {
  id: string;
  /** `current`: nothing new. `ready`: a fast-forward is waiting. `blocked`: left alone, see `reason`. */
  state: 'current' | 'ready' | 'blocked';
  from: string;
  to: string;
  commits: string[];
  stat: string[];
  reason?: string;
}

const MAX_COMMITS = 20;
const MAX_STAT_LINES = 40;

const lines = (text: string): string[] =>
  printable(text)
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '');

/** Files of a commit that a home may not hold, from the tree of `ref` (nothing is checked out). */
function forbiddenIn(dir: string, ref: string): string[] {
  const names = git(['ls-tree', '-r', '--name-only', ref], dir).split(/\r?\n/);
  return HOME_FORBIDDEN_DIRS.filter((sub) => names.some((name) => name.startsWith(`${sub}/`)));
}

/** Checks `acc.home.yaml` of `ref` without checking it out: it must parse and keep the registered id. */
function configProblem(dir: string, ref: string, id: string): string | undefined {
  const shown = runGit(['show', `${ref}:acc.home.yaml`], dir);
  if (shown.status !== 0) return 'acc.home.yaml is missing from the new commit';
  let raw: unknown;
  try {
    raw = parseYaml(shown.stdout);
  } catch (error) {
    return `acc.home.yaml of the new commit does not parse: ${(error as Error).message}`;
  }
  const parsed = homeConfigSchema.safeParse(raw);
  if (!parsed.success)
    return `acc.home.yaml of the new commit is not valid: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ')}`;
  if (parsed.data.id !== id) return `the new commit renames the home to ${parsed.data.id}; remove ${id} and add it again to accept that`;
  return undefined;
}

/**
 * Fetches the remote of a cloned home and says what a pull would change. The checkout is not touched: `fetch` only
 * adds objects. A pull that cannot fast-forward, or that would bring in a forbidden folder or a broken `acc.home.yaml`,
 * comes back as `blocked` with the reason.
 */
export function previewPull(entry: HomeEntry): PullPreview {
  if (!entry.url) throw new Error(`${entry.id} is a local folder, read as it is on disk. There is nothing to pull.`);
  if (!existsSync(entry.dir))
    throw new Error(`The clone of ${entry.id} is missing (${entry.dir}). Remove it with acc home remove ${entry.id} and add it again.`);
  if (!existsSync(path.join(entry.dir, '.git'))) throw new Error(`${entry.dir} is not a git checkout. Remove ${entry.id} and add it again.`);
  git(['fetch', '--quiet', 'origin', entry.ref ?? 'HEAD'], entry.dir);
  const from = git(['rev-parse', 'HEAD'], entry.dir);
  const to = git(['rev-parse', 'FETCH_HEAD^{commit}'], entry.dir);
  const base: PullPreview = { id: entry.id, state: 'current', from, to, commits: [], stat: [] };
  if (from === to) return base;
  const blocked = (reason: string): PullPreview => ({ ...base, state: 'blocked', reason });

  if (runGit(['merge-base', '--is-ancestor', from, to], entry.dir).status !== 0)
    return blocked('the remote history no longer contains the checkout (it was rewritten, or the clone has commits of its own). Nothing was changed');
  const dirty = git(['status', '--porcelain', '--untracked-files=no'], entry.dir);
  if (dirty)
    return blocked(
      `the clone has local edits (${lines(dirty).length} file${lines(dirty).length === 1 ? '' : 's'}). Commit or discard them in ${entry.dir}, then pull again`
    );

  const commits = lines(git(['log', '--oneline', `${from}..${to}`], entry.dir));
  const stat = lines(git(['diff', '--stat', from, to], entry.dir));
  const result: PullPreview = { ...base, state: 'ready', commits, stat };
  const forbidden = forbiddenIn(entry.dir, to);
  if (forbidden.length > 0) return { ...result, state: 'blocked', reason: `the new commit holds ${forbidden.join(', ')}, which a home cannot hold` };
  const problem = configProblem(entry.dir, to, entry.id);
  if (problem) return { ...result, state: 'blocked', reason: problem };
  return result;
}

export function formatPullPreview(preview: PullPreview): string {
  const out: string[] = [];
  const short = (sha: string): string => sha.slice(0, 7);
  if (preview.state === 'current') return `${preview.id}: up to date at ${short(preview.from)}\n`;
  out.push(`${preview.id}: ${short(preview.from)} -> ${short(preview.to)}`);
  if (preview.commits.length > 0) {
    out.push(`  ${preview.commits.length} new commit${preview.commits.length === 1 ? '' : 's'}:`);
    for (const commit of preview.commits.slice(0, MAX_COMMITS)) out.push(`    ${commit}`);
    if (preview.commits.length > MAX_COMMITS) out.push(`    ... and ${preview.commits.length - MAX_COMMITS} more`);
  }
  if (preview.stat.length > 0) {
    out.push('  changed files:');
    for (const line of preview.stat.slice(0, MAX_STAT_LINES)) out.push(`  ${line}`);
    if (preview.stat.length > MAX_STAT_LINES) out.push(`    ... and ${preview.stat.length - MAX_STAT_LINES} more lines`);
  }
  if (preview.state === 'blocked') out.push(`  not applied: ${preview.reason ?? 'blocked'}`);
  return `${out.join('\n')}\n`;
}

export interface PullApplied {
  sha: string;
  /** Problems `acc lint` finds in the home after the pull. */
  issues: LintIssue[];
}

/** Fast-forwards the checkout to what `previewPull` fetched and records the new commit in machine.yaml. */
export function applyPull(entry: HomeEntry, start: string = process.cwd()): PullApplied {
  git(['merge', '--ff-only', '--quiet', 'FETCH_HEAD'], entry.dir);
  const sha = git(['rev-parse', 'HEAD'], entry.dir);
  updateHomeEntry(entry.id, { sha, ...(entry.ref ? { ref: entry.ref } : {}) });
  return { sha, issues: lintHome(resolveAccRoot(start), { id: entry.id, dir: entry.dir }).filter((issue) => issue.severity !== 'warn') };
}
