import { fileURLToPath } from 'node:url';

/** Node command a sessionStart hook can run. Prints nothing for Kiro and `{}` for Cursor and Codex. */
export function hookCommand(target: string): string {
  const script = fileURLToPath(new URL('./resync.js', import.meta.url));
  return `node ${JSON.stringify(script)} ${target}`;
}
