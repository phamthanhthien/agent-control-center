import { existsSync, realpathSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { homeRemoteClashes, inspectHome, lintHome, machineHomes, type HomeEntry, type HomeSummary, type LintIssue } from '@acc/core';
import { accHome, readMachine, resolveAccRoot, writeMachine } from './engine.js';

/** A git remote (`https://…`, `ssh://…`, `git@host:path`, `file://…`). Anything else is a folder on this machine. */
export function looksLikeRemote(input: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(input) || /^[\w.-]+@[\w.-]+:/.test(input);
}

function sameFolder(left: string, right: string): boolean {
  const real = (value: string): string => {
    try {
      return realpathSync(value);
    } catch {
      return path.resolve(value);
    }
  };
  const a = real(left);
  const b = real(right);
  return process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export interface HomePreview {
  entry: HomeEntry;
  summary: HomeSummary;
  issues: LintIssue[];
}

/**
 * Checks a local folder as a home and says what adding it would do. Nothing is written. Throws when the folder cannot
 * be a home: not a folder, no valid `acc.home.yaml`, an id that is taken, a folder that is already added, a home that
 * holds hooks, MCP servers or tools, or files that do not parse.
 */
export function previewHomeAdd(input: string, existing: HomeEntry[], start: string = process.cwd()): HomePreview {
  if (looksLikeRemote(input)) throw new Error(`${input} is a git remote, not a folder. Use acc home add with the URL to clone it.`);
  return previewHomeFolder(path.resolve(input), existing, start);
}

/**
 * The checks of `previewHomeAdd` for a folder that is already on disk. `finalDir` is where the home will live when it
 * is not `dir` itself: a fresh clone is checked in a staging folder and then moved to `<ACC_HOME>/home/<id>`.
 */
export function previewHomeFolder(dir: string, existing: HomeEntry[], start: string, finalDir: (id: string) => string = () => dir): HomePreview {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`Not a folder: ${dir}`);
  const summary = inspectHome(dir);
  if (!summary.config.ok) throw new Error(summary.config.error);
  const id = summary.config.config.id;
  const taken = existing.find((item) => item.id === id);
  if (taken) throw new Error(`A home with the id ${id} is already added (${taken.dir}). Remove it first with acc home remove ${id}.`);
  const target = finalDir(id);
  const same = existing.find((item) => sameFolder(item.dir, target));
  if (same) throw new Error(`${target} is already added as ${same.id}.`);
  const entry: HomeEntry = { id, dir: target };
  const issues = lintHome(resolveAccRoot(start), { id, dir });
  for (const clash of homeRemoteClashes([...existing, { id, dir }]).filter((item) => item.homes.includes(entry.id)))
    issues.push({
      file: 'homes',
      message: `remote ${clash.remote} is also claimed by ${clash.homes.filter((id) => id !== entry.id).join(', ')}: a repo with it matches none until acc home attach picks one`,
      severity: 'warn',
    });
  const errors = issues.filter((issue) => issue.severity !== 'warn');
  if (errors.length > 0) throw new Error(`${target} cannot be added:\n${errors.map((issue) => `  ${issue.file}: ${issue.message}`).join('\n')}`);
  return { entry, summary, issues };
}

/** The text shown before a home is added: where it is, what it holds and which rules apply on every prompt. */
export function formatHomePreview(preview: HomePreview): string {
  const { entry, summary } = preview;
  const counts = summary.counts;
  const title = summary.config.ok ? summary.config.config.title : undefined;
  const where = entry.url
    ? `${entry.dir} (cloned from ${entry.url}${entry.ref ? `, ref ${entry.ref}` : ''}${entry.sha ? `, commit ${entry.sha.slice(0, 7)}` : ''})`
    : `${entry.dir} (local folder, read as it is on disk, no remote)`;
  const lines = [
    `home ${entry.id}${title ? ` (${title})` : ''}`,
    `  folder: ${where}`,
    `  holds:  ${counts.rules} rules, ${counts.skills} skills, ${counts.prompts} prompts, ${counts.agents} role presets, ${counts.project} project rules, ${counts.workspaces} workspace manifests, ${counts.teams} teams, ${counts.memory} memory files${counts.memory > 0 ? ' (their lines become active memories of your agents)' : ''}`,
    `  rules that apply on every prompt (alwaysApply): ${summary.alwaysApply.length > 0 ? summary.alwaysApply.join(', ') : 'none'}`,
  ];
  for (const issue of preview.issues) lines.push(`  warning: ${issue.file}: ${issue.message}`);
  lines.push('  Everything in a home becomes instructions to your agents: add only a home you trust.');
  return `${lines.join('\n')}\n`;
}

/** Registers a home in machine.yaml. Call `previewHomeAdd` first. */
export function addHome(entry: HomeEntry): void {
  const machine = readMachine();
  if (!machine) throw new Error('Run `acc init` first.');
  const homes = machine.homes ?? [];
  if (homes.some((item) => item.id === entry.id)) throw new Error(`A home with the id ${entry.id} is already added.`);
  writeMachine({ ...machine, homes: [...homes, entry] });
}

/** Forgets a home. A local folder is never deleted. Returns the entry that was removed. */
export function removeHome(id: string): HomeEntry {
  const machine = readMachine();
  if (!machine) throw new Error('Run `acc init` first.');
  const homes = machine.homes ?? [];
  const found = homes.find((item) => item.id === id);
  if (!found) throw new Error(`Unknown home: ${id}. See acc home list.`);
  const left = homes.filter((item) => item.id !== id);
  const next = { ...machine };
  if (left.length > 0) next.homes = left;
  else delete next.homes;
  writeMachine(next);
  return found;
}

/** Where ACC keeps the clones it made: `<ACC_HOME>/home/`. */
export function clonesDir(): string {
  return path.join(accHome(), 'home');
}

/** True for a home ACC cloned itself, whose checkout is a direct child of `<ACC_HOME>/home/`. */
export function isManagedClone(entry: HomeEntry): boolean {
  if (!entry.url) return false;
  return sameFolder(path.dirname(path.resolve(entry.dir)), clonesDir());
}

/** Deletes the checkout of a clone ACC made. Refuses anything else, so a home pointed at your own folder is safe. */
export function deleteClone(entry: HomeEntry): void {
  if (!isManagedClone(entry)) throw new Error(`${entry.dir} is not a clone made by acc home add. Delete it yourself if you want it gone.`);
  rmSync(entry.dir, { recursive: true, force: true });
}

/** Records a new commit (and ref) of a cloned home in machine.yaml. */
export function updateHomeEntry(id: string, patch: Pick<HomeEntry, 'sha'> & { ref?: string }): void {
  const machine = readMachine();
  if (!machine) throw new Error('Run `acc init` first.');
  const homes = machine.homes ?? [];
  if (!homes.some((item) => item.id === id)) throw new Error(`Unknown home: ${id}. See acc home list.`);
  writeMachine({ ...machine, homes: homes.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
}

export interface HomeRow {
  id: string;
  dir: string;
  title?: string;
  /** Git remote, ref and the commit last applied of a cloned home. */
  url?: string;
  ref?: string;
  sha?: string;
  /** `ok`, `missing` (the folder is gone) or `invalid` (acc.home.yaml does not pass). */
  status: 'ok' | 'missing' | 'invalid';
  message?: string;
  counts: HomeSummary['counts'];
}

export function listHomes(): HomeRow[] {
  return machineHomes().map((entry) => {
    const summary = inspectHome(entry.dir);
    const config = summary.config;
    const status = !summary.exists ? 'missing' : config.ok && config.config.id === entry.id ? 'ok' : 'invalid';
    const message = !summary.exists
      ? undefined
      : !config.ok
        ? config.error
        : config.config.id !== entry.id
          ? `acc.home.yaml says id ${config.config.id}`
          : undefined;
    return {
      id: entry.id,
      dir: entry.dir,
      ...(config.ok && config.config.title ? { title: config.config.title } : {}),
      ...(entry.url ? { url: entry.url } : {}),
      ...(entry.ref ? { ref: entry.ref } : {}),
      ...(entry.sha ? { sha: entry.sha } : {}),
      status,
      ...(message ? { message } : {}),
      counts: summary.counts,
    };
  });
}
