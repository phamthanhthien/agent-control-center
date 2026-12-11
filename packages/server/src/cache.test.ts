import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, readWorkspacesCore } from '@acc/db';
import { combineGeneration, createDataVersionProbe, createReadCache } from './cache.js';
import { createReadServices } from './reads.js';

describe('createReadCache', () => {
  function setup(maxAgeMs = 1000, maxEntries = 200) {
    const clock = { ms: 0 };
    const gen = { value: 'g1' };
    const cache = createReadCache({ generation: () => gen.value, now: () => clock.ms, maxAgeMs, maxEntries });
    return { clock, gen, cache };
  }

  it('serves a repeated key from the cache and counts hits and misses', async () => {
    const { cache } = setup();
    let loads = 0;
    const load = async () => ++loads;
    expect(await cache.get('a', load)).toBe(1);
    expect(await cache.get('a', load)).toBe(1);
    expect(await cache.get('b', load)).toBe(2);
    expect(cache.stats()).toMatchObject({ hits: 1, misses: 2, entries: 2 });
  });

  it('drops every entry when the generation changes', async () => {
    const { cache, gen } = setup();
    let loads = 0;
    const load = async () => ++loads;
    await cache.get('a', load);
    gen.value = 'g2';
    expect(await cache.get('a', load)).toBe(2);
    expect(cache.stats()).toMatchObject({ invalidations: 1, generation: 'g2' });
  });

  it('expires entries after maxAgeMs even when the generation did not move', async () => {
    const { cache, clock } = setup(1000);
    let loads = 0;
    const load = async () => ++loads;
    await cache.get('a', load);
    clock.ms = 1000;
    expect(await cache.get('a', load)).toBe(1);
    clock.ms = 1001;
    expect(await cache.get('a', load)).toBe(2);
    expect(cache.stats().expired).toBe(1);
  });

  it('coalesces concurrent fills into one load', async () => {
    const { cache } = setup();
    let loads = 0;
    let release: (value: number) => void = () => undefined;
    const load = () =>
      new Promise<number>((resolve) => {
        loads += 1;
        release = resolve;
      });
    const first = cache.get('a', load);
    const second = cache.get('a', load);
    release(7);
    expect(await Promise.all([first, second])).toEqual([7, 7]);
    expect(loads).toBe(1);
    expect(cache.stats().coalesced).toBe(1);
  });

  it('does not store a result whose generation changed while it was loading', async () => {
    const { cache, gen } = setup();
    let release: (value: string) => void = () => undefined;
    const slow = cache.get('a', () => new Promise<string>((resolve) => (release = resolve)));
    gen.value = 'g2';
    await cache.get('other', async () => 'x');
    release('old');
    expect(await slow).toBe('old');
    expect(await cache.get('a', async () => 'new')).toBe('new');
  });

  it('does not cache failures or results the caller rejects', async () => {
    const { cache } = setup();
    await expect(
      cache.get('a', async () => {
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    expect(await cache.get('a', async () => 1)).toBe(1);
    expect(
      await cache.get(
        'n',
        async () => null,
        (value) => value !== null
      )
    ).toBeNull();
    expect(await cache.get('n', async () => 'now')).toBe('now');
    expect(cache.stats().errors).toBe(1);
  });

  it('invalidates by prefix or all, and evicts the oldest entry over maxEntries', async () => {
    const { cache } = setup(1000, 2);
    await cache.get('x:1', async () => 1);
    await cache.get('y:1', async () => 2);
    await cache.get('z:1', async () => 3);
    expect(cache.stats()).toMatchObject({ entries: 2, evictions: 1 });
    cache.invalidate('y:');
    expect(cache.stats().entries).toBe(1);
    cache.invalidate();
    expect(cache.stats().entries).toBe(0);
  });
});

describe('data_version invalidation with a direct writer', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-cache-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('reports none until the file exists, then moves after another connection commits', () => {
    const file = path.join(dir, 'acc.db');
    const probe = createDataVersionProbe(file);
    expect(probe.read()).toBe('none');
    const writer = openDatabase(file);
    try {
      const first = probe.read();
      expect(first).not.toBe('none');
      expect(probe.read()).toBe(first);
      writer.$sqlite.exec(
        "INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('w1', '/tmp/w1', 'copy', 'full', '2026-01-01T00:00:00Z')"
      );
      const second = probe.read();
      expect(second).not.toBe(first);
      expect(probe.read()).toBe(second);
    } finally {
      probe.close();
      closeDatabase(writer);
    }
  });

  it('never matches a cached generation while the probe cannot read', () => {
    const probe = createDataVersionProbe(path.join(dir, 'acc.db'), () => {
      throw new Error('cannot open');
    });
    fs.writeFileSync(path.join(dir, 'acc.db'), '');
    const a = probe.read();
    const b = probe.read();
    expect(a).not.toBe(b);
  });

  it('read services show a direct writer commit on the next call, and stay cached otherwise', async () => {
    const file = path.join(dir, 'acc.db');
    const writer = openDatabase(file);
    const probe = createDataVersionProbe(file);
    const cache = createReadCache({ generation: combineGeneration({ dataVersion: probe.read }), maxAgeMs: 60_000 });
    const reads = createReadServices({ home: dir, root: dir, doctor: () => [], acp: () => false, cache });
    try {
      // The first read-only open can move the data version once; warm up past it.
      const before = await reads.workspaces();
      expect(before?.workspaces).toHaveLength(0);
      await reads.workspaces();
      const warm = cache.stats();
      await reads.workspaces();
      expect(cache.stats()).toMatchObject({ hits: warm.hits + 1, misses: warm.misses });
      // A direct writer (the web app or the CLI during the migration) commits on its own connection.
      const direct = openDatabase(file);
      try {
        direct.$sqlite.exec(
          "INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('w1', '/tmp/w1', 'copy', 'full', '2026-01-01T00:00:00Z')"
        );
      } finally {
        closeDatabase(direct);
      }
      const after = await reads.workspaces();
      expect(after?.workspaces.map((w) => w.id)).toEqual(['w1']);
      expect(after).toEqual(readWorkspacesCore(writer, {}));
      expect(cache.stats().invalidations).toBeGreaterThanOrEqual(1);
    } finally {
      probe.close();
      closeDatabase(writer);
    }
  });

  it('keeps health and the sessions stamp out of the cache', async () => {
    const file = path.join(dir, 'acc.db');
    closeDatabase(openDatabase(file));
    let doctorCalls = 0;
    const cache = createReadCache({ generation: () => 'fixed', maxAgeMs: 60_000 });
    const reads = createReadServices({
      home: dir,
      root: dir,
      doctor: () => {
        doctorCalls += 1;
        return ['ok fine'];
      },
      acp: () => false,
      cache,
    });
    await reads.health();
    await reads.health();
    expect(doctorCalls).toBe(2);
    await reads.sessionsStamp();
    await reads.sessionsStamp();
    expect(cache.stats().entries).toBeLessThanOrEqual(1);
  });
});
