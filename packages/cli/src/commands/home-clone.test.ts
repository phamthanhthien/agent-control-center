import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { machineHomes, type HomeEntry } from '@acc/core';
import { closeDatabase, openDatabase, readWorkspaceHome } from '@acc/db';
import { accHome, initAcc, syncRepo } from './engine.js';
import { cloneHome, formatPullPreview, previewPull } from './home-clone.js';
import { homeCommand } from './home-command.js';
import { git, printable, urlHasSecret, validRef } from './home-git.js';
import { addHome, clonesDir, isManagedClone, listHomes, looksLikeRemote } from './home.js';

// Every case starts several git processes, which is slow on Windows.
vi.setConfig({ testTimeout: 60_000 });

const cwd = process.cwd();
const previous = process.env.ACC_HOME;
const previousSkip = process.env.ACC_SKIP_TOOLS;
let root: string;
let scratch: string[];

function temp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const rule = (id: string, activation = 'always'): string => `---\nid: ${id}\ntitle: ${id}\nactivation: ${activation}\n---\nbody of ${id}\n`;
const IDENTITY = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'];
const run = (cwdDir: string, ...args: string[]): string =>
  execFileSync('git', [...IDENTITY, ...args], { cwd: cwdDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** A home repo: a work folder that pushes to a bare repo, which is the remote ACC clones. No network. */
interface Remote {
  work: string;
  bare: string;
  url: string;
  /** Writes the files, commits them and pushes the current branch. Returns the new commit. */
  commit(files: Record<string, string>, message?: string): string;
}

function makeRemote(id: string, files: Record<string, string> = {}): Remote {
  const base = temp('acc-hc-remote-');
  const bare = path.join(base, `${id}.git`);
  const work = path.join(base, 'work');
  mkdirSync(work);
  run(base, 'init', '-q', '--bare', '-b', 'main', bare);
  run(work, 'init', '-q', '-b', 'main');
  run(work, 'remote', 'add', 'origin', bare);
  const remote: Remote = {
    work,
    bare,
    url: pathToFileURL(bare).href,
    commit(next, message = 'update home') {
      for (const [file, text] of Object.entries(next)) write(path.join(work, file), text);
      run(work, 'add', '--all');
      run(work, 'commit', '-q', '-m', message);
      run(work, 'push', '-q', 'origin', 'main');
      return run(work, 'rev-parse', 'HEAD');
    },
  };
  remote.commit({ 'acc.home.yaml': `schemaVersion: 1\nid: ${id}\ntitle: ${id} home\n`, 'registry/rules/a.md': rule('home-a'), ...files }, 'first');
  return remote;
}

const cmd = (...args: string[]): Promise<string> => homeCommand(args, { yes: args.includes('--yes') });
const stagingLeft = (): string[] => (existsSync(clonesDir()) ? readdirSync(clonesDir()).filter((name) => name.startsWith('.cloning-')) : []);
const machineYaml = (): string => readFileSync(path.join(accHome(), 'machine.yaml'), 'utf8');

beforeEach(() => {
  scratch = [];
  root = temp('acc-hc-root-');
  process.env.ACC_HOME = temp('acc-hc-acchome-');
  process.env.ACC_SKIP_TOOLS = '1';
  write(
    path.join(root, 'acc.config.yaml'),
    `schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n`
  );
  write(
    path.join(root, 'registry/bootstrap/acc-bootstrap.md'),
    `---\nid: acc-bootstrap\ntitle: boot\nactivation: always\ncritical: true\nlocked: true\ntags: []\npriority: 0\n---\nCall get_rules.\n`
  );
  process.chdir(root);
  initAcc(root, { targets: ['cursor'] });
});

afterEach(() => {
  process.chdir(cwd);
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
  if (previousSkip === undefined) delete process.env.ACC_SKIP_TOOLS;
  else process.env.ACC_SKIP_TOOLS = previousSkip;
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

describe('git helpers', () => {
  it('recognizes file:// URLs as remotes and keeps Windows paths as folders', () => {
    expect(looksLikeRemote(pathToFileURL(path.join(tmpdir(), 'x.git')).href)).toBe(true);
    expect(looksLikeRemote(path.join(tmpdir(), 'x.git'))).toBe(false);
  });

  it('accepts ordinary refs and refuses ones that git would read as options or paths', () => {
    for (const ref of ['main', 'release/1.2', 'v1.0.0', 'feature_x-1']) expect(validRef(ref)).toBe(true);
    for (const ref of ['', '-x', '--upload-pack=sh', 'a..b', 'a/', 'x.lock', 'a b', 'a;b', '~1']) expect(validRef(ref)).toBe(false);
  });

  it('spots a password or token in a URL but not an SSH user', () => {
    expect(urlHasSecret('https://user:token@github.com/acme/home.git')).toBe(true);
    expect(urlHasSecret('https://token:@github.com/acme/home.git')).toBe(true);
    expect(urlHasSecret('ssh://git@github.com/acme/home.git')).toBe(false);
    expect(urlHasSecret('https://github.com/acme/home.git')).toBe(false);
    expect(urlHasSecret('git@github.com:acme/home.git')).toBe(false);
  });

  it('drops terminal escapes from text it prints and keeps tabs and line breaks', () => {
    expect(printable('a\u001b[31mred\u0007\tb\nc\u007f')).toBe('a[31mred\tb\nc');
  });

  it('turns a failed git call into an error with git’s own words', () => {
    expect(() => git(['rev-parse', '--verify', 'no-such-ref'], root)).toThrow(/git rev-parse failed/);
  });
});

describe('acc home add <git-url>', () => {
  it('clones into <ACC_HOME>/home/<id>, records url, ref and sha, and leaves no staging folder', async () => {
    const remote = makeRemote('acme');
    const output = await cmd('add', remote.url, '--yes');
    expect(output).toContain('home acme (acme home)');
    expect(output).toContain(`cloned from ${remote.url}, ref main`);
    expect(output).toContain('added acme');
    const dir = path.join(clonesDir(), 'acme');
    const sha = run(remote.work, 'rev-parse', 'HEAD');
    expect(machineHomes()).toEqual([{ id: 'acme', dir, url: remote.url, ref: 'main', sha }]);
    expect(existsSync(path.join(dir, 'registry/rules/a.md'))).toBe(true);
    expect(run(dir, 'rev-parse', '--is-shallow-repository')).toBe('true');
    expect(stagingLeft()).toEqual([]);
    expect(machineYaml()).toContain('machineId');
  });

  it('clones the branch or tag given with --ref and records it', async () => {
    const remote = makeRemote('acme');
    run(remote.work, 'checkout', '-q', '-b', 'next');
    write(path.join(remote.work, 'registry/rules/n.md'), rule('home-next'));
    run(remote.work, 'add', '--all');
    run(remote.work, 'commit', '-q', '-m', 'next only');
    run(remote.work, 'tag', 'v1');
    run(remote.work, 'push', '-q', 'origin', 'next', 'v1');
    await cmd('add', remote.url, '--ref', 'next', '--yes');
    const dir = path.join(clonesDir(), 'acme');
    expect(machineHomes()[0]?.ref).toBe('next');
    expect(existsSync(path.join(dir, 'registry/rules/n.md'))).toBe(true);

    await cmd('remove', 'acme', '--delete', '--yes');
    await cmd('add', remote.url, '--ref', 'v1', '--yes');
    expect(machineHomes()[0]?.ref).toBe('v1');
    expect(existsSync(path.join(clonesDir(), 'acme', 'registry/rules/n.md'))).toBe(true);
  });

  it('adds nothing without --yes and without a terminal, and deletes the staging clone', async () => {
    const remote = makeRemote('acme');
    const output = await cmd('add', remote.url);
    expect(output).toContain('Not added');
    expect(machineHomes()).toEqual([]);
    expect(stagingLeft()).toEqual([]);
    expect(existsSync(path.join(clonesDir(), 'acme'))).toBe(false);
  });

  it('shows what the home holds and which rules apply on every prompt', async () => {
    const remote = makeRemote('acme', { 'registry/rules/m.md': rule('home-m', 'manual') });
    const output = await cmd('add', remote.url);
    expect(output).toContain('2 rules');
    expect(output).toContain('alwaysApply): home-a');
  });

  it('refuses a repo without a valid acc.home.yaml, with hooks, or with a taken id, and cleans up', async () => {
    const plain = makeRemote('plain');
    run(plain.work, 'rm', '-q', 'acc.home.yaml');
    plain.commit({ 'README.md': 'x' });
    await expect(cmd('add', plain.url, '--yes')).rejects.toThrow(/acc.home.yaml not found/);

    const hooks = makeRemote('hooky', { 'registry/hooks/x.json': '{}' });
    await expect(cmd('add', hooks.url, '--yes')).rejects.toThrow(/cannot hold hooks/);
    expect(stagingLeft()).toEqual([]);
    expect(machineHomes()).toEqual([]);

    const first = makeRemote('acme');
    await cmd('add', first.url, '--yes');
    const second = makeRemote('acme');
    await expect(cmd('add', second.url, '--yes')).rejects.toThrow(/id acme is already added/);
    await expect(cmd('add', first.url, '--yes')).rejects.toThrow(/already added as acme/);
    expect(stagingLeft()).toEqual([]);
    expect(machineHomes()).toHaveLength(1);
  });

  it('refuses a home that tries to replace a locked rule', async () => {
    write(path.join(root, 'registry/rules/base/keep.md'), `---\nid: keep\ntitle: keep\nactivation: always\nlocked: true\n---\nx\n`);
    const remote = makeRemote('acme', { 'registry/rules/keep.md': rule('keep') });
    await expect(cmd('add', remote.url, '--yes')).rejects.toThrow(/locked/);
    expect(stagingLeft()).toEqual([]);
  });

  it('reports a remote that cannot be reached and leaves nothing behind', async () => {
    const missing = pathToFileURL(path.join(temp('acc-hc-none-'), 'gone.git')).href;
    await expect(cmd('add', missing, '--yes')).rejects.toThrow(/git clone failed/);
    expect(stagingLeft()).toEqual([]);
    expect(machineHomes()).toEqual([]);
  });

  it('reports a branch that does not exist', async () => {
    const remote = makeRemote('acme');
    await expect(cmd('add', remote.url, '--ref', 'nope', '--yes')).rejects.toThrow(/git clone failed/);
    expect(stagingLeft()).toEqual([]);
  });

  it('refuses a URL with a password, a URL that looks like an option, and a ref that git would misread', () => {
    expect(() => cloneHome('https://user:secret@example.com/acme/home.git', undefined, [])).toThrow(/password or token/);
    expect(() => cloneHome('--upload-pack=touch x', undefined, [])).toThrow(/not a git remote/);
    expect(() => cloneHome('https://example.com/acme/home.git', '--upload-pack=x', [])).toThrow(/branch or tag name/);
    expect(stagingLeft()).toEqual([]);
  });

  it('refuses ext:: transports even when they are passed as a path', async () => {
    await expect(cmd('add', 'ext::sh -c touch% pwned', '--yes')).rejects.toThrow(/Not a folder/);
  });

  it('needs acc init first and clones nothing before that', async () => {
    const remote = makeRemote('acme');
    rmSync(path.join(accHome(), 'machine.yaml'));
    await expect(cmd('add', remote.url, '--yes')).rejects.toThrow(/acc init/);
    expect(stagingLeft()).toEqual([]);
  });

  it('keeps a local folder working and refuses --ref for it', async () => {
    const folder = path.join(temp('acc-hc-local-'), 'mine');
    write(path.join(folder, 'acc.home.yaml'), 'schemaVersion: 1\nid: mine\n');
    await expect(cmd('add', folder, '--ref', 'main', '--yes')).rejects.toThrow(/--ref applies to a git remote/);
    await cmd('add', folder, '--yes');
    expect(machineHomes()).toEqual([{ id: 'mine', dir: path.resolve(folder) }]);
  });

  it('keep() refuses to overwrite a folder that is already there and discard() cleans the staging clone', () => {
    const remote = makeRemote('acme');
    mkdirSync(path.join(clonesDir(), 'acme'), { recursive: true });
    const pending = cloneHome(remote.url, undefined, []);
    expect(() => pending.keep()).toThrow(/already exists/);
    pending.discard();
    pending.discard();
    expect(stagingLeft()).toEqual([]);
    expect(existsSync(path.join(clonesDir(), 'acme'))).toBe(true);
  });
});

describe('acc home pull', () => {
  async function cloned(files: Record<string, string> = {}): Promise<{ remote: Remote; dir: string }> {
    const remote = makeRemote('acme', files);
    await cmd('add', remote.url, '--yes');
    return { remote, dir: path.join(clonesDir(), 'acme') };
  }

  it('says a clone is up to date', async () => {
    await cloned();
    expect(await cmd('pull', '--yes')).toMatch(/^acme: up to date at [0-9a-f]{7}\n$/);
    expect(await cmd('pull', 'acme')).toContain('up to date');
  });

  it('shows the new commits and changed files, fast-forwards on --yes and records the new sha', async () => {
    const { remote, dir } = await cloned();
    remote.commit({ 'registry/rules/b.md': rule('home-b') }, 'add rule home-b');
    const head = remote.commit({ 'registry/rules/c.md': rule('home-c') }, 'add rule home-c');
    const output = await cmd('pull', 'acme', '--yes');
    expect(output).toContain('2 new commits');
    expect(output).toContain('add rule home-b');
    expect(output).toContain('add rule home-c');
    expect(output).toContain('registry/rules/b.md');
    expect(output).toContain('2 files changed');
    expect(output).toContain(`pulled acme to ${head.slice(0, 7)}`);
    expect(existsSync(path.join(dir, 'registry/rules/c.md'))).toBe(true);
    expect(run(dir, 'rev-parse', 'HEAD')).toBe(head);
    expect(machineHomes()[0]).toMatchObject({ id: 'acme', ref: 'main', sha: head, url: remote.url });
    expect(await cmd('pull', '--yes')).toContain('up to date');
  });

  it('applies nothing without --yes and without a terminal, and shows the preview', async () => {
    const { remote, dir } = await cloned();
    const before = run(dir, 'rev-parse', 'HEAD');
    remote.commit({ 'registry/rules/b.md': rule('home-b') }, 'add rule home-b');
    const output = await cmd('pull');
    expect(output).toContain('add rule home-b');
    expect(output).toContain('Not applied (pass --yes to apply)');
    expect(run(dir, 'rev-parse', 'HEAD')).toBe(before);
    expect(existsSync(path.join(dir, 'registry/rules/b.md'))).toBe(false);
    expect(machineHomes()[0]?.sha).toBe(before);
  });

  it('leaves a clone with local edits alone', async () => {
    const { remote, dir } = await cloned();
    writeFileSync(path.join(dir, 'registry/rules/a.md'), rule('home-a', 'manual'));
    remote.commit({ 'registry/rules/b.md': rule('home-b') }, 'add rule home-b');
    const output = await cmd('pull', '--yes');
    expect(output).toContain('not applied: the clone has local edits');
    expect(readFileSync(path.join(dir, 'registry/rules/a.md'), 'utf8')).toContain('manual');
    expect(existsSync(path.join(dir, 'registry/rules/b.md'))).toBe(false);
  });

  it('leaves a clone alone when the remote history was rewritten', async () => {
    const { remote, dir } = await cloned();
    const before = run(dir, 'rev-parse', 'HEAD');
    run(remote.work, 'commit', '-q', '--amend', '-m', 'rewritten first');
    run(remote.work, 'push', '-q', '--force', 'origin', 'main');
    const output = await cmd('pull', '--yes');
    expect(output).toContain('not applied: the remote history no longer contains the checkout');
    expect(run(dir, 'rev-parse', 'HEAD')).toBe(before);
  });

  it('leaves a clone alone when the new commit adds hooks, breaks acc.home.yaml or renames the home', async () => {
    const { remote, dir } = await cloned();
    const before = run(dir, 'rev-parse', 'HEAD');
    remote.commit({ 'registry/hooks/x.json': '{}' }, 'add hooks');
    expect(await cmd('pull', '--yes')).toContain('holds registry/hooks, which a home cannot hold');
    run(remote.work, 'rm', '-q', '-r', 'registry/hooks');
    remote.commit({ 'acc.home.yaml': 'schemaVersion: 1\nid: acme\nbogus: 1\n' }, 'bad yaml');
    expect(await cmd('pull', '--yes')).toContain('acc.home.yaml of the new commit is not valid');
    remote.commit({ 'acc.home.yaml': 'schemaVersion: 1\nid: [\n' }, 'unparsable');
    expect(await cmd('pull', '--yes')).toContain('does not parse');
    remote.commit({ 'acc.home.yaml': 'schemaVersion: 1\nid: other\n' }, 'rename');
    expect(await cmd('pull', '--yes')).toContain('renames the home to other');
    run(remote.work, 'rm', '-q', 'acc.home.yaml');
    remote.commit({}, 'drop acc.home.yaml');
    expect(await cmd('pull', '--yes')).toContain('acc.home.yaml is missing from the new commit');
    expect(run(dir, 'rev-parse', 'HEAD')).toBe(before);
    expect(machineHomes()[0]?.sha).toBe(before);
  });

  it('truncates a long list of commits and changed files', async () => {
    const { remote } = await cloned();
    for (let i = 0; i < 21; i += 1) run(remote.work, 'commit', '-q', '--allow-empty', '-m', `commit ${i}`);
    const files: Record<string, string> = {};
    for (let i = 0; i < 45; i += 1) files[`registry/rules/r${i}.md`] = rule(`home-r${i}`);
    remote.commit(files, 'many files');
    const text = formatPullPreview(previewPull(machineHomes()[0] as HomeEntry));
    expect(text).toContain('22 new commits');
    expect(text).toContain('    ... and 2 more\n');
    expect(text).toMatch(/\.\.\. and \d+ more lines/);
    expect(text).toContain('... and ');
    expect(text).toContain('more lines');
  });

  it('reports a warning when the pulled home has a lint error, and still applies it', async () => {
    const { remote } = await cloned();
    remote.commit({ 'registry/rules/broken.md': 'no front matter at all\n' }, 'add a broken rule');
    const output = await cmd('pull', '--yes');
    expect(output).toContain('pulled acme to');
    expect(output).toContain('warning: ');
  });

  it('pulls every cloned home, skips local folders and reports the one it cannot reach', async () => {
    const a = makeRemote('acme');
    const b = makeRemote('beta');
    await cmd('add', a.url, '--yes');
    await cmd('add', b.url, '--yes');
    const folder = path.join(temp('acc-hc-local-'), 'mine');
    write(path.join(folder, 'acc.home.yaml'), 'schemaVersion: 1\nid: mine\n');
    await cmd('add', folder, '--yes');
    a.commit({ 'registry/rules/b.md': rule('home-b') }, 'a news');
    rmSync(b.bare, { recursive: true, force: true });
    const output = await cmd('pull', '--yes');
    expect(output).toContain('pulled acme');
    expect(output).toMatch(/beta: not pulled: git fetch failed/);
    expect(output).not.toContain('mine');
    await expect(cmd('pull', 'beta', '--yes')).rejects.toThrow(/git fetch failed/);
  });

  it('refuses a local folder by name and an unknown id, and has nothing to do without homes', async () => {
    expect(await cmd('pull')).toContain('no homes');
    const folder = path.join(temp('acc-hc-local-'), 'mine');
    write(path.join(folder, 'acc.home.yaml'), 'schemaVersion: 1\nid: mine\n');
    await cmd('add', folder, '--yes');
    await expect(cmd('pull', 'mine', '--yes')).rejects.toThrow(/local folder/);
    await expect(cmd('pull', 'nope')).rejects.toThrow(/Unknown home: nope/);
    expect(await cmd('pull')).toContain('no cloned homes');
  });

  it('says so when the clone is gone or is not a git checkout', async () => {
    const { dir } = await cloned();
    rmSync(path.join(dir, '.git'), { recursive: true, force: true });
    await expect(cmd('pull', 'acme')).rejects.toThrow(/not a git checkout/);
    rmSync(dir, { recursive: true, force: true });
    await expect(cmd('pull', 'acme')).rejects.toThrow(/clone of acme is missing/);
    expect(await cmd('pull')).toContain('acme: not pulled');
  });

  it('brings the recorded sha in line when the checkout was moved by hand', async () => {
    const { remote, dir } = await cloned();
    const head = remote.commit({ 'registry/rules/b.md': rule('home-b') }, 'news');
    git(['fetch', '--quiet', 'origin', 'main'], dir);
    git(['merge', '--ff-only', '--quiet', 'FETCH_HEAD'], dir);
    expect(machineHomes()[0]?.sha).not.toBe(head);
    await cmd('pull', '--yes');
    expect(machineHomes()[0]?.sha).toBe(head);
  });

  it('pulls a clone made from a tag: the tag name is fetched', async () => {
    const remote = makeRemote('acme');
    run(remote.work, 'tag', 'v1');
    run(remote.work, 'push', '-q', 'origin', 'v1');
    await cmd('add', remote.url, '--ref', 'v1', '--yes');
    expect(await cmd('pull', '--yes')).toContain('up to date');
  });
});

describe('acc home list and remove for a clone', () => {
  it('list shows the remote, ref and commit, as text and JSON', async () => {
    const remote = makeRemote('acme');
    await cmd('add', remote.url, '--yes');
    const sha = run(remote.work, 'rev-parse', 'HEAD');
    const text = await cmd('list');
    expect(text).toContain(`${remote.url} @ main (${sha.slice(0, 7)})`);
    expect(JSON.parse(await cmd('list', '--json'))).toMatchObject([{ id: 'acme', url: remote.url, ref: 'main', sha, status: 'ok' }]);
    expect(listHomes()[0]).toMatchObject({ url: remote.url });
  });

  it('remove keeps the clone on disk and says how to delete it; --delete asks first', async () => {
    const remote = makeRemote('acme');
    await cmd('add', remote.url, '--yes');
    const dir = path.join(clonesDir(), 'acme');
    const kept = await cmd('remove', 'acme');
    expect(kept).toContain('--delete');
    expect(existsSync(dir)).toBe(true);
    expect(machineHomes()).toEqual([]);

    await expect(cmd('add', remote.url, '--yes')).rejects.toThrow(/already exists/);
    expect(machineHomes()).toEqual([]);
    rmSync(dir, { recursive: true, force: true });

    await cmd('add', remote.url, '--yes');
    const asked = await cmd('remove', 'acme', '--delete');
    expect(asked).toContain('Not removed (pass --yes to confirm)');
    expect(existsSync(dir)).toBe(true);
    expect(machineHomes()).toHaveLength(1);

    const done = await cmd('remove', 'acme', '--delete', '--yes');
    expect(done).toContain(`deleted ${dir}`);
    expect(existsSync(dir)).toBe(false);
    expect(machineHomes()).toEqual([]);
  });

  it('--delete never touches a local folder or a clone outside <ACC_HOME>/home', async () => {
    const folder = path.join(temp('acc-hc-local-'), 'mine');
    write(path.join(folder, 'acc.home.yaml'), 'schemaVersion: 1\nid: mine\n');
    await cmd('add', folder, '--yes');
    await expect(cmd('remove', 'mine', '--delete', '--yes')).rejects.toThrow(/never deletes a local folder/);
    await expect(cmd('remove', 'nope', '--delete', '--yes')).rejects.toThrow(/Unknown home/);

    addHome({ id: 'moved', dir: folder, url: 'https://example.com/acme/home.git' });
    expect(isManagedClone({ id: 'moved', dir: folder, url: 'https://example.com/acme/home.git' })).toBe(false);
    await expect(cmd('remove', 'moved', '--delete', '--yes')).rejects.toThrow(/not a clone made by acc home add/);
    expect(existsSync(folder)).toBe(true);
    expect(machineHomes().map((home) => home.id)).toEqual(['mine', 'moved']);
  });
});

describe('a cloned home in acc sync', () => {
  const manifest = 'id: shop-web\nmatch:\n  remotes: [github.com/acme/shop-web]\n';

  it('works offline: sync reads the checkout and records the commit it applied', async () => {
    const remote = makeRemote('acme', { 'workspaces/shop-web.yaml': manifest });
    await cmd('add', remote.url, '--yes');
    const sha = machineHomes()[0]?.sha;
    // The remote is gone: only the checkout is left, as when the machine is offline.
    rmSync(remote.bare, { recursive: true, force: true });
    const repo = path.join(temp('acc-hc-repo-'), 'web');
    mkdirSync(repo);
    run(repo, 'init', '-q');
    run(repo, 'remote', 'add', 'origin', 'git@github.com:acme/shop-web.git');
    const result = await syncRepo(repo, { accRoot: root });
    expect(result.home).toEqual({ homeId: 'acme', manifestId: 'shop-web', matchedBy: 'remote' });
    expect(result.files.some((file) => file.path.includes('home-a') && file.status !== 'remove')).toBe(true);
    const db = openDatabase(path.join(accHome(), 'acc.db'));
    try {
      expect(readWorkspaceHome(db, 'web')).toMatchObject({ homeId: 'acme', manifestId: 'shop-web', appliedSha: sha });
    } finally {
      closeDatabase(db);
    }
  });

  it('sync leaves the clone as it is: no fetch, no checkout, no change to machine.yaml', async () => {
    const remote = makeRemote('acme', { 'workspaces/shop-web.yaml': manifest });
    await cmd('add', remote.url, '--yes');
    const repo = path.join(temp('acc-hc-repo-'), 'web');
    mkdirSync(repo);
    run(repo, 'init', '-q');
    run(repo, 'remote', 'add', 'origin', 'git@github.com:acme/shop-web.git');
    const before = machineYaml();
    await syncRepo(repo, { accRoot: root });
    // `git status` of the clone is unchanged by a sync: nothing was fetched, checked out or written into it.
    const dir = path.join(clonesDir(), 'acme');
    expect(run(dir, 'status', '--porcelain')).toBe('');
    expect(existsSync(path.join(dir, '.git', 'FETCH_HEAD'))).toBe(false);
    expect(machineYaml()).toBe(before);
  });
});
