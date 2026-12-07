import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentHash } from './hash.js';
import { sameLinkTarget, toPosix } from './paths.js';

describe('toPosix', () => {
  it('turns backslashes into slashes and drops the extended-length prefix', () => {
    expect(toPosix('..\\..\\.acc\\rules\\a.md')).toBe('../../.acc/rules/a.md');
    expect(toPosix('\\\\?\\C:\\repo\\.acc\\codegraph')).toBe('C:/repo/.acc/codegraph');
    expect(toPosix('a/b')).toBe('a/b');
  });
});

describe('sameLinkTarget on Windows paths', () => {
  const link = 'C:\\repo\\.codegraph';

  it('accepts a relative target that readlink reports with backslashes', () => {
    expect(sameLinkTarget('C:\\repo\\.cursor\\rules\\a.mdc', '..\\..\\.acc\\rules\\a.md', '../../.acc/rules/a.md', path.win32)).toBe(true);
  });

  it('accepts the absolute path a junction is stored as, for the relative target it was made from', () => {
    expect(sameLinkTarget(link, '\\\\?\\C:\\repo\\.acc\\codegraph', '.acc/codegraph', path.win32)).toBe(true);
    expect(sameLinkTarget(link, 'c:\\REPO\\.acc\\codegraph', '.acc/codegraph', path.win32)).toBe(true);
  });

  it('rejects a link that points somewhere else', () => {
    expect(sameLinkTarget(link, 'C:\\repo\\.acc\\other', '.acc/codegraph', path.win32)).toBe(false);
  });

  it('compares case-sensitively with posix paths', () => {
    expect(sameLinkTarget('/repo/.codegraph', '.acc/codegraph', '.acc/codegraph')).toBe(true);
    expect(sameLinkTarget('/repo/.codegraph', '/repo/.ACC/codegraph', '.acc/codegraph', path.posix)).toBe(false);
  });
});

describe('content hash and line endings', () => {
  it('is the same for LF, CRLF and CR text', () => {
    expect(contentHash('a\r\nb\r\n')).toBe(contentHash('a\nb\n'));
    expect(contentHash('a\rb\r')).toBe(contentHash('a\nb\n'));
  });
});
