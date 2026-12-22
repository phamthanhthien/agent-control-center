import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { IndexFs, IndexWatch } from './indexer.js';

/** Real filesystem for the indexer. Symlinks are reported as neither file nor directory, so they are never followed. */
export const nodeIndexFs: IndexFs = {
  async readdir(dir) {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    return entries.map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory(), isFile: entry.isFile() }));
  },
  async stat(file) {
    try {
      const stat = await fsp.lstat(file);
      return { mtimeMs: stat.mtimeMs, size: stat.size, isDirectory: stat.isDirectory(), isFile: stat.isFile() };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  },
};

/** Recursive `fs.watch` (native on Windows and macOS, supported on Linux since Node 20). The watcher never keeps the process alive. */
export const nodeIndexWatch: IndexWatch = (dir, onEvent, onError) => {
  const watcher = fs.watch(dir, { recursive: true, persistent: false }, (_event, filename) => {
    onEvent(filename === null || filename === undefined ? null : String(filename));
  });
  watcher.on('error', (error) => onError(error));
  return { close: () => watcher.close() };
};
