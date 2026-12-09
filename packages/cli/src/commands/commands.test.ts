import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  databaseBackup,
  databaseMigrate,
  databasePath,
  databaseReset,
  lintAfterScaffold,
  releaseRegistry,
  scaffoldAgent,
  scaffoldRule,
  scaffoldSkill,
} from './commands.js';
import { listTargets, setTargetEnabled } from './targets.js';
import { SPECIFY_INIT_ARGS, speckitInstall, speckitStatus } from './speckit.js';

const previous = process.env.ACC_HOME;

// Without a temp ACC_HOME, resolveAccRoot would take accPath from the real ~/.acc/machine.yaml and the release test
// would bump, commit and tag the real checkout instead of the temp root.
beforeEach(() => {
  process.env.ACC_HOME = mkdtempSync(path.join(tmpdir(), 'acc-cmd-home-'));
});

afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

/** process.env without the git identity and config vars of the calling shell, so only the repo's own config counts. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key)));

function accRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-cmd-'));
  mkdirSync(path.join(root, 'registry', 'rules'), { recursive: true });
  writeFileSync(
    path.join(root, 'acc.config.yaml'),
    `schemaVersion: 1
rulesVersion: 1.0.0
owner: me
source: { type: local, path: . }
defaults: { delivery: local, scope: workspace, contentMode: hybrid }
targets:
  - { id: cursor, use: builtin:cursor, enabled: true }
`
  );
  return root;
}

describe('acc commands', () => {
  it('migrates, backs up, and resets the database only with confirmation', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-db-'));
    process.env.ACC_HOME = home;
    expect(databaseMigrate()).toBe(path.join(home, 'acc.db'));
    expect(existsSync(databasePath())).toBe(true);
    expect(existsSync(databaseBackup())).toBe(true);
    expect(await databaseReset(false)).toBe(false);
    expect(existsSync(databasePath())).toBe(true);
    expect(await databaseReset(true)).toBe(true);
    expect(existsSync(databasePath())).toBe(false);
  });

  it('scaffolds a rule, skill, and agent that lint', () => {
    const root = accRoot();
    expect(scaffoldRule(root, 'sample-rule')).toContain('sample-rule.md');
    expect(scaffoldSkill(root, 'sample-skill')).toContain('SKILL.md');
    expect(scaffoldAgent(root, 'sample-agent')).toContain('sample-agent.md');
    expect(lintAfterScaffold(root)).toEqual([]);
    expect(readFileSync(path.join(root, 'registry/rules/base/sample-rule.md'), 'utf8')).toContain('activation: manual');
  });

  it('enables and disables a target in acc.config.yaml', () => {
    const root = accRoot();
    setTargetEnabled(root, 'cursor', false);
    expect(listTargets(root)[0]?.enabled).toBe(false);
    setTargetEnabled(root, 'cursor', true);
    expect(listTargets(root)[0]?.enabled).toBe(true);
  });

  it('reports Spec Kit instructions when specify is not installed', () => {
    const root = accRoot();
    // A PATH with no `specify` on it: on a machine that has Spec Kit, the real lookup and install are slow (seconds each
    // under load) and would run `specify init` in the temp root. The real install is covered by presetManifest.test.ts.
    const savedPath = process.env.PATH;
    process.env.PATH = mkdtempSync(path.join(tmpdir(), 'acc-no-specify-'));
    try {
      expect(speckitStatus(root).specifyVersion).toBeNull();
      const output = speckitInstall(root, root);
      expect(output).toContain('uv tool install specify-cli');
      expect(output).toContain('specify preset add --dev');
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it('sets Spec Kit up without a per-tool integration', () => {
    expect(SPECIFY_INIT_ARGS).toEqual(expect.arrayContaining(['--integration', 'generic', '--integration-options=--commands-dir .specify/commands/']));
    expect(SPECIFY_INIT_ARGS).not.toContain('none');
    for (const tool of ['cursor-agent', 'kiro-cli', 'claude', 'codex']) expect(SPECIFY_INIT_ARGS).not.toContain(tool);
  });

  it('bumps rulesVersion and tags the git repository', () => {
    const root = accRoot();
    writeFileSync(path.join(root, 'CHANGELOG.md'), '# Changelog\n');
    execFileSync('git', ['init'], { cwd: root, env: gitEnv() });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root, env: gitEnv() });
    execFileSync('git', ['config', 'user.name', 'test'], { cwd: root, env: gitEnv() });
    execFileSync('git', ['add', '.'], { cwd: root, env: gitEnv() });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: root, env: gitEnv() });
    const released = releaseRegistry(root, 'patch');
    expect(released).toEqual({ version: '1.0.1', tagged: true });
    expect(readFileSync(path.join(root, 'acc.config.yaml'), 'utf8')).toContain('rulesVersion: 1.0.1');
    expect(execFileSync('git', ['tag', '--list', 'rules@1.0.1'], { cwd: root, encoding: 'utf8' }).trim()).toBe('rules@1.0.1');
  });

  it('refuses to release a registry that sits inside node_modules', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'acc-release-pkg-'));
    const pack = path.join(base, 'node_modules', '@ptthien', 'acc', 'pack');
    mkdirSync(path.join(pack, 'registry'), { recursive: true });
    writeFileSync(path.join(pack, 'acc.config.yaml'), 'rulesVersion: 1.0.0\n');
    expect(() => releaseRegistry(pack, 'patch')).toThrow(/only works in a clone/);
    expect(readFileSync(path.join(pack, 'acc.config.yaml'), 'utf8')).toBe('rulesVersion: 1.0.0\n');
  });
});
