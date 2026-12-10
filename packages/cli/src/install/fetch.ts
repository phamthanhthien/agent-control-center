import { lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  DEFAULT_ARCHIVE_LIMITS,
  InstallError,
  readArchive,
  safeArchivePath,
  stripCommonRoot,
  type ArchiveFile,
  type ArchiveLimits,
  type DetectedInput,
} from '@acc/core';
import type { SourceInfo } from './ledger.js';

/*
 * Getting the bytes: GitHub tarballs and raw files over HTTPS (no credentials), or a local path. The three base URLs
 * can be replaced (`ACC_INSTALL_CODELOAD_URL`, `ACC_INSTALL_RAW_URL`, `ACC_INSTALL_API_URL`) so tests and the UI check
 * talk to a local fake server; plain HTTP is only accepted for loopback hosts.
 */

export interface FetchBases {
  codeload: string;
  raw: string;
  api: string;
}

export const DEFAULT_BASES: FetchBases = {
  codeload: 'https://codeload.github.com',
  raw: 'https://raw.githubusercontent.com',
  api: 'https://api.github.com',
};

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface FetchContext {
  fetcher?: Fetcher;
  bases?: FetchBases;
  /** Largest download (compressed) in bytes. */
  maxDownload?: number;
  archive?: ArchiveLimits;
  /** Local paths are read only when the caller says so (the CLI does; the dashboard does not). */
  allowPath?: boolean;
  cwd?: string;
}

export const MAX_DOWNLOAD = 25 * 1024 * 1024;
const MAX_RAW = 1024 * 1024;
const TIMEOUT_MS = 30_000;

export function basesFromEnv(env: NodeJS.ProcessEnv = process.env): FetchBases {
  return {
    codeload: env.ACC_INSTALL_CODELOAD_URL || DEFAULT_BASES.codeload,
    raw: env.ACC_INSTALL_RAW_URL || DEFAULT_BASES.raw,
    api: env.ACC_INSTALL_API_URL || DEFAULT_BASES.api,
  };
}

function isLoopbackHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** Throws unless the URL is HTTPS, or HTTP to this machine. */
export function assertAllowedUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InstallError('fetch', `Not a valid URL: ${value}`);
  }
  if (url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname))) return url;
  throw new InstallError('fetch', `Only HTTPS links are allowed (got ${url.protocol}//${url.host}).`);
}

function defaultFetcher(): Fetcher {
  return (target, init) => fetch(target, init);
}

const STALE_SOCKET_CODES = new Set(['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET']);

function causeOf(error: unknown): { code?: string; message?: string } | undefined {
  const cause = error instanceof Error ? (error as Error & { cause?: unknown }).cause : undefined;
  return cause && typeof cause === 'object' ? (cause as { code?: string; message?: string }) : undefined;
}

function isStaleSocket(error: unknown): boolean {
  const code = causeOf(error)?.code;
  return code !== undefined && STALE_SOCKET_CODES.has(code);
}

/** The error message plus the underlying cause (code and message), which `fetch failed` alone hides. */
function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) return 'network error';
  const cause = causeOf(error);
  const detail = [cause?.code, cause?.message].filter((part) => part && !error.message.includes(part)).join(' ');
  return detail ? `${error.message} (${detail})` : error.message;
}

async function download(url: string, limit: number, context: FetchContext): Promise<Buffer> {
  assertAllowedUrl(url);
  const fetcher = context.fetcher ?? defaultFetcher();
  let response: Response;
  for (let attempt = 0; ; attempt++) {
    try {
      response = await fetcher(url, { redirect: 'follow', headers: { 'user-agent': 'acc-install', accept: '*/*' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      break;
    } catch (error) {
      // A pooled keep-alive socket the server already closed fails with a reset before any byte arrives; a GET is safe to repeat once.
      if (attempt === 0 && isStaleSocket(error)) continue;
      throw new InstallError('fetch', `Could not download ${url}: ${describeNetworkError(error)}`);
    }
  }
  if (response.url) assertAllowedUrl(response.url);
  if (response.status === 404) throw new InstallError('fetch', `Not found (404): ${url}`);
  if (!response.ok) throw new InstallError('fetch', `Download failed (${response.status}) for ${url}`);
  const declared = Number(response.headers.get('content-length') ?? 0);
  const tooLarge = new InstallError('too-large', `The download is larger than ${Math.round((limit / 1024 / 1024) * 10) / 10} MB.`);
  if (declared > limit) throw tooLarge;
  const reader = response.body?.getReader();
  if (!reader) {
    const whole = Buffer.from(await response.arrayBuffer());
    if (whole.length > limit) throw tooLarge;
    return whole;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw tooLarge;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

const segments = (value: string): string => value.split('/').map(encodeURIComponent).join('/');

/** The commit a ref points at, or undefined when the API cannot say (offline, rate limit). */
export async function latestCommit(owner: string, repo: string, ref: string | undefined, context: FetchContext = {}): Promise<string | undefined> {
  const bases = context.bases ?? basesFromEnv();
  const fetcher = context.fetcher ?? defaultFetcher();
  try {
    const url = `${bases.api}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${segments(ref ?? 'HEAD')}`;
    assertAllowedUrl(url);
    const response = await fetcher(url, {
      headers: { accept: 'application/vnd.github.sha', 'user-agent': 'acc-install' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return undefined;
    const text = (await response.text()).trim();
    return /^[0-9a-f]{40}$/i.test(text) ? text.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

export interface Fetched {
  files: ArchiveFile[];
  source: SourceInfo;
  subpath?: string;
  notes: string[];
}

const sha = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex').slice(0, 16);

export function hashFiles(files: readonly ArchiveFile[]): string {
  const hash = createHash('sha256');
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) hash.update(file.path).update('\0').update(file.data).update('\0');
  return hash.digest('hex').slice(0, 16);
}

const skippedNotes = (archive: { skipped: { path: string; reason: string }[] }): string[] =>
  archive.skipped.map((item) => `${item.path}: ${item.reason}, left out.`);

function readTree(dir: string, limits: ArchiveLimits): { files: ArchiveFile[]; notes: string[] } {
  const files: ArchiveFile[] = [];
  const notes: string[] = [];
  let total = 0;
  const walk = (current: string, relative: string): void => {
    for (const name of readdirSync(current).sort()) {
      if (name === 'node_modules' || name === '.git') continue;
      const full = path.join(current, name);
      const rel = relative ? `${relative}/${name}` : name;
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) {
        notes.push(`${rel}: symlink, left out.`);
        continue;
      }
      if (stat.isDirectory()) walk(full, rel);
      else if (stat.isFile()) {
        total += stat.size;
        if (files.length >= limits.maxEntries) throw new InstallError('too-many-files', `The folder has more than ${limits.maxEntries} files.`);
        if (total > limits.maxArchiveBytes) throw new InstallError('too-large', 'The folder is too large.');
        files.push({ path: rel, data: readFileSync(full) });
      }
    }
  };
  walk(dir, '');
  return { files, notes };
}

async function fromGithub(input: Extract<DetectedInput, { type: 'github' }>, context: FetchContext): Promise<Fetched> {
  const bases = context.bases ?? basesFromEnv();
  const ref = input.ref ?? 'HEAD';
  const url = `${bases.codeload}/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/tar.gz/${segments(ref)}`;
  const buffer = await download(url, context.maxDownload ?? MAX_DOWNLOAD, context);
  const archive = readArchive(buffer, context.archive ?? DEFAULT_ARCHIVE_LIMITS);
  const fromHeader = archive.comment && /^[0-9a-f]{40}$/i.test(archive.comment) ? archive.comment.toLowerCase() : undefined;
  const commit = fromHeader ?? (await latestCommit(input.owner, input.repo, input.ref, context));
  return {
    files: stripCommonRoot(archive.files),
    source: {
      type: 'github',
      label: `${input.owner}/${input.repo}`,
      url: `https://github.com/${input.owner}/${input.repo}`,
      owner: input.owner,
      repo: input.repo,
      ...(input.ref ? { ref: input.ref } : {}),
      ...(input.subpath ? { subpath: input.subpath } : {}),
      ...(commit ? { commit } : {}),
    },
    ...(input.subpath ? { subpath: input.subpath } : {}),
    notes: skippedNotes(archive),
  };
}

async function fromRaw(input: Extract<DetectedInput, { type: 'raw' }>, context: FetchContext): Promise<Fetched> {
  const bases = context.bases ?? basesFromEnv();
  // A GitHub raw link is fetched from the configured raw base, so a fake server can answer it.
  const github = 'https://raw.githubusercontent.com/';
  const url = input.url.startsWith(github) ? `${bases.raw}/${input.url.slice(github.length)}` : input.url;
  const buffer = await download(url, MAX_RAW, context);
  const commit = input.repo ? await latestCommit(input.repo.owner, input.repo.repo, input.repo.ref, context) : undefined;
  const label = input.repo ? `${input.repo.owner}/${input.repo.repo}` : new URL(input.url).host;
  return {
    files: [{ path: input.name, data: buffer }],
    source: {
      type: 'raw',
      label,
      url: input.url,
      ...(input.repo ? { owner: input.repo.owner, repo: input.repo.repo, ref: input.repo.ref } : {}),
      hash: sha(buffer),
      ...(commit ? { commit } : {}),
    },
    notes: [],
  };
}

function fromPath(input: Extract<DetectedInput, { type: 'path' }>, context: FetchContext): Fetched {
  if (!context.allowPath) throw new InstallError('invalid', 'Local paths are only accepted on the command line.');
  const expanded = input.path.startsWith('~/') ? path.join(homedir(), input.path.slice(2)) : input.path;
  const full = path.resolve(context.cwd ?? process.cwd(), expanded);
  let stat;
  try {
    stat = statSync(full);
  } catch {
    throw new InstallError('fetch', `No such file or folder: ${full}`);
  }
  const limits = context.archive ?? DEFAULT_ARCHIVE_LIMITS;
  const label = path.basename(full);
  if (stat.isDirectory()) {
    const tree = readTree(full, limits);
    return { files: tree.files, source: { type: 'path', label, url: full, hash: hashFiles(tree.files) }, notes: tree.notes };
  }
  const buffer = readFileSync(full);
  if (/\.(zip|tgz|tar\.gz)$/i.test(full)) {
    const archive = readArchive(buffer, limits);
    const files = stripCommonRoot(archive.files);
    return { files, source: { type: 'path', label, url: full, hash: hashFiles(files) }, notes: skippedNotes(archive) };
  }
  return { files: [{ path: path.basename(full), data: buffer }], source: { type: 'path', label, url: full, hash: sha(buffer) }, notes: [] };
}

/** Fetches the files behind a detected GitHub, raw or path input. */
export async function fetchSource(input: DetectedInput, context: FetchContext = {}): Promise<Fetched> {
  if (input.type === 'github') return fromGithub(input, context);
  if (input.type === 'raw') return fromRaw(input, context);
  if (input.type === 'path') return fromPath(input, context);
  throw new InstallError('invalid', 'This input has nothing to download.');
}

/** Files dropped in the browser: one .zip or .tar.gz, or loose files with relative paths. */
export function fromUpload(files: { name: string; data: Buffer }[], limits: ArchiveLimits = DEFAULT_ARCHIVE_LIMITS): Fetched {
  const first = files[0];
  if (!first) throw new InstallError('no-content', 'Nothing was dropped.');
  if (files.length === 1 && /\.(zip|tgz|tar\.gz)$/i.test(first.name)) {
    const archive = readArchive(first.data, limits);
    const stripped = stripCommonRoot(archive.files);
    return { files: stripped, source: { type: 'upload', label: path.basename(first.name), hash: hashFiles(stripped) }, notes: skippedNotes(archive) };
  }
  if (files.length > limits.maxEntries) throw new InstallError('too-many-files', `More than ${limits.maxEntries} files were dropped.`);
  let total = 0;
  const list: ArchiveFile[] = [];
  for (const file of files) {
    total += file.data.length;
    if (total > limits.maxArchiveBytes) throw new InstallError('too-large', 'The dropped files are too large.');
    list.push({ path: safeArchivePath(file.name.replace(/\\/g, '/')), data: file.data });
  }
  // The top folder is kept: it names a skill that has no `name` in its frontmatter.
  const label = list.length === 1 ? (list[0]?.path ?? 'upload') : (list[0]?.path.split('/')[0] ?? 'upload');
  return { files: list, source: { type: 'upload', label, hash: hashFiles(list) }, notes: [] };
}
