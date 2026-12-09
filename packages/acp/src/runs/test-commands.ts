import { realpathSync } from 'node:fs';
import process from 'node:process';

/**
 * Build a `node -e "..."` shell command that works on both cmd.exe and sh.
 * The script is base64-encoded so the command never needs nested quotes.
 */
export function nodeCmd(js: string): string {
  const encoded = Buffer.from(js, 'utf8').toString('base64');
  const node = quoteShellArg(process.execPath);
  return `${node} -e "eval(Buffer.from('${encoded}','base64').toString())"`;
}

/** Quote a path for cmd.exe and POSIX sh when it contains spaces or quotes. */
function quoteShellArg(value: string): string {
  if (!/[\s"]/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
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
