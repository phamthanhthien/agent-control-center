import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stamp } from './stamp.js';

let dir: string;

const PAST = 1_700_000_000_000;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-stamp-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function pin(target: string, ms: number): void {
  utimesSync(target, ms / 1000, ms / 1000);
}

function put(file: string, text: string, mtime = PAST): string {
  const full = path.join(dir, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
  pin(full, mtime);
  return full;
}

describe('stamp', () => {
  it('counts entries and keeps the newest modification time', () => {
    put('a/one.md', '1', PAST);
    put('a/two.md', '2', PAST + 5000);
    pin(path.join(dir, 'a'), PAST);
    expect(stamp([path.join(dir, 'a')])).toBe(`3:${PAST + 5000}`);
  });

  it('changes when a file is added or edited, and stays the same when nothing changed', () => {
    const file = put('x/rule.md', 'a');
    pin(path.join(dir, 'x'), PAST);
    const before = stamp([path.join(dir, 'x')]);
    expect(stamp([path.join(dir, 'x')])).toBe(before);
    pin(file, PAST + 60_000);
    const edited = stamp([path.join(dir, 'x')]);
    expect(edited).not.toBe(before);
    put('x/more.md', 'b', PAST + 60_000);
    pin(path.join(dir, 'x'), PAST);
    expect(stamp([path.join(dir, 'x')])).not.toBe(edited);
  });

  it('skips node_modules and .git, and paths that do not exist', () => {
    put('r/keep.md', 'k');
    put('r/node_modules/dep/index.js', 'x');
    put('r/.git/HEAD', 'ref');
    pin(path.join(dir, 'r'), PAST);
    const missing = path.join(dir, 'missing');
    const base = stamp([path.join(dir, 'r'), missing]);
    expect(base).toBe(`2:${PAST}`);
    put('r/node_modules/dep/more.js', 'y', PAST + 999_000);
    put('r/.git/objects/pack', 'z', PAST + 999_000);
    pin(path.join(dir, 'r'), PAST);
    expect(stamp([path.join(dir, 'r'), missing])).toBe(base);
    expect(stamp([missing])).toBe('0:0');
  });

  it('accepts files and folders together', () => {
    const file = put('single.yaml', 'a: 1');
    put('folder/f.md', 'f', PAST + 1000);
    pin(path.join(dir, 'folder'), PAST);
    expect(stamp([file, path.join(dir, 'folder')])).toBe(`3:${PAST + 1000}`);
  });
});
