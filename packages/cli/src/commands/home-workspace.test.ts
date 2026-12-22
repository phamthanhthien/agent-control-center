import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { machineHomes } from '@acc/core';
import {
  applySwitchBatch,
  closeDatabase,
  openDatabase,
  readSwitches,
  readWorkspaceHome,
  readWorkspaceTools,
  setWorkspaceTools,
  writeWorkspaceHome,
  type AccDatabase,
} from '@acc/db';
import { accHome, doctor, initAcc, syncRepo, type SyncResult } from './engine.js';
import { homeCommand, HOME_USAGE } from './home-command.js';
import { gitRemotes, readHomeSources, resolveHome } from './home-match.js';
import { homeStatus } from './home-workspace.js';
import { lintAll } from './commands.js';

const cwd = process.cwd();
const previous = process.env.ACC_HOME;
const previousSkip = process.env.ACC_SKIP_TOOLS;
let root: string;
let scratch: string[];

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const rule = (id: string, activation = 'always'): string => `---\nid: ${id}\ntitle: ${id}\nactivation: ${activation}\n---\nbody of ${id}\n`;

function temp(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  scratch.push(dir);
  return dir;
}

/** A git clone named `name` (the folder name is the ACC workspace id), with the given remotes. */
function makeRepo(name: string, remotes: string[] = []): string {
  const repo = path.join(temp('acc-hw-repo-'), name);
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: repo });
  remotes.forEach((url, index) => execFileSync('git', ['remote', 'add', index === 0 ? 'origin' : `r${index}`, url], { cwd: repo }));
  return repo;
}

/** A home folder with `acc.home.yaml` and the given files (path inside the home to text). */
function makeHome(id: string, files: Record<string, string> = {}, extraConfig = ''): string {
  const dir = path.join(temp('acc-hw-home-'), id);
  write(path.join(dir, 'acc.home.yaml'), `schemaVersion: 1\nid: ${id}\n${extraConfig}`);
  for (const [file, text] of Object.entries(files)) write(path.join(dir, file), text);
  return dir;
}

const manifest = (id: string, body: string): string => `id: ${id}\n${body}`;
const shopRemote = 'match:\n  remotes: [github.com/acme/shop-web]\n';

async function addHome(dir: string): Promise<void> {
  await homeCommand(['add', dir, '--yes'], { yes: true });
}

function withDb<T>(work: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  try {
    return work(db);
  } finally {
    closeDatabase(db);
  }
}

const sync = (repo: string, options: Parameters<typeof syncRepo>[1] = {}): Promise<SyncResult> => syncRepo(repo, { accRoot: root, ...options });
/** True when the sync writes (or keeps) a file for 	ext; a file it removes does not count. */
const has = (result: SyncResult, text: string): boolean => result.files.some((file) => file.path.includes(text) && file.status !== 'remove');

beforeEach(() => {
  scratch = [];
  root = temp('acc-hw-root-');
  process.env.ACC_HOME = temp('acc-hw-acchome-');
  process.env.ACC_SKIP_TOOLS = '1';
  write(
    path.join(root, 'acc.config.yaml'),
    `schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n  - { id: kiro, use: builtin:kiro, enabled: true }\n`
  );
  write(
    path.join(root, 'registry/bootstrap/acc-bootstrap.md'),
    `---\nid: acc-bootstrap\ntitle: boot\nactivation: always\ncritical: true\nlocked: true\ntags: []\npriority: 0\n---\nCall get_rules.\n`
  );
  write(path.join(root, 'registry/rules/base.md'), rule('base-a'));
  process.chdir(root);
  initAcc(root, { targets: ['cursor', 'kiro'] });
});

afterEach(() => {
  process.chdir(cwd);
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
  if (previousSkip === undefined) delete process.env.ACC_SKIP_TOOLS;
  else process.env.ACC_SKIP_TOOLS = previousSkip;
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

describe('matching a repo to a manifest in acc sync', () => {
  it('matches by remote whatever the spelling, records it and brings the home registry in', async () => {
    const home = makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote), 'registry/rules/a.md': rule('home-a') });
    await addHome(home);
    const repo = makeRepo('web', ['git@github.com:Acme/Shop-Web.git']);
    const result = await sync(repo);
    expect(result.home).toEqual({ homeId: 'acme', manifestId: 'shop-web', matchedBy: 'remote' });
    expect(has(result, 'home-a')).toBe(true);
    expect(has(result, 'base-a')).toBe(true);
    expect(withDb((db) => readWorkspaceHome(db, 'web'))).toMatchObject({
      workspaceId: 'web',
      homeId: 'acme',
      manifestId: 'shop-web',
      matchedBy: 'remote',
      appliedSha: null,
    });
  });

  it('matches https and ssh spellings of the same remote alike', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', 'match:\n  remotes: [https://github.com/acme/shop-web.git]\n') }));
    const result = await sync(makeRepo('clone', ['ssh://git@github.com:22/acme/shop-web']));
    expect(result.home?.matchedBy).toBe('remote');
  });

  it('applies nothing to a repo that no manifest describes', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote), 'registry/rules/a.md': rule('home-a') }));
    const withOther = await sync(makeRepo('other', ['git@github.com:acme/other.git']));
    expect(withOther.home).toBeUndefined();
    expect(has(withOther, 'home-a')).toBe(false);
    const noRemote = await sync(makeRepo('bare'));
    expect(noRemote.home).toBeUndefined();
    expect(withDb((db) => readWorkspaceHome(db, 'other'))).toBeNull();
  });

  it('falls back to the folder name when no remote matches', async () => {
    await addHome(makeHome('acme', { 'workspaces/legacy.yaml': manifest('legacy', 'match:\n  folder: legacy-app\n'), 'registry/rules/a.md': rule('home-a') }));
    const noRemote = await sync(makeRepo('legacy-app'));
    expect(noRemote.home).toEqual({ homeId: 'acme', manifestId: 'legacy', matchedBy: 'folder' });
    expect(has(noRemote, 'home-a')).toBe(true);
    const otherRemote = await sync(makeRepo('legacy-app', ['git@github.com:someone/else.git']));
    expect(otherRemote.home?.matchedBy).toBe('folder');
    expect(withDb((db) => readWorkspaceHome(db, 'legacy-app'))).toMatchObject({ matchedBy: 'folder' });
  });

  it('prefers a remote match over a folder match', async () => {
    await addHome(
      makeHome('acme', {
        'workspaces/by-folder.yaml': manifest('by-folder', 'match:\n  folder: web\n'),
        'workspaces/by-remote.yaml': manifest('by-remote', shopRemote),
      })
    );
    const result = await sync(makeRepo('web', ['https://github.com/acme/shop-web']));
    expect(result.home).toEqual({ homeId: 'acme', manifestId: 'by-remote', matchedBy: 'remote' });
  });

  it('brings the shared project rules of the manifest, for this workspace only', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote), 'project/shop-web/team.md': rule('team-shared') }));
    const matched = await sync(makeRepo('web', ['git@github.com:acme/shop-web.git']));
    expect(has(matched, 'team-shared')).toBe(true);
    const other = await sync(makeRepo('elsewhere'));
    expect(has(other, 'team-shared')).toBe(false);
  });

  it('ignores a manifest file that is damaged and a home whose folder is gone', async () => {
    const home = makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote) });
    await addHome(home);
    // A file that breaks later is reported by acc lint and matches nothing; the other manifests still work.
    write(path.join(home, 'workspaces/broken.yaml'), 'id: broken\nmatch: {}\n');
    const gone = makeHome('gone', { 'workspaces/g.yaml': manifest('g', shopRemote) });
    await addHome(gone);
    rmSync(gone, { recursive: true, force: true });
    expect(readHomeSources().map((source) => source.entry.id)).toEqual(['acme']);
    const result = await sync(makeRepo('web', ['git@github.com:acme/shop-web.git']));
    expect(result.home?.homeId).toBe('acme');
  });

  it('writes nothing to the database on a dry run but still reports the match', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote) }));
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    const result = await sync(repo, { dryRun: true });
    expect(result.home?.manifestId).toBe('shop-web');
    expect(withDb((db) => db.$sqlite.prepare('SELECT COUNT(*) AS n FROM workspaces').get() as { n: number }).n).toBe(0);
    expect(withDb((db) => readWorkspaceHome(db, 'web'))).toBeNull();
  });

  it('leaves the home out when told to', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote), 'registry/rules/a.md': rule('home-a') }));
    const result = await sync(makeRepo('web', ['git@github.com:acme/shop-web.git']), { home: false });
    expect(result.home).toBeUndefined();
    expect(has(result, 'home-a')).toBe(false);
  });

  it('forgets an automatic match that no longer holds', async () => {
    const home = makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote) });
    await addHome(home);
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    await sync(repo);
    expect(withDb((db) => readWorkspaceHome(db, 'web'))).not.toBeNull();
    write(path.join(home, 'workspaces/shop-web.yaml'), manifest('shop-web', 'match:\n  remotes: [github.com/acme/moved]\n'));
    const result = await sync(repo);
    expect(result.home).toBeUndefined();
    expect(withDb((db) => readWorkspaceHome(db, 'web'))).toBeNull();
  });

  it('reads remotes from every remote of the clone with one git call result', () => {
    const repo = makeRepo('multi', ['git@github.com:acme/a.git', 'https://github.com/acme/b.git']);
    expect(gitRemotes(repo).sort()).toEqual(['git@github.com:acme/a.git', 'https://github.com/acme/b.git']);
    expect(gitRemotes(path.join(repo, 'does-not-exist'))).toEqual([]);
  });
});

describe('two homes for one repo', () => {
  async function twoHomes(): Promise<{ repo: string }> {
    await addHome(makeHome('home-a', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote), 'registry/rules/a.md': rule('rule-from-a') }));
    await addHome(makeHome('home-b', { 'workspaces/web.yaml': manifest('web', shopRemote), 'registry/rules/b.md': rule('rule-from-b') }));
    return { repo: makeRepo('web', ['git@github.com:acme/shop-web.git']) };
  }

  it('applies neither, says why, and doctor reports an error', async () => {
    const { repo } = await twoHomes();
    const result = await sync(repo);
    expect(result.home).toBeUndefined();
    expect(has(result, 'rule-from-a')).toBe(false);
    expect(has(result, 'rule-from-b')).toBe(false);
    expect(result.warnings?.join('\n')).toMatch(/matches home-a\/shop-web and home-b\/web by remote, so none is applied/);
    expect(withDb((db) => readWorkspaceHome(db, 'web'))).toBeNull();
    expect(doctor(root).some((line) => line.startsWith('fail workspace web:') && line.includes('home-a/shop-web'))).toBe(true);
    expect(lintAll(root).some((issue) => issue.file === 'homes' && issue.message.includes('home-a and home-b'))).toBe(true);
  });

  it('attach picks one, keeps it across syncs, and detach lets go', async () => {
    const { repo } = await twoHomes();
    await sync(repo);
    const out = await homeCommand(['attach', 'web', 'home-b'], { yes: false });
    expect(out).toContain('attached web to home-b/web');
    const result = await sync(repo);
    expect(result.home).toEqual({ homeId: 'home-b', manifestId: 'web', matchedBy: 'manual' });
    expect(has(result, 'rule-from-b')).toBe(true);
    expect(has(result, 'rule-from-a')).toBe(false);
    expect((await sync(repo)).home?.matchedBy).toBe('manual');
    expect(doctor(root).some((line) => line.startsWith('fail workspace'))).toBe(false);
    const detached = await homeCommand(['detach', 'web'], { yes: false });
    expect(detached).toContain('detached web');
    // Both homes still claim the repo, so nothing matches it by itself: no reattach note.
    expect(detached).not.toContain('still matches');
    expect((await sync(repo)).home).toBeUndefined();
  });

  it('attach can name the manifest, and refuses unknown homes, manifests and workspaces', async () => {
    const { repo } = await twoHomes();
    await sync(repo);
    write(path.join(machineHomes().find((item) => item.id === 'home-a')?.dir ?? '', 'workspaces/second.yaml'), manifest('second', 'match:\n  folder: web\n'));
    expect(await homeCommand(['attach', 'web', 'home-a', '--manifest', 'second'], { yes: false })).toContain('home-a/second');
    expect(withDb((db) => readWorkspaceHome(db, 'web'))).toMatchObject({ manifestId: 'second', matchedBy: 'manual' });
    await expect(homeCommand(['attach', 'web', 'nope'], { yes: false })).rejects.toThrow(/Unknown home: nope/);
    await expect(homeCommand(['attach', 'web', 'home-a', '--manifest', 'zzz'], { yes: false })).rejects.toThrow(/no manifest zzz/);
    await expect(homeCommand(['attach', 'ghost', 'home-a'], { yes: false })).rejects.toThrow(/Unknown workspace: ghost/);
    expect(await homeCommand(['attach', 'web'], { yes: false })).toBe(HOME_USAGE);
  });

  it('a hand-picked match whose home is gone applies nothing and warns, and stays recorded', async () => {
    const { repo } = await twoHomes();
    await sync(repo);
    await homeCommand(['attach', 'web', 'home-b'], { yes: false });
    await homeCommand(['remove', 'home-b'], { yes: false });
    const result = await sync(repo);
    expect(result.home).toBeUndefined();
    expect(result.warnings?.join('\n')).toContain('attached to home-b/web, which is not available');
    expect(withDb((db) => readWorkspaceHome(db, 'web'))).toMatchObject({ matchedBy: 'manual' });
    expect(doctor(root).some((line) => line.startsWith('warn workspace web:'))).toBe(true);
    expect(
      resolveHome(
        repo,
        withDb((db) => readWorkspaceHome(db, 'web'))
      ).problem
    ).toBe('unavailable');
  });

  it('warns when a home is added that claims a remote another home already claims', async () => {
    await addHome(makeHome('home-a', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote) }));
    const output = await homeCommand(['add', makeHome('home-b', { 'workspaces/web.yaml': manifest('web', shopRemote) }), '--yes'], { yes: true });
    expect(output).toContain('warning: homes: remote github.com/acme/shop-web is also claimed by home-a');
    expect(output).toContain('added home-b');
  });
});

describe('manifest values in acc sync', () => {
  it('fills the profile of a workspace that has none and leaves a later choice alone', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}profile: web-ts\n`) }));
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    await sync(repo);
    const profile = (): string | null =>
      withDb((db) => (db.$sqlite.prepare("SELECT profile_id AS p FROM workspaces WHERE id = 'web'").get() as { p: string | null }).p);
    expect(profile()).toBe('web-ts');
    withDb((db) => db.$sqlite.prepare("UPDATE workspaces SET profile_id = 'mine' WHERE id = 'web'").run());
    await sync(repo);
    expect(profile()).toBe('mine');
    const status = await homeStatus('web');
    expect(status.differences).toContainEqual({ field: 'profile', manifest: 'web-ts', here: 'mine' });
    expect(await homeCommand(['reset', 'web'], { yes: false })).toContain('changed profile');
    expect(profile()).toBe('web-ts');
    expect((await homeStatus('web')).differences).toEqual([]);
  });

  it('fills the profile of a workspace that was registered before, when it has none', async () => {
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    await sync(repo);
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}profile: web-ts\n`) }));
    await sync(repo);
    expect(withDb((db) => (db.$sqlite.prepare("SELECT profile_id AS p FROM workspaces WHERE id = 'web'").get() as { p: string | null }).p)).toBe('web-ts');
  });

  it('switches rules on and off where the workspace has no choice, and a stored choice wins', async () => {
    await addHome(
      makeHome('acme', {
        'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}rules:\n  off: [base-a]\n  on: [manual-one]\n`),
        'registry/rules/m.md': rule('manual-one', 'manual'),
      })
    );
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    const first = await sync(repo);
    expect(has(first, 'base-a')).toBe(false);
    const switches = withDb((db) => readSwitches(db).filter((item) => item.workspaceId === 'web'));
    expect(switches).toEqual(
      expect.arrayContaining([
        { kind: 'rule', artifactId: 'base-a', workspaceId: 'web', state: 'off' },
        { kind: 'rule', artifactId: 'manual-one', workspaceId: 'web', state: 'on' },
      ])
    );
    const changes = withDb((db) => db.$sqlite.prepare("SELECT source FROM artifact_switch_changes WHERE workspace_id = 'web'").all() as { source: string }[]);
    expect(changes.map((item) => item.source)).toEqual(['cli', 'cli']);
    // The person switches base-a back on here. A later sync (a pull of the home) keeps that.
    withDb((db) => applySwitchBatch(db, [{ kind: 'rule', id: 'base-a', workspaceId: 'web', state: 'on' }], { source: 'cli', machineId: 'm' }));
    const second = await sync(repo);
    expect(has(second, 'base-a')).toBe(true);
    const differences = (await homeStatus('web')).differences;
    expect(differences).toContainEqual({ field: 'rule base-a', manifest: 'off', here: 'on' });
    expect(differences.some((item) => item.field === 'rule manual-one')).toBe(false);
    expect(await homeCommand(['reset', 'web'], { yes: false })).toContain('changed rule base-a');
    expect(has(await sync(repo), 'base-a')).toBe(false);
  });

  it('a global switch does not count as the workspace having a choice', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}rules:\n  off: [base-a]\n`) }));
    withDb((db) => applySwitchBatch(db, [{ kind: 'rule', id: 'base-a', workspaceId: null, state: 'on' }], { source: 'cli', machineId: 'm' }));
    const result = await sync(makeRepo('web', ['git@github.com:acme/shop-web.git']));
    expect(has(result, 'base-a')).toBe(false);
  });

  it('narrows the targets of the workspace to the ones the manifest lists', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}targets: [cursor]\n`) }));
    const matched = await sync(makeRepo('web', ['git@github.com:acme/shop-web.git']));
    expect(new Set(matched.files.map((file) => file.targetId))).toEqual(
      new Set(['cursor', 'acc'].filter((id) => matched.files.some((file) => file.targetId === id)))
    );
    expect(matched.files.some((file) => file.targetId === 'kiro')).toBe(false);
    expect(matched.files.some((file) => file.targetId === 'cursor')).toBe(true);
    const plain = await sync(makeRepo('plain'));
    expect(plain.files.some((file) => file.targetId === 'kiro')).toBe(true);
  });

  it('takes targets from the home defaults when the manifest has none, and warns about an unknown target', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote) }, 'defaults:\n  targets: [kiro, nonesuch]\n'));
    const result = await sync(makeRepo('web', ['git@github.com:acme/shop-web.git']));
    expect(result.files.some((file) => file.targetId === 'cursor')).toBe(false);
    expect(result.files.some((file) => file.targetId === 'kiro')).toBe(true);
    expect(result.warnings?.join('\n')).toContain('target nonesuch of the manifest is not in acc.config.yaml');
  });

  it('never writes a target the machine did not choose, even if the manifest lists it', async () => {
    initAcc(root, { targets: ['cursor'] });
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}targets: [cursor, kiro]\n`) }));
    const result = await sync(makeRepo('web', ['git@github.com:acme/shop-web.git']));
    expect(result.files.some((file) => file.targetId === 'kiro')).toBe(false);
    expect((await homeStatus('web')).differences.find((item) => item.field === 'targets')?.here).toContain('kiro not chosen on this machine');
  });

  it('uses the content mode of the manifest for this workspace only', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}contentMode: mcp-only\n`) }));
    const matched = await sync(makeRepo('web', ['git@github.com:acme/shop-web.git']), { detail: true });
    expect(matched.facts?.contentMode).toBe('mcp-only');
    const plain = await sync(makeRepo('plain'), { detail: true });
    expect(plain.facts?.contentMode).toBe('hybrid');
    expect(withDb((db) => (db.$sqlite.prepare("SELECT content_mode AS m FROM workspaces WHERE id = 'web'").get() as { m: string }).m)).toBe('mcp-only');
  });

  it('applies the tools of the manifest once, to a workspace with no stored tool choice', async () => {
    cpSync(path.join(cwd, 'registry', 'tools'), path.join(root, 'registry', 'tools'), { recursive: true });
    delete process.env.ACC_SKIP_TOOLS;
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}tools: [figma]\n`) }));
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    const result = await sync(repo, { skipTools: false, installTools: false });
    expect(result.tools?.filter((tool) => tool.enabled).map((tool) => tool.id)).toEqual(['figma']);
    const stored = (): Record<string, boolean> => withDb((db) => readWorkspaceTools(db, 'web'));
    expect(stored().figma).toBe(true);
    expect(stored().codegraph).toBe(false);
    // The person turns figma off and codegraph on here. The next sync keeps those choices.
    withDb((db) => setWorkspaceTools(db, 'web', { figma: false, codegraph: true }));
    await sync(repo, { skipTools: false, installTools: false });
    expect(stored()).toMatchObject({ figma: false, codegraph: true });
    const differences = (await homeStatus('web')).differences.find((item) => item.field === 'tools');
    expect(differences).toEqual({ field: 'tools', manifest: 'figma', here: 'codegraph' });
    // reset takes the manifest again.
    expect(await homeCommand(['reset', 'web'], { yes: false })).toMatch(/changed .*tool figma.*tool codegraph|changed .*tool codegraph.*tool figma/);
    expect(stored()).toMatchObject({ figma: true, codegraph: false });
    expect((await homeStatus('web')).differences).toEqual([]);
  });

  it('does not touch values the manifest leaves out', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote) }));
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    await sync(repo);
    expect(withDb((db) => readSwitches(db))).toEqual([]);
    expect(withDb((db) => (db.$sqlite.prepare("SELECT profile_id AS p FROM workspaces WHERE id = 'web'").get() as { p: string | null }).p)).toBeNull();
    expect((await homeStatus('web')).differences).toEqual([]);
    expect(await homeCommand(['reset', 'web'], { yes: false })).toContain('nothing differed');
  });
});

describe('acc home status', () => {
  async function matched(): Promise<string> {
    await addHome(
      makeHome(
        'acme',
        { 'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}group: eshop\nteam: web-squad\nprofile: web-ts\n`) },
        'groups:\n  eshop: [shop-web]\n'
      )
    );
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    await sync(repo);
    return repo;
  }

  it('describes a workspace by id, by path and by the folder you are in', async () => {
    const repo = await matched();
    withDb((db) => db.$sqlite.prepare("UPDATE workspaces SET profile_id = 'mine' WHERE id = 'web'").run());
    const byId = await homeCommand(['status', 'web'], { yes: false });
    expect(byId).toContain('home acme, manifest shop-web (workspaces/shop-web.yaml), matched by remote');
    expect(byId).toContain('group: eshop');
    expect(byId).toContain('team: web-squad');
    expect(byId).toContain('profile: manifest web-ts, here mine');
    expect(byId).toContain('acc home reset web');
    expect(await homeCommand(['status', repo], { yes: false })).toContain('manifest shop-web');
    process.chdir(repo);
    expect(await homeCommand(['status'], { yes: false })).toContain('manifest shop-web');
  });

  it('says so when this machine matches, and when there is no home', async () => {
    await matched();
    expect(await homeCommand(['status', 'web'], { yes: false })).toContain('this machine matches the manifest');
    const lone = makeRepo('lone');
    await sync(lone);
    expect(await homeCommand(['status', 'lone'], { yes: false })).toContain('home: none');
  });

  it('works for a folder that is not registered yet and says the next sync records it', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote) }));
    const repo = makeRepo('fresh', ['git@github.com:acme/shop-web.git']);
    const text = await homeCommand(['status', repo], { yes: false });
    expect(text).toContain('(not registered yet)');
    expect(text).toContain('recorded by the next acc sync');
    await expect(homeCommand(['status', path.join(repo, 'missing')], { yes: false })).rejects.toThrow(/Unknown workspace/);
  });

  it('prints JSON and an overview of all workspaces', async () => {
    await matched();
    await sync(makeRepo('lone'));
    const json = JSON.parse(await homeCommand(['status', 'web', '--json'], { yes: false })) as { home: { homeId: string }; differences: unknown[] };
    expect(json.home.homeId).toBe('acme');
    expect(json.differences).toEqual([]);
    const all = await homeCommand(['status', '--all'], { yes: false });
    expect(all).toContain('web  acme/shop-web  by remote');
    expect(all).toContain('lone  no home');
    const allJson = JSON.parse(await homeCommand(['status', '--all', '--json'], { yes: false })) as { workspace: string; home: string | null }[];
    expect(allJson).toEqual(
      expect.arrayContaining([expect.objectContaining({ workspace: 'web', home: 'acme' }), expect.objectContaining({ workspace: 'lone', home: null })])
    );
  });

  it('shows manifest fields that the machine has not set yet as such', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}profile: web-ts\nrules:\n  off: [base-a]\n`) }));
    const fresh = await homeStatus(makeRepo('fresh', ['git@github.com:acme/shop-web.git']));
    expect(fresh.differences.map((item) => item.field)).toEqual(['profile', 'rule base-a']);
    expect(fresh.differences[0]?.here).toContain('not set');
  });
});

describe('acc home detach and reset', () => {
  it('detach on a workspace with no home says there is nothing to do', async () => {
    await sync(makeRepo('lone'));
    expect(await homeCommand(['detach', 'lone'], { yes: false })).toContain('has no home recorded');
    await expect(homeCommand(['detach', 'ghost'], { yes: false })).rejects.toThrow(/Unknown workspace/);
  });

  it('detach of an automatic match says the next sync records it again', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote) }));
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    await sync(repo);
    const out = await homeCommand(['detach', 'web'], { yes: false });
    expect(out).toContain('detached web');
    expect(out).toContain('still matches acme/shop-web by remote');
    expect(withDb((db) => readWorkspaceHome(db, 'web'))).toBeNull();
    expect((await sync(repo)).home?.matchedBy).toBe('remote');
    expect(withDb((db) => readWorkspaceHome(db, 'web'))).not.toBeNull();
  });

  it('detach of a hand-picked home that no longer matches by itself lets go for good', async () => {
    await addHome(makeHome('acme', { 'workspaces/other.yaml': manifest('other', 'match:\n  folder: never\n') }));
    const repo = makeRepo('web');
    await sync(repo);
    await homeCommand(['attach', 'web', 'acme', '--manifest', 'other'], { yes: false });
    expect((await sync(repo)).home).toMatchObject({ manifestId: 'other', matchedBy: 'manual' });
    const out = await homeCommand(['detach', 'web'], { yes: false });
    expect(out).toContain('detached web');
    expect(out).not.toContain('still matches');
    expect((await sync(repo)).home).toBeUndefined();
  });

  it('reset needs a home and names the problem when there are two', async () => {
    await sync(makeRepo('lone'));
    await expect(homeCommand(['reset', 'lone'], { yes: false })).rejects.toThrow(/no home to reset to/);
    await expect(homeCommand(['reset', 'ghost'], { yes: false })).rejects.toThrow(/Unknown workspace/);
    expect(await homeCommand(['reset'], { yes: false })).toBe(HOME_USAGE);
  });

  it('reset reports a tool the registry does not have and tells you to sync', async () => {
    cpSync(path.join(cwd, 'registry', 'tools'), path.join(root, 'registry', 'tools'), { recursive: true });
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', `${shopRemote}tools: [figma, ghost-tool]\n`) }));
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    await sync(repo);
    const out = await homeCommand(['reset', 'web'], { yes: false });
    expect(out).toContain('tool ghost-tool is not in the registry: skipped');
    expect(out).toMatch(/changed .*tool figma/);
    expect(out).toContain(`Run acc sync ${repo}`);
    expect(withDb((db) => readWorkspaceTools(db, 'web')).figma).toBe(true);
  });

  it('keeps the match row when a workspace is attached before any sync recorded it', async () => {
    await addHome(makeHome('acme', { 'workspaces/shop-web.yaml': manifest('shop-web', shopRemote) }));
    const repo = makeRepo('web', ['git@github.com:acme/shop-web.git']);
    await sync(repo);
    withDb((db) => writeWorkspaceHome(db, { workspaceId: 'web', homeId: 'acme', manifestId: 'shop-web', matchedBy: 'manual', appliedSha: 'abc123' }));
    await sync(repo);
    expect(withDb((db) => readWorkspaceHome(db, 'web'))).toMatchObject({ matchedBy: 'manual', appliedSha: 'abc123' });
  });
});

describe('acc home init', () => {
  it('writes acc.home.yaml and one manifest per registered workspace, then the home matches those repos', async () => {
    const one = makeRepo('shop-web', ['git@github.com:acme/shop-web.git']);
    const two = makeRepo('Seller_Portal', ['https://github.com/acme/seller-portal.git']);
    const three = makeRepo('no-remote');
    for (const repo of [one, two, three]) await sync(repo);
    withDb((db) => db.$sqlite.prepare("UPDATE workspaces SET profile_id = 'web-ts' WHERE id = 'shop-web'").run());
    withDb((db) => setWorkspaceTools(db, 'shop-web', { codegraph: true, figma: false }));
    const target = path.join(temp('acc-hw-init-'), 'My Home');
    const out = await homeCommand(['init', target, '--id', 'acme-web'], { yes: false });
    expect(out).toContain('workspaces/shop-web.yaml');
    expect(out).toContain('workspaces/seller-portal.yaml');
    expect(out).toContain('workspaces/no-remote.yaml');
    expect(out).toContain(`acc home add ${target}`);
    expect(readFileSync(path.join(target, 'acc.home.yaml'), 'utf8')).toContain('id: acme-web');
    const shop = readFileSync(path.join(target, 'workspaces/shop-web.yaml'), 'utf8');
    expect(shop).toContain('github.com/acme/shop-web');
    expect(shop).toContain('folder: shop-web');
    expect(shop).toContain('profile: web-ts');
    expect(shop).toContain('- codegraph');
    expect(shop).not.toContain('figma');
    expect(readFileSync(path.join(target, 'workspaces/no-remote.yaml'), 'utf8')).not.toContain('remotes');
    // The starter home is a valid home, and it matches the repos it was made from.
    await addHome(target);
    expect((await sync(one)).home).toEqual({ homeId: 'acme-web', manifestId: 'shop-web', matchedBy: 'remote' });
    expect((await sync(two)).home?.manifestId).toBe('seller-portal');
    expect((await sync(three)).home?.matchedBy).toBe('folder');
    expect(lintAll(root).filter((issue) => issue.severity !== 'warn' && issue.file.startsWith('home:'))).toEqual([]);
  });

  it('takes the id from the folder name, skips a disabled workspace and a remote another manifest has', async () => {
    const a = makeRepo('first', ['git@github.com:acme/same.git']);
    const b = makeRepo('second', ['https://github.com/acme/same']);
    const c = makeRepo('third');
    for (const repo of [a, b, c]) await sync(repo);
    withDb((db) => db.$sqlite.prepare("UPDATE workspaces SET disabled_at = '2026-12-01T00:00:00Z' WHERE id = 'third'").run());
    const target = path.join(temp('acc-hw-init-'), 'Team Setup');
    const out = await homeCommand(['init', target], { yes: false });
    expect(readFileSync(path.join(target, 'acc.home.yaml'), 'utf8')).toContain('id: team-setup');
    expect(out).toContain('second: remote github.com/acme/same already belongs to another manifest');
    expect(existsSync(path.join(target, 'workspaces/third.yaml'))).toBe(false);
    expect(readFileSync(path.join(target, 'workspaces/second.yaml'), 'utf8')).not.toContain('remotes');
  });

  it('works without any registered workspace and refuses to overwrite a home', async () => {
    const target = path.join(temp('acc-hw-init-'), 'empty-home');
    const out = await homeCommand(['init', target], { yes: false });
    expect(out).toContain('acc.home.yaml');
    expect(readFileSync(path.join(target, 'acc.home.yaml'), 'utf8')).toContain('schemaVersion: 1');
    await expect(homeCommand(['init', target], { yes: false })).rejects.toThrow(/already has an acc.home.yaml/);
    await expect(homeCommand(['init', path.join(temp('acc-hw-init-'), 'x'), '--id', 'Not Valid'], { yes: false })).rejects.toThrow(/not a valid home id/);
    expect(await homeCommand(['init'], { yes: false })).toBe(HOME_USAGE);
  });

  it('keeps a manifest file that is already there', async () => {
    await sync(makeRepo('web', ['git@github.com:acme/shop-web.git']));
    const target = path.join(temp('acc-hw-init-'), 'keep-home');
    write(path.join(target, 'workspaces/web.yaml'), 'id: web\nmatch:\n  folder: mine\n');
    const out = await homeCommand(['init', target], { yes: false });
    expect(out).toContain('kept workspaces/web.yaml');
    expect(readFileSync(path.join(target, 'workspaces/web.yaml'), 'utf8')).toContain('folder: mine');
  });
});
