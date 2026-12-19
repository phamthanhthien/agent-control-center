import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMemory, closeDatabase, openDatabase, type AccDatabase } from '@acc/db';
import { accHome, initAcc, syncRepo } from './engine.js';
import { HOME_USAGE, homeCommand } from './home-command.js';

// The pull case starts several git processes, which is slow on Windows.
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

const IDENTITY = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'];
const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', [...IDENTITY, ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const line = (id: string, text: string, type = 'fact'): string => JSON.stringify({ id, text, type });
const lines = (...rows: string[]): string => `${rows.join('\n')}\n`;
const SHOP_MANIFEST = 'id: shop-web\nmatch:\n  remotes: [github.com/acme/shop-web]\n';

/** A home folder with `acc.home.yaml`, a manifest for `shop-web` and the given files. */
function makeHome(files: Record<string, string> = {}, extraConfig = ''): string {
  const dir = path.join(temp('acc-hm-home-'), 'acme');
  write(path.join(dir, 'acc.home.yaml'), `schemaVersion: 1\nid: acme\n${extraConfig}`);
  write(path.join(dir, 'workspaces/shop-web.yaml'), SHOP_MANIFEST);
  for (const [file, text] of Object.entries(files)) write(path.join(dir, file), text);
  return dir;
}

function makeRepo(name: string, remote: string): string {
  const repo = path.join(temp('acc-hm-repo-'), name);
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

const memories = (): { text: string; status: string; ws: string | null; method: string }[] =>
  withDb(
    (db) =>
      db.$sqlite.prepare('SELECT text, status, origin_workspace AS ws, origin_method AS method FROM memories ORDER BY text').all() as {
        text: string;
        status: string;
        ws: string | null;
        method: string;
      }[]
  );
const active = (): string[] =>
  memories()
    .filter((item) => item.status === 'active')
    .map((item) => item.text);

const cmd = (...args: string[]): Promise<string> => homeCommand(args, { yes: args.includes('--yes') });
const registerRepo = async (name = 'web'): Promise<string> => {
  const repo = makeRepo(name, 'git@github.com:acme/shop-web.git');
  await syncRepo(repo, { accRoot: root });
  return repo;
};

beforeEach(() => {
  scratch = [];
  root = temp('acc-hm-root-');
  process.env.ACC_HOME = temp('acc-hm-acchome-');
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

describe('usage', () => {
  it('lists both memory commands', () => {
    expect(HOME_USAGE).toContain('acc home memory propose [<id>] [--workspace <ws>] [--global]');
    expect(HOME_USAGE).toContain('acc home memory import [<id>]');
  });
});

describe('acc home add imports shared memories', () => {
  it('adds global and repo memories of a registered workspace as active home memories', async () => {
    await registerRepo();
    const home = makeHome({
      'memory/global.jsonl': lines(line('G1', 'Write commit messages in the imperative mood', 'convention')),
      'memory/shop-web.jsonl': lines(line('R1', 'The export button reuses the shared table component', 'decision')),
    });
    const out = await cmd('add', home, '--yes');
    expect(out).toContain('memories of acme: 2 added, 0 already known, 0 removed');
    expect(memories()).toEqual([
      { text: 'The export button reuses the shared table component', status: 'active', ws: 'web', method: 'home' },
      { text: 'Write commit messages in the imperative mood', status: 'active', ws: null, method: 'home' },
    ]);
  });

  it('says what waits when no workspace matches yet, and imports it with acc home memory import', async () => {
    const home = makeHome({
      'memory/global.jsonl': lines(line('G1', 'Write commit messages in the imperative mood', 'convention')),
      'memory/shop-web.jsonl': lines(line('R1', 'The export button reuses the shared table component', 'decision')),
    });
    const out = await cmd('add', home, '--yes');
    expect(out).toContain('1 added');
    expect(out).toContain('1 waiting for a repo');
    expect(active()).toEqual(['Write commit messages in the imperative mood']);
    await registerRepo();
    const again = await cmd('memory', 'import');
    expect(again).toContain('memories of acme: 1 added, 1 already known, 0 removed');
    expect(active()).toHaveLength(2);
  });

  it('adds nothing twice and forgets a memory whose line was deleted', async () => {
    await registerRepo();
    const home = makeHome({
      'memory/shop-web.jsonl': lines(
        line('R1', 'The export button reuses the shared table component', 'decision'),
        line('R2', 'Avoid default exports in shared packages', 'convention')
      ),
    });
    await cmd('add', home, '--yes');
    expect(await cmd('memory', 'import', 'acme')).toContain('0 added, 2 already known, 0 removed');
    write(path.join(home, 'memory/shop-web.jsonl'), lines(line('R1', 'The export button reuses the shared table component', 'decision')));
    expect(await cmd('memory', 'import', 'acme')).toContain('0 added, 1 already known, 1 removed');
    expect(memories().map((item) => [item.text, item.status])).toEqual([
      ['Avoid default exports in shared packages', 'forgotten'],
      ['The export button reuses the shared table component', 'active'],
    ]);
  });

  it('ignores a file that names no manifest, reports a bad line and keeps going', async () => {
    const home = makeHome({
      'memory/global.jsonl': `oops\n${line('G1', 'Write commit messages in the imperative mood', 'convention')}\n`,
      'memory/unknown.jsonl': lines(line('U1', 'A memory of a repo the home has no manifest for')),
    });
    const out = await cmd('add', home, '--yes');
    expect(out).toContain('1 added');
    expect(out).toContain('warning: memory/unknown.jsonl: no manifest unknown in workspaces/');
    expect(out).toContain('warning: memory/global.jsonl:1: not JSON');
    expect(active()).toEqual(['Write commit messages in the imperative mood']);
  });

  it('does not touch memories when the home has no memory files', async () => {
    const out = await cmd('add', makeHome(), '--yes');
    expect(out).not.toContain('memories of');
    expect(memories()).toEqual([]);
  });

  it('is not an error of the command when the import fails', async () => {
    const home = makeHome({ 'memory/global.jsonl': lines(line('G1', 'Write commit messages in the imperative mood', 'convention')) });
    // A database the import cannot open.
    write(path.join(accHome(), 'acc.db'), 'this is not a database');
    const out = await cmd('add', home, '--yes');
    expect(out).toContain('added acme');
    expect(out).toContain('memories of acme were not imported');
  });

  it('does not follow a memory file that links outside the home', async () => {
    const outside = path.join(temp('acc-hm-outside-'), 'secret.jsonl');
    write(outside, lines(line('X1', 'A memory that lives outside of the home folder')));
    const home = makeHome({ 'memory/global.jsonl': lines(line('G1', 'Write commit messages in the imperative mood', 'convention')) });
    try {
      symlinkSync(outside, path.join(home, 'memory/shop-web.jsonl'), 'file');
    } catch {
      return; // Creating links needs a privilege some systems do not give.
    }
    await registerRepo();
    await cmd('add', home, '--yes');
    expect(active()).toEqual(['Write commit messages in the imperative mood']);
  });
});

describe('acc home pull imports shared memories', () => {
  it('adds the lines of a new commit and forgets the ones a later commit removed', async () => {
    const base = temp('acc-hm-remote-');
    const bare = path.join(base, 'acme.git');
    const work = path.join(base, 'work');
    mkdirSync(work);
    git(base, 'init', '-q', '--bare', '-b', 'main', bare);
    git(work, 'init', '-q', '-b', 'main');
    git(work, 'remote', 'add', 'origin', bare);
    const commit = (files: Record<string, string>): void => {
      for (const [file, text] of Object.entries(files)) write(path.join(work, file), text);
      git(work, 'add', '--all');
      git(work, 'commit', '-q', '-m', 'update');
      git(work, 'push', '-q', 'origin', 'main');
    };
    commit({
      'acc.home.yaml': 'schemaVersion: 1\nid: acme\n',
      'workspaces/shop-web.yaml': SHOP_MANIFEST,
      'memory/shop-web.jsonl': lines(line('R1', 'The export button reuses the shared table component', 'decision')),
    });
    await registerRepo();
    const added = await cmd('add', pathToFileURL(bare).href, '--yes');
    expect(added).toContain('memories of acme: 1 added');

    commit({
      'memory/shop-web.jsonl': lines(
        line('R1', 'The export button reuses the shared table component', 'decision'),
        line('R2', 'Avoid default exports in shared packages', 'convention')
      ),
    });
    const pulled = await cmd('pull', 'acme', '--yes');
    expect(pulled).toContain('memories of acme: 1 added, 1 already known, 0 removed');
    expect(active()).toHaveLength(2);

    commit({ 'memory/shop-web.jsonl': lines(line('R2', 'Avoid default exports in shared packages', 'convention')) });
    const last = await cmd('pull', 'acme', '--yes');
    expect(last).toContain('0 added, 1 already known, 1 removed');
    expect(active()).toEqual(['Avoid default exports in shared packages']);
  });
});

describe('acc home memory propose', () => {
  const remember = (text: string, workspace: string | null, type: 'decision' | 'fact' = 'decision'): void => {
    withDb((db) => addMemory(db, { text, type, scope: workspace ? 'repo' : 'global', workspace }));
  };
  const readFile = (home: string, file: string): string => readFileSync(path.join(home, file), 'utf8');

  it('refuses while memory.publish is off', async () => {
    const home = makeHome();
    await cmd('add', home, '--yes');
    await registerRepo();
    remember('The export button reuses the shared table component', 'web');
    const out = await cmd('memory', 'propose');
    expect(out).toContain('memory.publish is off');
    expect(existsSync(path.join(home, 'memory'))).toBe(false);
  });

  it('writes the active memories of a matching workspace, once', async () => {
    const home = makeHome({}, 'memory:\n  publish: confirmed\n');
    await cmd('add', home, '--yes');
    await registerRepo();
    remember('The export button reuses the shared table component', 'web');
    remember('Write commit messages in the imperative mood', null);
    withDb((db) =>
      addMemory(db, { text: 'A guess nobody confirmed yet about caching', type: 'fact', scope: 'repo', workspace: 'web', status: 'pending', method: 'llm' })
    );

    const out = await cmd('memory', 'propose', 'acme');
    expect(out).toContain('wrote 1 memory');
    expect(out).toContain('memory/shop-web.jsonl  +1');
    expect(out).toContain('ACC never commits or pushes');
    const written = readFile(home, 'memory/shop-web.jsonl').trim().split('\n');
    expect(written).toHaveLength(1);
    expect(JSON.parse(written[0] as string)).toMatchObject({
      text: 'The export button reuses the shared table component',
      scope: 'repo',
      originWorkspace: 'shop-web',
    });
    expect(existsSync(path.join(home, 'memory/global.jsonl'))).toBe(false);

    expect(await cmd('memory', 'propose', 'acme')).toContain('nothing new to propose');
    expect(readFile(home, 'memory/shop-web.jsonl').trim().split('\n')).toHaveLength(1);
  });

  it('adds global memories only with --global', async () => {
    const home = makeHome({}, 'memory:\n  publish: confirmed\n');
    await cmd('add', home, '--yes');
    remember('Write commit messages in the imperative mood', null);
    expect(await cmd('memory', 'propose')).toContain('nothing new to propose (add --global');
    const out = await cmd('memory', 'propose', '--global');
    expect(out).toContain('memory/global.jsonl  +1');
    expect(readFile(home, 'memory/global.jsonl')).toContain('Write commit messages in the imperative mood');
  });

  it('appends after a file that has no final newline and shows the git diff', async () => {
    const home = makeHome({ 'memory/shop-web.jsonl': line('R0', 'Avoid default exports in shared packages', 'convention') }, 'memory:\n  publish: confirmed\n');
    git(home, 'init', '-q', '-b', 'main');
    git(home, 'add', '--all');
    git(home, 'commit', '-q', '-m', 'first');
    await cmd('add', home, '--yes');
    await registerRepo();
    remember('The export button reuses the shared table component', 'web');
    const out = await cmd('memory', 'propose', 'acme', '--workspace', 'web');
    const rows = readFile(home, 'memory/shop-web.jsonl').trim().split('\n');
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => (JSON.parse(row) as { id: string }).id)[0]).toBe('R0');
    expect(out).toContain('memory/shop-web.jsonl |');
    // The line another person wrote is new here; what was proposed is already known, and is not offered again.
    expect(await cmd('memory', 'import', 'acme')).toContain('1 added, 1 already known');
    expect(await cmd('memory', 'propose', 'acme')).toContain('nothing new');
  });

  it('turns down a workspace that matches no manifest and an unknown workspace', async () => {
    const home = makeHome({}, 'memory:\n  publish: confirmed\n');
    await cmd('add', home, '--yes');
    const other = makeRepo('other', 'git@github.com:acme/other.git');
    await syncRepo(other, { accRoot: root });
    await expect(cmd('memory', 'propose', 'acme', '--workspace', 'other')).rejects.toThrow(/matches no manifest/);
    await expect(cmd('memory', 'propose', 'acme', '--workspace', 'nope')).rejects.toThrow(/Unknown workspace/);
    await expect(cmd('memory', 'propose', 'nope')).rejects.toThrow(/Unknown home/);
  });

  it('does not write through a memory folder that is a link', async () => {
    const home = makeHome({}, 'memory:\n  publish: confirmed\n');
    await cmd('add', home, '--yes');
    await registerRepo();
    remember('The export button reuses the shared table component', 'web');
    const outside = temp('acc-hm-outside-');
    try {
      symlinkSync(outside, path.join(home, 'memory'), 'junction');
    } catch {
      return;
    }
    await expect(cmd('memory', 'propose', 'acme')).rejects.toThrow(/outside|not a plain folder/);
    expect(existsSync(path.join(outside, 'shop-web.jsonl'))).toBe(false);
  });
});
