import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { closeDatabase, driftEvents, openDatabase } from '@acc/db';
import { destinationFor, initAcc, statusRepo, syncRepo, writeAtomic } from './engine.js';
import { run } from '../index.js';
import type { OutputFile } from '@acc/core';

const previous = process.env.ACC_HOME;

afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

describe('writeAtomic', () => {
  it('leaves a file with identical content untouched so IDEs do not reload it', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-atomic-'));
    const file = path.join(dir, 'mcp.json');
    expect(writeAtomic(file, '{}\n')).toBe(true);
    // Whole seconds: utimes takes float seconds, so a millisecond value can read back as x.999 on APFS.
    const old = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
    utimesSync(file, old, old);
    expect(writeAtomic(file, '{}\n')).toBe(false);
    expect(statSync(file).mtimeMs).toBe(old.getTime());
    expect(writeAtomic(file, '{"a":1}\n')).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe('{"a":1}\n');
  });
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
    expect(readFileSync(path.join(repo, '.cursor/rules/acc/acc-bootstrap.mdc'), 'utf8')).toContain('get_rules');
    expect(readFileSync(path.join(repo, '.cursor/mcp.json'), 'utf8')).toContain('"agent-control-center"');
    expect(readFileSync(path.join(repo, '.cursor/hooks.json'), 'utf8')).toContain('resync.js');
    // The cursor file is a link into `.acc/`: a write goes to the source, which is the file that drifts.
    expect(lstatSync(path.join(repo, '.cursor/rules/acc/acc-bootstrap.mdc')).isSymbolicLink()).toBe(true);
    writeFileSync(path.join(repo, '.cursor/rules/acc/acc-bootstrap.mdc'), 'tampered\n');
    const drifted = await statusRepo(repo);
    expect(drifted.find((row) => row.path === '.acc/rules/acc-bootstrap.md')?.status).toBe('drift');
    await syncRepo(repo, { accRoot: process.cwd() });
    expect(readFileSync(path.join(repo, '.cursor/rules/acc/acc-bootstrap.mdc'), 'utf8')).toContain('get_rules');
    const db = openDatabase(path.join(home, 'acc.db'));
    const events = await db.select().from(driftEvents).where(eq(driftEvents.path, '.acc/rules/acc-bootstrap.md'));
    closeDatabase(db);
    expect(events.map((event) => event.detectedBy).sort()).toEqual(['detected', 'restored']);
    expect(readFileSync(path.join(repo, '.git/info/exclude'), 'utf8')).toContain('# >>> agent-control-center');
    const status = await statusRepo(repo);
    expect(status.find((row) => row.path.endsWith('line-endings.mdc'))?.status).toBe('managed');
  });

  it('does not exclude files when delivery is commit, and maps user scope onto the home directory', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-repo-'));
    process.env.ACC_HOME = home;
    execFileSync('git', ['init'], { cwd: repo });
    initAcc(process.cwd());
    await syncRepo(repo, { accRoot: process.cwd(), delivery: 'commit' });
    const exclude = path.join(repo, '.git', 'info', 'exclude');
    const text = existsSync(exclude) ? readFileSync(exclude, 'utf8') : '';
    expect(text).not.toContain('# >>> agent-control-center');
    const userSkill: OutputFile = { path: '.cursor/skills/daily-report/SKILL.md', scope: 'user', targetId: 'cursor', content: '' };
    expect(destinationFor(userSkill, repo, home)).toBe(path.join(home, '.cursor', 'skills', 'daily-report', 'SKILL.md'));
  });

  it('prints nothing when sync is quiet', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-repo-'));
    process.env.ACC_HOME = home;
    execFileSync('git', ['init'], { cwd: repo });
    initAcc(process.cwd());
    const chunks: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      chunks.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      await run(['sync', repo, '--quiet']);
    } finally {
      process.stdout.write = write;
    }
    expect(chunks.join('')).toBe('');
  });
});
