import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import { InstallError, readArchive, readTar, readTarGz, readZip, safeArchivePath, stripCommonRoot } from './archive.js';
import { buildTar, buildTarGz, buildZip } from './archive-builders.js';

const limits = { maxArchiveBytes: 1024, maxEntries: 5 };

describe('safeArchivePath', () => {
  it('accepts plain relative paths and normalizes dots', () => {
    expect(safeArchivePath('a/b/c.md')).toBe('a/b/c.md');
    expect(safeArchivePath('./a//b.md')).toBe('a/b.md');
  });

  it.each(['../evil', 'a/../../evil', '/etc/passwd', 'C:/x', 'C:\\x', 'a\\b', 'a\0b', ''])('rejects %j', (name) => {
    expect(() => safeArchivePath(name)).toThrow(InstallError);
  });
});

describe('tar.gz', () => {
  it('reads files, the commit comment and long pax paths', () => {
    const long = `repo-abc/${'d/'.repeat(60)}file.md`;
    const archive = readTarGz(
      buildTarGz(
        [
          { path: 'repo-abc', type: 'dir' },
          { path: 'repo-abc/SKILL.md', content: 'hello' },
          { path: long, content: 'x' },
        ],
        'c0ffee'
      )
    );
    expect(archive.comment).toBe('c0ffee');
    expect(archive.files.map((file) => file.path)).toEqual(['repo-abc/SKILL.md', long]);
    expect(archive.files[0]?.data.toString()).toBe('hello');
  });

  it('rejects a zip-slip entry', () => {
    expect(() => readTarGz(buildTarGz([{ path: '../../evil.md', content: 'x' }]))).toThrow(/Unsafe path/);
    expect(() => readTarGz(buildTarGz([{ path: '/abs.md', content: 'x' }]))).toThrow(/Unsafe path/);
  });

  it('skips symlinks instead of following them', () => {
    const archive = readTarGz(
      buildTarGz([
        { path: 'a/link', type: 'symlink', content: '/etc/passwd' },
        { path: 'a/ok.md', content: 'ok' },
      ])
    );
    expect(archive.files.map((file) => file.path)).toEqual(['a/ok.md']);
    expect(archive.skipped).toEqual([{ path: 'a/link', reason: 'symlink' }]);
  });

  it('stops on too many entries and on too many bytes', () => {
    const many = Array.from({ length: 6 }, (_, index) => ({ path: `f${index}.md`, content: 'x' }));
    expect(() => readTar(buildTar(many), limits)).toThrow(/more than 5 entries/);
    expect(() => readTar(buildTar([{ path: 'big.md', content: 'x'.repeat(2000) }]), limits)).toThrow(/too large/);
  });

  it('stops a gzip bomb while inflating', () => {
    const bomb = gzipSync(Buffer.alloc(8 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(100_000);
    expect(() => readTarGz(bomb, { maxArchiveBytes: 1024 * 1024, maxEntries: 10 })).toThrow(InstallError);
  });

  it('rejects a file that is not gzip', () => {
    expect(() => readTarGz(Buffer.from('not an archive'))).toThrow(/not a valid/);
  });
});

describe('zip', () => {
  it('reads stored and deflated files and directories', () => {
    const archive = readZip(
      buildZip([
        { path: 'pdf', type: 'dir' },
        { path: 'pdf/SKILL.md', content: 'hello hello hello hello' },
      ])
    );
    expect(archive.files).toHaveLength(1);
    expect(archive.files[0]?.path).toBe('pdf/SKILL.md');
    expect(archive.files[0]?.data.toString()).toBe('hello hello hello hello');
  });

  it('rejects a zip-slip entry and skips symlinks', () => {
    expect(() => readZip(buildZip([{ path: '../evil.md', content: 'x' }]))).toThrow(/Unsafe path/);
    const archive = readZip(
      buildZip([
        { path: 'a/link', content: '/etc/passwd', zipSymlink: true },
        { path: 'a/ok.md', content: 'ok' },
      ])
    );
    expect(archive.files.map((file) => file.path)).toEqual(['a/ok.md']);
    expect(archive.skipped[0]).toEqual({ path: 'a/link', reason: 'symlink' });
  });

  it('enforces the limits', () => {
    const many = Array.from({ length: 6 }, (_, index) => ({ path: `f${index}.md`, content: 'x' }));
    expect(() => readZip(buildZip(many), limits)).toThrow(/more than 5 entries/);
    expect(() => readZip(buildZip([{ path: 'big.md', content: 'x'.repeat(2000) }]), limits)).toThrow(/too large/);
  });

  it('rejects damaged input', () => {
    expect(() => readZip(Buffer.from('PK\u0003\u0004 nothing'))).toThrow(/not a valid/);
  });
});

describe('readArchive and stripCommonRoot', () => {
  it('picks the reader by magic bytes', () => {
    expect(readArchive(buildZip([{ path: 'a.md', content: 'x' }])).files).toHaveLength(1);
    expect(readArchive(buildTarGz([{ path: 'a.md', content: 'x' }])).files).toHaveLength(1);
    expect(() => readArchive(Buffer.from('hello world'))).toThrow(/Unknown archive/);
  });

  it('removes one shared top folder only', () => {
    const files = [
      { path: 'repo-1/a.md', data: Buffer.from('') },
      { path: 'repo-1/b/c.md', data: Buffer.from('') },
    ];
    expect(stripCommonRoot(files).map((file) => file.path)).toEqual(['a.md', 'b/c.md']);
    const mixed = [...files, { path: 'other/x.md', data: Buffer.from('') }];
    expect(stripCommonRoot(mixed)).toBe(mixed);
  });
});
