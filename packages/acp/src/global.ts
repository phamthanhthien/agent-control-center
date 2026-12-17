import { mkdirSync } from 'node:fs';
import path from 'node:path';

/**
 * The `workspace_id` of a session that runs without a repository ("Global"): the agent works in a neutral folder and reaches the
 * registered repos through ACC's MCP server. A registered workspace id is a folder name, and `:` cannot be in a folder name on
 * Windows, so this id cannot clash with one made there.
 */
export const GLOBAL_WORKSPACE_ID = 'acc:global';

export function isGlobalWorkspace(id: string | null | undefined): boolean {
  return id === GLOBAL_WORKSPACE_ID;
}

/** The folder a Global session works in: `<acc home>/scratch`. */
export function globalScratchDir(accHome: string): string {
  return path.join(accHome, 'scratch');
}

/** The scratch folder, created when it is missing. */
export function ensureGlobalScratchDir(accHome: string): string {
  const dir = globalScratchDir(accHome);
  mkdirSync(dir, { recursive: true });
  return dir;
}
