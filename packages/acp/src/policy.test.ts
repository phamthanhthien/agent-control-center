import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PathOutsideError, isInside, resolveInside } from './pathGuard.js';
import { SessionPolicy, commandOf, pathsOf, pickOption, programOf, type PermissionOption } from './policy.js';

function folder() {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-acp-policy-'));
  mkdirSync(path.join(root, 'repo', 'src'), { recursive: true });
  mkdirSync(path.join(root, 'elsewhere'));
  return { root, repo: path.join(root, 'repo'), elsewhere: path.join(root, 'elsewhere') };
}

describe('path guard', () => {
  it('accepts the folder itself, files below it and files that do not exist yet', () => {
    const { repo } = folder();
    expect(isInside(repo, repo)).toBe(true);
    expect(isInside(repo, path.join(repo, 'src', 'a.ts'))).toBe(true);
    expect(isInside(repo, 'src/new/deep/file.ts')).toBe(true);
  });

  it('rejects ../ escapes, absolute paths elsewhere and a sibling that shares a name prefix', () => {
    const { root, repo } = folder();
    expect(isInside(repo, '../elsewhere/a')).toBe(false);
    expect(isInside(repo, path.join(root, 'elsewhere', 'a'))).toBe(false);
    mkdirSync(`${repo}-copy`);
    expect(isInside(repo, path.join(`${repo}-copy`, 'a'))).toBe(false);
    expect(isInside(repo, '/etc/hosts')).toBe(false);
  });

  it('rejects a symbolic link that points out of the folder', () => {
    const { repo, elsewhere } = folder();
    symlinkSync(elsewhere, path.join(repo, 'link'));
    expect(isInside(repo, 'link/secret.txt')).toBe(false);
    expect(() => resolveInside(repo, 'link/secret.txt')).toThrow(PathOutsideError);
  });

  it('resolves a relative path from the folder', () => {
    const { repo } = folder();
    expect(resolveInside(repo, 'src/a.ts')).toBe(path.join(repo, 'src', 'a.ts'));
  });
});

describe('session policy', () => {
  const info = (kind: string, paths: string[] = [], extra: { command?: string; title?: string } = {}) => ({ kind, paths, ...extra });

  it('answers reads inside the folder, and search and think, without asking', () => {
    const { repo } = folder();
    const policy = new SessionPolicy(repo);
    expect(policy.evaluate(info('read', ['src/a.ts'])).action).toBe('allow');
    expect(policy.evaluate(info('search')).action).toBe('allow');
    expect(policy.evaluate(info('think')).action).toBe('allow');
  });

  it('asks for writes, commands, network and unknown actions', () => {
    const { repo } = folder();
    const policy = new SessionPolicy(repo);
    for (const kind of ['edit', 'delete', 'move', 'execute', 'fetch', 'other', 'switch_mode'])
      expect(policy.evaluate(info(kind, ['src/a.ts'])).action).toBe('ask');
  });

  it('asks for anything outside the folder, even a read', () => {
    const { repo, elsewhere } = folder();
    const policy = new SessionPolicy(repo);
    expect(policy.evaluate(info('read', [path.join(elsewhere, 'a')])).action).toBe('ask');
    expect(policy.evaluate(info('read', ['../elsewhere/a'])).action).toBe('ask');
  });

  it('asks for a file read whose path it cannot see', () => {
    const { repo } = folder();
    expect(new SessionPolicy(repo).evaluate(info('read')).action).toBe('ask');
  });

  it('remembers Always for the kind, inside the folder, for this session only', () => {
    const { repo, elsewhere } = folder();
    const policy = new SessionPolicy(repo);
    expect(policy.evaluate(info('edit', ['a.ts'])).action).toBe('ask');
    expect(policy.remember(info('edit', ['a.ts']))).toBe(true);
    expect(policy.evaluate(info('edit', ['b.ts']))).toMatchObject({ action: 'allow', reason: 'always allowed in this session' });
    // Outside the folder is still asked.
    expect(policy.evaluate(info('edit', [path.join(elsewhere, 'x')])).action).toBe('ask');
    // Another kind is not unlocked.
    expect(policy.evaluate(info('delete', ['b.ts'])).action).toBe('ask');
    // A new session starts with nothing remembered.
    expect(new SessionPolicy(repo).evaluate(info('edit', ['b.ts'])).action).toBe('ask');
  });

  it('keys an Always on a command by its program', () => {
    const { repo } = folder();
    const policy = new SessionPolicy(repo);
    policy.remember(info('execute', [], { command: 'git status' }));
    expect(policy.evaluate(info('execute', [], { command: 'git log' })).action).toBe('allow');
    expect(policy.evaluate(info('execute', [], { command: 'rm -rf x' })).action).toBe('ask');
  });

  it('refuses to remember an Always for a call outside the folder', () => {
    const { repo, elsewhere } = folder();
    const policy = new SessionPolicy(repo);
    expect(policy.remember(info('edit', [path.join(elsewhere, 'x')]))).toBe(false);
    expect(policy.rememberedKeys).toEqual([]);
  });
});

describe('read-only policy (side chats)', () => {
  const info = (kind: string, paths: string[] = [], extra: { command?: string; title?: string } = {}) => ({ kind, paths, ...extra });

  it('allows reads, searches and thinking inside the folder', () => {
    const { repo } = folder();
    const policy = new SessionPolicy(repo, 'readonly');
    expect(policy.evaluate(info('read', ['src/a.ts']))).toMatchObject({ action: 'allow' });
    expect(policy.evaluate(info('search', ['src']))).toMatchObject({ action: 'allow' });
    expect(policy.evaluate(info('think'))).toMatchObject({ action: 'allow' });
  });

  it('denies every action that changes something or reaches out, with no question', () => {
    const { repo } = folder();
    const policy = new SessionPolicy(repo, 'readonly');
    for (const kind of ['edit', 'delete', 'move', 'fetch', 'other', 'switch_mode']) {
      expect(policy.evaluate(info(kind, ['src/a.ts']))).toMatchObject({ action: 'deny' });
    }
    expect(policy.evaluate(info('execute', [], { command: 'echo hi > a.txt' }))).toMatchObject({ action: 'deny' });
    expect(policy.evaluate(info('execute', [], { command: 'git status' }))).toMatchObject({ action: 'deny' });
    expect(policy.evaluate({ paths: ['src/a.ts'] })).toMatchObject({ action: 'deny' });
  });

  it('denies a read outside the folder or of an unknown path instead of asking', () => {
    const { repo, elsewhere } = folder();
    const policy = new SessionPolicy(repo, 'readonly');
    expect(policy.evaluate(info('read', [path.join(elsewhere, 'a')]))).toMatchObject({ action: 'deny' });
    expect(policy.evaluate(info('read', ['../elsewhere/a']))).toMatchObject({ action: 'deny' });
    expect(policy.evaluate(info('read'))).toMatchObject({ action: 'deny' });
  });

  it('cannot be unlocked by remembering an Always, and says what it is', () => {
    const { repo } = folder();
    const policy = new SessionPolicy(repo, 'readonly');
    expect(policy.remember(info('edit', ['a.ts']))).toBe(false);
    expect(policy.evaluate(info('edit', ['a.ts']))).toMatchObject({ action: 'deny' });
    expect(policy.readonly).toBe(true);
    expect(new SessionPolicy(repo).readonly).toBe(false);
  });

  it('leaves the normal policy as it was', () => {
    const { repo } = folder();
    expect(new SessionPolicy(repo).evaluate(info('edit', ['a.ts'])).action).toBe('ask');
  });
});

describe('permission options', () => {
  const kiro: PermissionOption[] = [
    { optionId: 'allow_once', name: 'Yes', kind: 'allow_once' },
    { optionId: 'allow_always', name: 'Always', kind: 'allow_always' },
    { optionId: 'reject_once', name: 'No', kind: 'reject_once' },
  ];
  const cursor: PermissionOption[] = [
    { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
    { optionId: 'allow-always', name: 'Allow always', kind: 'allow_always' },
    { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
  ];

  // acp_adapter/permissions.py: the session scope has no ACP kind, so Hermes sends it as `allow_always` with the id `allow_session`.
  const hermes: PermissionOption[] = [
    { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
    { optionId: 'allow_session', name: 'Allow for session', kind: 'allow_always' },
    { optionId: 'allow_always', name: 'Allow always', kind: 'allow_always' },
    { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
    { optionId: 'deny_always', name: 'Deny always', kind: 'reject_always' },
  ];

  it('never answers a Hermes prompt with an option that persists beyond one call', () => {
    expect(pickOption(hermes, 'allow_once')?.optionId).toBe('allow_once');
    expect(pickOption(hermes, 'allow_session')?.optionId).toBe('allow_once');
    expect(pickOption(hermes, 'reject')?.optionId).toBe('deny');
    // A once-only prompt (a protected write, or a smart denial) has the same two options.
    expect(pickOption([hermes[0]!, hermes[3]!], 'allow_session')?.optionId).toBe('allow_once');
  });

  it('maps the three answers to the option ids each agent sent', () => {
    expect(pickOption(kiro, 'allow_once')?.optionId).toBe('allow_once');
    expect(pickOption(cursor, 'allow_once')?.optionId).toBe('allow-once');
    expect(pickOption(cursor, 'reject')?.optionId).toBe('reject-once');
  });

  it('answers "always in this session" with the agent\'s allow once, so the agent keeps no permanent trust', () => {
    expect(pickOption(kiro, 'allow_session')?.optionId).toBe('allow_once');
  });

  it('falls back to allow always when there is no allow once, and to nothing when there is no match', () => {
    expect(pickOption([{ optionId: 'a', name: 'A', kind: 'allow_always' }], 'allow_once')?.optionId).toBe('a');
    expect(pickOption([{ optionId: 'a', name: 'A', kind: 'allow_always' }], 'reject')).toBeUndefined();
  });
});

describe('tool input helpers', () => {
  it('reads paths from locations and the usual raw input keys', () => {
    expect(pathsOf([{ path: '/a' }], { path: 'b', nested: { file_path: 'c' }, files: ['d'], n: 1 }).sort()).toEqual(['/a', 'b', 'c', 'd']);
    expect(pathsOf(null, undefined)).toEqual([]);
    expect(pathsOf(null, { uri: 'file:///x/y' })).toEqual(['/x/y']);
  });

  it('reads the command and its program', () => {
    expect(commandOf({ command: 'git status' })).toBe('git status');
    expect(commandOf('x')).toBeNull();
    expect(programOf('/usr/bin/git status')).toBe('git');
    expect(programOf(undefined)).toBe('command');
  });
});

describe('verify policy', () => {
  const policy = new SessionPolicy(process.cwd(), 'verify', ['pnpm', 'node']);
  it('allows reads and direct listed commands', () => {
    expect(policy.evaluate({ kind: 'read', paths: ['src/example.ts'] }).action).toBe('allow');
    expect(policy.evaluate({ kind: 'execute', paths: [], command: 'pnpm test' }).action).toBe('allow');
    expect(policy.evaluate({ kind: 'execute', paths: [], command: 'node -e "process.exit(0);"' }).action).toBe('allow');
  });

  it.each(['edit', 'delete', 'move', 'fetch'])('denies %s without asking', (kind) => {
    expect(policy.evaluate({ kind, paths: ['file'] }).action).toBe('deny');
  });

  it.each(['git status', 'node && git status', 'node | git', "node 'hi&git'", 'node > output', 'node %COMSPEC%', 'node $(git)', 'node.exe -v', '/bin/node -v'])(
    'denies an unlisted or compound call (%s)',
    (command) => expect(policy.evaluate({ kind: 'execute', paths: [], command }).action).toBe('deny')
  );

  it('requires actual command input and denies outside paths', () => {
    expect(policy.evaluate({ kind: 'execute', paths: [], title: 'pnpm test' }).action).toBe('deny');
    expect(policy.evaluate({ kind: 'execute', command: 'node -v', paths: ['../outside'] }).action).toBe('deny');
  });
});
