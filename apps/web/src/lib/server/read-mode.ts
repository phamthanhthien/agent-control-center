import 'server-only';
import { homedir } from 'node:os';
import path from 'node:path';
import { withServerClient } from '@acc/server/control';

/**
 * Where the dashboard read families come from.
 * `direct` (default): this process reads the database and the registry, as before.
 * `server`: ask the local server first (typed client, short timeout) and read directly when it does not answer.
 * Rollback is flipping `ACC_READ_MODE` back to `direct`.
 */
export type ReadMode = 'direct' | 'server';

type Env = Record<string, string | undefined>;

export function readMode(env: Env = process.env): ReadMode {
  return env.ACC_READ_MODE === 'server' ? 'server' : 'direct';
}

export function accHomeOf(env: Env = process.env): string {
  return env.ACC_HOME ?? path.join(homedir(), '.acc');
}

type ServerClient = Parameters<Parameters<typeof withServerClient>[1]>[0];

/** The server's answer in server mode, or null in direct mode and whenever the server does not answer. */
export async function readViaServer<T>(read: (client: ServerClient) => Promise<Response>, env: Env = process.env): Promise<T | null> {
  if (readMode(env) !== 'server') return null;
  return withServerClient<T>(accHomeOf(env), read);
}
