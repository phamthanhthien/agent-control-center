import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { guardStateDir } from '@acc/hooks-runtime';
import { guardFile, guardRenderOptions, loopGuardStatus, readLoopSettings, resetLoopState, setLoopGuard } from './guard.js';

let home = '';
const saved = { acc: process.env.ACC_HOME, off: process.env.ACC_LOOP_GUARD };

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc guard cli '));
  process.env.ACC_HOME = home;
  delete process.env.ACC_LOOP_GUARD;
});

afterEach(() => {
  if (saved.acc === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.acc;
  if (saved.off === undefined) delete process.env.ACC_LOOP_GUARD;
  else process.env.ACC_LOOP_GUARD = saved.off;
  rmSync(home, { recursive: true, force: true });
});

describe('loop guard settings', () => {
  it('is on with the defaults when there is no file, and the hook renderers add the guard entries', () => {
    expect(readLoopSettings()).toEqual({ enabled: true, threshold: 3, ttlMinutes: 15, disabledRoots: [] });
    expect(guardRenderOptions()).toEqual({ loop: true });
    expect(existsSync(guardFile())).toBe(false);
  });

  it('writes guard.json under ACC_HOME, keeps unknown keys, and off removes the entries from the next render', () => {
    writeFileSync(guardFile(), JSON.stringify({ v: 1, note: 'mine', loop: { extra: 1 } }));
    setLoopGuard({ enabled: false, threshold: 4, ttlMinutes: 30 });
    const written = JSON.parse(readFileSync(guardFile(), 'utf8')) as { note: string; loop: Record<string, unknown> };
    expect(written.note).toBe('mine');
    expect(written.loop).toMatchObject({ extra: 1, enabled: false, threshold: 4, ttlMinutes: 30 });
    expect(guardRenderOptions()).toEqual({ loop: false });
    setLoopGuard({ enabled: true });
    expect(readLoopSettings()).toMatchObject({ enabled: true, threshold: 4, ttlMinutes: 30 });
  });

  it.skipIf(process.platform === 'win32')('creates guard.json as 0600 and keeps the mode of one that exists', () => {
    setLoopGuard({ enabled: false });
    expect(statSync(guardFile()).mode & 0o777).toBe(0o600);
    chmodSync(guardFile(), 0o640);
    setLoopGuard({ enabled: true });
    expect(statSync(guardFile()).mode & 0o777).toBe(0o640);
    expect(readdirSync(home).filter((name) => name.endsWith('.tmp') || name.endsWith('.acc-tmp'))).toEqual([]);
  });

  it('refuses values out of range and changes nothing', () => {
    expect(() => setLoopGuard({ threshold: 1 })).toThrow(/2 to 10/);
    expect(() => setLoopGuard({ threshold: 11 })).toThrow(/2 to 10/);
    expect(() => setLoopGuard({ threshold: 2.5 })).toThrow(/2 to 10/);
    expect(() => setLoopGuard({ ttlMinutes: 0 })).toThrow(/1 to 120/);
    expect(() => setLoopGuard({ ttlMinutes: Number.NaN })).toThrow(/1 to 120/);
    expect(existsSync(guardFile())).toBe(false);
  });

  it('an unreadable file reads as off, and `loop on` repairs it', () => {
    writeFileSync(guardFile(), '{broken');
    expect(readLoopSettings().enabled).toBe(false);
    setLoopGuard({ enabled: true });
    expect(readLoopSettings().enabled).toBe(true);
  });

  it('reports the state files and resets them', () => {
    const dir = guardStateDir(home);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'a.json'), '{}');
    writeFileSync(path.join(dir, 'b.json'), '{}');
    expect(loopGuardStatus().activeFiles).toBe(2);
    expect(resetLoopState()).toBe(2);
    expect(loopGuardStatus().activeFiles).toBe(0);
    expect(resetLoopState()).toBe(0);
  });

  it('says when the environment switches the guard off', () => {
    process.env.ACC_LOOP_GUARD = 'off';
    expect(loopGuardStatus().envOverride).toBe(true);
  });
});
