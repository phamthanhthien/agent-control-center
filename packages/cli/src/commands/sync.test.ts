import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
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

  it.skipIf(process.platform === 'win32')('keeps the mode of the file and leaves no temp file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-atomic-'));
    const file = path.join(dir, '.claude.json');
    writeFileSync(file, '{}\n');
    chmodSync(file, 0o600);
    expect(writeAtomic(file, '{"a":1}\n')).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(['.claude.json']);
  });

  it('writes through a symlink and keeps the link', (context) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-atomic-'));
    const target = path.join(dir, 'dotfiles', 'mcp.json');
    mkdirSync(path.dirname(target));
    writeFileSync(target, '{}\n');
    const file = path.join(dir, 'mcp.json');
    try {
      symlinkSync(target, file);
    } catch {
      return context.skip();
    }
    expect(writeAtomic(file, '{"a":1}\n')).toBe(true);
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('{"a":1}\n');
  });

  it('throws for a dangling link and for a folder instead of replacing them', (context) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-atomic-'));
    mkdirSync(path.join(dir, 'folder'));
    expect(() => writeAtomic(path.join(dir, 'folder'), '{}\n')).toThrow(/Refusing to write/);
    try {
      symlinkSync(path.join(dir, 'missing'), path.join(dir, 'dangling'));
    } catch {
      return context.skip();
    }
    expect(() => writeAtomic(path.join(dir, 'dangling'), '{}\n')).toThrow(/Refusing to write/);
    expect(lstatSync(path.join(dir, 'dangling')).isSymbolicLink()).toBe(true);
  });
});

describe('acc sync', () => {
  it('leaves a malformed workspace MCP file for manual repair and merges the other target', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'acc-sync-mcp-'));
    try {
      process.env.ACC_HOME = path.join(root, 'acc-home');
      const repo = path.join(root, 'repo');
      mkdirSync(path.join(repo, '.cursor'), { recursive: true });
      mkdirSync(path.join(repo, '.kiro', 'settings'), { recursive: true });
      execFileSync('git', ['init'], { cwd: repo });
      initAcc(process.cwd(), { targets: ['cursor', 'kiro'] });
      const cursor = path.join(repo, '.cursor', 'mcp.json');
      const kiro = path.join(repo, '.kiro', 'settings', 'mcp.json');
      writeFileSync(cursor, '{\n  "broken": }\n');
      writeFileSync(kiro, '{\n  // keep my preferences\n  "mcpServers": {"agent-control-center":{"command":"old","disabledTools":["search"]}},\n}\n');
      const result = await syncRepo(repo, { accRoot: process.cwd() });
      expect(result.files.find((file) => file.path === '.cursor/mcp.json')?.status).toBe('manual');
      expect(result.warnings).toContainEqual(expect.stringMatching(/\.cursor\/mcp\.json: not valid JSON \(line 2, column \d+\)/));
      expect(readFileSync(cursor, 'utf8')).toBe('{\n  "broken": }\n');
      const written = readFileSync(kiro, 'utf8');
      expect(written).toContain('// keep my preferences');
      expect(written).toContain('"disabledTools"');
      expect(written).not.toContain('"command":"old"');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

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

  it('takes the files of an AI tool that was switched off back out of the repo', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-repo-'));
    const root = mkdtempSync(path.join(tmpdir(), 'acc-root-'));
    process.env.ACC_HOME = home;
    execFileSync('git', ['init'], { cwd: repo });
    mkdirSync(path.join(root, 'registry', 'rules'), { recursive: true });
    // The MCP server list, so ACC writes its entry into the shared .mcp.json.
    mkdirSync(path.join(root, 'registry', 'mcp'), { recursive: true });
    copyFileSync(path.join(process.cwd(), 'registry', 'mcp', 'servers.yaml'), path.join(root, 'registry', 'mcp', 'servers.yaml'));
    for (const id of ['line-endings', 'code-comments-english'])
      writeFileSync(
        path.join(root, 'registry', 'rules', `${id}.md`),
        `---\nid: ${id}\ntitle: ${id}\nactivation: always\nscope: workspace\npriority: 10\nowner: me\nsince: 0.1.0\n---\nBody of ${id}.\n`
      );
    const config = (claude: boolean) =>
      `schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n  - { id: claude-code, use: builtin:claude-code, enabled: ${claude} }\n`;
    writeFileSync(path.join(root, 'acc.config.yaml'), config(true));
    // The owner's own MCP server sits next to ACC's in the shared .mcp.json.
    writeFileSync(path.join(repo, '.mcp.json'), `${JSON.stringify({ mcpServers: { mine: { command: 'mine' } } }, null, 2)}\n`);
    initAcc(root);
    await syncRepo(repo, { accRoot: root });
    const claudeRule = path.join(repo, '.claude', 'rules', 'acc', 'line-endings.md');
    const editedRule = path.join(repo, '.claude', 'rules', 'acc', 'code-comments-english.md');
    expect(existsSync(claudeRule)).toBe(true);
    expect(readFileSync(path.join(repo, '.mcp.json'), 'utf8')).toContain('"agent-control-center"');
    // The rule file is a link into .acc/: replace it, or the edit would go into the shared source.
    rmSync(editedRule);
    writeFileSync(editedRule, 'my own words\n');

    writeFileSync(path.join(root, 'acc.config.yaml'), config(false));
    const dry = await syncRepo(repo, { accRoot: root, dryRun: true });
    expect(dry.files.find((file) => file.path === '.claude/rules/acc/line-endings.md')?.status).toBe('remove');
    expect(existsSync(claudeRule)).toBe(true);

    const result = await syncRepo(repo, { accRoot: root });
    const status = (rel: string) => result.files.find((file) => file.path === rel)?.status;
    expect(status('.claude/rules/acc/line-endings.md')).toBe('remove');
    expect(status('.claude/rules/acc/code-comments-english.md')).toBe('kept-modified');
    expect(status('.mcp.json')).toBe('clean');
    expect(existsSync(claudeRule)).toBe(false);
    expect(readFileSync(editedRule, 'utf8')).toBe('my own words\n');
    expect(JSON.parse(readFileSync(path.join(repo, '.mcp.json'), 'utf8'))).toEqual({ mcpServers: { mine: { command: 'mine' } } });
    // Cursor is still on: its files stay.
    expect(existsSync(path.join(repo, '.cursor', 'rules', 'acc', 'line-endings.mdc'))).toBe(true);

    // Removed rows are gone; the hand-edited file keeps its row and is reported again, nothing else.
    const again = await syncRepo(repo, { accRoot: root });
    expect(again.files.filter((file) => file.targetId === 'claude-code').map((file) => `${file.status} ${file.path}`)).toEqual([
      'kept-modified .claude/rules/acc/code-comments-english.md',
    ]);
  });
});
