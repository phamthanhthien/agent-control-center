import 'server-only';
import { withServerClient } from '@acc/server/control';
import { accHomeOf } from './read-mode';

/**
 * Where the dashboard mutations run.
 * `direct` (default): this process writes the database, as before.
 * `server`: ask the local server first and write directly when it does not answer.
 * Rollback is flipping `ACC_WRITE_MODE` back to `direct`. Each family moves behind this one flag.
 */
export type WriteMode = 'direct' | 'server';

type Env = Record<string, string | undefined>;

export function writeMode(env: Env = process.env): WriteMode {
  return env.ACC_WRITE_MODE === 'server' ? 'server' : 'direct';
}

type ServerClient = Parameters<Parameters<typeof withServerClient>[1]>[0];

/** True when the server accepted the mutation. False in direct mode and whenever the server does not answer, so the caller writes directly. */
export async function writeViaServer(write: (client: ServerClient) => Promise<Response>, env: Env = process.env): Promise<boolean> {
  if (writeMode(env) !== 'server') return false;
  return (await withServerClient<{ status?: string }>(accHomeOf(env), write))?.status === 'ok';
}
