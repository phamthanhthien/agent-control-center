import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { contentHash, joinInside, linkTargetFor, sameLinkTarget, type OutputFile } from '@acc/core';

export type LinkOutcome = 'linked' | 'unchanged' | 'copied' | 'kept-modified';
export type SymlinkFn = (target: string, file: string, type?: 'file' | 'dir' | 'junction') => void;

/** What `.acc/manifest.json` remembers about each pointer ACC made. */
export interface ManifestEntry {
  kind: 'link' | 'copy';
  target: string;
}

export interface Manifest {
  version: 1;
  link: 'auto' | 'copy';
  entries: Record<string, ManifestEntry>;
}

export const MANIFEST_PATH = '.acc/manifest.json';

export function readManifest(repo: string): Manifest {
  try {
    const parsed = JSON.parse(readFileSync(joinInside(repo, MANIFEST_PATH), 'utf8')) as Partial<Manifest>;
    if (parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object')
      return { version: 1, link: parsed.link === 'copy' ? 'copy' : 'auto', entries: parsed.entries };
  } catch {
    // Missing or unreadable: start empty.
  }
  return { version: 1, link: 'auto', entries: {} };
}

export function manifestText(manifest: Manifest): string {
  const entries = Object.fromEntries(Object.entries(manifest.entries).sort(([a], [b]) => a.localeCompare(b)));
  return `${JSON.stringify({ ...manifest, entries }, null, 2)}\n`;
}

/** The link target as it is written to disk: relative inside the repo, or an absolute path for machine installs. */
export function linkTargetText(file: OutputFile): string {
  if (!file.linkTo) return '';
  return file.linkAbsolute ? file.linkTo : linkTargetFor(file.path, file.linkTo);
}

export type LinkState = { kind: 'absent' } | { kind: 'link'; target: string; intact: boolean } | { kind: 'file'; content: string } | { kind: 'dir' };

export function inspectLink(repo: string, file: OutputFile): LinkState {
  const destination = joinInside(repo, file.path, { linkLeaf: true });
  let stat;
  try {
    stat = lstatSync(destination);
  } catch {
    return { kind: 'absent' };
  }
  if (stat.isSymbolicLink()) {
    const target = readlinkSync(destination);
    return { kind: 'link', target, intact: sameLinkTarget(destination, target, linkTargetText(file)) };
  }
  if (stat.isDirectory()) return { kind: 'dir' };
  return { kind: 'file', content: readFileSync(destination, 'utf8') };
}

/** Hash stored for a pointer: the source content for a file link, the target text for a directory link. */
export function linkHash(file: OutputFile): string {
  return contentHash(file.linkKind === 'dir' ? `link:${linkTargetText(file)}` : file.content);
}

function sourcePath(repo: string, file: OutputFile): string {
  return file.linkAbsolute ? (file.linkTo as string) : joinInside(repo, file.linkTo as string);
}

function copyOf(repo: string, file: OutputFile, destination: string): void {
  if (file.linkKind === 'dir') {
    rmSync(destination, { recursive: true, force: true });
    cpSync(sourcePath(repo, file), destination, { recursive: true });
    return;
  }
  mkdirSync(path.dirname(destination), { recursive: true });
  writeFileSync(destination, file.content);
}

/**
 * Make `file.path` point at its source. A link that already points there is left alone. A real file is replaced only
 * when `replaceable` says it is ours (its content is what ACC wrote before, or the new source content): the caller
 * decides, this function never overwrites anything else.
 * When a symlink cannot be made (EPERM/EACCES, or mode `copy`) a copy is written instead and the outcome is `copied`.
 */
export function applyLink(
  repo: string,
  file: OutputFile,
  state: LinkState,
  options: { mode: 'auto' | 'copy'; symlink?: SymlinkFn; replaceable: boolean }
): LinkOutcome {
  const destination = joinInside(repo, file.path, { linkLeaf: true });
  if (state.kind === 'link' && state.intact) return 'unchanged';
  if ((state.kind === 'file' || state.kind === 'dir') && !options.replaceable) return 'kept-modified';
  if (options.mode === 'copy') {
    if (state.kind === 'link') rmSync(destination, { force: true });
    copyOf(repo, file, destination);
    return 'copied';
  }
  mkdirSync(path.dirname(destination), { recursive: true });
  if (state.kind !== 'absent') rmSync(destination, { recursive: true, force: true });
  try {
    const link = options.symlink ?? ((target, at, type) => symlinkSync(target, at, type));
    // On Windows a folder link is a junction (no developer mode needed). Node stores it as an absolute path, so
    // readlink gives that back instead of the relative text: sameLinkTarget compares both by where they point.
    link(linkTargetText(file), destination, file.linkKind === 'dir' ? (process.platform === 'win32' ? 'junction' : 'dir') : 'file');
    return 'linked';
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EPERM' && code !== 'EACCES' && code !== 'ENOTSUP') throw error;
    copyOf(repo, file, destination);
    return 'copied';
  }
}

/** True when a pointer on disk is intact: the right link, or (copy mode) a file with the source content. */
export function pointerStatus(repo: string, file: { path: string; hash: string }, entry: ManifestEntry | undefined): 'managed' | 'drift' | 'missing' {
  const destination = joinInside(repo, file.path, { linkLeaf: true });
  let stat;
  try {
    stat = lstatSync(destination);
  } catch {
    return 'missing';
  }
  if (entry?.kind === 'link') return stat.isSymbolicLink() && sameLinkTarget(destination, readlinkSync(destination), entry.target) ? 'managed' : 'drift';
  if (stat.isSymbolicLink() || stat.isDirectory()) return stat.isDirectory() && existsSync(destination) ? 'managed' : 'drift';
  return contentHash(readFileSync(destination, 'utf8')) === file.hash ? 'managed' : 'drift';
}
