import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The `acc.js` entry a hook runs. In the monorepo this module is `packages/hooks-runtime/{src,dist}`, so the CLI is a sibling
 * package. In the published package this code is bundled into `dist/`, and `bin/acc.js` is one folder up.
 */
export function accBinFor(from: string = import.meta.url): string {
  const published = fileURLToPath(new URL('../bin/acc.js', from));
  return existsSync(published) ? published : fileURLToPath(new URL('../../cli/bin/acc.js', from));
}

/**
 * Path of a file next to this module. The URL is built from a variable on purpose: bundlers (Turbopack, webpack) rewrite the
 * literal form `new URL('./x', import.meta.url)` into an asset URL, which `fileURLToPath` rejects when the dashboard bundles this code.
 */
export function siblingPath(relative: string, from: string = import.meta.url): string {
  return fileURLToPath(new URL(relative, from));
}

/**
 * Double-quote one command-line argument. Windows paths keep their single backslashes (JSON escaping would double them:
 * `E:\\Dev\\x`), and a Windows path cannot contain `"`. Other platforms keep JSON quoting.
 */
export function quoteArg(value: string, platform: string = process.platform): string {
  return platform === 'win32' ? `"${value}"` : JSON.stringify(value);
}

/** Node command a sessionStart hook can run. Prints nothing for Kiro and `{}` for Cursor and Codex. */
export function hookCommand(target: string, platform: string = process.platform): string {
  const script = siblingPath('./resync.js');
  return `node ${quoteArg(script, platform)} ${quoteArg(target, platform)} ${quoteArg(accBinFor(), platform)}`;
}
