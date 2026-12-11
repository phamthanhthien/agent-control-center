import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { closeDatabase, databaseSchemaVersion, missingSchemaUpgradeColumns, openDatabase, schemaDefinitionFingerprint } from './index.js';

describe('schema definition fingerprint', () => {
  it('returns a stable, nonempty identity for the bundled definitions', () => {
    const fingerprint = schemaDefinitionFingerprint();
    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(schemaDefinitionFingerprint()).toBe(fingerprint);
  });

  it('inspects actual upgrade columns without migrating a database', () => {
    const empty = new DatabaseSync(':memory:');
    expect(missingSchemaUpgradeColumns(empty)).toContain('memories.stale_ack_at');
    expect(empty.prepare("SELECT name FROM sqlite_master WHERE name = 'memories'").get()).toBeUndefined();
    empty.close();

    const upgraded = openDatabase(':memory:');
    expect(missingSchemaUpgradeColumns(upgraded.$sqlite)).toEqual([]);
    upgraded.$sqlite.exec('ALTER TABLE memories DROP COLUMN stale_ack_at');
    expect(missingSchemaUpgradeColumns(upgraded.$sqlite)).toContain('memories.stale_ack_at');
    closeDatabase(upgraded);
  });

  it('reports the fingerprint for a complete database and marks an incomplete one', () => {
    const db = openDatabase(':memory:');
    expect(databaseSchemaVersion(db.$sqlite)).toBe(schemaDefinitionFingerprint());
    db.$sqlite.exec('ALTER TABLE memories DROP COLUMN stale_ack_at');
    expect(databaseSchemaVersion(db.$sqlite)).toBe(`${schemaDefinitionFingerprint()}:incomplete`);
    closeDatabase(db);
  });
});
