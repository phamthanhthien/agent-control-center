import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { siblingPath } from './command.js';
import path from 'node:path';

export const SHIM_NAME = 'acc-hook.mjs';

/** Fixed location, so Codex does not ask to trust the hook again after an ACC upgrade (spec-phase1 §9.2). */
export function shimPath(accHome: string): string {
  return path.join(accHome, 'bin', SHIM_NAME);
}

/** The bundle `pnpm build` writes next to this file (dist/), or in ../dist when running from src/. */
export function builtShimSource(): string {
  const candidates = [siblingPath('./acc-hook.mjs'), siblingPath('../dist/acc-hook.mjs')];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error('acc-hook.mjs is not built yet. From the repository root run: pnpm build');
  return found;
}

/** Copy the built hot path to `<ACC_HOME>/bin/acc-hook.mjs`. Returns the path. */
export function installShim(accHome: string): string {
  const file = shimPath(accHome);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, readFileSync(builtShimSource(), 'utf8'));
  try {
    chmodSync(file, 0o755);
  } catch {
    // Not every file system supports modes.
  }
  return file;
}

export function resyncScriptPath(): string {
  return siblingPath('./resync.js');
}

/** Shell command line a hook runs. PowerShell needs `&` in front of a quoted program path. */
export function shimCommand(node: string, shim: string, target: string, native: string, platform: string = process.platform): string {
  const quotedNode = node === 'node' ? 'node' : `"${node}"`;
  const prefix = platform === 'win32' && node !== 'node' ? '& ' : '';
  return `${prefix}${quotedNode} "${shim}" ${target} ${native}`;
}

/** Exec-form pieces for Claude Code (`command` plus `args`), which never goes through a shell. */
export function shimExec(node: string, shim: string, target: string, native: string): { command: string; args: string[] } {
  return { command: node, args: [shim, target, native] };
}
