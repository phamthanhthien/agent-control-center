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

/** Node command a sessionStart hook can run. Prints nothing for Kiro and `{}` for Cursor and Codex. */
export function hookCommand(target: string): string {
  const script = fileURLToPath(new URL('./resync.js', import.meta.url));
  return `node ${JSON.stringify(script)} ${JSON.stringify(target)} ${JSON.stringify(accBinFor())}`;
}
