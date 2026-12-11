import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, cpSync, statSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { joinInside, libraryDir, resolvePathInside, type McpServer } from '@acc/core';
import type { InstallKind, LoadMode } from '@acc/core';

/*
 * The install ledger (`<ACC_HOME>/library/installed.json`) and the library trash (`<ACC_HOME>/library-trash/`).
 * Provenance lives in the ledger, not in the frontmatter, because the registry schemas are strict.
 */

export const LIBRARY_TRASH_DAYS = 30;

export interface SourceInfo {
  type: 'github' | 'raw' | 'npx' | 'mcp-json' | 'path' | 'upload';
  /** Short text for the list: `acme/skills`, a host, `npx ...`. */
  label: string;
  url?: string;
  owner?: string;
  repo?: string;
  ref?: string;
  subpath?: string;
  /** Upstream commit the content came from (GitHub). */
  commit?: string;
  /** Hash of the fetched bytes: the version marker of a raw file or a local path. */
  hash?: string;
}

export type InstallScope = { type: 'global' } | { type: 'workspaces'; ids: string[] };

export interface LedgerEntry {
  key: string;
  kind: InstallKind;
  id: string;
  title: string;
  description: string;
  scope: InstallScope;
  loadMode: LoadMode;
  source: SourceInfo;
  installedAt: string;
  updatedAt?: string;
  /** Key the item had in its source (before a rename), and the folder or file it came from. Used to find it again on update. */
  sourceKey?: string;
  origin?: string;
  /** Hash of the installed canonical text; a hand edit makes it differ. */
  contentHash: string;
  tokens: number;
  /** Paths relative to the library folder. */
  paths: string[];
  /** Last upstream check. */
  check?: { at: string; upstream?: string; updateAvailable: boolean; error?: string };
}

interface LedgerFile {
  version: 1;
  items: LedgerEntry[];
}

export function ledgerPath(home: string): string {
  return path.join(libraryOf(home), 'installed.json');
}

export function libraryOf(home: string): string {
  return libraryDir({ ACC_HOME: home });
}

export function entryKey(kind: InstallKind, id: string): string {
  return `${kind}:${id}`;
}

export function readLedger(home: string): LedgerEntry[] {
  try {
    const parsed = JSON.parse(readFileSync(ledgerPath(home), 'utf8')) as Partial<LedgerFile>;
    return Array.isArray(parsed.items) ? parsed.items : [];
  } catch {
    return [];
  }
}

export function writeLedger(home: string, items: LedgerEntry[]): void {
  const file = ledgerPath(home);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ version: 1, items } satisfies LedgerFile, null, 1)}\n`);
  renameSync(temporary, file);
}

export function upsertLedger(home: string, entry: LedgerEntry): void {
  const items = readLedger(home).filter((item) => item.key !== entry.key);
  writeLedger(
    home,
    [...items, entry].sort((a, b) => a.key.localeCompare(b.key))
  );
}

export function removeFromLedger(home: string, key: string): void {
  writeLedger(
    home,
    readLedger(home).filter((item) => item.key !== key)
  );
}

/** Library-relative paths the item owns on disk (an MCP server lives in a shared YAML file, so it owns none). */
export function itemPaths(kind: InstallKind, id: string): string[] {
  if (kind === 'skill') return [`skills/${id}`];
  if (kind === 'rule') return [`rules/${id}.md`];
  if (kind === 'prompt') return [`prompts/${id}.md`];
  return [];
}

export function mcpFile(home: string): string {
  return path.join(libraryOf(home), 'mcp', 'servers.yaml');
}

export function readInstalledServers(home: string): Record<string, Omit<McpServer, 'id'>> {
  try {
    const raw = parseYaml(readFileSync(mcpFile(home), 'utf8')) as { servers?: Record<string, Omit<McpServer, 'id'>> } | null;
    return raw?.servers ?? {};
  } catch {
    return {};
  }
}

export function writeInstalledServers(home: string, servers: Record<string, Omit<McpServer, 'id'>>): void {
  const file = mcpFile(home);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, stringifyYaml({ servers }, { lineWidth: 0 }));
  renameSync(temporary, file);
}

/** True when the library holds this item (a file, a folder or an MCP entry). */
export function libraryHas(home: string, kind: InstallKind, id: string): boolean {
  if (kind === 'mcp') return id in readInstalledServers(home);
  return itemPaths(kind, id).some((relative) => existsSync(path.join(libraryOf(home), relative)));
}

// ---- trash ----

export interface TrashItem {
  id: string;
  key: string;
  kind: InstallKind;
  itemId: string;
  title: string;
  deletedAt: string;
  purgeAfter: string;
  reason: 'removed' | 'replaced' | 'updated';
  source: SourceInfo;
}

interface TrashRecord {
  entry: LedgerEntry;
  server?: Omit<McpServer, 'id'>;
  deletedAt: string;
  reason: TrashItem['reason'];
}

export function libraryTrashDir(home: string): string {
  return path.join(home, 'library-trash');
}

/** The folder of one trash entry. `id` comes from a request or a directory listing, so it must stay inside the trash. */
function trashEntryDir(home: string, id: string): string {
  return resolvePathInside(libraryTrashDir(home), id);
}

function stamp(now: Date): string {
  return now.toISOString().replace(/[-:.]/g, '').replace('T', '-').slice(0, 18);
}

/** Moves the files of an item and its ledger entry into the trash. Returns the trash id. */
export function moveToTrash(home: string, entry: LedgerEntry, reason: TrashItem['reason'], now: Date = new Date()): string {
  const id = `${stamp(now)}-${entry.kind}-${entry.id}`;
  const dir = trashEntryDir(home, id);
  mkdirSync(path.join(dir, 'payload'), { recursive: true });
  const record: TrashRecord = { entry, deletedAt: now.toISOString(), reason };
  if (entry.kind === 'mcp') {
    const servers = readInstalledServers(home);
    const server = servers[entry.id];
    if (server) record.server = server;
    delete servers[entry.id];
    writeInstalledServers(home, servers);
  } else {
    for (const relative of itemPaths(entry.kind, entry.id)) {
      const from = joinInside(libraryOf(home), relative);
      if (!existsSync(from)) continue;
      const to = joinInside(path.join(dir, 'payload'), relative);
      mkdirSync(path.dirname(to), { recursive: true });
      cpSync(from, to, { recursive: true });
      rmSync(from, { recursive: true, force: true });
    }
  }
  writeFileSync(path.join(dir, 'record.json'), `${JSON.stringify(record, null, 1)}\n`);
  removeFromLedger(home, entry.key);
  return id;
}

function readRecord(home: string, id: string): TrashRecord | null {
  try {
    return JSON.parse(readFileSync(path.join(trashEntryDir(home, id), 'record.json'), 'utf8')) as TrashRecord;
  } catch {
    return null;
  }
}

export function listLibraryTrash(home: string): TrashItem[] {
  const base = libraryTrashDir(home);
  if (!existsSync(base)) return [];
  const items: TrashItem[] = [];
  for (const id of readdirSync(base).sort().reverse()) {
    if (!statSync(path.join(base, id)).isDirectory()) continue;
    const record = readRecord(home, id);
    if (!record) continue;
    const purgeAfter = new Date(Date.parse(record.deletedAt) + LIBRARY_TRASH_DAYS * 86_400_000).toISOString();
    items.push({
      id,
      key: record.entry.key,
      kind: record.entry.kind,
      itemId: record.entry.id,
      title: record.entry.title,
      deletedAt: record.deletedAt,
      purgeAfter,
      reason: record.reason,
      source: record.entry.source,
    });
  }
  return items;
}

export class TrashError extends Error {}

/** Puts an item back. Fails when the same item exists again, so nothing is overwritten. */
export function restoreFromTrash(home: string, id: string, now: Date = new Date()): LedgerEntry {
  if (!/^[0-9a-z-]+$/.test(id)) throw new TrashError('Not a trash id.');
  const record = readRecord(home, id);
  if (!record) throw new TrashError(`Nothing in the trash with id ${id}.`);
  const purgeAt = Date.parse(record.deletedAt) + LIBRARY_TRASH_DAYS * 86_400_000;
  if (purgeAt <= now.getTime()) throw new TrashError('This item is older than 30 days and can no longer be restored.');
  const { entry } = record;
  if (libraryHas(home, entry.kind, entry.id) || readLedger(home).some((item) => item.key === entry.key)) {
    throw new TrashError(`${entry.key} exists again. Remove or rename it first, then restore.`);
  }
  if (entry.kind === 'mcp') {
    if (!record.server) throw new TrashError('The trash entry has no server to restore.');
    writeInstalledServers(home, { ...readInstalledServers(home), [entry.id]: record.server });
  } else {
    for (const relative of itemPaths(entry.kind, entry.id)) {
      const from = joinInside(path.join(trashEntryDir(home, id), 'payload'), relative);
      if (!existsSync(from)) continue;
      const to = joinInside(libraryOf(home), relative);
      mkdirSync(path.dirname(to), { recursive: true });
      cpSync(from, to, { recursive: true });
    }
  }
  upsertLedger(home, entry);
  rmSync(trashEntryDir(home, id), { recursive: true, force: true });
  return entry;
}

/** Deletes trash entries older than 30 days. Returns their ids. */
export function purgeLibraryTrash(home: string, now: Date = new Date(), all = false): string[] {
  const gone: string[] = [];
  for (const item of listLibraryTrash(home)) {
    if (all || Date.parse(item.purgeAfter) <= now.getTime()) {
      rmSync(trashEntryDir(home, item.id), { recursive: true, force: true });
      gone.push(item.id);
    }
  }
  return gone;
}
