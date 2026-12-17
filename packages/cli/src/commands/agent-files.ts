import { lstatSync, openSync, closeSync, readSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { agentFileName, contentHash, hasManagedMarker, joinInside, type OutputFile } from '@acc/core';

/**
 * Ownership rules for files ACC writes into a folder that people also write into (`.claude/agents/`). The sync engine
 * overwrites a drifted plain file; an agent file is replaced or deleted only when ACC can prove it wrote it.
 */

export type OwnedStatus = 'managed' | 'tracked-skipped' | 'kept-modified' | 'kept-unmanaged' | 'name-conflict';

export interface OwnedDecision {
  status: OwnedStatus;
  /** Hash of what is on disk (after CRLF to LF), or null when nothing is there. */
  actual: string | null;
  /** The file differs from what ACC last wrote (a hand edit). */
  drifted: boolean;
  /** Why the file was left alone, for the sync output. */
  note?: string;
}

export const AGENTS_DIR = '.claude/agents';
const MAX_SCANNED_FILES = 500;
const HEAD_BYTES = 8 * 1024;

export interface ScannedAgent {
  /** Repo-relative path with `/`. */
  path: string;
  name: string;
}

function readHead(file: string): string {
  const fd = openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const read = readSync(fd, buffer, 0, HEAD_BYTES, 0);
    return buffer.subarray(0, read).toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/**
 * Agent files in `.claude/agents/**` that ACC did not write (no marker) and the `name` each declares. Claude Code loads one
 * file per name, so a second file with the name of an exported role would hide one of them. Symlinked folders are skipped.
 */
export function scanUnmanagedAgents(repo: string): ScannedAgent[] {
  const found: ScannedAgent[] = [];
  let root: string;
  try {
    root = joinInside(repo, AGENTS_DIR, { linkLeaf: true });
  } catch {
    return found;
  }
  let seen = 0;
  const walk = (dir: string, relative: string): void => {
    let entries: import('node:fs').Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : 1))) {
      if (seen >= MAX_SCANNED_FILES) return;
      const full = path.join(dir, entry.name);
      const rel = `${relative}/${entry.name}`;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(full, rel);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      seen += 1;
      try {
        const head = readHead(full);
        if (hasManagedMarker(head)) continue;
        const name = agentFileName(head);
        if (name) found.push({ path: rel, name });
      } catch {
        // Unreadable: it cannot be judged, so it is not counted.
      }
    }
  };
  const top = lstatSync(root, { throwIfNoEntry: false });
  if (top?.isDirectory() && !top.isSymbolicLink()) walk(root, AGENTS_DIR);
  return found;
}

export interface OwnedContext {
  /** Hash ACC stored for this path, or undefined when there is no row. */
  priorHash: string | undefined;
  tracked: boolean;
  /** Replace a hand-edited file that still carries the marker (`--force-agents`). */
  force: boolean;
  unmanaged: readonly ScannedAgent[];
}

/** What a sync does with one file of `ownership: 'marker'`. See the table in `.agents/specs/acc-role-presets/spec.md` §3.5. */
export function decideOwned(repo: string, file: OutputFile, context: OwnedContext): OwnedDecision {
  if (context.tracked) return { status: 'tracked-skipped', actual: null, drifted: false };
  let destination: string;
  try {
    destination = joinInside(repo, file.path, { linkLeaf: true });
  } catch {
    return { status: 'kept-unmanaged', actual: null, drifted: false, note: 'the path leaves the repository' };
  }
  const stat = lstatSync(destination, { throwIfNoEntry: false });
  const wanted = agentFileName(file.content);
  const conflict = wanted ? context.unmanaged.find((item) => item.name === wanted && item.path !== file.path.replace(/\\/g, '/')) : undefined;
  const conflictNote = conflict ? `${conflict.path} already declares the name ${wanted}` : undefined;
  if (!stat) {
    return conflict
      ? { status: 'name-conflict', actual: null, drifted: false, ...(conflictNote ? { note: conflictNote } : {}) }
      : { status: 'managed', actual: null, drifted: false };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return { status: 'kept-unmanaged', actual: null, drifted: false, note: 'not a regular file' };
  const text = readFileSync(destination, 'utf8');
  const actual = contentHash(text);
  const marked = hasManagedMarker(text);
  if (context.priorHash !== undefined) {
    if (actual === context.priorHash) {
      return conflict
        ? { status: 'name-conflict', actual, drifted: false, ...(conflictNote ? { note: conflictNote } : {}) }
        : { status: 'managed', actual, drifted: false };
    }
    return context.force && marked ? { status: 'managed', actual, drifted: true } : { status: 'kept-modified', actual, drifted: true };
  }
  if (!marked) return { status: 'kept-unmanaged', actual, drifted: false, note: 'a file you wrote is already there' };
  if (actual === contentHash(file.content)) return { status: 'managed', actual, drifted: false };
  return context.force ? { status: 'managed', actual, drifted: true } : { status: 'kept-modified', actual, drifted: true };
}

/** Removal check: delete only an intact file (stored hash still matches) that still carries the marker. */
export function ownedRemovable(destination: string, rowHash: string): boolean {
  const stat = lstatSync(destination, { throwIfNoEntry: false });
  if (!stat) return true;
  if (stat.isSymbolicLink() || !stat.isFile()) return false;
  const text = readFileSync(destination, 'utf8');
  return contentHash(text) === rowHash && hasManagedMarker(text);
}
