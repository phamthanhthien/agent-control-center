import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { BACKFILL_USAGE, backfillFailureText, sessionsBackfillCommand } from './sessionsBackfill.js';

const saved = process.env.ACC_HOME;
afterEach(() => {
  if (saved === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved;
});

function home(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'acc-backfill-cli-'));
  mkdirSync(dir, { recursive: true });
  process.env.ACC_HOME = dir;
  return dir;
}

function failure(args: string[]): string {
  try {
    sessionsBackfillCommand(args);
  } catch (error) {
    return backfillFailureText(error);
  }
  throw new Error('expected a failure');
}

describe('acc sessions backfill-files errors', () => {
  it('prints the real error and no usage line for a database error', () => {
    const dir = home();
    writeFileSync(path.join(dir, 'acc.db'), 'this is not a database file, only text '.repeat(40));
    const text = failure([]);
    expect(text.length).toBeGreaterThan(1);
    expect(text).not.toContain('Usage:');
  });

  it('prints no usage line when the database is missing', () => {
    home();
    expect(failure([])).not.toContain(BACKFILL_USAGE);
  });

  it('prints the usage line for bad arguments only', () => {
    const dir = home();
    closeDatabase(openDatabase(path.join(dir, 'acc.db')));
    expect(failure(['--bogus'])).toContain(BACKFILL_USAGE);
    expect(failure(['extra'])).toContain(BACKFILL_USAGE);
    expect(failure(['--since', 'nonsense'])).toContain(BACKFILL_USAGE);
    expect(sessionsBackfillCommand(['--dry-run'])).toContain('0 sessions checked');
  });
});
