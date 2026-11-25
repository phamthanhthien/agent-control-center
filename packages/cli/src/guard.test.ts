import { mkdtempSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertLocalHost, assertManagedRoot, assertWorkspaceId } from './guard.js';

describe('local action guards', () => {
  it('accepts loopback hosts and rejects everything else', () => {
    expect(() => assertLocalHost('127.0.0.1:3000')).not.toThrow();
    expect(() => assertLocalHost('localhost')).not.toThrow();
    expect(() => assertLocalHost('[::1]:3000')).not.toThrow();
    expect(() => assertLocalHost('example.com')).toThrow(/127\.0\.0\.1/);
    expect(() => assertWorkspaceId('../etc')).toThrow(/Invalid/);
  });

  it('rejects a workspace path that symlinks outside itself', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'acc-guard-'));
    const outside = mkdtempSync(path.join(tmpdir(), 'acc-outside-'));
    const link = path.join(root, 'linked');
    mkdirSync(root, { recursive: true });
    try {
      symlinkSync(outside, link);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
      throw error;
    }
    expect(() => assertManagedRoot(link)).toThrow(/escapes/);
    expect(assertManagedRoot(root)).toBe(realpathSync(root));
  });
});
