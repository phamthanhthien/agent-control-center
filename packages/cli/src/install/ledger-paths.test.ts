import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PathEscapeError } from '@acc/core';
import { moveToTrash, restoreFromTrash, TrashError, libraryTrashDir, type LedgerEntry } from './ledger.js';

function home(): string {
  return realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-ledger-')));
}

function entry(id: string): LedgerEntry {
  return {
    key: `rule:${id}`,
    kind: 'rule',
    id,
    title: id,
    description: '',
    scope: { type: 'global' },
    loadMode: 'always',
    source: { type: 'local' } as LedgerEntry['source'],
    installedAt: new Date(0).toISOString(),
  };
}

describe('library trash paths', () => {
  it('refuses a ledger id that would move files outside the library', () => {
    const base = home();
    mkdirSync(path.join(base, 'library', 'rules'), { recursive: true });
    writeFileSync(path.join(base, 'secret.md'), 'keep me');
    expect(() => moveToTrash(base, entry('../../../secret'), 'removed' as never)).toThrow(PathEscapeError);
    expect(readFileSync(path.join(base, 'secret.md'), 'utf8')).toBe('keep me');
  });

  it('refuses a trash id that is not a plain id', () => {
    const base = home();
    mkdirSync(libraryTrashDir(base), { recursive: true });
    expect(() => restoreFromTrash(base, '../outside')).toThrow(TrashError);
    expect(() => restoreFromTrash(base, '/etc')).toThrow(TrashError);
  });
});
