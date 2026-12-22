import { appendFileSync, existsSync, lstatSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { HOME_MEMORY_DIR, HOME_MEMORY_GLOBAL, joinInside, machineHomes, readHomeMemoryFiles, type HomeEntry } from '@acc/core';
import type { HomeMemoryFileInput, HomeMemorySyncResult, HomeProposeTarget } from '@acc/db';
import { cliDb, hasDatabase } from './cli-db.js';
import { accHome } from './engine.js';
import { printable, runGit } from './home-git.js';
import { readHomeSources, resolveHome, type HomeSource } from './home-match.js';

/*
 * `acc home memory propose|import` and the memory import that `acc home add` and `acc home pull` run (docs/design/home-repo.md
 * 6). The CLI reads and writes the files of the home; the database work is two named operations (cli-db-home.ts).
 */

/** Local workspaces that match a manifest of `source`: manifest id to workspace ids. Empty without a database. */
async function workspacesByManifest(source: HomeSource, sources: HomeSource[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  if (!hasDatabase(accHome())) return found;
  const { workspaces, homes } = await cliDb(accHome(), 'homeOverview', {});
  for (const workspace of workspaces.filter((item) => !item.disabled)) {
    const match = resolveHome(workspace.path, homes.find((row) => row.workspaceId === workspace.id) ?? null, sources).match;
    if (match?.entry.id !== source.entry.id) continue;
    found.set(match.manifest.id, [...(found.get(match.manifest.id) ?? []), workspace.id]);
  }
  return found;
}

export interface HomeMemoryImport {
  homeId: string;
  /** Null when the home has no memory files and there was nothing to do. */
  result: HomeMemorySyncResult | null;
  notes: string[];
}

/**
 * Imports the memory files of a home. A home without memory files and without a database does nothing. Memories of a repo
 * need a registered workspace that matches the manifest; lines for other repos wait until one does.
 */
export async function importHomeMemories(entry: HomeEntry, sources: HomeSource[] = readHomeSources()): Promise<HomeMemoryImport> {
  const out: HomeMemoryImport = { homeId: entry.id, result: null, notes: [] };
  const source = sources.find((item) => item.entry.id === entry.id);
  if (!source) {
    out.notes.push(`home ${entry.id} cannot be read, so its memories were not imported`);
    return out;
  }
  const read = readHomeMemoryFiles(entry.dir);
  if (read.files.length === 0 && read.skipped.length === 0 && !hasDatabase(accHome())) return out;
  const manifestIds = new Set(source.manifests.map((item) => item.manifest.id));
  const needsWorkspaces = read.files.some((file) => file.key !== HOME_MEMORY_GLOBAL);
  const matched = needsWorkspaces ? await workspacesByManifest(source, sources) : new Map<string, string[]>();
  const files: HomeMemoryFileInput[] = [];
  const untouched: string[] = [];
  for (const file of read.files) {
    if (file.key !== HOME_MEMORY_GLOBAL && !manifestIds.has(file.key)) {
      out.notes.push(`${file.file}: no manifest ${file.key} in workspaces/, so it is ignored`);
      untouched.push(file.key);
      continue;
    }
    files.push({ key: file.key, file: file.file, content: file.content, workspaces: file.key === HOME_MEMORY_GLOBAL ? [] : (matched.get(file.key) ?? []) });
  }
  for (const item of read.skipped) {
    out.notes.push(`${item.file}: not read: ${item.reason}`);
    untouched.push(path.basename(item.file, '.jsonl'));
  }
  out.result = await cliDb(accHome(), 'homeMemorySync', { input: { homeId: entry.id, files, untouched } });
  return out;
}

const MAX_NOTES = 10;

/** One block of text for the result of an import. Empty when nothing happened and `always` is false. */
export function formatHomeMemoryImport(report: HomeMemoryImport, always = false): string {
  const result = report.result;
  const lines: string[] = [];
  if (result) {
    const quiet = result.created + result.removed + result.waiting === 0 && result.warnings.length === 0 && report.notes.length === 0;
    if (!quiet || always) {
      const parts = [`${result.created} added`, `${result.known} already known`, `${result.removed} removed`];
      if (result.waiting > 0) parts.push(`${result.waiting} waiting for a repo (acc sync <repo>, then acc home memory import ${report.homeId})`);
      lines.push(`memories of ${report.homeId}: ${parts.join(', ')}`);
    }
  } else if (always) lines.push(`memories of ${report.homeId}: no memory files`);
  const notes = [...report.notes, ...(result?.warnings ?? [])];
  for (const note of notes.slice(0, MAX_NOTES)) lines.push(`  warning: ${printable(note)}`);
  if (notes.length > MAX_NOTES) lines.push(`  ... and ${notes.length - MAX_NOTES} more`);
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

/** The import that follows `acc home add` and `acc home pull`: a failure is a note, never an error of the command. */
export async function importAfter(entry: HomeEntry): Promise<string> {
  try {
    return formatHomeMemoryImport(await importHomeMemories(entry));
  } catch (error) {
    return `memories of ${entry.id} were not imported: ${(error as Error).message}. Run acc home memory import ${entry.id} to try again.\n`;
  }
}

function pickHomes(id: string | undefined): HomeEntry[] {
  const homes = machineHomes();
  if (id) {
    const found = homes.find((item) => item.id === id);
    if (!found) throw new Error(`Unknown home: ${id}. See acc home list.`);
    return [found];
  }
  if (homes.length === 0) throw new Error('No homes. Add one with acc home add <path|git-url>.');
  return homes;
}

/** `acc home memory import [<id>]`. */
export async function importCommand(id: string | undefined): Promise<string> {
  const sources = readHomeSources();
  const out: string[] = [];
  for (const entry of pickHomes(id)) out.push(formatHomeMemoryImport(await importHomeMemories(entry, sources), true));
  return out.join('');
}

/** Appends lines to `memory/<key>.jsonl` of the home. The folder and the file must not be links. */
function appendToHome(dir: string, key: string, existing: string, lines: string[]): void {
  const folder = joinInside(dir, HOME_MEMORY_DIR);
  if (existsSync(folder)) {
    if (lstatSync(folder).isSymbolicLink() || !statSync(folder).isDirectory())
      throw new Error(`${folder} is not a plain folder, so nothing was written there.`);
  } else mkdirSync(folder);
  const file = joinInside(dir, `${HOME_MEMORY_DIR}/${key}.jsonl`);
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error(`${file} is a link, so nothing was written to it.`);
  appendFileSync(file, `${existing !== '' && !existing.endsWith('\n') ? '\n' : ''}${lines.join('\n')}\n`);
}

const clip = (text: string, max = 100): string => (text.length > max ? `${text.slice(0, max - 1)}.` : text);

export interface ProposeOptions {
  workspace?: string;
  global: boolean;
}

/** `acc home memory propose`. */
export async function proposeCommand(id: string | undefined, options: ProposeOptions): Promise<string> {
  const sources = readHomeSources();
  const picked = pickHomes(id);
  const out: string[] = [];
  let wanted: { id: string } | null = null;
  if (options.workspace) {
    if (!hasDatabase(accHome())) throw new Error(`Unknown workspace: ${options.workspace}. Register it first with acc sync <repo>.`);
    wanted = await cliDb(accHome(), 'workspaceResolve', { target: options.workspace });
    if (!wanted) throw new Error(`Unknown workspace: ${options.workspace}. Register it first with acc sync <repo>.`);
  }
  for (const entry of picked) {
    const source = sources.find((item) => item.entry.id === entry.id);
    if (!source) {
      out.push(`home ${entry.id} cannot be read: nothing proposed\n`);
      continue;
    }
    if ((source.config.memory?.publish ?? 'off') !== 'confirmed') {
      out.push(`home ${entry.id}: memory.publish is off in acc.home.yaml. Set it to confirmed to offer your memories\n`);
      continue;
    }
    if (!hasDatabase(accHome())) {
      out.push(`home ${entry.id}: no memories yet\n`);
      continue;
    }
    const read = readHomeMemoryFiles(entry.dir);
    const byManifest = await workspacesByManifest(source, sources);
    if (wanted && ![...byManifest.values()].some((ids) => ids.includes(wanted.id)))
      throw new Error(`Workspace ${wanted.id} matches no manifest of home ${entry.id}. See acc home status ${wanted.id}.`);
    const targets: HomeProposeTarget[] = [];
    const refused: string[] = [];
    const existingOf = (key: string): string | null => {
      if (read.skipped.some((item) => path.basename(item.file, '.jsonl') === key)) return null;
      return read.files.find((file) => file.key === key)?.content ?? '';
    };
    const consider = (key: string, workspaces: string[]): void => {
      const existing = existingOf(key);
      if (existing === null) refused.push(`${HOME_MEMORY_DIR}/${key}.jsonl could not be read, so nothing was added to it`);
      else targets.push({ key, workspaces, existing });
    };
    for (const [manifest, workspaces] of byManifest) {
      const chosen = wanted ? workspaces.filter((item) => item === wanted?.id) : workspaces;
      if (chosen.length > 0) consider(manifest, chosen);
    }
    if (options.global) consider(HOME_MEMORY_GLOBAL, []);
    const proposals = await cliDb(accHome(), 'homeMemoryPropose', { input: { homeId: entry.id, targets } });
    const lines = [...refused.map((note) => `  warning: ${note}`)];
    let total = 0;
    for (const proposal of proposals) {
      const existing = targets.find((item) => item.key === proposal.key)?.existing ?? '';
      appendToHome(entry.dir, proposal.key, existing, proposal.lines);
      total += proposal.lines.length;
      lines.push(`  ${HOME_MEMORY_DIR}/${proposal.key}.jsonl  +${proposal.lines.length}`);
      for (const memory of proposal.memories.slice(0, 20)) lines.push(`    [${memory.type}] ${clip(printable(memory.text))}`);
      if (proposal.memories.length > 20) lines.push(`    ... and ${proposal.memories.length - 20} more`);
    }
    if (total === 0) {
      out.push(
        `home ${entry.id}: nothing new to propose${options.global ? '' : ' (add --global for global memories)'}\n${lines.map((line) => `${line}\n`).join('')}`
      );
      continue;
    }
    out.push(`home ${entry.id}: wrote ${total} memor${total === 1 ? 'y' : 'ies'} into ${entry.dir}\n${lines.join('\n')}\n`);
    if (existsSync(path.join(entry.dir, '.git'))) {
      const diff = runGit(['diff', '--stat', '--', HOME_MEMORY_DIR], entry.dir);
      if (diff.status === 0 && diff.stdout.trim()) out.push(`${printable(diff.stdout).trimEnd()}\n`);
    }
    out.push('Review the files, then commit and open a pull request in your own tool. ACC never commits or pushes.\n');
  }
  return out.join('');
}
