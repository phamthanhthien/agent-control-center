import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';

/**
 * Build a `node <script>` shell command that works on both cmd.exe and sh.
 * The script is written once to a file named after its hash, so the command never needs nested quotes
 * and no source text is spliced into another program's code.
 */
export function nodeCmd(js: string): string {
  const hash = createHash('sha256').update(js).digest('hex').slice(0, 16);
  const dir = path.join(tmpdir(), 'acc-node-cmd');
  const file = path.join(dir, `${hash}.cjs`);
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, js, 'utf8');
  }
  return `${quoteShellArg(process.execPath)} ${quoteShellArg(file)}`;
}

/**
 * Quote a path for cmd.exe and POSIX sh when it contains spaces. A path that holds a quote, a backtick,
 * a line break (or `$` on POSIX) cannot be quoted the same way in both shells, so it is refused.
 */
export function quoteShellArg(value: string): string {
  const unsafe = process.platform === 'win32' ? /["`\r\n]/ : /["`$\r\n]/;
  if (unsafe.test(value)) throw new Error(`Cannot quote a path with shell metacharacters: ${JSON.stringify(value)}`);
  return /\s/.test(value) ? `"${value}"` : value;
}

/**
 * Compare two filesystem paths after resolving them.
 * On Windows the compare is case-insensitive.
 */
export function samePath(a: string, b: string): boolean {
  const left = resolvePath(a);
  const right = resolvePath(b);
  if (process.platform === 'win32') {
    return left.toLowerCase() === right.toLowerCase();
  }
  return left === right;
}

function resolvePath(value: string): string {
  try {
    return realpathSync.native(value);
  } catch {
    return value;
  }
}
