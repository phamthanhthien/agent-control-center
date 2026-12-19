import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HOME_MEMORY_MAX_BYTES, readHomeMemoryFiles } from './home-memory-files.js';

let dir: string;

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-home-memfiles-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('readHomeMemoryFiles', () => {
  it('returns nothing for a home without a memory folder', () => {
    expect(readHomeMemoryFiles(dir)).toEqual({ files: [], skipped: [] });
  });

  it('reads global and manifest files, sorted, and ignores everything else', () => {
    write(path.join(dir, 'memory/shop-web.jsonl'), '{"id":"A"}\n');
    write(path.join(dir, 'memory/global.jsonl'), '{"id":"B"}\n');
    write(path.join(dir, 'memory/notes.md'), 'not a memory file');
    write(path.join(dir, 'memory/nested/deep.jsonl'), '{"id":"C"}\n');
    const read = readHomeMemoryFiles(dir);
    expect(read.files.map((item) => [item.key, item.file])).toEqual([
      ['global', 'memory/global.jsonl'],
      ['shop-web', 'memory/shop-web.jsonl'],
    ]);
    expect(read.files[0]?.content).toBe('{"id":"B"}\n');
    expect(read.skipped).toEqual([]);
  });

  it('skips a file whose name is not a manifest id', () => {
    write(path.join(dir, 'memory/Shop Web.jsonl'), 'x');
    const read = readHomeMemoryFiles(dir);
    expect(read.files).toEqual([]);
    expect(read.skipped).toEqual([{ file: 'memory/Shop Web.jsonl', reason: expect.stringContaining('not a manifest id') }]);
  });

  it('skips a file that is too large without reading it', () => {
    write(path.join(dir, 'memory/big.jsonl'), 'x'.repeat(HOME_MEMORY_MAX_BYTES + 1));
    const read = readHomeMemoryFiles(dir);
    expect(read.files).toEqual([]);
    expect(read.skipped).toEqual([{ file: 'memory/big.jsonl', reason: expect.stringContaining('larger than') }]);
  });

  it('does not follow a link that leads out of the home', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'acc-home-memfiles-out-'));
    try {
      write(path.join(outside, 'secret.jsonl'), '{"id":"X"}\n');
      write(path.join(dir, 'memory/global.jsonl'), '{"id":"B"}\n');
      try {
        symlinkSync(path.join(outside, 'secret.jsonl'), path.join(dir, 'memory/linked.jsonl'), 'file');
      } catch {
        return; // Creating links needs a privilege some systems do not give.
      }
      const read = readHomeMemoryFiles(dir);
      expect(read.files.map((item) => item.key)).toEqual(['global']);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
