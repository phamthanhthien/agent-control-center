import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { isSensitivePath } from '@acc/hooks-runtime';
import { resolveInside } from './pathGuard.js';
import { WorktreeError, git, identityFallback, lines, repoRoot } from './worktree.js';

/*
 * What an agent changed in a folder, read from git: the files, their diffs, and the actions of the Changes panel (revert one
 * file, commit some). Everything runs `git` through execFile with an argument list (never a shell), and every path a caller
 * names is checked against the folder and against the list of changed files before git sees it.
 */

export type ChangeStatus = 'A' | 'M' | 'D' | 'R';

export interface ChangedFile {
  /** Path from the repository root, with `/` on every platform. */
  path: string;
  /** Where a renamed file came from. */
  oldPath?: string;
  status: ChangeStatus;
  /** Lines added and removed. Null for a binary file or one too big to count. */
  added: number | null;
  removed: number | null;
  binary: boolean;
  /** Not known to git yet. Shown as added; a revert deletes it. */
  untracked: boolean;
}

export const BIG_DIFF_LINES = 2000;
/** Untracked files above this size are not read to count lines. */
const COUNT_LIMIT_BYTES = 2 * 1024 * 1024;

const slash = (value: string): string => value.replace(/\\/g, '/');

/** Parse `git diff --name-status -z`: `M\0path\0`, and `R100\0old\0new\0` for a rename or copy. */
export function parseNameStatus(text: string): { status: ChangeStatus; path: string; oldPath?: string }[] {
  const parts = text.split('\0');
  const out: { status: ChangeStatus; path: string; oldPath?: string }[] = [];
  for (let i = 0; i < parts.length;) {
    const code = parts[i++] ?? '';
    if (!code) continue;
    const letter = code[0]!;
    if (letter === 'R' || letter === 'C') {
      const from = parts[i++] ?? '';
      const to = parts[i++] ?? '';
      // A copy is a new file as far as this panel goes.
      out.push(letter === 'R' ? { status: 'R', path: slash(to), oldPath: slash(from) } : { status: 'A', path: slash(to) });
    } else {
      const file = parts[i++] ?? '';
      const status: ChangeStatus = letter === 'A' ? 'A' : letter === 'D' ? 'D' : 'M';
      out.push({ status, path: slash(file) });
    }
  }
  return out;
}

/** Parse `git diff --numstat -z`: `added\tremoved\tpath\0`, and `added\tremoved\t\0old\0new\0` for a rename. `-` marks a binary file. */
export function parseNumstat(text: string): Map<string, { added: number | null; removed: number | null; binary: boolean }> {
  const parts = text.split('\0');
  const out = new Map<string, { added: number | null; removed: number | null; binary: boolean }>();
  for (let i = 0; i < parts.length;) {
    const head = parts[i++] ?? '';
    if (!head) continue;
    const [a, r, name] = head.split('\t');
    let file = name ?? '';
    if (file === '') {
      i += 1; // the old name of a rename
      file = parts[i++] ?? '';
    }
    const binary = a === '-' || r === '-';
    out.set(slash(file), { added: binary ? null : Number(a), removed: binary ? null : Number(r), binary });
  }
  return out;
}

/** Parse `git status --porcelain -z` into the paths that differ. A rename lists the new path first and the old one after it. */
export function parsePorcelain(text: string): string[] {
  const parts = text.split('\0');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i] ?? '';
    if (entry.length < 4) continue;
    const code = entry.slice(0, 2);
    out.push(slash(entry.slice(3)));
    if (code[0] === 'R' || code[0] === 'C' || code[1] === 'R' || code[1] === 'C') {
      i += 1;
      if (parts[i]) out.push(slash(parts[i]!));
    }
  }
  return out;
}

function looksBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, 8000).includes(0);
}

/** Lines of an untracked file, or null when it is binary or too big to read. */
function countUntracked(file: string): { added: number | null; binary: boolean } {
  try {
    if (statSync(file).size > COUNT_LIMIT_BYTES) return { added: null, binary: false };
    const buffer = readFileSync(file);
    if (looksBinary(buffer)) return { added: null, binary: true };
    const text = buffer.toString('utf8');
    if (!text) return { added: 0, binary: false };
    return { added: text.split('\n').length - (text.endsWith('\n') ? 1 : 0), binary: false };
  } catch {
    return { added: null, binary: false };
  }
}

export interface ChangeList {
  /** Repository root every `path` is relative to. */
  root: string;
  files: ChangedFile[];
}

const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '--no-textconv', '-M'];

/**
 * The files that differ from `base` (a commit, or `HEAD`), working tree included: commits made since, staged changes,
 * unstaged changes and untracked files. Sorted by path.
 */
export async function listChanges(input: { cwd: string; base: string }): Promise<ChangeList> {
  const root = await repoRoot(input.cwd);
  const [names, numbers, untracked] = await Promise.all([
    git(root, ['diff', ...DIFF_FLAGS, '--name-status', '-z', input.base, '--']),
    git(root, ['diff', ...DIFF_FLAGS, '--numstat', '-z', input.base, '--']),
    git(root, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]);
  const counts = parseNumstat(numbers);
  const files: ChangedFile[] = parseNameStatus(names).map((entry) => {
    const count = counts.get(entry.path) ?? { added: 0, removed: 0, binary: false };
    return { ...entry, ...count, untracked: false };
  });
  const known = new Set(files.map((f) => f.path));
  for (const raw of untracked.split('\0')) {
    const name = slash(raw);
    if (!name || known.has(name)) continue;
    const counted = countUntracked(path.join(root, name));
    files.push({ path: name, status: 'A', added: counted.added, removed: counted.added === null ? null : 0, binary: counted.binary, untracked: true });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { root, files };
}

export type FileDiff =
  | { kind: 'diff'; text: string }
  | { kind: 'binary' }
  /** The file looks like a secrets file (`.env`, keys): its text is only returned with `force`. */
  | { kind: 'sensitive' }
  /** Over `BIG_DIFF_LINES` changed lines: the caller asks again with `force` to get the text. */
  | { kind: 'large'; lines: number };

/** A unified diff for a file git does not track yet: all lines added. */
export function newFileDiff(file: string, text: string): string {
  const rows = text === '' ? [] : text.split('\n');
  const endsWithNewline = text.endsWith('\n');
  if (endsWithNewline) rows.pop();
  const head = `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n`;
  if (rows.length === 0) return head;
  return `${head}@@ -0,0 +1,${rows.length} @@\n${rows.map((row) => `+${row.replace(/\r$/, '')}`).join('\n')}\n${endsWithNewline ? '' : '\\ No newline at end of file\n'}`;
}

/** The entry of `file` in a fresh list, or an error when it has no changes (so a made-up path never reaches git). */
async function entryFor(input: { cwd: string; base: string; path: string }): Promise<{ list: ChangeList; entry: ChangedFile }> {
  const list = await listChanges(input);
  const wanted = slash(input.path);
  const entry = list.files.find((f) => f.path === wanted);
  if (!entry) throw new WorktreeError(`${wanted} has no changes`);
  resolveInside(list.root, wanted);
  return { list, entry };
}

/** The diff of one changed file against `base`. A binary or very large file returns a summary unless `force`. */
export async function fileDiff(input: { cwd: string; base: string; path: string; force?: boolean }): Promise<FileDiff> {
  const { list, entry } = await entryFor(input);
  if (entry.binary) return { kind: 'binary' };
  if (!input.force && isSensitivePath(entry.path)) return { kind: 'sensitive' };
  const size = (entry.added ?? 0) + (entry.removed ?? 0);
  if (!input.force && (size > BIG_DIFF_LINES || (entry.untracked && entry.added === null))) return { kind: 'large', lines: size };
  if (entry.untracked) return { kind: 'diff', text: newFileDiff(entry.path, readFileSync(path.join(list.root, entry.path), 'utf8')) };
  const paths = entry.oldPath ? [entry.oldPath, entry.path] : [entry.path];
  return { kind: 'diff', text: await git(list.root, ['diff', ...DIFF_FLAGS, '-U3', input.base, '--', ...paths]) };
}

/**
 * Put one file back to what it was at `base`: restore it (and its old name after a rename), or delete it when `base` did not
 * have it. Other files are not touched. The result is an uncommitted change against `HEAD` when commits were made since `base`.
 */
export async function revertFile(input: { cwd: string; base: string; path: string }): Promise<{ path: string; action: 'restored' | 'removed' }> {
  const { list, entry } = await entryFor(input);
  const target = resolveInside(list.root, entry.path);
  const remove = async () => {
    if (entry.untracked) rmSync(target, { force: true });
    else await git(list.root, ['rm', '-f', '-q', '--', entry.path]);
  };
  if (entry.status === 'A') {
    await remove();
    return { path: entry.path, action: 'removed' };
  }
  if (entry.status === 'R' && entry.oldPath) {
    resolveInside(list.root, entry.oldPath);
    await remove();
    await git(list.root, ['checkout', input.base, '--', entry.oldPath]);
    return { path: entry.path, action: 'restored' };
  }
  await git(list.root, ['checkout', input.base, '--', entry.path]);
  return { path: entry.path, action: 'restored' };
}

/* ------------------------------------------------------------------------------------------------ commit */

export const COMMIT_TYPES = ['build', 'ci', 'chore', 'docs', 'feat', 'fix', 'perf', 'refactor', 'revert', 'style', 'test'] as const;

export interface MessageCheck {
  ok: boolean;
  errors: string[];
  /** `commitlint` when the repo's own commitlint ran; `built-in` for the Conventional Commits check ACC does itself. */
  source: 'commitlint' | 'built-in';
}

/** ACC's own check, for a repo with no commitlint: `type(scope)!: Sentence-case subject`, header up to 100 characters. */
export function checkConventional(message: string): MessageCheck {
  const header = (message.split(/\r?\n/)[0] ?? '').trim();
  const errors: string[] = [];
  const match = /^([a-z]+)(\([^)]*\))?(!)?: (.*)$/.exec(header);
  if (!match) errors.push('The first line must look like "type: Subject" or "type(scope): Subject", for example "feat: Add changes panel"');
  else {
    const [, type, , , subject] = match;
    if (!(COMMIT_TYPES as readonly string[]).includes(type!)) errors.push(`The type "${type}" is not one of ${COMMIT_TYPES.join(', ')}`);
    if (!subject!.trim()) errors.push('The subject is empty');
    else {
      if (/^[a-z]/.test(subject!)) errors.push('The subject must start with a capital letter (Sentence case)');
      if (subject!.trimEnd().endsWith('.')) errors.push('The subject must not end with a full stop');
    }
  }
  if (header.length > 100) errors.push(`The first line is ${header.length} characters; the limit is 100`);
  const body = message.split(/\r?\n/).slice(1);
  if (body.length > 0 && body[0]!.trim() !== '') errors.push('Leave a blank line between the first line and the body');
  return { ok: errors.length === 0, errors, source: 'built-in' };
}

const CONFIG_NAMES = [
  'commitlint.config.js',
  'commitlint.config.cjs',
  'commitlint.config.mjs',
  'commitlint.config.ts',
  '.commitlintrc',
  '.commitlintrc.json',
  '.commitlintrc.yaml',
  '.commitlintrc.yml',
  '.commitlintrc.js',
  '.commitlintrc.cjs',
  '.commitlintrc.mjs',
  '.commitlintrc.ts',
];

/** The commitlint CLI script of a repo, when the repo has a commitlint config and has installed `@commitlint/cli`. Null otherwise. */
export function findCommitlint(root: string): string | null {
  let configured = CONFIG_NAMES.some((name) => existsSync(path.join(root, name)));
  if (!configured) {
    try {
      configured = 'commitlint' in (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as Record<string, unknown>);
    } catch {
      configured = false;
    }
  }
  if (!configured) return null;
  const pkg = path.join(root, 'node_modules', '@commitlint', 'cli');
  try {
    const bin = (JSON.parse(readFileSync(path.join(pkg, 'package.json'), 'utf8')) as { bin?: string | Record<string, string> }).bin;
    const rel = typeof bin === 'string' ? bin : bin?.commitlint;
    const script = rel ? path.join(pkg, rel) : null;
    return script && existsSync(script) ? script : null;
  } catch {
    return null;
  }
}

function runCommitlint(script: string, root: string, message: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, '--cwd', root], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    const timer = setTimeout(() => child.kill(), 60_000);
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
    child.once('error', (error) => {
      clearTimeout(timer);
      resolve({ code: 1, output: error.message });
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, output });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(message);
  });
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const stripAnsi = (text: string): string => text.replace(ANSI, '');

/** Lines of commitlint output that name a problem or a rule; the summary and the help link are left out. */
function problemLines(output: string): string[] {
  const keep = lines(stripAnsi(output)).filter((line) => /^\s*[✖✗×x]\s/.test(line) || /\[[a-z-]+\]\s*$/.test(line));
  return keep.length > 0 ? keep.map((line) => line.replace(/^\s*[✖✗×x]\s+/, '').trim()) : lines(stripAnsi(output)).slice(0, 6);
}

/**
 * Check a commit message the way the repo does: with its own commitlint when it has a config and the CLI installed, and with
 * ACC's built-in Conventional Commits check otherwise. The repo's commitlint config is the person's own code, the same trust as
 * the commit hooks git runs next.
 */
export async function checkCommitMessage(input: { cwd: string; message: string }): Promise<MessageCheck> {
  const message = input.message.trim();
  if (!message) return { ok: false, errors: ['The commit message is empty'], source: 'built-in' };
  const root = await repoRoot(input.cwd);
  const script = findCommitlint(root);
  if (!script) return checkConventional(message);
  const result = await runCommitlint(script, root, message);
  return result.code === 0 ? { ok: true, errors: [], source: 'commitlint' } : { ok: false, errors: problemLines(result.output), source: 'commitlint' };
}

export interface CommitResult {
  sha: string;
  subject: string;
}

/**
 * Commit exactly the listed files (a rename takes both names): stage them, then `git commit -- <files>`, which leaves
 * anything else that is staged out. The message is checked first; git's own hooks run as they always do, and their output comes
 * back as the error when one fails.
 */
export async function commitFiles(input: { cwd: string; paths: string[]; message: string; checked?: boolean }): Promise<CommitResult> {
  // A caller that has just run the check itself (to show its errors) passes `checked`, so the repo's commitlint runs once.
  if (!input.checked) {
    const check = await checkCommitMessage({ cwd: input.cwd, message: input.message });
    if (!check.ok) throw new WorktreeError(check.errors.join('\n'));
  }
  // What is still uncommitted is judged against HEAD: a change that was committed since `base` has nothing left to commit.
  const list = await listChanges({ cwd: input.cwd, base: 'HEAD' });
  const picked = new Set(input.paths.map(slash));
  const chosen = list.files.filter((f) => picked.has(f.path));
  if (chosen.length === 0) throw new WorktreeError('None of the selected files has uncommitted changes');
  const present = chosen.filter((f) => f.status !== 'D').map((f) => f.path);
  const gone = chosen.flatMap((f) => (f.status === 'D' ? [f.path] : f.oldPath ? [f.oldPath] : []));
  for (const name of [...present, ...gone]) resolveInside(list.root, name);
  if (present.length > 0) await git(list.root, ['add', '-A', '--', ...present]);
  if (gone.length > 0) await git(list.root, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', ...gone]);
  await git(list.root, [...(await identityFallback(list.root)), 'commit', '-m', input.message.trim(), '--', ...present, ...gone]);
  const sha = (await git(list.root, ['rev-parse', 'HEAD'])).trim();
  return { sha, subject: input.message.trim().split(/\r?\n/)[0]! };
}

/* ------------------------------------------------------------------------------------------------ suggestion */

const TEST_FILE = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[a-z0-9]+$/i;
const DOC_FILE = /(^|\/)docs?\/|\.(md|mdx)$/i;
const CI_FILE = /^\.github\/|^\.gitlab-ci|(^|\/)Jenkinsfile$/;
const CHORE_FILE = /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|tsconfig[^/]*\.json|\.[a-z]+rc[^/]*|[^/]+\.config\.[a-z]+|\.gitignore)$/;

const words = (name: string): string =>
  name
    .replace(/\.[^.]+$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_.]+/g, ' ')
    .trim()
    .toLowerCase();

/**
 * A Conventional Commit subject in Sentence case for these files: the type from where they live (docs, tests, config, CI,
 * otherwise `feat`), the verb from what happened to them, the object from the file name or the folder they share. A starting
 * point the person edits, never a judgement of what the change is.
 */
export function suggestSubject(files: Pick<ChangedFile, 'path' | 'status'>[]): string {
  if (files.length === 0) return '';
  const all = (test: (file: string) => boolean) => files.every((f) => test(f.path));
  const type = all((f) => CI_FILE.test(f))
    ? 'ci'
    : all((f) => TEST_FILE.test(f))
      ? 'test'
      : all((f) => DOC_FILE.test(f))
        ? 'docs'
        : all((f) => CHORE_FILE.test(f))
          ? 'chore'
          : 'feat';
  const verb = files.every((f) => f.status === 'A') ? 'Add' : files.every((f) => f.status === 'D') ? 'Remove' : 'Update';
  let object: string;
  if (files.length === 1) object = words(path.posix.basename(files[0]!.path)) || 'file';
  else {
    const dirs = [...new Set(files.map((f) => path.posix.dirname(f.path)))];
    const folder = dirs.length === 1 && dirs[0] !== '.' ? path.posix.basename(dirs[0]!) : '';
    object = folder ? `${files.length} files in ${folder}` : `${files.length} files`;
  }
  return `${type}: ${verb} ${object}`.slice(0, 100);
}

/* ------------------------------------------------------------------------------------------------ history, start */

export interface HistoryCommit {
  sha: string;
  short: string;
  author: string;
  at: string;
  subject: string;
}

/** Commits on the current branch since `base`, newest first. Empty when `base` is HEAD itself or does not resolve. */
export async function commitsSince(input: { cwd: string; base: string; limit?: number }): Promise<HistoryCommit[]> {
  const root = await repoRoot(input.cwd);
  let out: string;
  try {
    out = await git(root, ['log', `--max-count=${input.limit ?? 100}`, '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1e', `${input.base}..HEAD`, '--']);
  } catch {
    return [];
  }
  return out
    .split('\x1e')
    .map((record) => record.replace(/^\r?\n/, ''))
    .filter((record) => record.trim() !== '')
    .map((record) => {
      const [sha = '', short = '', author = '', at = '', subject = ''] = record.split('\x1f');
      return { sha, short, author, at, subject };
    });
}

/** The paths with uncommitted changes (untracked files included) under a folder, relative to the repository root. */
export async function dirtyPaths(cwd: string, trackedOnly = false): Promise<string[]> {
  const root = await repoRoot(cwd);
  return parsePorcelain(await git(root, ['status', '--porcelain', '-z', trackedOnly ? '--untracked-files=no' : '--untracked-files=all']));
}

/** What to remember when a session starts: HEAD and the files that are already changed. Null when the folder is not a git repository. */
export async function captureStart(cwd: string, trackedOnly = false): Promise<{ sha: string | null; dirty: string[] } | null> {
  try {
    const root = await repoRoot(cwd);
    let sha: string | null = null;
    try {
      sha = (await git(root, ['rev-parse', 'HEAD'])).trim() || null;
    } catch {
      // A repository with no commit yet has no HEAD.
    }
    return { sha, dirty: await dirtyPaths(cwd, trackedOnly) };
  } catch {
    return null;
  }
}
