import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { databaseSchemaVersion } from '@acc/db';

export interface HealthIdentity {
  apiVersion: string;
  schemaVersion: string;
  appVersion: string;
  instanceId: string;
  homeId: string;
}

/** Stable hash of an ACC home path, case-insensitive on Windows. */
export function homeIdFor(home: string): string {
  const resolved = path.resolve(home);
  return createHash('sha256')
    .update(process.platform === 'win32' ? resolved.toLowerCase() : resolved)
    .digest('hex');
}

export interface ServerContainer {
  now(): Date;
  health: HealthIdentity;
}

/** Identity values are supplied by the eventual lifecycle and database owners. */
export function createContainer(options: { home: string; schemaVersion: string; appVersion: string }): ServerContainer {
  return {
    now: () => new Date(),
    health: {
      apiVersion: '1',
      schemaVersion: options.schemaVersion,
      appVersion: options.appVersion,
      instanceId: randomUUID(),
      homeId: homeIdFor(options.home),
    },
  };
}

/** Build the container with the schema version read from the actual database, without migrating it. */
export function createDatabaseContainer(options: { home: string; appVersion: string; sqlite: DatabaseSync }): ServerContainer {
  return createContainer({
    home: options.home,
    appVersion: options.appVersion,
    schemaVersion: databaseSchemaVersion(options.sqlite),
  });
}
