import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';

const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export function assertLocalHost(host: string | null | undefined): void {
  const raw = (host ?? '').trim().toLowerCase();
  const hostname = raw.startsWith('[') ? raw.slice(1, raw.indexOf(']')) : raw.replace(/:\d+$/, '');
  if (hostname !== '127.0.0.1' && hostname !== 'localhost' && hostname !== '::1') {
    throw new Error('ACC only accepts requests from 127.0.0.1');
  }
}

export function assertWorkspaceId(id: string): string {
  if (!WORKSPACE_ID.test(id)) throw new Error('Invalid workspace id');
  return id;
}

/** Resolve a path that was stored by sync. Rejects relative paths and symlink escapes. */
export function assertManagedRoot(storedPath: string): string {
  if (!path.isAbsolute(storedPath) || storedPath.includes('\0')) throw new Error('Workspace path must be absolute');
  const resolved = path.resolve(storedPath);
  if (!existsSync(resolved)) throw new Error('Workspace path does not exist');
  const real = realpathSync(resolved);
  const parent = path.dirname(resolved);
  const realParent = existsSync(parent) ? realpathSync(parent) : parent;
  const relative = path.relative(realParent, real);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Workspace path escapes its root');
  return real;
}
