import { spawnSync } from 'node:child_process';

/**
 * The only place ACC runs `git` for a home repo (docs/design/home-repo.md A4.3): `clone --depth 1`, `fetch`, `log`,
 * `diff --stat`, `merge --ff-only` and a few read-only queries. ACC never commits or pushes.
 */

const GIT_TIMEOUT_MS = 120_000;

export interface GitResult {
  status: number;
  stdout: string;
  stderr: string;
}

/** Runs git without a shell. A credential prompt cannot appear (`GIT_TERMINAL_PROMPT=0`) and `ext::` commands cannot run. */
export function runGit(args: string[], cwd?: string): GitResult {
  const result = spawnSync('git', args, {
    ...(cwd ? { cwd } : {}),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'file:git:http:https:ssh', LC_ALL: 'C' },
  });
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new Error('git was not found on PATH. Install git to clone or pull a home repo.');
    throw new Error(`git ${args[0] ?? ''} failed: ${result.error.message}`);
  }
  return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/** Runs git and returns trimmed stdout. A non-zero exit becomes an error that carries git's own message. */
export function git(args: string[], cwd?: string): string {
  const result = runGit(args, cwd);
  if (result.status !== 0) {
    const detail = result.stderr.trim().split(/\r?\n/).slice(-4).join(' ').trim();
    throw new Error(`git ${args[0] ?? ''} failed${detail ? `: ${detail}` : ''}`);
  }
  return result.stdout.trim();
}

/** A ref name that is safe to hand to git: no leading dash, no `..`, no control or glob characters. */
export function validRef(ref: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(ref) && !ref.includes('..') && !ref.endsWith('/') && !ref.endsWith('.lock');
}

/** True for a remote that carries a password or token in the URL. Those would be written to machine.yaml. */
export function urlHasSecret(url: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\/[^:/@\s]*:[^/@\s]*@/i.test(url);
}

/** Text from git or from a commit, made safe to print: control characters (terminal escapes) are dropped. */
export function printable(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}
