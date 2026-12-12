import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, readBudgetThresholds, resetBudgetThresholds, setBudgetThreshold, setMemorySetting, setWorkspaceDisabled } from '@acc/db';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { writeMode, writeViaServer } from './write-mode';

const saved = { home: process.env.ACC_HOME, mode: process.env.ACC_WRITE_MODE };
let home: string;

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-write-home-')));
  process.env.ACC_HOME = home;
  delete process.env.ACC_WRITE_MODE;
});

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.home],
    ['ACC_WRITE_MODE', saved.mode],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** The same database steps the `acc server run` writes service performs. */
function realWrites() {
  const run = (change: (db: ReturnType<typeof openDatabase>) => void) => {
    const db = openDatabase(path.join(home, 'acc.db'));
    try {
      change(db);
    } finally {
      closeDatabase(db);
    }
  };
  return {
    saveBudgetLimits: async (limits: { rules: number; skills: number; total: number; bundleSkills: number }) =>
      run((db) => {
        for (const key of ['rules', 'skills', 'total', 'bundleSkills'] as const) setBudgetThreshold(db, key, limits[key]);
      }),
    resetBudgetLimits: async () => run((db) => resetBudgetThresholds(db)),
    setMemorySwitch: async (workspace: string, key: 'enabled' | 'inject' | 'confirmed_only' | 'vectors', on: boolean) =>
      run((db) => setMemorySetting(db, workspace, key, on ? 'on' : 'off')),
    setWorkspaceEnabled: async (id: string, enabled: boolean) => {
      let found = true;
      run((db) => {
        try {
          setWorkspaceDisabled(db, id, !enabled);
        } catch {
          found = false;
        }
      });
      return found;
    },
  };
}

function limits(): ReturnType<typeof readBudgetThresholds> {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    return readBudgetThresholds(db);
  } finally {
    closeDatabase(db);
  }
}

describe('write mode', () => {
  it('defaults to direct and only the exact value server turns it on', () => {
    expect(writeMode({})).toBe('direct');
    expect(writeMode({ ACC_WRITE_MODE: 'Server' })).toBe('direct');
    expect(writeMode({ ACC_WRITE_MODE: 'server' })).toBe('server');
  });

  it('does not ask the server in direct mode, and reports false when none runs', async () => {
    let asked = false;
    expect(await writeViaServer(async () => ((asked = true), new Response('{}')))).toBe(false);
    expect(asked).toBe(false);
    process.env.ACC_WRITE_MODE = 'server';
    expect(await writeViaServer((client) => client.api.v1.budget.thresholds.$delete())).toBe(false);
  });

  it('saves and resets the budget limits through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const next = { rules: 111, skills: 222, total: 333, bundleSkills: 444 };
      expect(await writeViaServer((client) => client.api.v1.budget.thresholds.$put({ json: next }))).toBe(true);
      expect(limits()).toEqual(next);
      expect(await writeViaServer((client) => client.api.v1.budget.thresholds.$delete())).toBe(true);
      expect(limits()).not.toEqual(next);
      const invalid = { ...next, rules: -5 };
      expect(await writeViaServer((client) => client.api.v1.budget.thresholds.$put({ json: invalid }))).toBe(false);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });
  it('sets memory switches and turns a workspace off and on through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const raw = () => {
        const db = openDatabase(path.join(home, 'acc.db'));
        try {
          db.$sqlite
            .prepare(
              "INSERT OR IGNORE INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('w1', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
            )
            .run(home);
          return {
            vectors: (db.$sqlite.prepare("SELECT vectors FROM memory_settings WHERE workspace_id = '*'").get() as { vectors: string } | undefined)?.vectors,
            disabled: (db.$sqlite.prepare("SELECT disabled_at AS at FROM workspaces WHERE id = 'w1'").get() as { at: string | null }).at,
          };
        } finally {
          closeDatabase(db);
        }
      };
      raw();
      expect(await writeViaServer((client) => client.api.v1.memory.switch.$put({ json: { workspace: '*', key: 'vectors', on: false } }))).toBe(true);
      expect(raw().vectors).toBe('off');
      expect(await writeViaServer((client) => client.api.v1.workspaces.enabled.$put({ json: { id: 'w1', enabled: false } }))).toBe(true);
      expect(raw().disabled).not.toBeNull();
      expect(await writeViaServer((client) => client.api.v1.workspaces.enabled.$put({ json: { id: 'w1', enabled: true } }))).toBe(true);
      expect(raw().disabled).toBeNull();
      expect(await writeViaServer((client) => client.api.v1.workspaces.enabled.$put({ json: { id: 'nope', enabled: true } }))).toBe(false);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });
});
