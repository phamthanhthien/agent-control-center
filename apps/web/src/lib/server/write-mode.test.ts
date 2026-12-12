import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryError,
  addMemory,
  applyMemoryBulk,
  runMemoryItemOp,
  runMemoryMaintenanceOp,
  archiveSessions,
  deleteSessions,
  unarchiveSessions,
  clearFlowOverride,
  setFlowAssignment,
  setFlowOverride,
  setFlowDefault,
  setHandoffSetting,
  setHandoffSummarizeTool,
  closeDatabase,
  openDatabase,
  readBudgetThresholds,
  resetBudgetThresholds,
  setBudgetThreshold,
  setMemorySetting,
  setWorkspaceDisabled,
} from '@acc/db';
import type { WriteServices } from '@acc/server';
import type { MemoryBulkOp } from '@acc/server';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { writeMode, writeViaServer, writeViaServerJson } from './write-mode';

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
    setMemorySetting: async (
      workspace: string,
      key: 'llm_provider' | 'daily_llm_limit' | 'auto_review' | 'review_daily_limit',
      value: string | number | null
    ) => run((db) => setMemorySetting(db, workspace, key, value)),
    memoryBulk: async (op: MemoryBulkOp, ids: string[]) => {
      const db = openDatabase(path.join(home, 'acc.db'));
      try {
        return { ok: true as const, count: applyMemoryBulk(db, op, ids) };
      } catch (error) {
        if (error instanceof MemoryError) return { ok: false as const, message: error.message };
        throw error;
      } finally {
        closeDatabase(db);
      }
    },
    memoryItem: async (change: Parameters<WriteServices['memoryItem']>[0]) => {
      const db = openDatabase(path.join(home, 'acc.db'));
      try {
        return runMemoryItemOp(db, change);
      } finally {
        closeDatabase(db);
      }
    },
    specFlow: async (change: Parameters<WriteServices['specFlow']>[0]) =>
      run((db) => {
        if (change.op === 'assign') setFlowAssignment(db, change.workspaceId, change.featureId, change.nodeKey, change.agent);
        else if (change.value === null) clearFlowOverride(db, change.workspaceId, change.featureId, change.nodeKey);
        else setFlowOverride(db, change.workspaceId, change.featureId, change.nodeKey, change.value);
      }),
    saveSetting: async (change: Parameters<WriteServices['saveSetting']>[0]) =>
      run((db) => {
        if (change.op === 'handoff-switch') setHandoffSetting(db, change.workspaceId, change.key, change.value);
        else if (change.op === 'handoff-summarizer') setHandoffSummarizeTool(db, '*', change.value);
        else setFlowDefault(db, change.step, change.value);
      }),
    archiveSessions: async (op: 'archive' | 'unarchive', ids: string[]) => {
      let count = 0;
      run((db) => {
        count = op === 'archive' ? archiveSessions(db, ids) : unarchiveSessions(db, ids);
      });
      return count;
    },
    deleteSessions: async (ids: string[]) => {
      let result: ReturnType<typeof deleteSessions> = { deleted: [], refused: [] };
      run((db) => {
        result = deleteSessions(db, home, ids);
      });
      return result;
    },
    mergeWorkspace: async (input: Parameters<WriteServices['mergeWorkspace']>[0]) =>
      input.from === 'gone'
        ? { ok: false as const, message: 'Unknown workspace: gone' }
        : {
            ok: true as const,
            summary: { moved: { memories: 3 }, folded: 0, rewritten: 1, backup: null, disabledSource: input.disableSource, removed: false, purgeAfter: null },
          },
    deleteWorkspace: async (id: string) =>
      id === 'gone'
        ? { ok: false as const, message: 'Unknown workspace: gone' }
        : { ok: true as const, removed: 2, kept: 0, purgeAfter: '2027-01-11T00:00:00.000Z' },
    saveWorkspaceTools: async (id: string, tools: string[]) =>
      id === 'gone' ? { ok: false as const, message: 'Unknown workspace: gone' } : { ok: true as const, messages: tools.map((tool) => `Installed ${tool}`) },
    addWorkspace: async (input: { path: string }) =>
      input.path.endsWith('nope') ? { ok: false, code: 'not-git', message: 'Not a repo' } : { ok: true, id: 'repo-1', path: input.path },
    libraryAction: async (change: Parameters<WriteServices['libraryAction']>[0]) =>
      change.op === 'check-updates'
        ? { ok: true as const, updates: 2 }
        : change.op === 'uninstall' && change.key === 'skill:gone'
          ? { ok: false as const, message: 'skill:gone is not installed' }
          : { ok: true as const, key: change.op === 'uninstall' ? change.key : undefined },
    applyProjectOnly: async (id: string, next: { on: boolean }) =>
      id === 'gone'
        ? { ok: false as const, message: 'Unknown workspace: gone' }
        : { ok: true as const, message: next.on ? 'Project-only is on' : 'Project-only is off' },
    memoryMaintenance: async (change: Parameters<WriteServices['memoryMaintenance']>[0]) => {
      const db = openDatabase(path.join(home, 'acc.db'));
      try {
        return runMemoryMaintenanceOp(db, change);
      } finally {
        closeDatabase(db);
      }
    },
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

  it('sets memory settings and runs bulk memory actions through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const read = <T>(fn: (db: ReturnType<typeof openDatabase>) => T): T => {
        const db = openDatabase(path.join(home, 'acc.db'));
        try {
          return fn(db);
        } finally {
          closeDatabase(db);
        }
      };
      expect(await writeViaServer((client) => client.api.v1.memory.setting.$put({ json: { workspace: '*', key: 'auto_review', value: 'tag' } }))).toBe(true);
      const value = () =>
        read((db) => (db.$sqlite.prepare("SELECT auto_review AS v FROM memory_settings WHERE workspace_id = '*'").get() as { v: string | null }).v);
      expect(value()).toBe('tag');
      expect(await writeViaServer((client) => client.api.v1.memory.setting.$put({ json: { workspace: '*', key: 'auto_review', value: null } }))).toBe(true);
      expect(value()).toBeNull();
      expect(
        await writeViaServer((client) => client.api.v1.memory.setting.$put({ json: { workspace: '*', key: 'auto_review', value: 'always' as 'tag' } }))
      ).toBe(false);

      const id = read(
        (db) => addMemory(db, { text: 'Use pnpm for installs in this repo', type: 'fact', scope: 'global', method: 'user', status: 'pending' }).memory.id
      );
      const served = await writeViaServerJson<{ status: string; count?: number; message?: string }>((client) =>
        client.api.v1.memory.bulk.$post({ json: { op: 'approve', ids: [id] } })
      );
      expect(served).toEqual({ status: 'ok', count: 1 });
      expect(read((db) => (db.$sqlite.prepare('SELECT status FROM memories WHERE id = ?').get(id) as { status: string }).status)).toBe('active');
      const failed = await writeViaServerJson<{ status: string; message?: string }>((client) =>
        client.api.v1.memory.bulk.$post({ json: { op: 'approve', ids: ['NOSUCHID1'] } })
      );
      expect(failed?.status).toBe('failed');
      expect(failed?.message).toBeTruthy();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('adds, edits, merges and settles memories through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const read = <T>(fn: (db: ReturnType<typeof openDatabase>) => T): T => {
        const db = openDatabase(path.join(home, 'acc.db'));
        try {
          return fn(db);
        } finally {
          closeDatabase(db);
        }
      };
      type Answer = { status: string; message?: string; result?: { op: string; id?: string; version?: number; action?: string } };
      const post = (json: Record<string, unknown>) => writeViaServerJson<Answer>((client) => client.api.v1.memory.item.$post({ json } as never));

      const added = await post({ op: 'add', text: 'Run lint before every commit', type: 'convention', scope: 'global', workspace: null, pending: false });
      expect(added?.status).toBe('ok');
      const id = added?.result?.id as string;
      expect(read((db) => (db.$sqlite.prepare('SELECT text FROM memories WHERE id = ?').get(id) as { text: string }).text)).toBe(
        'Run lint before every commit'
      );

      const edited = await post({ op: 'edit', id, text: 'Run lint and typecheck before every commit' });
      expect(edited?.result).toEqual({ op: 'edit', version: 2 });
      const restored = await post({ op: 'restore-version', id, version: 1 });
      expect(restored?.result).toEqual({ op: 'restore-version', version: 3 });

      const other = read((db) => addMemory(db, { text: 'Never push to main directly', type: 'convention', scope: 'global', method: 'user' }).memory.id);
      expect((await post({ op: 'merge', keep: id, fold: other }))?.status).toBe('ok');
      expect(read((db) => (db.$sqlite.prepare('SELECT status FROM memories WHERE id = ?').get(other) as { status: string }).status)).not.toBe('active');

      const refused = await post({ op: 'edit', id: 'NOSUCHID1', text: 'x' });
      expect(refused?.status).toBe('failed');
      expect(refused?.message).toBeTruthy();
      expect(await post({ op: 'wipe' } as never)).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('purges, scans the graph, dismisses a suggestion and refuses a review through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      type Answer = { status: string; message?: string; result?: Record<string, unknown> };
      const post = (json: Record<string, unknown>) => writeViaServerJson<Answer>((client) => client.api.v1.memory.maintenance.$post({ json } as never));

      expect((await post({ op: 'purge' }))?.result).toEqual({ op: 'purge', memories: 0, recalls: 0 });
      expect((await post({ op: 'scan-graph' }))?.result).toMatchObject({ op: 'scan-graph', workspaces: 0 });
      const missing = await post({ op: 'dismiss-promotion', id: 'NOSUCHID1' });
      expect(missing?.status).toBe('failed');
      expect(missing?.message).toBeTruthy();
      expect((await post({ op: 'apply-review', id: 'NOSUCHID1' }))?.status).toBe('failed');
      expect(await post({ op: 'wipe' } as never)).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('stores spec flow choices and archives sessions through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      type Answer = { status: string; count?: number };
      const flow = (json: Record<string, unknown>) => writeViaServerJson<Answer>((client) => client.api.v1['spec-flow'].$post({ json } as never));
      const node = { workspaceId: 'shop', featureId: '001-cart', nodeKey: 'plan' };
      const rows = (table: 'speckit_flow_overrides' | 'speckit_flow_assignments') => {
        const db = openDatabase(path.join(home, 'acc.db'));
        try {
          return db.$sqlite.prepare('SELECT * FROM ' + table).all() as Record<string, unknown>[];
        } finally {
          closeDatabase(db);
        }
      };

      expect((await flow({ op: 'switch', ...node, value: 'off' }))?.status).toBe('ok');
      expect(rows('speckit_flow_overrides')).toMatchObject([{ workspace_id: 'shop', feature_id: '001-cart', node_key: 'plan', enabled: 'off' }]);
      expect((await flow({ op: 'switch', ...node, value: null }))?.status).toBe('ok');
      expect(rows('speckit_flow_overrides')).toEqual([]);
      expect((await flow({ op: 'assign', ...node, agent: 'codex' }))?.status).toBe('ok');
      expect(rows('speckit_flow_assignments')).toHaveLength(1);
      expect(await flow({ op: 'switch', ...node, nodeKey: '', value: 'on' })).toBeNull();

      const archive = (op: string, ids: string[]) =>
        writeViaServerJson<Answer>((client) => client.api.v1.sessions.archive.$post({ json: { op, ids } } as never));
      expect(await archive('archive', ['no-such-session'])).toEqual({ status: 'ok', count: 0 });
      expect(await archive('unarchive', ['no-such-session'])).toEqual({ status: 'ok', count: 0 });
      expect(await archive('delete', ['x'])).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('stores handoff and Spec Kit step settings through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const save = (json: Record<string, unknown>) => writeViaServerJson<{ status: string }>((client) => client.api.v1.settings.$post({ json } as never));
      const table = (name: 'handoff_settings' | 'speckit_flow_defaults') => {
        const db = openDatabase(path.join(home, 'acc.db'));
        try {
          return db.$sqlite.prepare('SELECT * FROM ' + name).all() as Record<string, unknown>[];
        } finally {
          closeDatabase(db);
        }
      };

      expect((await save({ op: 'flow-default', step: 'plan', value: 'off' }))?.status).toBe('ok');
      expect(table('speckit_flow_defaults')).toMatchObject([{ node_key: 'plan', enabled: 'off' }]);
      expect((await save({ op: 'handoff-switch', workspaceId: 'shop', key: 'enabled', value: 'off' }))?.status).toBe('ok');
      expect((await save({ op: 'handoff-summarizer', value: 'cursor' }))?.status).toBe('ok');
      expect(table('handoff_settings').length).toBeGreaterThanOrEqual(2);
      expect(await save({ op: 'flow-default', step: 'deploy', value: 'on' })).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('deletes sessions through a running server and reports the ones it kept', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const remove = (ids: unknown) => writeViaServerJson<Record<string, unknown>>((client) => client.api.v1.sessions.delete.$post({ json: { ids } } as never));
      expect(await remove(['no-such-session'])).toEqual({ status: 'ok', deleted: [], refused: [{ id: 'no-such-session', reason: 'unknown' }] });
      expect(await remove([])).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('deletes a workspace and saves its tools through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const remove = (id: string) => writeViaServerJson<Record<string, unknown>>((client) => client.api.v1.workspaces.delete.$post({ json: { id } }));
      const save = (id: string, tools: string[]) =>
        writeViaServerJson<Record<string, unknown>>((client) => client.api.v1.workspaces.tools.$post({ json: { id, tools, purge: [] } }));
      expect(await remove('repo-1')).toEqual({ status: 'ok', removed: 2, kept: 0, purgeAfter: '2027-01-11T00:00:00.000Z' });
      expect(await remove('gone')).toEqual({ status: 'failed', message: 'Unknown workspace: gone' });
      expect(await save('repo-1', ['cursor'])).toEqual({ status: 'ok', messages: ['Installed cursor'] });
      expect(await save('gone', [])).toEqual({ status: 'failed', message: 'Unknown workspace: gone' });
      delete process.env.ACC_WRITE_MODE;
      expect(await remove('repo-1')).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('applies project-only mode through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const apply = (id: string, on: boolean) =>
        writeViaServerJson<Record<string, unknown>>((client) => client.api.v1.workspaces['project-only'].$post({ json: { id, on, keep: [] } }));
      expect(await apply('repo-1', true)).toEqual({ status: 'ok', message: 'Project-only is on' });
      expect(await apply('gone', false)).toEqual({ status: 'failed', message: 'Unknown workspace: gone' });
      delete process.env.ACC_WRITE_MODE;
      expect(await apply('repo-1', true)).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('adds a workspace through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const add = (path: string) =>
        writeViaServerJson<Record<string, unknown>>((client) => client.api.v1.workspaces.add.$post({ json: { path, delivery: 'local', profile: null } }));
      expect(await add('/home/u/repo')).toEqual({ status: 'ok', result: { ok: true, id: 'repo-1', path: '/home/u/repo' } });
      expect(await add('/home/u/nope')).toEqual({ status: 'ok', result: { ok: false, code: 'not-git', message: 'Not a repo' } });
      delete process.env.ACC_WRITE_MODE;
      expect(await add('/home/u/repo')).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('changes the library through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const call = (json: { op: 'check-updates'; force: boolean } | { op: 'uninstall'; key: string } | { op: 'purge-trash' }) =>
        writeViaServerJson<Record<string, unknown>>((client) => client.api.v1.library.$post({ json }));
      expect(await call({ op: 'check-updates', force: false })).toEqual({ status: 'ok', updates: 2, key: null });
      expect(await call({ op: 'uninstall', key: 'skill:demo' })).toEqual({ status: 'ok', updates: null, key: 'skill:demo' });
      expect(await call({ op: 'uninstall', key: 'skill:gone' })).toEqual({ status: 'failed', message: 'skill:gone is not installed' });
      delete process.env.ACC_WRITE_MODE;
      expect(await call({ op: 'purge-trash' })).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('merges workspaces through a running server', async () => {
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', writes: realWrites() });
    try {
      await waitForServer(home);
      process.env.ACC_WRITE_MODE = 'server';
      const merge = (from: string) =>
        writeViaServerJson<Record<string, unknown>>((client) =>
          client.api.v1.workspaces.merge.$post({
            json: { from, to: 'new-1', categories: ['memories'], useSource: [], disableSource: true, removeSource: false },
          })
        );
      expect(await merge('old-1')).toEqual({
        status: 'ok',
        summary: { moved: { memories: 3 }, folded: 0, rewritten: 1, backup: null, disabledSource: true, removed: false, purgeAfter: null },
      });
      expect(await merge('gone')).toEqual({ status: 'failed', message: 'Unknown workspace: gone' });
      delete process.env.ACC_WRITE_MODE;
      expect(await merge('old-1')).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });
});
