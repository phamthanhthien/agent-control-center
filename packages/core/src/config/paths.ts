import { realpathSync } from 'node:fs';
import path from 'node:path';

/** Backslashes to slashes, and the `\\?\` prefix Windows adds to some link targets removed. */
export function toPosix(value: string): string {
  return value.replace(/^\\\\\?\\/, '').replace(/\\/g, '/');
}

/**
 * True when a link on disk at `linkFile` points at `expected`. `actual` is what `readlink` returned. Windows reports
 * backslashes, and a directory junction is always stored as an absolute path even when it was made from a relative
 * one, so the two texts are compared after both are resolved against the folder of the link.
 * `pathImpl` is injectable so the Windows rules can be tested on any machine.
 */
export function sameLinkTarget(linkFile: string, actual: string, expected: string, pathImpl: typeof path = path): boolean {
  if (toPosix(actual) === toPosix(expected)) return true;
  const base = pathImpl.dirname(linkFile);
  const resolve = (target: string): string => toPosix(pathImpl.resolve(base, pathImpl === path.win32 ? toPosix(target).replace(/\//g, '\\') : target));
  const [a, b] = [resolve(actual), resolve(expected)];
  if (pathImpl === path.win32 ? a.toLowerCase() === b.toLowerCase() : a === b) return true;
  // Windows can report the same folder by its short name (RUNNER~1) on one side and its long name on the other.
  if (pathImpl !== path) return false;
  try {
    return realpathSync.native(pathImpl.resolve(base, actual)) === realpathSync.native(pathImpl.resolve(base, expected));
  } catch {
    return false;
  }
}
