import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, writeWorkspaceHome } from '@acc/db';
import { scopedRegistry } from './tools.js';

const saved = process.env.ACC_HOME;
let scratch: string[];
let fixture: string;
let accHome: string;
let homeDir: string;

function put(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function temp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}

const rule = (id: string): string => `---\nid: ${id}\ntitle: ${id}\nactivation: always\n---\nbody of ${id}\n`;

function record(workspaceId: string, homeId: string, manifestId: string): void {
  const db = openDatabase(path.join(accHome, 'acc.db'));
  try {
    db.$sqlite
      .prepare("INSERT OR IGNORE INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', 'now')")
      .run(workspaceId, path.join(fixture, workspaceId));
    writeWorkspaceHome(db, { workspaceId, homeId, manifestId, matchedBy: 'remote' });
  } finally {
    closeDatabase(db);
  }
}

beforeEach(() => {
  scratch = [];
  fixture = temp('acc-hl-root-');
  accHome = temp('acc-hl-acchome-');
  homeDir = path.join(temp('acc-hl-home-'), 'acme');
  process.env.ACC_HOME = accHome;
  put(path.join(fixture, 'acc.config.yaml'), 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\n');
  put(path.join(fixture, 'registry/rules/base.md'), rule('base-rule'));
  put(path.join(homeDir, 'acc.home.yaml'), 'schemaVersion: 1\nid: acme\n');
  put(path.join(homeDir, 'registry/rules/shared.md'), rule('home-rule'));
  put(path.join(homeDir, 'project/shop-web/team.md'), rule('team-rule'));
  put(path.join(accHome, 'machine.yaml'), `machineId: m1\nhomes:\n  - id: acme\n    dir: ${JSON.stringify(homeDir)}\n`);
});

afterEach(() => {
  if (saved === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved;
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

const ids = (workspaceId: string | undefined): string[] =>
  scopedRegistry(fixture, workspaceId ? { workspaceId } : {})
    .rules.map((item) => item.id)
    .sort();

describe('the home layer of the MCP server', () => {
  it('serves the home rules and the manifest project rules to the workspace that matched', () => {
    record('web', 'acme', 'shop-web');
    expect(ids('web')).toEqual(['base-rule', 'home-rule', 'team-rule']);
    expect(scopedRegistry(fixture, { workspaceId: 'web' }).rules.find((item) => item.id === 'home-rule')?.sourcePath).toBe(
      'home:acme/registry/rules/shared.md'
    );
  });

  it('serves the packaged registry alone to a workspace with no recorded home', () => {
    record('web', 'acme', 'shop-web');
    const db = openDatabase(path.join(accHome, 'acc.db'));
    try {
      db.$sqlite
        .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('lone', 'x', NULL, 'local', 'hybrid', 'now')")
        .run();
    } finally {
      closeDatabase(db);
    }
    expect(ids('lone')).toEqual(['base-rule']);
    expect(ids(undefined)).toEqual(['base-rule']);
  });

  it('falls back to the root when the recorded home is no longer added or its folder is gone', () => {
    record('web', 'acme', 'shop-web');
    record('other', 'removed-home', 'x');
    expect(ids('other')).toEqual(['base-rule']);
    rmSync(homeDir, { recursive: true, force: true });
    expect(ids('web')).toEqual(['base-rule']);
  });

  it('works before the database exists', () => {
    expect(ids('web')).toEqual(['base-rule']);
  });
});
