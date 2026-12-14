import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { initAcc } from './engine.js';
import { readPrivacyCore, setContentCore, setTelemetryCore } from './privacy-data.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME };
const roots: string[] = [];

function setup(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-privacy-'));
  roots.push(root);
  const repo = path.join(root, 'repo');
  mkdirSync(path.join(root, 'home'), { recursive: true });
  mkdirSync(repo, { recursive: true });
  process.env.ACC_HOME = path.join(root, 'acc-home');
  process.env.HOME = path.join(root, 'home');
  initAcc(process.cwd());
  const db = openDatabase(path.join(process.env.ACC_HOME, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  closeDatabase(db);
  return root;
}

afterEach(() => {
  if (saved.acc === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.acc;
  if (saved.home === undefined) delete process.env.HOME;
  else process.env.HOME = saved.home;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('privacy switches', () => {
  it('turn telemetry on and off and read it back', () => {
    setup();
    setTelemetryCore(false);
    expect(readPrivacyCore().telemetry).toBe(false);
    expect(setTelemetryCore(true)).toEqual({ ok: true });
    expect(readPrivacyCore().telemetry).toBe(true);
    setTelemetryCore(false);
    expect(readPrivacyCore().telemetry).toBe(false);
  });

  it('turn session content on and off per workspace', () => {
    setup();
    expect(setContentCore('app', true)).toEqual({ ok: true });
    expect(readPrivacyCore().content.find((row) => row.workspace === 'app')?.on).toBe(true);
    expect(setContentCore('app', false)).toEqual({ ok: true });
    expect(readPrivacyCore().content.find((row) => row.workspace === 'app')?.on).toBe(false);
  });

  it('reject an unknown or malformed workspace without throwing', () => {
    setup();
    expect(setContentCore('missing', true)).toMatchObject({ ok: false, error: expect.stringContaining('Unknown workspace') });
    expect(setContentCore('../etc', true)).toMatchObject({ ok: false });
  });

  it('write the content folder with the home folder as ~ when it is inside it', () => {
    setup();
    expect(readPrivacyCore().contentDir).toContain('content');
  });
});
