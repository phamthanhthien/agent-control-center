import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { EXCLUDE_BEGIN, EXCLUDE_END, contentHash, removeAccHooks, type HooksFormat } from '@acc/core';
import {
  archiveWorkspace,
  closeDatabase,
  openDatabase,
  purgeTrash,
  readTrash,
  setWorkspaceDisabled,
  undeleteWorkspace,
  writeContentRoots,
  writeHandoffFiles,
  writeMemoryInjectFiles,
  type TrashEntry,
} from '@acc/db';
import { uninstallHooks } from '../hooks/hooks.js';
import { MCP_KEY, OLD_MCP_KEY, accHome, writeAtomic } from './engine.js';
import { MANIFEST_PATH, readManifest } from './links.js';

/*
 * `acc workspace disable|enable|delete|undelete|deleted`. Disable keeps everything and makes sync skip the repo.
 * Delete removes the files ACC wrote into the repo, takes the repo out of every hook file, and moves its data to the
 * trash for 30 days (packages/db/src/registry/trash.ts); undelete brings the data back (run `acc sync` for the files).
 */

export interface WorkspaceRow {
  id: string;
  path: string;
  delivery: 'local' | 'commit';
  disabledAt: string | null;
}

export interface RemovedFile {
  path: string;
  result: 'deleted' | 'restored' | 'cleaned' | 'kept-modified' | 'missing';
}

export interface DeleteResult {
  id: string;
  files: RemovedFile[];
  hooks: number;
  trash: TrashEntry;
  /** False when the repo folder is gone, so nothing on disk could be cleaned. */
  repoFound: boolean;
}

function dbFile(): string {
  return path.join(accHome(), 'acc.db');
}

export function readWorkspace(id: string): WorkspaceRow | null {
  if (!existsSync(dbFile())) return null;
  const db = openDatabase(dbFile());
  try {
    const row = db.$sqlite.prepare('SELECT id, path, delivery, disabled_at AS disabledAt FROM workspaces WHERE id = ?').get(id) as
      { id: string; path: string; delivery: string; disabledAt: string | null } | undefined;
    if (!row) return null;
    return { id: row.id, path: row.path, delivery: row.delivery === 'commit' ? 'commit' : 'local', disabledAt: row.disabledAt };
  } finally {
    closeDatabase(db);
  }
}

export function setDisabled(id: string, disabled: boolean): WorkspaceRow {
  const db = openDatabase(dbFile());
  try {
    setWorkspaceDisabled(db, id, disabled);
  } finally {
    closeDatabase(db);
  }
  return readWorkspace(id)!;
}

/** True when a sync of this repo should be refused because the owner turned it off. */
export function disabledWorkspaceAt(repo: string): WorkspaceRow | null {
  if (!existsSync(dbFile())) return null;
  const db = openDatabase(dbFile());
  try {
    const rows = db.$sqlite.prepare('SELECT id, path, delivery, disabled_at AS disabledAt FROM workspaces WHERE disabled_at IS NOT NULL').all() as {
      id: string;
      path: string;
      delivery: string;
      disabledAt: string;
    }[];
    const want = path.resolve(repo);
    const hit = rows.find((row) => path.resolve(row.path) === want);
    return hit ? { id: hit.id, path: hit.path, delivery: hit.delivery === 'commit' ? 'commit' : 'local', disabledAt: hit.disabledAt } : null;
  } finally {
    closeDatabase(db);
  }
}

const MCP_FILES = new Set(['.cursor/mcp.json', '.kiro/settings/mcp.json', '.mcp.json']);
const TOML_BEGIN = '# >>> agent-control-center';
const TOML_END = '# <<< agent-control-center';
const REGION = /\n*<!-- acc:begin -->[\s\S]*?<!-- acc:end -->\n?/;

function hooksFormatOf(rel: string): HooksFormat | null {
  if (rel === '.cursor/hooks.json') return 'cursor-v1';
  if (rel.startsWith('.kiro/hooks/') && rel.endsWith('.json')) return 'kiro-v1';
  if (rel === '.codex/hooks.json') return 'codex-hooks';
  if (rel === '.claude/settings.json' || rel === '.claude/settings.local.json') return 'claude-settings';
  return null;
}

function isAccServer(entry: unknown): boolean {
  const args = (entry as { args?: unknown })?.args;
  return Array.isArray(args) && args.includes('mcp') && args.includes('serve');
}

/** The file without ACC's part, or null when nothing of the owner's is left. Undefined: not a merged file. */
function withoutAcc(rel: string, text: string): string | null | undefined {
  const format = hooksFormatOf(rel);
  if (format) {
    let rest: string | null;
    try {
      rest = removeAccHooks(text, format);
    } catch {
      return undefined;
    }
    // Claude settings also carry ACC's MCP enablement and the owner's own keys; only an empty object goes.
    if (rest !== null && format === 'claude-settings') {
      try {
        if (Object.keys(JSON.parse(rest) as object).length === 0) return null;
      } catch {
        // Keep what is there.
      }
    }
    return rest;
  }
  if (MCP_FILES.has(rel)) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return undefined;
    }
    const servers = (parsed.mcpServers ?? {}) as Record<string, unknown>;
    delete servers[MCP_KEY];
    if (isAccServer(servers[OLD_MCP_KEY])) delete servers[OLD_MCP_KEY];
    if (Object.keys(servers).length === 0) delete parsed.mcpServers;
    else parsed.mcpServers = servers;
    return Object.keys(parsed).length === 0 ? null : `${JSON.stringify(parsed, null, 2)}\n`;
  }
  if (rel.endsWith('.toml') && text.includes(TOML_BEGIN)) {
    const begin = text.indexOf(TOML_BEGIN);
    const end = text.indexOf(TOML_END, begin);
    if (end < 0) return undefined;
    const rest = `${text.slice(0, begin)}${text.slice(end + TOML_END.length)}`.replace(/\n{3,}/g, '\n\n').trim();
    return rest ? `${rest}\n` : null;
  }
  if (REGION.test(text)) {
    const rest = text.replace(REGION, '\n').trim();
    return rest ? `${rest}\n` : null;
  }
  return undefined;
}

function dropEmptyDirs(repo: string, rel: string): void {
  let dir = path.dirname(path.join(repo, rel));
  const top = path.resolve(repo);
  while (path.resolve(dir).startsWith(`${top}${path.sep}`)) {
    try {
      if (readdirSync(dir).length > 0) return;
      rmdirSync(dir);
    } catch {
      return;
    }
    dir = path.dirname(dir);
  }
}

/**
 * Remove what ACC wrote into the repo: whole files ACC owns (unless edited by hand), ACC's part of shared files (hook
 * files, MCP configs, AGENTS.md region, Codex TOML region) and the `.git/info/exclude` block. User-level files are left
 * to `uninstallHooks`, which knows the other repos that share them.
 */
export function removeAccFiles(id: string, repo: string): RemovedFile[] {
  const db = openDatabase(dbFile());
  let rows: { path: string; hash: string; status: string; scope: string }[];
  try {
    rows = db.$sqlite.prepare('SELECT path, hash, status, scope FROM managed_files WHERE workspace_id = ?').all(id) as typeof rows;
  } finally {
    closeDatabase(db);
  }
  const out: RemovedFile[] = [];
  const manifest = readManifest(repo);
  for (const row of rows) {
    if (row.scope !== 'workspace' || row.status === 'tracked-skipped') continue;
    const file = path.join(repo, ...row.path.split('/'));
    const pointer = manifest.entries[row.path];
    if (pointer?.kind === 'link') {
      // A link ACC made: remove it when it still points where ACC put it. Never follow it.
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat) out.push({ path: row.path, result: 'missing' });
      else if (stat.isSymbolicLink() && readlinkSync(file) === pointer.target) {
        rmSync(file, { force: true });
        out.push({ path: row.path, result: 'deleted' });
        dropEmptyDirs(repo, row.path);
      } else out.push({ path: row.path, result: 'kept-modified' });
      continue;
    }
    if (!existsSync(file)) {
      out.push({ path: row.path, result: 'missing' });
      continue;
    }
    const text = readFileSync(file, 'utf8');
    const rest = withoutAcc(row.path, text);
    if (rest === undefined) {
      // A file only ACC writes. A hand edit stays.
      if (contentHash(text) !== row.hash) {
        out.push({ path: row.path, result: 'kept-modified' });
        continue;
      }
      rmSync(file, { force: true });
      out.push({ path: row.path, result: 'deleted' });
    } else if (rest === null) {
      rmSync(file, { force: true });
      out.push({ path: row.path, result: 'deleted' });
    } else {
      if (rest !== text) writeAtomic(file, rest);
      out.push({ path: row.path, result: 'cleaned' });
    }
    dropEmptyDirs(repo, row.path);
  }
  if (Object.keys(manifest.entries).length > 0 || existsSync(path.join(repo, MANIFEST_PATH))) {
    rmSync(path.join(repo, MANIFEST_PATH), { force: true });
    dropEmptyDirs(repo, MANIFEST_PATH);
  }
  const exclude = path.join(repo, '.git', 'info', 'exclude');
  if (existsSync(exclude)) {
    const text = readFileSync(exclude, 'utf8');
    const pattern = new RegExp(`\\n*${EXCLUDE_BEGIN}[\\s\\S]*?${EXCLUDE_END}\\n?`, 'm');
    if (pattern.test(text)) {
      const rest = text.replace(pattern, '\n').replace(/\s*$/, '');
      writeAtomic(exclude, rest ? `${rest}\n` : '');
      out.push({ path: '.git/info/exclude', result: 'cleaned' });
    }
  }
  return out;
}

/** Delete a workspace: clean the repo, take it out of the hook files, move its data to the trash. */
export function deleteWorkspace(id: string, now: Date = new Date()): DeleteResult {
  const row = readWorkspace(id);
  if (!row) throw new Error(`Unknown workspace: ${id}`);
  const repoFound = existsSync(row.path);
  const hooks = uninstallHooks({ workspaces: [{ id: row.id, path: row.path, delivery: row.delivery }] });
  const files = repoFound ? removeAccFiles(row.id, row.path) : [];
  const db = openDatabase(dbFile());
  let trash: TrashEntry;
  try {
    trash = archiveWorkspace(db, accHome(), row.id, now);
    refreshHookFiles(db);
  } finally {
    closeDatabase(db);
  }
  return { id: row.id, files, hooks: hooks.length, trash, repoFound };
}

/** Bring a deleted workspace back. Its repo files come back with the next `acc sync`. */
export function restoreDeletedWorkspace(id: string): TrashEntry {
  const db = openDatabase(dbFile());
  try {
    const entry = undeleteWorkspace(db, accHome(), id);
    refreshHookFiles(db);
    return entry;
  } finally {
    closeDatabase(db);
  }
}

export function deletedWorkspaces(): TrashEntry[] {
  purgeTrash(accHome());
  return readTrash(accHome());
}

/** The hot path reads these files instead of acc.db; rewrite them so the deleted repo drops out. */
function refreshHookFiles(db: ReturnType<typeof openDatabase>): void {
  for (const write of [() => writeContentRoots(db, accHome()), () => writeHandoffFiles(db, accHome()), () => writeMemoryInjectFiles(db, accHome())]) {
    try {
      write();
    } catch {
      // Rewritten by the next ingest.
    }
  }
}
