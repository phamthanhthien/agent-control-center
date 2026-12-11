import 'server-only';
import { readdirSync, realpathSync, statSync, type Dirent } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { resolvePathInside } from '@acc/core';
import { repoRootOf } from '@acc/db';

/** Most sub-folders one listing returns. A folder with more says so (`truncated`) instead of freezing the dialog. */
export const MAX_ENTRIES = 500;

const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export type BrowseErrorCode = 'invalid' | 'not-found' | 'not-dir' | 'outside-home';

/** Why a folder cannot be added. `null` means it can. */
export type FolderProblem = 'not-git' | 'outside-home' | 'bad-id' | 'registered' | 'id-taken';

export interface RegisteredWorkspace {
  id: string;
  path: string;
}

export interface FolderEntry {
  name: string;
  /** Real path of the folder (symlinks resolved), so the next listing starts where this one points. */
  path: string;
  /** Top folder of the git repository this folder is in, or null. */
  gitRoot: string | null;
  /** True when this folder is itself the top of a repository. */
  isRepoRoot: boolean;
  /** Workspace id when the repository is already registered. */
  registeredId: string | null;
}

export interface RepoCheck {
  /** Repository root the folder resolves to, or null for a folder that is not in a repo. */
  root: string | null;
  /** Workspace id that would be used: the folder name of the root. */
  id: string | null;
  problem: FolderProblem | null;
  /** The id (or the path) of the workspace in the way, for `registered` and `id-taken`. */
  otherId: string | null;
  otherPath: string | null;
}

export interface FolderListing {
  ok: true;
  path: string;
  home: string;
  crumbs: { name: string; path: string }[];
  parent: string | null;
  entries: FolderEntry[];
  truncated: boolean;
  current: RepoCheck;
}

export interface BrowseError {
  ok: false;
  code: BrowseErrorCode;
  message: string;
}

export type BrowseResult = FolderListing | BrowseError;

function posix(value: string): string {
  return value.replace(/\\/g, '/');
}

/** Same folder, ignoring case on the platforms whose file systems usually do. */
export function sameFolder(a: string, b: string): boolean {
  const left = posix(path.resolve(a));
  const right = posix(path.resolve(b));
  return process.platform === 'win32' || process.platform === 'darwin' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/** True when `target` is `base` or sits under it. Both must already be real paths. */
export function isInside(base: string, target: string): boolean {
  const rel = path.relative(base, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function realOrResolved(value: string): string {
  try {
    return realpathSync(value);
  } catch {
    return path.resolve(value);
  }
}

/** The real home folder the browser is limited to. */
export function browseHome(home: string = homedir()): string {
  return realOrResolved(home);
}

/**
 * Turn what the user typed into a real folder path inside `home`. Relative paths are refused (`~` and `~/x` mean the home
 * folder), symlinks are resolved first and the result must still be under home, so a link cannot lead out of it.
 */
export function resolveInHome(input: unknown, home: string): { ok: true; path: string } | BrowseError {
  if (typeof input !== 'string' || input.trim() === '' || input.includes('\0') || input.length > 4096)
    return { ok: false, code: 'invalid', message: 'Not a valid path' };
  const text = input.trim();
  const expanded = text === '~' ? home : text.startsWith('~/') || text.startsWith('~\\') ? path.join(home, text.slice(2)) : text;
  if (!path.isAbsolute(expanded)) return { ok: false, code: 'invalid', message: 'Type an absolute path' };
  // Judged before any disk access: `..` and links that lead out of home are refused here, with the one shared guard.
  let guarded: string;
  try {
    guarded = resolvePathInside(home, expanded);
  } catch {
    return { ok: false, code: 'outside-home', message: 'Only folders inside your home folder can be browsed' };
  }
  let real: string;
  try {
    real = realpathSync(guarded);
  } catch {
    return { ok: false, code: 'not-found', message: 'This folder does not exist' };
  }
  if (!isInside(home, real)) return { ok: false, code: 'outside-home', message: 'Only folders inside your home folder can be browsed' };
  try {
    if (!statSync(real).isDirectory()) return { ok: false, code: 'not-dir', message: 'This is a file, not a folder' };
  } catch {
    return { ok: false, code: 'not-found', message: 'This folder does not exist' };
  }
  return { ok: true, path: real };
}

/** Decide whether the repository that holds `folder` can become a workspace. Never touches the disk beyond stat calls. */
export function checkRepo(folder: string, home: string, registered: RegisteredWorkspace[]): RepoCheck {
  const top = repoRootOf(folder, home);
  const none = { root: null, id: null, otherId: null, otherPath: null };
  if (!top) return { ...none, problem: 'not-git' };
  const root = realOrResolved(top);
  if (!isInside(home, root)) return { ...none, root, problem: 'outside-home' };
  const id = path.basename(root);
  if (!WORKSPACE_ID.test(id)) return { ...none, root, id, problem: 'bad-id' };
  const same = registered.find((item) => sameFolder(realOrResolved(item.path), root));
  if (same) return { root, id, problem: 'registered', otherId: same.id, otherPath: same.path };
  const taken = registered.find((item) => item.id === id);
  if (taken) return { root, id, problem: 'id-taken', otherId: taken.id, otherPath: taken.path };
  return { root, id, problem: null, otherId: null, otherPath: null };
}

function crumbsOf(real: string, home: string): { name: string; path: string }[] {
  const crumbs = [{ name: '~', path: home }];
  let walk = home;
  for (const part of path.relative(home, real).split(path.sep).filter(Boolean)) {
    walk = path.join(walk, part);
    crumbs.push({ name: part, path: walk });
  }
  return crumbs;
}

/**
 * List the sub-folders of `input` (names only, never file contents). Folders that are symlinks are followed, and dropped
 * when they lead out of `home`. Hidden folders (leading dot) are left out unless `showHidden` is set.
 */
export function listFolder(input: unknown, options: { home?: string; showHidden?: boolean; registered?: RegisteredWorkspace[] } = {}): BrowseResult {
  const home = browseHome(options.home);
  const registered = options.registered ?? [];
  const start = input === undefined || input === null || input === '' ? { ok: true as const, path: home } : resolveInHome(input, home);
  if (!start.ok) return start;
  const real = start.path;
  let names: Dirent[];
  try {
    names = readdirSync(real, { withFileTypes: true });
  } catch {
    return { ok: false, code: 'not-found', message: 'This folder cannot be read' };
  }
  const entries: FolderEntry[] = [];
  let truncated = false;
  for (const item of names.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!item.isDirectory() && !item.isSymbolicLink()) continue;
    if (item.name === '.git' || (!options.showHidden && item.name.startsWith('.'))) continue;
    const entryReal = realOrResolved(path.join(real, item.name));
    try {
      if (!statSync(entryReal).isDirectory() || !isInside(home, entryReal)) continue;
    } catch {
      continue;
    }
    if (entries.length >= MAX_ENTRIES) {
      truncated = true;
      break;
    }
    const top = repoRootOf(entryReal, home);
    const gitRoot = top ? realOrResolved(top) : null;
    const registeredId = gitRoot ? (registered.find((row) => sameFolder(realOrResolved(row.path), gitRoot))?.id ?? null) : null;
    entries.push({ name: item.name, path: entryReal, gitRoot, isRepoRoot: gitRoot !== null && sameFolder(gitRoot, entryReal), registeredId });
  }
  return {
    ok: true,
    path: real,
    home,
    crumbs: crumbsOf(real, home),
    parent: sameFolder(real, home) ? null : path.dirname(real),
    entries,
    truncated,
    current: checkRepo(real, home, registered),
  };
}
