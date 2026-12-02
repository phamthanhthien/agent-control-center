import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initAcc, syncRepo } from './engine.js';
import { staleTargetFiles } from './staleTargets.js';

const cwd = process.cwd();
const previous = process.env.ACC_HOME;
let root: string;
let repo: string;

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function config(claude: boolean): string {
  return `schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n  - { id: kiro, use: builtin:kiro, enabled: true }\n  - { id: claude-code, use: builtin:claude-code, enabled: ${claude} }\n`;
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'acc-root-'));
  repo = mkdtempSync(path.join(tmpdir(), 'acc-repo-'));
  process.env.ACC_HOME = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  write(path.join(root, 'acc.config.yaml'), config(true));
  write(
    path.join(root, 'registry/bootstrap/acc-bootstrap.md'),
    `---\nid: acc-bootstrap\ntitle: boot\nactivation: always\ncritical: true\nlocked: true\ntags: []\npriority: 0\n---\nCall get_rules.\n`
  );
  write(path.join(root, 'registry/mcp/servers.yaml'), `servers:\n  acc:\n    command: acc\n    args: ['mcp', 'serve']\n`);
  process.chdir(root);
  initAcc(root);
});

afterEach(() => {
  process.chdir(cwd);
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

describe('files of a disabled target', () => {
  it('are removed on the next sync, merged files and hand edits stay', async () => {
    await syncRepo(repo, { accRoot: root });
    expect(existsSync(path.join(repo, '.claude/rules/acc/acc-bootstrap.md'))).toBe(true);
    expect(existsSync(path.join(repo, 'CLAUDE.local.md'))).toBe(true);
    // The owner edits the Claude file they hold, and adds their own server to the merged MCP file.
    writeFileSync(path.join(repo, 'CLAUDE.local.md'), '# mine\n');
    write(path.join(repo, '.mcp.json'), `${JSON.stringify({ mcpServers: { mine: { command: 'x' } } })}\n`);

    write(path.join(root, 'acc.config.yaml'), config(false));
    const result = await syncRepo(repo, { accRoot: root });
    expect(existsSync(path.join(repo, '.claude/rules/acc/acc-bootstrap.md'))).toBe(false);
    expect(existsSync(path.join(repo, '.claude/rules'))).toBe(false);
    expect(result.files.find((file) => file.path === '.claude/rules/acc/acc-bootstrap.md')?.status).toBe('remove');
    // Edited: kept. Merged: not judged at all.
    expect(readFileSync(path.join(repo, 'CLAUDE.local.md'), 'utf8')).toBe('# mine\n');
    expect(result.files.find((file) => file.path === 'CLAUDE.local.md')?.status).toBe('kept-modified');
    expect(JSON.parse(readFileSync(path.join(repo, '.mcp.json'), 'utf8')).mcpServers.mine).toEqual({ command: 'x' });
    // Cursor and Kiro are untouched.
    expect(existsSync(path.join(repo, '.cursor/rules/acc/acc-bootstrap.mdc'))).toBe(true);
    expect(existsSync(path.join(repo, '.kiro/steering/acc-acc-bootstrap.md'))).toBe(true);
    // The source in .acc stays for the targets that still use it, and a second sync is quiet.
    expect(existsSync(path.join(repo, '.acc/rules/acc-bootstrap.md'))).toBe(true);
    const again = await syncRepo(repo, { accRoot: root });
    expect(again.files.filter((file) => file.status === 'remove')).toEqual([]);
  });

  it('does nothing in a dry run', async () => {
    await syncRepo(repo, { accRoot: root });
    write(path.join(root, 'acc.config.yaml'), config(false));
    await syncRepo(repo, { accRoot: root, dryRun: true });
    expect(existsSync(path.join(repo, '.claude/rules/acc/acc-bootstrap.md'))).toBe(true);
    rmSync(path.join(repo, '.claude'), { recursive: true, force: true });
  });
});

describe('staleTargetFiles', () => {
  it('skips merged files, unknown targets and files still rendered', () => {
    const rows = [
      { path: '.mcp.json', targetId: 'claude-code', status: 'managed', scope: 'workspace' },
      { path: '.codex/config.toml', targetId: 'codex', status: 'managed', scope: 'workspace' },
      { path: 'AGENTS.md', targetId: 'agents-md', status: 'managed', scope: 'workspace' },
      { path: '.acc/rules/a.md', targetId: 'acc', status: 'managed', scope: 'workspace' },
      { path: '.claude/rules/acc/a.md', targetId: 'claude-code', status: 'managed', scope: 'workspace' },
      { path: '.claude/rules/acc/b.md', targetId: 'claude-code', status: 'drift', scope: 'workspace' },
      { path: '.claude/rules/acc/c.md', targetId: 'claude-code', status: 'managed', scope: 'user' },
    ];
    expect(staleTargetFiles(rows, ['cursor'], new Set()).map((file) => file.path)).toEqual(['.claude/rules/acc/a.md']);
    expect(staleTargetFiles(rows, ['cursor'], new Set(['.claude/rules/acc/a.md']))).toEqual([]);
  });
});
