import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sameLinkTarget } from '@acc/core';
import { afterEach, describe, expect, it } from 'vitest';
import { contentHash, type CanonicalRule, type OutputFile } from '@acc/core';
import { applyLink, inspectLink } from './links.js';
import { initAcc, statusRepo, syncRepo } from './engine.js';
import { linkifyRules, unionRuleContent } from '@acc/core';

/** Windows reports backslashes and absolute junction targets, so a link is compared by where it points. */
function linkPointsTo(file: string, target: string): boolean {
  return sameLinkTarget(file, readlinkSync(file), target);
}

const previous = process.env.ACC_HOME;
afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

function rule(over: Partial<CanonicalRule>): CanonicalRule {
  return {
    id: 'sample',
    title: 'Sample',
    activation: 'always',
    tags: [],
    scope: 'workspace',
    critical: false,
    locked: false,
    enabled: true,
    targets: { include: ['*'], exclude: [] },
    priority: 50,
    body: 'Body.\n',
    sourcePath: 'registry/rules/sample.md',
    contentHash: 'x',
    ...over,
  };
}

function setup(): { home: string; repo: string } {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
  const repo = mkdtempSync(path.join(tmpdir(), 'acc-repo-'));
  process.env.ACC_HOME = home;
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(process.cwd());
  return { home, repo };
}

describe('union rule file', () => {
  it('carries the keys of Cursor, Kiro and Claude Code', () => {
    const text = unionRuleContent(rule({ activation: 'glob', globs: ['src/**/*.ts', 'lib/*.ts'], description: 'Typescript' }));
    expect(text).toContain('alwaysApply: false');
    expect(text).toContain('inclusion: fileMatch');
    expect(text).toContain('globs: "src/**/*.ts, lib/*.ts"');
    expect(text).toContain('paths:\n  - "src/**/*.ts"');
    expect(text).toContain('fileMatchPattern:\n  - "src/**/*.ts"\n  - "lib/*.ts"');
  });

  it('leaves user-scope files and Claude skills alone', () => {
    const files: OutputFile[] = [
      { path: '.cursor/rules/acc/sample.mdc', scope: 'workspace', targetId: 'cursor', content: 'old' },
      { path: '.claude/skills/sample/SKILL.md', scope: 'workspace', targetId: 'claude-code', content: 'skill' },
      { path: '.kiro/steering/acc-skill-x.md', scope: 'workspace', targetId: 'kiro', content: 'x' },
    ];
    const out = linkifyRules(files, [rule({})]);
    expect(out.find((file) => file.path === '.cursor/rules/acc/sample.mdc')?.linkTo).toBe('.acc/rules/sample.md');
    expect(out.find((file) => file.path === '.acc/rules/sample.md')?.linkTo).toBeUndefined();
    expect(out.find((file) => file.path === '.claude/skills/sample/SKILL.md')?.linkTo).toBeUndefined();
    expect(out.find((file) => file.path === '.kiro/steering/acc-skill-x.md')?.linkTo).toBeUndefined();
  });
});

describe('applyLink', () => {
  const file: OutputFile = {
    path: '.cursor/rules/acc/a.mdc',
    scope: 'workspace',
    targetId: 'cursor',
    content: 'src\n',
    linkTo: '.acc/rules/a.md',
    linkKind: 'file',
  };

  function repoWithSource(): string {
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-link-'));
    mkdirSync(path.join(repo, '.acc/rules'), { recursive: true });
    writeFileSync(path.join(repo, '.acc/rules/a.md'), 'src\n');
    return repo;
  }

  it('creates a relative link and then does nothing', () => {
    const repo = repoWithSource();
    expect(applyLink(repo, file, inspectLink(repo, file), { mode: 'auto', replaceable: true })).toBe('linked');
    expect(linkPointsTo(path.join(repo, file.path), '../../../.acc/rules/a.md')).toBe(true);
    expect(readFileSync(path.join(repo, file.path), 'utf8')).toBe('src\n');
    expect(applyLink(repo, file, inspectLink(repo, file), { mode: 'auto', replaceable: true })).toBe('unchanged');
  });

  it('writes a copy when the symlink call fails with EPERM, and in copy mode', () => {
    const repo = repoWithSource();
    const eperm = (): void => {
      throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
    };
    expect(applyLink(repo, file, inspectLink(repo, file), { mode: 'auto', replaceable: true, symlink: eperm })).toBe('copied');
    expect(lstatSync(path.join(repo, file.path)).isSymbolicLink()).toBe(false);
    expect(readFileSync(path.join(repo, file.path), 'utf8')).toBe('src\n');
    const second = repoWithSource();
    expect(applyLink(second, file, inspectLink(second, file), { mode: 'copy', replaceable: true })).toBe('copied');
  });

  it('rethrows other errors and keeps a file that is not replaceable', () => {
    const repo = repoWithSource();
    expect(() =>
      applyLink(repo, file, inspectLink(repo, file), {
        mode: 'auto',
        replaceable: true,
        symlink: () => {
          throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
        },
      })
    ).toThrow('no space');
    mkdirSync(path.join(repo, '.cursor/rules/acc'), { recursive: true });
    writeFileSync(path.join(repo, file.path), 'mine\n');
    expect(applyLink(repo, file, inspectLink(repo, file), { mode: 'auto', replaceable: false })).toBe('kept-modified');
    expect(readFileSync(path.join(repo, file.path), 'utf8')).toBe('mine\n');
  });
});

describe('acc sync with links', () => {
  it('links the tool files into .acc, excludes .acc, and a second sync changes nothing', async () => {
    const { repo } = setup();
    await syncRepo(repo, { accRoot: process.cwd() });
    const cursor = path.join(repo, '.cursor/rules/acc/line-endings.mdc');
    const kiro = path.join(repo, '.kiro/steering/acc-line-endings.md');
    for (const file of [cursor, kiro]) {
      expect(lstatSync(file).isSymbolicLink()).toBe(true);
      expect(readFileSync(file, 'utf8')).toBe(readFileSync(path.join(repo, '.acc/rules/line-endings.md'), 'utf8'));
    }
    expect(readFileSync(path.join(repo, '.git/info/exclude'), 'utf8')).toContain('.acc/');
    expect(JSON.parse(readFileSync(path.join(repo, '.acc/manifest.json'), 'utf8')).entries['.cursor/rules/acc/line-endings.mdc'].kind).toBe('link');
    // MCP config stays a real file.
    expect(lstatSync(path.join(repo, '.cursor/mcp.json')).isSymbolicLink()).toBe(false);

    const old = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
    utimesSync(path.join(repo, '.acc/manifest.json'), old, old);
    utimesSync(path.join(repo, '.acc/rules/line-endings.md'), old, old);
    const result = await syncRepo(repo, { accRoot: process.cwd() });
    expect(statSync(path.join(repo, '.acc/manifest.json')).mtimeMs).toBe(old.getTime());
    expect(statSync(path.join(repo, '.acc/rules/line-endings.md')).mtimeMs).toBe(old.getTime());
    expect(result.files.filter((file) => file.status !== 'managed' && file.status !== 'tracked-skipped')).toEqual([]);
    expect((await statusRepo(repo)).filter((row) => row.status !== 'managed')).toEqual([]);
  });

  it('reports a replaced link as drift and restores it', async () => {
    const { repo } = setup();
    await syncRepo(repo, { accRoot: process.cwd() });
    const cursor = path.join(repo, '.cursor/rules/acc/line-endings.mdc');
    rmSync(cursor);
    writeFileSync(cursor, 'hand written\n');
    expect((await statusRepo(repo)).find((row) => row.path === '.cursor/rules/acc/line-endings.mdc')?.status).toBe('drift');
    const result = await syncRepo(repo, { accRoot: process.cwd() });
    // A hand edit is not overwritten by the migration to a link.
    expect(result.files.find((file) => file.path === '.cursor/rules/acc/line-endings.mdc')?.status).toBe('kept-modified');
    expect(readFileSync(cursor, 'utf8')).toBe('hand written\n');
  });

  it('migrates a copy ACC wrote before into a link, but not an edited one', async () => {
    const { repo } = setup();
    await syncRepo(repo, { accRoot: process.cwd(), delivery: 'commit' });
    expect(lstatSync(path.join(repo, '.cursor/rules/acc/line-endings.mdc')).isSymbolicLink()).toBe(false);
    // Switch to links: files ACC wrote with the old content (hash matches what it stored) become links.
    await syncRepo(repo, { accRoot: process.cwd(), delivery: 'local' });
    expect(lstatSync(path.join(repo, '.cursor/rules/acc/line-endings.mdc')).isSymbolicLink()).toBe(true);
  });

  it('writes copies when link mode is copy or symlinks are refused', async () => {
    const { repo } = setup();
    await syncRepo(repo, {
      accRoot: process.cwd(),
      symlink: () => {
        throw Object.assign(new Error('nope'), { code: 'EPERM' });
      },
    });
    const cursor = path.join(repo, '.cursor/rules/acc/line-endings.mdc');
    expect(lstatSync(cursor).isSymbolicLink()).toBe(false);
    expect(contentHash(readFileSync(cursor, 'utf8'))).toBe(contentHash(readFileSync(path.join(repo, '.acc/rules/line-endings.md'), 'utf8')));
    expect(JSON.parse(readFileSync(path.join(repo, '.acc/manifest.json'), 'utf8')).entries['.cursor/rules/acc/line-endings.mdc'].kind).toBe('copy');
    expect((await statusRepo(repo)).filter((row) => row.status !== 'managed')).toEqual([]);
    const copyRepo = setup().repo;
    await syncRepo(copyRepo, { accRoot: process.cwd(), link: 'copy' });
    expect(lstatSync(path.join(copyRepo, '.kiro/steering/acc-line-endings.md')).isSymbolicLink()).toBe(false);
  });
});
