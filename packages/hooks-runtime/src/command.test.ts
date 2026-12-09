import { describe, expect, it } from 'vitest';
import { hookCommand, quoteArg } from './command.js';

describe('hookCommand quoting', () => {
  it('keeps single backslashes in Windows paths', () => {
    expect(quoteArg('E:\\Dev\\my app\\resync.js', 'win32')).toBe('"E:\\Dev\\my app\\resync.js"');
    const command = hookCommand('codex', 'win32');
    expect(command.startsWith('node "')).toBe(true);
    expect(command).not.toContain('\\\\');
    expect(command).toContain('"codex"');
  });

  it('keeps JSON quoting on other platforms', () => {
    expect(quoteArg('/a b/"c"', 'linux')).toBe('"/a b/\\"c\\""');
  });
});
