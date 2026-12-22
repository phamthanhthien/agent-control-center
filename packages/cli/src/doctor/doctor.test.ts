import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { builtShimSource, installShim, shimPath } from '@acc/hooks-runtime';
import { renderClaudeHooks } from '@acc/adapters-claude-code';
import { renderCursorHooks } from '@acc/adapters-cursor';
import { materialize } from '@acc/core';
import { doctor, initAcc } from '../commands/engine.js';
import { doctorChecks } from './doctorChecks.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME, user: process.env.USERPROFILE };
const telemetry = { node: 'node', shim: '/x/.acc/bin/acc-hook.mjs' };

interface Env {
  acc: string;
  home: string;
  repo: string;
}

function setup(): Env {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-doctor-'));
  const env = { acc: path.join(root, 'acc-home'), home: path.join(root, 'home'), repo: path.join(root, 'repo') };
  mkdirSync(env.home, { recursive: true });
  mkdirSync(env.repo, { recursive: true });
  process.env.ACC_HOME = env.acc;
  process.env.HOME = env.home;
  process.env.USERPROFILE = env.home;
  execFileSync('git', ['init', '-q'], { cwd: env.repo });
  initAcc(process.cwd());
  const db = openDatabase(path.join(env.acc, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('ws', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(env.repo);
  closeDatabase(db);
  return env;
}

function put(base: string, rel: string, content: string): void {
  const file = path.join(base, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

const cursorFile = () => materialize('', renderCursorHooks([], { telemetry })[0]!);
const claudeFile = () => materialize('', renderClaudeHooks([], 'local', { telemetry })[0]!);

beforeEach(() => {
  delete process.env.ACC_HOME;
});

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
    ['USERPROFILE', saved.user],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('acc doctor hook checks', () => {
  it('warns when the hook script is not installed', () => {
    setup();
    expect(doctor(process.cwd())).toContain('warn hook script not installed (acc hooks install)');
  });

  it('reports the installed hook script as current, then as outdated after it changes', () => {
    const env = setup();
    installShim(env.acc);
    expect(doctor(process.cwd())).toContain('ok hook script matches this CLI');
    writeFileSync(shimPath(env.acc), `${readFileSync(builtShimSource(), 'utf8')}// old\n`);
    expect(doctor(process.cwd())).toContain('warn hook script is outdated (acc hooks install)');
  });

  it('warns when Cursor and Claude Code hooks are both installed for the same repo', () => {
    const env = setup();
    put(env.repo, '.cursor/hooks.json', cursorFile());
    put(env.repo, '.claude/settings.local.json', claudeFile());
    const lines = doctor(process.cwd());
    expect(lines.some((line) => line.startsWith('warn ws: ACC hooks are installed for Cursor and Claude Code'))).toBe(true);
    expect(lines).not.toContain('ok no duplicate Cursor and Claude Code hooks');
  });

  it('does not warn about duplicates when only Cursor is installed', () => {
    const env = setup();
    put(env.repo, '.cursor/hooks.json', cursorFile());
    const lines = doctor(process.cwd());
    expect(lines).toContain('ok no duplicate Cursor and Claude Code hooks');
    expect(lines).toContain('ok Cursor hooks are not user-scope only');
  });

  it('warns when Cursor hooks exist only at user scope', () => {
    const env = setup();
    put(env.home, '.cursor/hooks.json', cursorFile());
    const lines = doctor(process.cwd());
    expect(lines.some((line) => line.startsWith('warn ws: Cursor hooks are only in ~/.cursor/hooks.json') && line.includes('re-sync hook'))).toBe(true);
  });

  it('is quiet about user scope when the project file exists too', () => {
    const env = setup();
    put(env.home, '.cursor/hooks.json', cursorFile());
    put(env.repo, '.cursor/hooks.json', cursorFile());
    expect(doctor(process.cwd()).some((line) => line.includes('only in ~/.cursor/hooks.json'))).toBe(false);
  });

  it('every line starts with ok, warn or fail', () => {
    setup();
    for (const line of doctor(process.cwd())) expect(line).toMatch(/^(ok|warn|fail) /);
  });
});

describe('acc doctor Hermes MCP check', () => {
  const options = (home: string) => ({ workspaces: [], home, pathEnv: '', kiroVersion: null, accBin: '/x/bin/acc.js' });

  it('says nothing about Hermes when its config.yaml has no ACC region, and checks the command when it has one', async () => {
    const env = setup();
    put(env.home, '.hermes/config.yaml', 'model: x\nmcp_servers:\n  other:\n    command: /nonexistent/other\n');
    expect((await doctorChecks(options(env.home))).some((line) => line.includes('hermes config.yaml'))).toBe(false);
    const region = [
      'mcp_servers:',
      '  # >>> agent-control-center',
      '  agent-control-center:',
      '    command: "/nonexistent/node"',
      '    args: ["/nonexistent/acc.js", "mcp", "serve"]',
      '  # <<< agent-control-center',
      '',
    ].join('\n');
    put(env.home, '.hermes/config.yaml', region);
    expect(await doctorChecks(options(env.home))).toContain(
      'warn mcp hermes config.yaml command /nonexistent/node is not executable (node moved or removed?): acc init rewrites it'
    );
  });
});

describe('acc doctor stray temp files', () => {
  const OLD = new Date('2026-01-01T00:00:00Z');
  const options = (home: string, extra: Record<string, unknown> = {}) => ({
    workspaces: [],
    home,
    pathEnv: '',
    kiroVersion: null,
    accBin: '/x/bin/acc.js',
    ...extra,
  });
  const strayLines = (lines: string[]) => lines.filter((line) => line.includes('stray temp') || line.includes('temp file'));

  function stale(base: string, rel: string, date: Date = OLD): string {
    put(base, rel, '{}');
    const file = path.join(base, rel);
    utimesSync(file, date, date);
    return file;
  }

  it('says ok when no temp file is left', async () => {
    const env = setup();
    put(env.home, '.cursor/mcp.json', '{}');
    expect(strayLines(await doctorChecks(options(env.home)))).toEqual(['ok no stray temp files next to ACC config files']);
  });

  it('warns about an old temp file next to a user-level file, in the new and the old name', async () => {
    const env = setup();
    const fresh = stale(env.home, '.cursor/.mcp.json.acc-123-a1b2c3.tmp');
    const legacy = stale(env.home, '.kiro/settings/mcp.json.456.acc-tmp');
    const lines = strayLines(await doctorChecks(options(env.home)));
    expect(lines).toEqual([fresh, legacy].sort().map((file) => `warn temp file ${file} was left by an interrupted write: acc doctor --fix removes it`));
  });

  it('looks in ACC_HOME, a repo and the Claude file in the home folder', async () => {
    const env = setup();
    const files = [
      stale(env.home, '.claude.json.9.acc-tmp'),
      stale(env.acc, 'bin/.acc-cli.json.acc-1-abcdef.tmp'),
      stale(env.repo, '.cursor/.hooks.json.acc-1-abcdef.tmp'),
      stale(env.repo, '.mcp.json.7.acc-tmp'),
    ];
    const lines = strayLines(await doctorChecks(options(env.home, { workspaces: [{ id: 'ws', path: env.repo, delivery: 'local' }] })));
    for (const file of files) expect(lines.some((line) => line.includes(file))).toBe(true);
    expect(lines).toHaveLength(files.length);
  });

  it('ignores a temp file younger than a minute (a write may be running) and files that are not temp files', async () => {
    const env = setup();
    stale(env.home, '.cursor/.mcp.json.acc-1-abcdef.tmp', new Date(Date.now() - 5_000));
    stale(env.home, '.cursor/mcp.json.bak');
    stale(env.home, '.cursor/notes.tmp');
    stale(env.home, '.cursor/.hidden.tmp');
    expect(strayLines(await doctorChecks(options(env.home)))).toEqual(['ok no stray temp files next to ACC config files']);
  });

  it('deletes the stray files with fix, and only those', async () => {
    const env = setup();
    const stray = stale(env.home, '.cursor/.mcp.json.acc-1-abcdef.tmp');
    const keep = stale(env.home, '.cursor/mcp.json');
    const lines = strayLines(await doctorChecks(options(env.home, { fix: true })));
    expect(lines).toEqual([`ok removed stray temp file ${stray}`]);
    expect(existsSync(stray)).toBe(false);
    expect(existsSync(keep)).toBe(true);
    expect(strayLines(await doctorChecks(options(env.home)))).toEqual(['ok no stray temp files next to ACC config files']);
  });
});
