import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ingestLockPath, ingestModeOf, withIngestLock } from './ingest-lock.js';

let home: string;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-ingest-lock-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('withIngestLock', () => {
  it('runs, returns the value and releases the lock', () => {
    expect(withIngestLock(home, () => 7)).toEqual({ ran: true, value: 7 });
    expect(existsSync(ingestLockPath(home))).toBe(false);
  });

  it('skips while a live holder has the lock, so passes do not nest', () => {
    let inner: unknown;
    const outer = withIngestLock(home, () => {
      inner = withIngestLock(home, () => 'nested');
      return 'outer';
    });
    expect(outer).toEqual({ ran: true, value: 'outer' });
    expect(inner).toEqual({ ran: false });
  });

  it('releases the lock when the pass throws', () => {
    expect(() =>
      withIngestLock(home, () => {
        throw new Error('boom');
      })
    ).toThrow('boom');
    expect(withIngestLock(home, () => 1)).toEqual({ ran: true, value: 1 });
  });

  it('replaces a lock of a dead process, a corrupt lock and an expired lock', () => {
    mkdirSync(home, { recursive: true });
    writeFileSync(ingestLockPath(home), JSON.stringify({ pid: 2 ** 22 + 12345 }));
    expect(withIngestLock(home, () => 'dead').ran).toBe(true);
    writeFileSync(ingestLockPath(home), 'not json');
    expect(withIngestLock(home, () => 'corrupt').ran).toBe(true);
    writeFileSync(ingestLockPath(home), JSON.stringify({ pid: process.pid }));
    const old = new Date(Date.now() - 11 * 60_000);
    utimesSync(ingestLockPath(home), old, old);
    expect(withIngestLock(home, () => 'expired').ran).toBe(true);
  });
});

describe('ingestModeOf', () => {
  it('defaults to direct and only the exact value server switches', () => {
    expect(ingestModeOf({})).toBe('direct');
    expect(ingestModeOf({ ACC_INGEST_MODE: 'Server' })).toBe('direct');
    expect(ingestModeOf({ ACC_INGEST_MODE: 'server' })).toBe('server');
  });
});
