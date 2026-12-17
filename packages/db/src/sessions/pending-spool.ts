import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

export interface PendingSpool {
  /** Spool files waiting for ingest, including `.done` leftovers of a crashed run. */
  files: number;
  bytes: number;
  /** Modification time of the oldest waiting file, null when nothing waits. */
  oldestMs: number | null;
}

/** Read-only status of the spool: counts what ingest has not moved into the database yet. Never claims or renames a file. */
export function readPendingSpool(spoolDir: string): PendingSpool {
  const status: PendingSpool = { files: 0, bytes: 0, oldestMs: null };
  if (!existsSync(spoolDir)) return status;
  let names: string[];
  try {
    names = readdirSync(spoolDir);
  } catch {
    return status;
  }
  for (const name of names) {
    if (!name.endsWith('.ndjson') && !name.endsWith('.done')) continue;
    try {
      const stat = statSync(path.join(spoolDir, name));
      status.files += 1;
      status.bytes += stat.size;
      status.oldestMs = status.oldestMs === null ? stat.mtimeMs : Math.min(status.oldestMs, stat.mtimeMs);
    } catch {
      // The file was claimed or removed while reading.
    }
  }
  return status;
}
