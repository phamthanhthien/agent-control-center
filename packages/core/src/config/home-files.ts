import { readdirSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { PathEscapeError, joinInside, resolveInside } from '../fs/safe-path.js';

/** The file that marks a folder as a home repo. */
export const HOME_FILE = 'acc.home.yaml';

/** Folders of a home repo that would run code on the machine. A home cannot hold them (home-repo.md §7.2). */
export const HOME_FORBIDDEN_DIRS = ['registry/hooks', 'registry/mcp', 'registry/tools'] as const;

export interface HomeScan {
  /** Absolute paths of the files found, sorted. Every one is inside the home folder, links resolved. */
  files: string[];
  /** Paths (relative to the home, with `/`) that were left out because they link out of the home or are folder links. */
  skipped: string[];
}

export function toRelative(homeDir: string, file: string): string {
  return path.relative(homeDir, file).split(path.sep).join('/');
}

/** The text shown as `sourcePath` of an item read from a home: `home:<home id>/<path inside the home>`. */
export function homeSourcePath(homeId: string, homeDir: string, file: string): string {
  return `home:${homeId}/${toRelative(homeDir, file)}`;
}

/**
 * Files below `<homeDir>/<sub>` that pass `match`, read without leaving the home folder. A folder that is a link is never
 * entered. A file that is a link is kept only when its real location is still inside the home. A missing folder is
 * an empty result.
 */
export function scanHome(homeDir: string, sub: string, match: (file: string) => boolean): HomeScan {
  const result: HomeScan = { files: [], skipped: [] };
  let start: string;
  try {
    start = joinInside(homeDir, sub);
  } catch (error) {
    if (error instanceof PathEscapeError) {
      result.skipped.push(sub);
      return result;
    }
    throw error;
  }
  const visit = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        try {
          resolveInside(homeDir, full);
          const stat = statSync(full);
          if (stat.isFile()) {
            if (match(full)) result.files.push(full);
          } else result.skipped.push(toRelative(homeDir, full));
        } catch {
          // Links out of the home, broken links and link loops are all left out.
          result.skipped.push(toRelative(homeDir, full));
        }
      } else if (entry.isDirectory()) visit(full);
      else if (entry.isFile() && match(full)) result.files.push(full);
    }
  };
  visit(start);
  result.files.sort();
  return result;
}

export function homeFiles(homeDir: string, sub: string, match: (file: string) => boolean): string[] {
  return scanHome(homeDir, sub, match).files;
}

export const isMarkdown = (file: string): boolean => file.endsWith('.md');
export const isSkillFile = (file: string): boolean => path.basename(file) === 'SKILL.md';
