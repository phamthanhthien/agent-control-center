import { existsSync, realpathSync } from 'node:fs';
import nodePath from 'node:path';

/**
 * One place that decides whether a path stays inside a folder. Use it for every path that can come from the
 * dashboard, an MCP tool, a config or manifest file, or session data, and for any `<root>/<relative>` join where
 * `<relative>` is data and not a literal.
 *
 * A path is inside `root` when, after `..` and `.` are resolved, it is `root` or below it, and when the real
 * location (symbolic links followed, for the part that exists) is still below the real `root`. Windows drive
 * letters (`C:`), UNC shares (`\\host\share`) and rooted paths are handled by `path.win32`.
 */

export type PathPlatform = 'win32' | 'posix';

export interface InsideOptions {
  /** Path rules to apply. Default: the running platform. Tests pass `win32` to check Windows-style paths anywhere. */
  platform?: PathPlatform;
  /** Compare names ignoring case. Default: on for `win32` and macOS. */
  ignoreCase?: boolean;
  /** Follow symbolic links when judging. Default: true, but only when `platform` is the running platform. */
  followLinks?: boolean;
  /**
   * The last segment is itself a link ACC manages (it is read with `lstat`, never followed). Only its folder is
   * resolved, so a link that points out of the root is fine and a link folder that leads out is not.
   */
  linkLeaf?: boolean;
}

export class PathEscapeError extends Error {
  constructor(
    readonly target: string,
    readonly root: string
  ) {
    super(`${JSON.stringify(target)} is outside ${root}`);
    this.name = 'PathEscapeError';
  }
}

function runningPlatform(): PathPlatform {
  return process.platform === 'win32' ? 'win32' : 'posix';
}

function flavour(options: InsideOptions): { p: nodePath.PlatformPath; ci: boolean; links: boolean } {
  const platform = options.platform ?? runningPlatform();
  const ci = options.ignoreCase ?? (platform === 'win32' || (platform === 'posix' && process.platform === 'darwin'));
  return {
    p: platform === 'win32' ? nodePath.win32 : nodePath.posix,
    ci,
    links: (options.followLinks ?? true) && platform === runningPlatform(),
  };
}

/** Real path of the deepest part that exists, with the rest appended, so a path that is not there yet can be judged. */
function realish(target: string, p: nodePath.PlatformPath): string {
  let existing = target;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = p.dirname(existing);
    if (parent === existing) break;
    rest.unshift(p.basename(existing));
    existing = parent;
  }
  let real = existing;
  try {
    real = realpathSync(existing);
  } catch {
    // Unreadable: keep the path as written. It is still compared against the root.
  }
  return p.join(real, ...rest);
}

/** `full` is `base` or lies below it. Both are absolute and already resolved. */
function below(p: nodePath.PlatformPath, base: string, full: string, ci: boolean): boolean {
  const left = ci ? base.toLowerCase() : base;
  const right = ci ? full.toLowerCase() : full;
  if (right === left) return true;
  return right.startsWith(left.endsWith(p.sep) ? left : left + p.sep);
}

/**
 * The absolute path of `target` inside `root`, or a `PathEscapeError`. A relative `target` is taken from `root`;
 * an absolute one must already lie inside it. A NUL byte is refused.
 */
export function resolveInside(root: string, target: string, options: InsideOptions = {}): string {
  const { p, ci, links } = flavour(options);
  if (root.includes('\0') || target.includes('\0')) throw new PathEscapeError(target, root);
  const base = p.resolve(root);
  const full = p.resolve(base, target);
  if (!below(p, base, full, ci)) throw new PathEscapeError(target, root);
  if (links) {
    const realBase = realish(base, p);
    const subject = options.linkLeaf && full !== base ? p.join(realish(p.dirname(full), p), p.basename(full)) : realish(full, p);
    if (!below(p, realBase, subject, ci)) throw new PathEscapeError(target, root);
  }
  return full;
}

/** Same as `resolveInside`, as a yes or no. */
export function isInside(root: string, target: string, options: InsideOptions = {}): boolean {
  try {
    resolveInside(root, target, options);
    return true;
  } catch (error) {
    if (error instanceof PathEscapeError) return false;
    throw error;
  }
}

/**
 * `<root>/<relative>` where `relative` is a repo-relative path written with `/` (or `\`). It must stay below
 * `root`: an absolute path, a drive letter, a UNC share or a `..` that climbs out is refused.
 */
export function joinInside(root: string, relative: string, options: InsideOptions = {}): string {
  const windows = (options.platform ?? runningPlatform()) === 'win32';
  const text = windows ? relative.replace(/\\/g, '/') : relative;
  // A rooted path, a UNC share or a drive is never repo-relative, whichever system wrote it.
  if (nodePath.posix.isAbsolute(text) || nodePath.win32.isAbsolute(text) || (windows && /^[A-Za-z]:/.test(text))) {
    throw new PathEscapeError(relative, root);
  }
  return resolveInside(root, text, options);
}
