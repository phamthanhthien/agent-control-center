import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readPendingSpool } from './pending-spool.js';

describe('readPendingSpool', () => {
  it('reports an empty status for a missing directory', () => {
    expect(readPendingSpool(path.join(tmpdir(), 'acc-no-such-spool-dir'))).toEqual({ files: 0, bytes: 0, oldestMs: null });
  });

  it('counts ndjson and done files, ignores others and never renames anything', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-pending-spool-'));
    mkdirSync(path.join(dir, 'sub'));
    writeFileSync(path.join(dir, 'a.ndjson'), '12345');
    writeFileSync(path.join(dir, 'b.ndjson.done'), '123');
    writeFileSync(path.join(dir, 'note.txt'), 'ignored');
    utimesSync(path.join(dir, 'a.ndjson'), 1000, 1000);
    const status = readPendingSpool(dir);
    expect(status).toEqual({ files: 2, bytes: 8, oldestMs: 1_000_000 });
    expect(readPendingSpool(dir)).toEqual(status);
  });
});
