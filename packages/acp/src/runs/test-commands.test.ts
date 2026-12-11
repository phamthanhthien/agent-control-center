import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { nodeCmd, quoteShellArg, samePath } from './test-commands.js';

describe('nodeCmd', () => {
  it('builds a shell command that runs the script on this platform', () => {
    const cmd = nodeCmd("console.log('nodeCmd-ok'); process.exit(0)");
    expect(cmd).toContain('.cjs');
    expect(cmd).not.toContain('eval(');
    const result = spawnSync(cmd, { shell: true, encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('nodeCmd-ok');
  });
});

describe('samePath', () => {
  it('treats the same resolved path as equal', () => {
    expect(samePath(process.cwd(), process.cwd())).toBe(true);
  });
});

describe('quoteShellArg', () => {
  it('leaves a plain path alone and quotes one with a space', () => {
    expect(quoteShellArg('/usr/bin/node')).toBe('/usr/bin/node');
    expect(quoteShellArg('/Program Files/node')).toBe('"/Program Files/node"');
  });

  it('refuses a path that no shell quoting can hold safely', () => {
    expect(() => quoteShellArg('/tmp/a"b')).toThrow(/metacharacters/);
    expect(() => quoteShellArg('/tmp/a`b')).toThrow(/metacharacters/);
    expect(() => quoteShellArg('/tmp/a\nb')).toThrow(/metacharacters/);
  });
});
