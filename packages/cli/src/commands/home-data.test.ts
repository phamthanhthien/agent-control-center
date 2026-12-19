import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { machineHomes } from '@acc/core';
import { closeDatabase, openDatabase, type AccDatabase } from '@acc/db';
import { accHome, initAcc, syncRepo } from './engine.js';
import { createHomeServices } from './home-data.js';
import { clonesDir } from './home.js';
import { readRuleDetailCore, readSkillDetailCore } from './library-data.js';
import { loadSwitchCatalog } from './switches.js';

// Every case starts git processes, which is slow on Windows.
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

/** A home folder with `acc.home.yaml` and the given files. */
function makeHome(id: string, files: Record<string, string> = {}): string {
  const dir = path.join(temp('acc-hd-home-'), id);
  write(path.join(dir, 'acc.home.yaml'), `schemaVersion: 1\nid: ${id}\ntitle: ${id} home\n`);
  for (const [file, text] of Object.entries(files)) write(path.join(dir, file), text);
  return dir;
}

interface Remote {
  url: string;
  commit(files: Record<string, string>): string;
}

/** A home repo behind a local bare repo: the remote ACC clones. No network. */
function makeRemote(id: string, files: Record<string, string> = {}): Remote {
  const base = temp('acc-hd-remote-');
  const bare = path.join(base, `${id}.git`);
  const work = path.join(base, 'work');
  mkdirSync(work);
  run(base, 'init', '-q', '--bare', '-b', 'main', bare);
  run(work, 'init', '-q', '-b', 'main');
  run(work, 'remote', 'add', 'origin', bare);
  const remote: Remote = {
    url: pathToFileURL(bare).href,
    commit(next) {
      for (const [file, text] of Object.entries(next)) write(path.join(work, file), text);
      run(work, 'add', '--all');
      run(work, 'commit', '-q', '-m', 'update home');
      run(work, 'push', '-q', 'origin', 'main');
      return run(work, 'rev-parse', 'HEAD');
    },
  };
  remote.commit({ 'acc.home.yaml': `schemaVersion: 1\nid: ${id}\n`, 'registry/rules/a.md': rule('home-a'), ...files });
  return remote;
}

function makeRepo(name: string, remote: string): string {
  const repo = path.join(temp('acc-hd-repo-'), name);
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: repo });
  return repo;
}

function withDb<T>(work: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  try {
    return work(db);
  } finally {
    closeDatabase(db);
  }
}

const stagingLeft = (): string[] => (existsSync(clonesDir()) ? readdirSync(clonesDir()).filter((name) => name.startsWith('.cloning-')) : []);
const manifest = (id: string, body: string): string => `id: ${id}\nmatch:\n  remotes: [github.com/acme/shop-web]\n${body}`;

beforeEach(() => {
  scratch = [];
  root = temp('acc-hd-root-');
  process.env.ACC_HOME = temp('acc-hd-acchome-');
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

describe('home services: a local folder', () => {
  it('lists nothing before a home is added', async () => {
    expect(await createHomeServices().list()).toEqual({ homes: [] });
  });

  it('previews an add without registering anything, then adds it and lists it', async () => {
    const homes = createHomeServices();
    const dir = makeHome('acme', {
      'registry/rules/a.md': rule('home-a'),
      'registry/rules/b.md': rule('home-b', 'manual'),
      'workspaces/shop-web.yaml': manifest('shop-web', ''),
    });
    const preview = await homes.previewAdd({ source: dir });
    expect(preview).toMatchObject({
      ok: true,
      preview: { id: 'acme', title: 'acme home', source: 'folder', dir, url: null, sha: null, alwaysApply: ['home-a'], counts: { rules: 2, workspaces: 1 } },
    });
    expect(machineHomes()).toEqual([]);

    const added = await homes.add({ source: dir });
    expect(added).toMatchObject({ ok: true, id: 'acme' });
    expect(machineHomes().map((entry) => entry.id)).toEqual(['acme']);
    const { homes: rows } = await homes.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'acme', title: 'acme home', status: 'ok', url: null, managed: false, workspaces: [], counts: { rules: 2 } });
  });

  it('says why a folder cannot be added and never throws', async () => {
    const homes = createHomeServices();
    const missing = await homes.previewAdd({ source: path.join(tmpdir(), 'acc-hd-no-such-folder') });
    expect(missing).toMatchObject({ ok: false, message: expect.stringContaining('Not a folder') });
    const dir = makeHome('acme');
    expect(await homes.previewAdd({ source: dir, ref: 'main' })).toMatchObject({ ok: false, message: expect.stringContaining('git remote') });
    expect(await homes.add({ source: dir, ref: 'main' })).toMatchObject({ ok: false });
    await homes.add({ source: dir });
    expect(await homes.add({ source: dir })).toMatchObject({ ok: false, message: expect.stringContaining('already added') });
    const hooks = makeHome('badhome', { 'registry/hooks/x.md': 'x' });
    expect(await homes.previewAdd({ source: hooks })).toMatchObject({ ok: false });
    expect(machineHomes()).toHaveLength(1);
  });

  it('forgets a home and keeps its folder, and never deletes a folder it did not clone', async () => {
    const homes = createHomeServices();
    const dir = makeHome('acme');
    await homes.add({ source: dir });
    expect(await homes.remove({ id: 'acme', deleteClone: true })).toMatchObject({ ok: false, message: expect.stringContaining('never deleted') });
    expect(machineHomes()).toHaveLength(1);
    expect(await homes.remove({ id: 'acme', deleteClone: false })).toEqual({ ok: true, id: 'acme', deleted: false });
    expect(existsSync(dir)).toBe(true);
    expect(machineHomes()).toEqual([]);
    expect(await homes.remove({ id: 'acme', deleteClone: false })).toMatchObject({ ok: false, message: expect.stringContaining('Unknown home') });
    expect(await homes.previewPull('acme')).toMatchObject({ ok: false });
  });

  it('tells the server to drop its cached reads after a change that worked, not after a preview or a refusal', async () => {
    let changes = 0;
    const homes = createHomeServices({
      onChange: () => {
        changes += 1;
      },
    });
    const dir = makeHome('acme');
    await homes.previewAdd({ source: dir });
    await homes.add({ source: path.join(tmpdir(), 'acc-hd-no-such-folder') });
    expect(changes).toBe(0);
    await homes.add({ source: dir });
    expect(changes).toBe(1);
    await homes.remove({ id: 'acme', deleteClone: false });
    expect(changes).toBe(2);
    await homes.remove({ id: 'acme', deleteClone: false });
    expect(changes).toBe(2);
  });

  it('refuses to pull a local folder', async () => {
    const homes = createHomeServices();
    await homes.add({ source: makeHome('acme') });
    expect(await homes.previewPull('acme')).toMatchObject({ ok: false, message: expect.stringContaining('local folder') });
    expect(await homes.pull({ id: 'acme' })).toMatchObject({ ok: false });
  });
});

describe('home services: a git remote', () => {
  it('previews a clone and throws the staging folder away, adds it on the commit that was shown, and refuses a different one', async () => {
    const homes = createHomeServices();
    const remote = makeRemote('acme');
    const preview = await homes.previewAdd({ source: remote.url });
    expect(preview).toMatchObject({ ok: true, preview: { id: 'acme', source: 'remote', url: remote.url, ref: 'main', alwaysApply: ['home-a'] } });
    const sha = preview.ok ? preview.preview.sha : null;
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(stagingLeft()).toEqual([]);
    expect(machineHomes()).toEqual([]);

    const moved = remote.commit({ 'registry/rules/b.md': rule('home-b') });
    expect(await homes.add({ source: remote.url, sha: sha as string })).toMatchObject({ ok: false, message: expect.stringContaining('newer commit') });
    expect(machineHomes()).toEqual([]);
    expect(stagingLeft()).toEqual([]);

    expect(await homes.add({ source: remote.url, sha: moved })).toMatchObject({ ok: true, id: 'acme' });
    const entry = machineHomes()[0];
    expect(entry).toMatchObject({ id: 'acme', url: remote.url, ref: 'main', sha: moved });
    expect(path.dirname(entry?.dir ?? '')).toBe(clonesDir());
    expect((await homes.list()).homes[0]).toMatchObject({ managed: true, url: remote.url, sha: moved });
  });

  it('reports an unusable remote as a message', async () => {
    const homes = createHomeServices();
    const result = await homes.previewAdd({ source: pathToFileURL(path.join(tmpdir(), 'acc-hd-no-such.git')).href });
    expect(result).toMatchObject({ ok: false });
    expect(await homes.previewAdd({ source: 'https://user:token@example.com/x.git' })).toMatchObject({
      ok: false,
      message: expect.stringContaining('password or token'),
    });
    expect(stagingLeft()).toEqual([]);
  });

  it('previews a pull, applies the commit that was shown and refuses one that moved on', async () => {
    const homes = createHomeServices();
    const remote = makeRemote('acme');
    await homes.add({ source: remote.url });
    expect(await homes.previewPull('acme')).toMatchObject({ ok: true, pull: { state: 'current', commits: [], reason: null } });

    const next = remote.commit({ 'registry/rules/b.md': rule('home-b') });
    const preview = await homes.previewPull('acme');
    expect(preview).toMatchObject({ ok: true, pull: { id: 'acme', state: 'ready', to: next } });
    expect(preview.ok && preview.pull.commits).toHaveLength(1);
    expect(preview.ok && preview.pull.stat.join('\n')).toContain('b.md');
    expect(machineHomes()[0]?.sha).not.toBe(next);

    const later = remote.commit({ 'registry/rules/c.md': rule('home-c') });
    expect(await homes.pull({ id: 'acme', to: next })).toMatchObject({ ok: false, message: expect.stringContaining('moved') });
    expect(machineHomes()[0]?.sha).not.toBe(later);

    expect(await homes.pull({ id: 'acme', to: later })).toMatchObject({ ok: true, sha: later });
    expect(machineHomes()[0]?.sha).toBe(later);
    expect(await homes.pull({ id: 'acme' })).toMatchObject({ ok: true, sha: later, warnings: [], notes: [] });
  });

  it('leaves a pull alone when the new commit holds a folder a home cannot hold', async () => {
    const homes = createHomeServices();
    const remote = makeRemote('acme');
    await homes.add({ source: remote.url });
    const before = machineHomes()[0]?.sha;
    remote.commit({ 'registry/hooks/run.md': 'x' });
    expect(await homes.previewPull('acme')).toMatchObject({ ok: true, pull: { state: 'blocked', reason: expect.stringContaining('registry/hooks') } });
    expect(await homes.pull({ id: 'acme' })).toMatchObject({ ok: false, message: expect.stringContaining('registry/hooks') });
    expect(machineHomes()[0]?.sha).toBe(before);
  });

  it('removes a clone only when asked and only the one it made', async () => {
    const homes = createHomeServices();
    const remote = makeRemote('acme');
    await homes.add({ source: remote.url });
    const dir = machineHomes()[0]?.dir as string;
    expect(await homes.remove({ id: 'acme', deleteClone: false })).toEqual({ ok: true, id: 'acme', deleted: false });
    expect(existsSync(dir)).toBe(true);
    expect(machineHomes()).toEqual([]);
  });

  it('deletes the clone it made when asked to', async () => {
    const homes = createHomeServices();
    const remote = makeRemote('acme');
    await homes.add({ source: remote.url });
    const dir = machineHomes()[0]?.dir as string;
    expect(await homes.remove({ id: 'acme', deleteClone: true })).toEqual({ ok: true, id: 'acme', deleted: true });
    expect(existsSync(dir)).toBe(false);
    expect(machineHomes()).toEqual([]);
  });
});

describe('home services: workspaces', () => {
  it('lists the workspaces of a home and reads and resets the Home line of one', async () => {
    const homes = createHomeServices();
    const dir = makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', 'profile: web-ts\ngroup: eshop\n') });
    await homes.add({ source: dir });
    const repo = makeRepo('web', 'git@github.com:acme/shop-web.git');
    await syncRepo(repo, { accRoot: root });

    expect(await homes.workspace('web')).toMatchObject({
      ok: true,
      home: {
        workspace: 'web',
        home: { homeId: 'acme', manifestId: 'shop-web', matchedBy: 'remote', recorded: true },
        group: 'eshop',
        team: null,
        differences: [],
      },
    });
    expect((await homes.list()).homes[0]?.workspaces).toEqual([{ id: 'web', manifest: 'shop-web', matchedBy: 'remote', differences: 0 }]);

    withDb((db) => db.$sqlite.prepare("UPDATE workspaces SET profile_id = 'mine' WHERE id = 'web'").run());
    const changed = await homes.workspace('web');
    expect(changed.ok && changed.home.differences).toEqual([{ field: 'profile', manifest: 'web-ts', here: 'mine' }]);
    expect((await homes.list()).homes[0]?.workspaces[0]?.differences).toBe(1);

    expect(await homes.reset('web')).toMatchObject({ ok: true, message: expect.stringContaining('changed profile') });
    const again = await homes.workspace('web');
    expect(again.ok && again.home.differences).toEqual([]);
  });

  it('answers a workspace with no home, and refuses names that are not registered workspaces', async () => {
    const homes = createHomeServices();
    await homes.add({ source: makeHome('acme') });
    await syncRepo(makeRepo('lone', 'git@github.com:acme/other.git'), { accRoot: root });
    expect(await homes.workspace('lone')).toMatchObject({ ok: true, home: { workspace: 'lone', home: null, differences: [] } });
    expect(await homes.reset('lone')).toMatchObject({ ok: false, message: expect.stringContaining('no home to reset to') });
    // A folder next to the server is not a workspace.
    mkdirSync(path.join(root, 'registry-like'), { recursive: true });
    expect(await homes.workspace('registry-like')).toMatchObject({ ok: false, message: expect.stringContaining('Unknown workspace') });
    expect(await homes.reset('ghost')).toMatchObject({ ok: false, message: expect.stringContaining('Unknown workspace') });
  });
});

describe('library items of a home', () => {
  const skill = (name: string): string => `---\nname: ${name}\ndescription: d\n---\nbody of ${name}\n`;

  it('join the switch catalog and the rule and skill pages with their home: source path', async () => {
    const dir = makeHome('acme', { 'registry/rules/a.md': rule('home-a'), 'registry/skills/s1/SKILL.md': skill('home-skill') });
    expect(loadSwitchCatalog(root).rules.map((item) => item.id)).not.toContain('home-a');
    await createHomeServices().add({ source: dir });

    const catalog = loadSwitchCatalog(root);
    expect(catalog.rules.find((item) => item.id === 'home-a')?.sourcePath).toBe('home:acme/registry/rules/a.md');
    expect(catalog.skills.find((item) => item.id === 'home-skill')?.sourcePath).toBe('home:acme/registry/skills/s1/SKILL.md');

    const detail = readRuleDetailCore('home-a', root);
    expect(detail?.path).toBe('home:acme/registry/rules/a.md');
    expect(detail?.body).toBe('body of home-a');
    expect(detail?.frontmatter).toContain('id: home-a');
    expect(detail?.editorUrl).toContain(path.join(dir, 'registry', 'rules', 'a.md').split(path.sep).join('/'));
    const skillDetail = readSkillDetailCore('home-skill', root);
    expect(skillDetail?.path).toBe('home:acme/registry/skills/s1/SKILL.md');
    expect(skillDetail?.files.map((file) => file.path)).toEqual(['SKILL.md']);
  });
});
