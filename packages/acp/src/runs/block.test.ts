import { describe, expect, it } from 'vitest';
import { FAILURE_BYTES, FAILURE_LINES, failureBlock } from './block.js';

describe('failureBlock', () => {
  it('holds the command, the exit code and the last 200 lines', () => {
    const lines = Array.from({ length: 300 }, (_, i) => `line ${i}`);
    const block = failureBlock({ cmd: 'pnpm test', exitCode: 1, status: 'failed', lines });
    expect(block).toContain('pnpm test');
    expect(block).toContain('exit code 1');
    expect(block).toContain('line 299');
    expect(block).toContain('line 100');
    expect(block).not.toContain('line 99\n');
    expect(FAILURE_LINES).toBe(200);
  });

  it('never exceeds 8 KB, and keeps the end of the output', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `${i} ${'x'.repeat(200)}`);
    const block = failureBlock({ cmd: 'pnpm test', exitCode: 2, status: 'failed', lines });
    expect(Buffer.byteLength(block)).toBeLessThanOrEqual(FAILURE_BYTES);
    expect(FAILURE_BYTES).toBe(8192);
    expect(block).toContain('199 xxx');
    expect(block).toMatch(/omitted/);
  });

  it('counts bytes, not characters, for multi-byte text', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `${i} ${'é'.repeat(200)}`);
    expect(Buffer.byteLength(failureBlock({ cmd: 'c', exitCode: 1, status: 'failed', lines }))).toBeLessThanOrEqual(FAILURE_BYTES);
  });

  it('says why when there is no exit code (timeout, stopped)', () => {
    expect(failureBlock({ cmd: 'x', exitCode: null, status: 'timeout', lines: ['a'] })).toContain('timed out');
    expect(failureBlock({ cmd: 'x', exitCode: null, status: 'stopped', lines: [] })).toContain('stopped');
  });

  it('redacts secrets in the output', () => {
    const block = failureBlock({ cmd: 'x', exitCode: 1, status: 'failed', lines: ['token=ghp_abcdefghijklmnopqrstuvwxyz0123456789'] });
    expect(block).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123456789');
  });
});
