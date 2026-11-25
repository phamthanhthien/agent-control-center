import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { initAcc, statusRepo, syncRepo } from './engine.js';

const previous = process.env.ACC_HOME;

afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

describe('acc sync', () => {
  it('writes managed files and hides them with git exclude', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-repo-'));
    process.env.ACC_HOME = home;
    execFileSync('git', ['init'], { cwd: repo });
    initAcc(process.cwd());
    const result = await syncRepo(repo, { accRoot: process.cwd() });
    expect(result.files.some((file) => file.path === '.cursor/rules/acc/line-endings.mdc' && file.status === 'managed')).toBe(true);
    expect(readFileSync(path.join(repo, '.cursor/rules/acc/line-endings.mdc'), 'utf8')).toContain('alwaysApply: true');
    expect(readFileSync(path.join(repo, '.git/info/exclude'), 'utf8')).toContain('# >>> agent-control-center');
    const status = await statusRepo(repo);
    expect(status.find((row) => row.path.endsWith('line-endings.mdc'))?.status).toBe('managed');
  });
});
