import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * A cheap fingerprint of files and folders: the number of entries and the newest modification time (whole milliseconds)
 * under the given paths. A folder is walked, except `node_modules` and `.git`. A path that does not exist is skipped.
 * The context budget and the MCP search index use it to tell whether registry content changed without reading it.
 */
export function stamp(paths: string[]): string {
  let newest = 0;
  let count = 0;
  const visit = (target: string): void => {
    let stat;
    try {
      stat = statSync(target);
    } catch {
      return;
    }
    count += 1;
    newest = Math.max(newest, stat.mtimeMs);
    if (!stat.isDirectory()) return;
    let names: string[];
    try {
      names = readdirSync(target);
    } catch {
      return;
    }
    for (const name of names) if (name !== 'node_modules' && name !== '.git') visit(path.join(target, name));
  };
  for (const target of paths) visit(target);
  return `${count}:${Math.floor(newest)}`;
}
