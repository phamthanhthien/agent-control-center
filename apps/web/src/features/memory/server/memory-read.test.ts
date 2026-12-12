import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addMemory, closeDatabase, openDatabase } from '@acc/db';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { createReadServices } from '@acc/server/reads';
import { readMemoryDetail, readMemoryList, readMemorySettings, readRepoMemory, readSessionRecalls } from './memory';

const saved = { home: process.env.ACC_HOME, mode: process.env.ACC_READ_MODE };
let home: string;

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-memory-read-')));
  process.env.ACC_HOME = home;
  delete process.env.ACC_READ_MODE;
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const [key, value] of [
    ['ACC_HOME', saved.home],
    ['ACC_READ_MODE', saved.mode],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** The clock field differs between the two reads; everything else must match. */
function stable<T extends { nowMs: number }>(value: T): T {
  return { ...value, nowMs: 0 };
}

describe('memory reads', () => {
  it('come from a running server the same as from the database in this process (parity)', async () => {
    const db = openDatabase(path.join(home, 'acc.db'));
    let id: string;
    try {
      id = addMemory(db, { text: 'Run pnpm test before pushing', type: 'convention', scope: 'global', method: 'user' }).memory.id;
      addMemory(db, { text: 'Hydration fix for Apollo', type: 'fix', scope: 'repo', workspace: 'eshop', method: 'user' });
    } finally {
      closeDatabase(db);
    }
    const direct = {
      list: stable(await readMemoryList({ tab: 'all' })),
      filtered: stable(await readMemoryList({ scope: 'repo', q: 'hydration' })),
      detail: await readMemoryDetail(id),
      repo: stable(await readRepoMemory('eshop')),
      settings: stable(await readMemorySettings()),
      recalls: stable(await readSessionRecalls('s1')),
    };
    expect(direct.list.total).toBe(2);
    expect(direct.filtered.rows.map((row) => row.text)).toEqual(['Hydration fix for Apollo']);
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const reads = createReadServices({ home, root: home, doctor: () => [], acp: () => false });
    const stopped = runServer(container, { home, appVersion: 'test', reads });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      expect(stable(await readMemoryList({ tab: 'all' }))).toEqual(direct.list);
      expect(stable(await readMemoryList({ scope: 'repo', q: 'hydration' }))).toEqual(direct.filtered);
      const served = await readMemoryDetail(id);
      expect({ ...served, nowMs: 0 }).toEqual({ ...direct.detail, nowMs: 0 });
      expect(stable(await readRepoMemory('eshop'))).toEqual(direct.repo);
      expect(stable(await readMemorySettings())).toEqual(direct.settings);
      expect(stable(await readSessionRecalls('s1'))).toEqual(direct.recalls);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('answer the empty page in direct mode when there is no database', async () => {
    expect(await readMemoryList({})).toMatchObject({ rows: [], total: 0, page: 1 });
    expect(await readMemoryDetail('nope')).toBeNull();
  });
});
