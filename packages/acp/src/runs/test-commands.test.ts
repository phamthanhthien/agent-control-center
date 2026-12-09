import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { nodeCmd, samePath } from './test-commands.js';

describe('nodeCmd', () => {
  it('builds a shell command that runs the script on this platform', () => {
    const cmd = nodeCmd("console.log('nodeCmd-ok'); process.exit(0)");
    expect(cmd).toContain(' -e ');
    expect(cmd).toContain('base64');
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
