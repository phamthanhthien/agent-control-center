import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTools, resolveToolBin } from '@acc/core';
import { defaultRunner, findUv, installTool } from './tools.js';

describe('tool process execution', () => {
  it('reports spawn errors and preserves arguments without shell interpretation', () => {
    expect(defaultRunner('acc-nonexistent-executable-34291', []).stderr).toMatch(/ENOENT/i);
    const arg = 'space & special';
    expect(defaultRunner(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', arg]).stdout).toBe(arg);
  });

  it('finds uv in the home directory when it is absent from PATH', () => {
    const home = path.join(tmpdir(), 'home with spaces');
    const uv = path.join(home, '.local', 'bin', process.platform === 'win32' ? 'uv.exe' : 'uv');
    expect(findUv((command) => ({ status: command === uv ? 0 : 1, stdout: 'uv 1.2.3', stderr: '' }), home)).toBe(uv);
  });

  it('verifies the installed npm shim and records it', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-install-'));
    const def = loadTools(process.cwd()).find((tool) => tool.id === 'codegraph')!;
    const shim = path.join(home, 'tools', def.id, 'node_modules', '.bin', `codegraph${process.platform === 'win32' ? '.cmd' : ''}`);
    const result = await installTool(def, {
      home,
      root: process.cwd(),
      run: (command) => {
        if (command === 'npm') {
          mkdirSync(path.dirname(shim), { recursive: true });
          writeFileSync(shim, '');
          return { status: 0, stdout: '', stderr: '' };
        }
        return { status: command === shim ? 0 : 1, stdout: def.version, stderr: '' };
      },
    });
    expect(result.status).toBe('installed');
    expect(resolveToolBin(def, home)).toBe(shim);
  });

  it.skipIf(process.platform !== 'win32')('runs a cmd shim with spaces and metacharacters in its arguments', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc shim '));
    const shim = path.join(dir, 'test.cmd');
    writeFileSync(shim, '@echo off\r\nnode -e "process.stdout.write(process.argv[1])" %*\r\n');
    expect(defaultRunner(shim, ['space & value']).stdout).toBe('space & value');
  });
});
