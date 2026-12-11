import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createIndexer, type IndexChangeEvent, type IndexFs, type IndexTimers, type IndexWatch } from './indexer.js';
import { nodeIndexFs, nodeIndexWatch } from './node-fs.js';

/** In-memory tree keyed by absolute path with `/` separators. Directories end without a slash. */
function createFakeFs() {
  const files = new Map<string, { mtimeMs: number; size: number }>();
  const dirs = new Set<string>(['/spool']);
  const failures = { readdir: undefined as NodeJS.ErrnoException | undefined, stat: new Map<string, string>() };
  const fakeFs: IndexFs = {
    async readdir(dir) {
      if (failures.readdir) throw failures.readdir;
      if (!dirs.has(dir)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      const prefix = `${dir}/`;
      const names = new Map<string, boolean>();
      for (const file of files.keys()) {
        if (!file.startsWith(prefix)) continue;
        const rest = file.slice(prefix.length);
        const [first] = rest.split('/');
        names.set(first ?? '', rest.includes('/'));
      }
      for (const d of dirs) if (d.startsWith(prefix) && !d.slice(prefix.length).includes('/')) names.set(d.slice(prefix.length), true);
      return [...names].map(([name, isDirectory]) => ({ name, isDirectory, isFile: !isDirectory }));
    },
    async stat(file) {
      const code = failures.stat.get(file);
      if (code) throw Object.assign(new Error(code), { code });
      const entry = files.get(file);
      if (entry) return { ...entry, isDirectory: false, isFile: true };
      if (dirs.has(file)) return { mtimeMs: 0, size: 0, isDirectory: true, isFile: false };
      return null;
    },
  };
  const put = (file: string, mtimeMs = 1, size = 1) => {
    files.set(file, { mtimeMs, size });
    let dir = file.slice(0, file.lastIndexOf('/'));
    while (dir.length > 0) {
      dirs.add(dir);
      dir = dir.slice(0, dir.lastIndexOf('/'));
    }
  };
  return { fs: fakeFs, files, dirs, failures, put };
}

function createFakeTimers() {
  let nowMs = 0;
  let nextId = 1;
  const pending = new Map<number, { at: number; callback: () => void }>();
  const timers: IndexTimers = {
    setTimeout(callback, ms) {
      const id = nextId++;
      pending.set(id, { at: nowMs + ms, callback });
      return id;
    },
    clearTimeout(handle) {
      pending.delete(handle as number);
    },
  };
  const advance = async (ms: number) => {
    const target = nowMs + ms;
    for (;;) {
      const due = [...pending].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      pending.delete(due[0]);
      nowMs = due[1].at;
      due[1].callback();
      await settle();
    }
    nowMs = target;
  };
  return { timers, advance, size: () => pending.size };
}

/** Let chained promises (fake fs calls) finish. */
async function settle() {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

function createFakeWatch() {
  const handles: Array<{ dir: string; closed: boolean; emit: (relative: string | null) => void; fail: (error: Error) => void }> = [];
  const watch: IndexWatch = (dir, onEvent, onError) => {
    const handle = { dir, closed: false, emit: onEvent, fail: onError };
    handles.push(handle);
    return {
      close() {
        handle.closed = true;
      },
    };
  };
  return { watch, handles };
}

function setup(options: { watch?: boolean; platform?: NodeJS.Platform; maxEntries?: number; maxDepth?: number } = {}) {
  const fake = createFakeFs();
  const clock = createFakeTimers();
  const watcher = createFakeWatch();
  const events: IndexChangeEvent[] = [];
  const errors: string[] = [];
  const indexer = createIndexer({
    roots: [{ id: 'spool', dir: '/spool' }],
    fs: fake.fs,
    watch: options.watch === false ? undefined : watcher.watch,
    timers: clock.timers,
    now: () => new Date('2026-12-12T00:00:00.000Z'),
    debounceMs: 100,
    reconcileMs: 10_000,
    backoffMs: 1000,
    maxBackoffMs: 8000,
    platform: options.platform ?? 'linux',
    maxEntries: options.maxEntries,
    maxDepth: options.maxDepth,
    onError: (message) => errors.push(message),
  });
  indexer.subscribe((event) => events.push(event));
  return { fake, clock, watcher, indexer, events, errors };
}

describe('file indexer', () => {
  it('reports indexing before the first scan and ready after it', async () => {
    const t = setup();
    t.fake.put('/spool/a.jsonl', 5, 10);
    expect(t.indexer.status().state).toBe('indexing');
    await t.indexer.start();
    const status = t.indexer.status();
    expect(status.state).toBe('ready');
    expect(status.entries).toBe(1);
    expect(status.roots[0]).toMatchObject({ id: 'spool', state: 'ready', scans: 1, watching: true, truncated: false });
    expect(t.indexer.entries('spool')).toEqual([{ path: 'a.jsonl', mtimeMs: 5, size: 10 }]);
    expect(t.indexer.entries('nope')).toEqual([]);
    t.indexer.stop();
  });

  it('walks nested directories and bounds depth and entry count', async () => {
    const t = setup({ maxEntries: 2, maxDepth: 1 });
    t.fake.put('/spool/a.txt');
    t.fake.put('/spool/d/b.txt');
    t.fake.put('/spool/d/e/deep.txt');
    t.fake.put('/spool/z.txt');
    await t.indexer.start();
    const status = t.indexer.status();
    expect(status.entries).toBe(2);
    expect(status.roots[0]?.truncated).toBe(true);
    // A truncated snapshot is reported as stale, never as complete.
    expect(status.state).toBe('stale');
    expect(t.indexer.entries('spool').map((e) => e.path)).not.toContain('d/e/deep.txt');
    t.indexer.stop();
  });

  it('stats only the changed path after a debounced watcher event and publishes one change', async () => {
    const t = setup();
    t.fake.put('/spool/a.jsonl', 1, 1);
    t.fake.put('/spool/b.jsonl', 1, 1);
    await t.indexer.start();
    t.events.length = 0;
    let stats = 0;
    const original = t.fake.fs.stat;
    t.fake.fs.stat = async (file) => {
      stats += 1;
      return original(file);
    };
    t.fake.put('/spool/a.jsonl', 2, 7);
    const emit = t.watcher.handles[0]?.emit;
    emit?.('a.jsonl');
    emit?.('a.jsonl');
    emit?.('a.jsonl');
    await t.clock.advance(99);
    expect(stats).toBe(0);
    await t.clock.advance(1);
    expect(stats).toBe(1);
    expect(t.indexer.entries('spool')[0]).toEqual({ path: 'a.jsonl', mtimeMs: 2, size: 7 });
    expect(t.events).toHaveLength(1);
    expect(t.events[0]).toMatchObject({ type: 'index.change', root: 'spool', added: 0, changed: 1, removed: 0 });
    expect(t.indexer.status().generation).toBe(2);
    t.indexer.stop();
  });

  it('adds and removes files from events, and removes a deleted directory with its files', async () => {
    const t = setup();
    t.fake.put('/spool/d/x.jsonl');
    await t.indexer.start();
    t.fake.put('/spool/new.jsonl');
    t.watcher.handles[0]?.emit('new.jsonl');
    await t.clock.advance(100);
    expect(t.indexer.entries('spool').map((e) => e.path)).toEqual(['d/x.jsonl', 'new.jsonl']);
    t.fake.files.delete('/spool/d/x.jsonl');
    t.fake.dirs.delete('/spool/d');
    t.watcher.handles[0]?.emit('d');
    await t.clock.advance(100);
    expect(t.indexer.entries('spool').map((e) => e.path)).toEqual(['new.jsonl']);
    t.indexer.stop();
  });

  it('rescans when a directory appears (its files are not named by the event)', async () => {
    const t = setup();
    await t.indexer.start();
    t.fake.put('/spool/newdir/a.jsonl');
    t.fake.put('/spool/newdir/b.jsonl');
    t.watcher.handles[0]?.emit('newdir');
    await t.clock.advance(100);
    expect(t.indexer.entries('spool').map((e) => e.path)).toEqual(['newdir/a.jsonl', 'newdir/b.jsonl']);
    t.indexer.stop();
  });

  it('rescans after an overflow event with no path and after a watcher error', async () => {
    const t = setup();
    await t.indexer.start();
    t.fake.put('/spool/missed.jsonl');
    t.watcher.handles[0]?.emit(null);
    await settle();
    expect(t.indexer.entries('spool').map((e) => e.path)).toEqual(['missed.jsonl']);

    t.fake.put('/spool/missed2.jsonl');
    t.watcher.handles[0]?.fail(new Error('watch lost'));
    await settle();
    expect(t.indexer.entries('spool')).toHaveLength(2);
    expect(t.watcher.handles[0]?.closed).toBe(true);
    expect(t.errors.some((m) => m.includes('watcher'))).toBe(true);
    // The next reconcile watches again.
    expect(t.indexer.status().roots[0]?.watching).toBe(false);
    await t.clock.advance(10_000);
    expect(t.indexer.status().roots[0]?.watching).toBe(true);
    t.indexer.stop();
  });

  it('repairs missed events with the periodic reconcile when no watcher exists', async () => {
    const t = setup({ watch: false });
    await t.indexer.start();
    expect(t.indexer.status().roots[0]?.watching).toBe(false);
    t.fake.put('/spool/late.jsonl');
    await t.clock.advance(10_000);
    expect(t.indexer.entries('spool').map((e) => e.path)).toEqual(['late.jsonl']);
    expect(t.indexer.status().roots[0]?.scans).toBe(2);
    t.indexer.stop();
  });

  it('keeps the last good snapshot, marks it stale and recovers with backoff', async () => {
    const t = setup({ watch: false });
    t.fake.put('/spool/a.jsonl');
    await t.indexer.start();
    t.fake.failures.readdir = Object.assign(new Error('disk hiccup'), { code: 'EIO' });
    await t.indexer.refresh();
    let status = t.indexer.status();
    expect(status.state).toBe('stale');
    expect(status.roots[0]).toMatchObject({ state: 'stale', failures: 1, lastError: 'disk hiccup' });
    expect(t.indexer.entries('spool')).toHaveLength(1);
    // Retry at 1 s fails again, the next waits 2 s.
    await t.clock.advance(1000);
    expect(t.indexer.status().roots[0]?.failures).toBe(2);
    await t.clock.advance(1999);
    expect(t.indexer.status().roots[0]?.failures).toBe(2);
    await t.clock.advance(1);
    expect(t.indexer.status().roots[0]?.failures).toBe(3);
    t.fake.failures.readdir = undefined;
    await t.clock.advance(4000);
    status = t.indexer.status();
    expect(status.state).toBe('ready');
    expect(status.roots[0]).toMatchObject({ failures: 0, lastError: null });
    t.indexer.stop();
  });

  it('reports error when the very first scan fails', async () => {
    const t = setup({ watch: false });
    t.fake.failures.readdir = Object.assign(new Error('boom'), { code: 'EIO' });
    await t.indexer.start();
    expect(t.indexer.status().state).toBe('error');
    expect(t.errors[0]).toContain('boom');
    t.indexer.stop();
  });

  it('treats a deleted root as empty and picks it up again when it returns', async () => {
    const t = setup();
    t.fake.put('/spool/a.jsonl');
    await t.indexer.start();
    t.fake.files.clear();
    t.fake.dirs.clear();
    await t.indexer.refresh();
    expect(t.indexer.status().roots[0]).toMatchObject({ state: 'missing', entries: 0 });
    expect(t.indexer.status().state).toBe('ready');
    t.fake.dirs.add('/spool');
    t.fake.put('/spool/back.jsonl');
    await t.indexer.refresh();
    expect(t.indexer.status().roots[0]).toMatchObject({ state: 'ready', entries: 1 });
    t.indexer.stop();
  });

  it('skips locked files and keeps the entry it already had', async () => {
    const t = setup();
    t.fake.put('/spool/a.jsonl', 1, 1);
    t.fake.put('/spool/locked.jsonl', 1, 1);
    await t.indexer.start();
    t.fake.failures.stat.set('/spool/locked.jsonl', 'EBUSY');
    t.fake.put('/spool/locked.jsonl', 2, 2);
    t.watcher.handles[0]?.emit('locked.jsonl');
    await t.clock.advance(100);
    expect(t.indexer.entries('spool').find((e) => e.path === 'locked.jsonl')).toMatchObject({ mtimeMs: 1 });
    expect(t.indexer.status().state).toBe('ready');
    t.indexer.stop();
  });

  it('treats Windows paths case-insensitively and keeps the on-disk spelling', async () => {
    const t = setup({ platform: 'win32' });
    t.fake.put('/spool/Sess.JSONL', 1, 1);
    await t.indexer.start();
    t.fake.put('/spool/Sess.JSONL', 2, 5);
    const original = t.fake.fs.stat;
    t.fake.fs.stat = async (file) => original(file.replace('/spool/sess.jsonl', '/spool/Sess.JSONL'));
    t.watcher.handles[0]?.emit('sess.jsonl');
    await t.clock.advance(100);
    const entries = t.indexer.entries('spool');
    expect(entries).toEqual([{ path: 'Sess.JSONL', mtimeMs: 2, size: 5 }]);
    t.indexer.stop();
  });

  it('normalizes backslash event paths', async () => {
    const t = setup();
    await t.indexer.start();
    t.fake.put('/spool/d/a.jsonl');
    t.watcher.handles[0]?.emit('d\\a.jsonl');
    await t.clock.advance(100);
    expect(t.indexer.entries('spool').map((e) => e.path)).toEqual(['d/a.jsonl']);
    t.indexer.stop();
  });

  it('stops watching and clears timers on stop, and ignores later events', async () => {
    const t = setup();
    await t.indexer.start();
    t.indexer.stop();
    expect(t.watcher.handles[0]?.closed).toBe(true);
    t.watcher.handles[0]?.emit('late.jsonl');
    expect(t.clock.size()).toBe(0);
    await t.indexer.start();
    expect(t.watcher.handles).toHaveLength(2);
    t.indexer.stop();
  });

  it('survives a throwing subscriber', async () => {
    const t = setup();
    t.indexer.subscribe(() => {
      throw new Error('bad listener');
    });
    t.fake.put('/spool/a.jsonl');
    await t.indexer.start();
    expect(t.events.length).toBeGreaterThan(0);
    expect(t.indexer.status().state).toBe('ready');
    t.indexer.stop();
  });
});

describe('node filesystem adapter', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('indexes a real directory and reports a deleted file after a reconcile', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-index-'));
    dirs.push(dir);
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.writeFileSync(path.join(dir, 'a.jsonl'), 'abc');
    fs.writeFileSync(path.join(dir, 'sub', 'b.jsonl'), 'de');
    const indexer = createIndexer({ roots: [{ id: 'real', dir }], fs: nodeIndexFs });
    await indexer.start();
    expect(indexer.entries('real').map((e) => [e.path, e.size])).toEqual([
      ['a.jsonl', 3],
      ['sub/b.jsonl', 2],
    ]);
    fs.rmSync(path.join(dir, 'a.jsonl'));
    await indexer.refresh();
    expect(indexer.entries('real').map((e) => e.path)).toEqual(['sub/b.jsonl']);
    expect(indexer.status().generation).toBe(2);
    indexer.stop();
  });

  it('marks a missing real root as missing', async () => {
    const dir = path.join(os.tmpdir(), `acc-index-missing-${process.pid}`);
    const indexer = createIndexer({ roots: [{ id: 'gone', dir }], fs: nodeIndexFs, watch: nodeIndexWatch });
    await indexer.start();
    expect(indexer.status().roots[0]).toMatchObject({ state: 'missing', watching: false });
    indexer.stop();
  });

  it('does not follow symlinks', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-index-link-'));
    dirs.push(dir);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-index-outside-'));
    dirs.push(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'x');
    try {
      fs.symlinkSync(outside, path.join(dir, 'link'), 'junction');
    } catch {
      return; // Symlinks need privileges on some Windows setups.
    }
    const indexer = createIndexer({ roots: [{ id: 'link', dir }], fs: nodeIndexFs });
    await indexer.start();
    expect(indexer.entries('link')).toEqual([]);
    indexer.stop();
  });
});
