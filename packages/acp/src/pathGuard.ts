import { PathEscapeError, isPathInside, resolvePathInside } from '@acc/core';

export class PathOutsideError extends Error {
  constructor(
    readonly target: string,
    readonly root: string
  ) {
    super(`${target} is outside the session folder ${root}`);
    this.name = 'PathOutsideError';
  }
}

/** True when `target` is `root` or lies below it, after `..` and symbolic links are resolved. */
export function isInside(root: string, target: string): boolean {
  return isPathInside(root, target);
}

/** The absolute path of `target` inside `root`, or a `PathOutsideError`. Relative paths are taken from `root`. */
export function resolveInside(root: string, target: string): string {
  try {
    return resolvePathInside(root, target);
  } catch (error) {
    if (error instanceof PathEscapeError) throw new PathOutsideError(target, root);
    throw error;
  }
}
