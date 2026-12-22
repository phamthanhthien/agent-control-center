import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { scanHome, toRelative } from './home-files.js';

/** Folder of a home repo that holds published memories (docs/design/home-repo.md 2, 6). */
export const HOME_MEMORY_DIR = 'memory';
/** File name (without `.jsonl`) of the memories that belong to no repo. */
export const HOME_MEMORY_GLOBAL = 'global';
/** A memory file larger than this is not read. A published memory is a sentence, so a real file is far smaller. */
export const HOME_MEMORY_MAX_BYTES = 1024 * 1024;

export interface HomeMemoryFile {
  /** `global`, or the id of the workspace manifest the file belongs to. */
  key: string;
  /** Path inside the home, with `/`: `memory/shop-web.jsonl`. */
  file: string;
  content: string;
}

export interface HomeMemoryFiles {
  files: HomeMemoryFile[];
  /** Files left out: too large, unreadable, or a name that is not a manifest id. Relative paths with the reason. */
  skipped: { file: string; reason: string }[];
}

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Reads `memory/*.jsonl` of a home folder. Reading goes through `scanHome`, so a link that leads outside the folder is
 * never followed, and only direct children of `memory/` count. The text is returned as it is; `parseHomeMemoryLines`
 * in `@acc/db` checks every line.
 */
export function readHomeMemoryFiles(homeDir: string): HomeMemoryFiles {
  const result: HomeMemoryFiles = { files: [], skipped: [] };
  const memoryDir = path.resolve(homeDir, HOME_MEMORY_DIR);
  for (const full of scanHome(homeDir, HOME_MEMORY_DIR, (file) => file.endsWith('.jsonl')).files) {
    const relative = toRelative(homeDir, full);
    if (path.dirname(path.resolve(full)) !== memoryDir) continue;
    const key = path.basename(full, '.jsonl');
    if (!KEY.test(key)) {
      result.skipped.push({ file: relative, reason: 'the file name is not a manifest id (lowercase letters, digits and dashes)' });
      continue;
    }
    try {
      const size = statSync(full).size;
      if (size > HOME_MEMORY_MAX_BYTES) {
        result.skipped.push({ file: relative, reason: `larger than ${HOME_MEMORY_MAX_BYTES / 1024} KiB` });
        continue;
      }
      result.files.push({ key, file: relative, content: readFileSync(full, 'utf8') });
    } catch (error) {
      result.skipped.push({ file: relative, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}
