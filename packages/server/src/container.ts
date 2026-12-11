import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';

export interface HealthIdentity {
  apiVersion: string;
  schemaVersion: string;
  appVersion: string;
  instanceId: string;
  homeId: string;
}

export interface ServerContainer {
  now(): Date;
  health: HealthIdentity;
}

/** Identity values are supplied by the eventual lifecycle and database owners. */
export function createContainer(options: { home: string; schemaVersion: string; appVersion: string }): ServerContainer {
  const home = path.resolve(options.home);
  return {
    now: () => new Date(),
    health: {
      apiVersion: '1',
      schemaVersion: options.schemaVersion,
      appVersion: options.appVersion,
      instanceId: randomUUID(),
      homeId: createHash('sha256')
        .update(process.platform === 'win32' ? home.toLowerCase() : home)
        .digest('hex'),
    },
  };
}
