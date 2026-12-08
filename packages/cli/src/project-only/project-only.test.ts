import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addMemory, closeDatabase, openDatabase, setMemorySetting } from '@acc/db';
import { run } from '../index.js';
import { initAcc, syncRepo } from '../commands/engine.js';
import { applyProjectOnly, keepOptions, parseKeepTokens, previewProjectOnly, readWorkspaceProjectOnly } from './service.js';
import { budgetReport } from '../budget/service.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME, registry: process.env.ACC_REGISTRY };
let home: string;
let repo: string;
let fixture: string;

function put(base: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
  writeFileSync(path.join(base, file), text);
}

beforeEach(async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-pos-'));
  home = path.join(root, 'acc');
  repo = path.join(root, 'app');
  fixture = path.join(root, 'registry-root');
  mkdirSync(repo, { recursive: true });
  mkdirSync(path.join(root, 'home'), { recursive: true });
  process.env.ACC_HOME = home;
  process.env.HOME = path.join(root, 'home');
  process.env.ACC_REGISTRY = fixture;
  execFileSync('git', ['init', '-q'], { cwd: repo });
  put(
    fixture,
    'acc.config.yaml',
    'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: files }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n  - { id: kiro, use: builtin:kiro, enabled: true }\n'
  );
  put(
    fixture,
    'registry/rules/line-endings.md',
    '---\nid: line-endings\ntitle: Line endings\nactivation: always\ncritical: true\nlocked: true\n---\nUse LF.\n'
  );
  put(fixture, 'registry/rules/commit-rules.md', '---\nid: commit-rules\ntitle: Commit rules\nactivation: always\n---\nConventional commits.\n');
  put(
    fixture,
    'registry/rules/code-comments-english.md',
    '---\nid: code-comments-english\ntitle: English comments\nactivation: always\n---\nWrite comments in English.\n'
  );
  put(fixture, 'registry/skills/daily-report/SKILL.md', '---\nname: daily-report\ndescription: Daily report\n---\nWrite it.\n');
  put(fixture, 'registry/mcp/servers.yaml', "servers:\n  acc:\n    command: acc\n    args: ['mcp', 'serve']\n");
  initAcc(fixture);
  await syncRepo(repo, { accRoot: fixture });
});

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
    ['ACC_REGISTRY', saved.registry],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function cli(...argv: string[]): Promise<{ out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const o = process.stdout.write.bind(process.stdout);
  const e = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => (out.push(String(chunk)), true)) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => (err.push(String(chunk)), true)) as typeof process.stderr.write;
  try {
    await run(argv);
  } finally {
    process.stdout.write = o;
    process.stderr.write = e;
    process.exitCode = 0;
  }
  return { out: out.join(''), err: err.join('') };
}

describe('project-only service', () => {
  it('lists only global items the owner can keep', () => {
    const options = keepOptions('app', fixture).map((item) => `${item.kind}:${item.id}`);
    expect(options).toEqual(expect.arrayContaining(['rule:commit-rules', 'rule:code-comments-english', 'skill:daily-report']));
    expect(options).not.toContain('rule:line-endings');
  });

  it('resolves names and rejects typos', () => {
    expect(parseKeepTokens('app', ['commit-rules', 'skill:daily-report'], fixture)).toEqual([
      { kind: 'rule', id: 'commit-rules' },
      { kind: 'skill', id: 'daily-report' },
    ]);
    expect(() => parseKeepTokens('app', ['commit-rulez'], fixture)).toThrow(/commit-rulez/);
  });

  it('previews the files and the tokens without storing anything', async () => {
    const preview = await previewProjectOnly('app', { on: true, keep: [{ kind: 'rule', id: 'commit-rules' }] }, { accRoot: fixture });
    const removed = preview.files.filter((file) => file.change === 'remove').map((file) => file.path);
    expect(removed).toEqual(expect.arrayContaining(['.cursor/rules/acc/code-comments-english.mdc', '.kiro/steering/acc-code-comments-english.md']));
    expect(removed.some((file) => file.includes('commit-rules'))).toBe(false);
    expect(preview.agents.length).toBeGreaterThan(0);
    for (const agent of preview.agents) expect(agent.after).toBeLessThan(agent.before);
    expect(readWorkspaceProjectOnly('app')).toEqual({ on: false, keep: [] });
    expect(existsSync(path.join(repo, '.cursor/rules/acc/code-comments-english.mdc'))).toBe(true);
  });

  it('applies the mode, and the budget follows it', async () => {
    const before = await budgetReport('app', { accRoot: fixture, fresh: true });
    await applyProjectOnly('app', { on: true, keep: [] }, { accRoot: fixture });
    expect(readWorkspaceProjectOnly('app').on).toBe(true);
    expect(existsSync(path.join(repo, '.cursor/rules/acc/code-comments-english.mdc'))).toBe(false);
    const after = await budgetReport('app', { accRoot: fixture });
    expect(after.projectOnly.on).toBe(true);
    expect(after.agents[0]?.total).toBeLessThan(before.agents[0]?.total ?? 0);
    await applyProjectOnly('app', { on: false, keep: [] }, { accRoot: fixture });
    expect(existsSync(path.join(repo, '.cursor/rules/acc/code-comments-english.mdc'))).toBe(true);
  });

  it('shows a smaller memory block after the preview of turning the mode on', async () => {
    const db = openDatabase(path.join(home, 'acc.db'));
    addMemory(db, { type: 'convention', scope: 'global', text: 'Global habit: prefix every branch with the ticket id', status: 'active' });
    addMemory(db, { type: 'convention', scope: 'repo', workspace: 'app', text: 'Repo habit: run the linter before a push', status: 'active' });
    setMemorySetting(db, 'app', 'inject', 'on');
    closeDatabase(db);
    const preview = await previewProjectOnly('app', { on: true, keep: [] }, { accRoot: fixture });
    const total = (key: 'before' | 'after') => preview.agents.reduce((sum, agent) => sum + agent[key], 0);
    expect(total('after')).toBeLessThan(total('before'));
  });
});

describe('acc workspace set', () => {
  it('shows the setting, previews, and applies with --yes', async () => {
    expect((await cli('workspace', 'set', 'app')).out).toBe('app: project-only off\n');
    const shown = await cli('workspace', 'set', 'app', '--project-only', 'on', '--keep', 'commit-rules');
    expect(shown.out).toContain('remove .cursor/rules/acc/code-comments-english.mdc');
    expect(shown.out).toContain('Not applied');
    expect(readWorkspaceProjectOnly('app').on).toBe(false);
    const applied = await cli('workspace', 'set', 'app', '--project-only', 'on', '--keep', 'commit-rules', '--yes');
    expect(applied.out).toContain('Project-only mode is on for app');
    expect(readWorkspaceProjectOnly('app')).toEqual({ on: true, keep: [{ kind: 'rule', id: 'commit-rules' }] });
    expect((await cli('workspace', 'set', 'app')).out).toBe('app: project-only on, keeps rule:commit-rules\n');
    // Off keeps the allowlist for next time and puts the files back.
    await cli('workspace', 'set', 'app', '--project-only', 'off', '--yes');
    expect(readWorkspaceProjectOnly('app')).toEqual({ on: false, keep: [{ kind: 'rule', id: 'commit-rules' }] });
    expect(existsSync(path.join(repo, '.cursor/rules/acc/code-comments-english.mdc'))).toBe(true);
  });

  it('reports a bad value, a typo and an unknown workspace', async () => {
    expect((await cli('workspace', 'set', 'app', '--project-only', 'maybe')).err).toContain('on or off');
    expect((await cli('workspace', 'set', 'app', '--project-only', 'on', '--keep', 'nope', '--yes')).err).toContain('nope');
    expect((await cli('workspace', 'set', 'ghost', '--project-only', 'on')).err).toContain('Unknown workspace');
    expect(readWorkspaceProjectOnly('app').on).toBe(false);
  });
});
