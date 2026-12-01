import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';

export class PathOutsideError extends Error {
  constructor(
    readonly target: string,
    readonly root: string
  ) {
    super(`${target} is outside the session folder ${root}`);
    this.name = 'PathOutsideError';
  }
}

function fold(value: string): string {
  return process.platform === 'win32' || process.platform === 'darwin' ? value.toLowerCase() : value;
}

/** Real path of the deepest part that exists, with the rest appended: a path that does not exist yet can still be judged. */
function realish(target: string): string {
  let existing = target;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    rest.unshift(path.basename(existing));
    existing = parent;
  }
  let real = existing;
  try {
    real = realpathSync(existing);
  } catch {
    // Unreadable: keep the path as written. It is still compared against the root.
  }
  return path.join(real, ...rest);
}

/** True when `target` is `root` or lies below it, after `..` and symbolic links are resolved. */
export function isInside(root: string, target: string): boolean {
  const base = fold(realish(path.resolve(root)));
  const full = fold(realish(path.resolve(root, target)));
  if (full === base) return true;
  const prefix = base.endsWith(path.sep) ? base : base + path.sep;
  return full.startsWith(prefix);
}

/** The absolute path of `target` inside `root`, or a `PathOutsideError`. Relative paths are taken from `root`. */
export function resolveInside(root: string, target: string): string {
  const full = path.resolve(root, target);
  if (!isInside(root, full)) throw new PathOutsideError(target, root);
  return full;
}
