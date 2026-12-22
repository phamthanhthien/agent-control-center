import { statSync } from 'node:fs';
import { openDatabase } from '@acc/db';

/** Keep handles short-lived, but avoid rerunning schema migrations on every warm gateway read.
 * Replacing or recreating the database requires a fresh migration. */
export function gatewayDatabase(file: string) {
  let migrated: bigint | undefined;
  return () => {
    const id = statSync(file, { bigint: true, throwIfNoEntry: false })?.ino;
    const db = openDatabase(file, { migrate: !id || id !== migrated });
    migrated = id;
    return db;
  };
}
