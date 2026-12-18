import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lintHomes, homeRemoteClashes } from '../registry/lint-home.js';
import { homeWorkspaceSchema } from './home-schema.js';
import {
  manifestDefaults,
  manifestMatchesFolder,
  manifestMatchesRemote,
  manifestSwitches,
  matchManifest,
  readHomeManifests,
  repoIdentity,
  type ManifestCandidate,
} from './home-manifest.js';
import { normalizeRemote, sameFolderName } from './remote.js';

let dir: string;

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const manifest = (extra: Record<string, unknown> = {}) =>
  homeWorkspaceSchema.parse({ id: 'shop-web', match: { remotes: ['github.com/acme/shop-web'] }, ...extra });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-manifest-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('normalizeRemote', () => {
  it.each([
    ['https://github.com/acme/shop-web.git', 'github.com/acme/shop-web'],
    ['https://github.com/acme/shop-web', 'github.com/acme/shop-web'],
    ['https://github.com/acme/shop-web/', 'github.com/acme/shop-web'],
    ['HTTPS://User:Token@GitHub.com/Acme/Shop-Web.GIT', 'github.com/acme/shop-web'],
    ['git@github.com:acme/shop-web.git', 'github.com/acme/shop-web'],
    ['github.com:acme/shop-web', 'github.com/acme/shop-web'],
    ['ssh://git@github.com/acme/shop-web.git', 'github.com/acme/shop-web'],
    ['ssh://git@github.com:22/acme/shop-web.git', 'github.com/acme/shop-web'],
    ['git://github.com/acme/shop-web.git', 'github.com/acme/shop-web'],
    ['github.com/acme/shop-web', 'github.com/acme/shop-web'],
    ['  git@gitlab.example.com:group/sub/repo.git  ', 'gitlab.example.com/group/sub/repo'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeRemote(input)).toBe(expected);
  });

  it('keeps the path of a remote that is a folder, with / separators, on every platform', () => {
    expect(normalizeRemote('C:\\Git\\Shop.git')).toBe('c:/git/shop');
    expect(normalizeRemote('c:/git/shop.git')).toBe('c:/git/shop');
    expect(normalizeRemote('/srv/git/shop.git')).toBe('/srv/git/shop');
    expect(normalizeRemote('file:///srv/git/shop.git')).toBe('/srv/git/shop');
    expect(normalizeRemote('file:///C:/git/shop.git')).toBe('c:/git/shop');
  });

  it('gives the same text for a Windows path and its file URL', () => {
    expect(normalizeRemote('C:\\git\\shop.git')).toBe(normalizeRemote('file:///C:/git/shop.git'));
  });

  it('returns null for nothing usable', () => {
    expect(normalizeRemote('')).toBeNull();
    expect(normalizeRemote('   ')).toBeNull();
    expect(normalizeRemote('https://github.com')).toBeNull();
    expect(normalizeRemote('/')).toBeNull();
  });
});

describe('sameFolderName', () => {
  it('ignores case only on Windows and macOS', () => {
    expect(sameFolderName('Shop', 'shop', 'win32')).toBe(true);
    expect(sameFolderName('Shop', 'shop', 'darwin')).toBe(true);
    expect(sameFolderName('Shop', 'shop', 'linux')).toBe(false);
    expect(sameFolderName('shop', 'shop', 'linux')).toBe(true);
  });
});

describe('homeWorkspaceSchema', () => {
  it('accepts the manifest of the design and fills empty lists', () => {
    const parsed = homeWorkspaceSchema.parse({
      id: 'shop-web',
      match: { remotes: ['github.com/acme/shop-web'], folder: 'shop-web' },
      group: 'eshop',
      profile: 'web-ts',
      targets: ['cursor', 'kiro'],
      tools: ['codegraph', 'archify'],
      contentMode: 'hybrid',
      rules: { on: ['nextjs-app-router'], off: ['code-comments-english'] },
      skills: { on: [], off: [] },
      team: 'web-squad',
    });
    expect(parsed.rules).toEqual({ on: ['nextjs-app-router'], off: ['code-comments-english'] });
    expect(homeWorkspaceSchema.parse({ id: 'a', match: { folder: 'a' } }).match.remotes).toEqual([]);
  });

  it('is strict about keys and shapes', () => {
    const ok = { id: 'a', match: { folder: 'a' } };
    expect(homeWorkspaceSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(homeWorkspaceSchema.safeParse({ ...ok, match: { folder: 'a', url: 'x' } }).success).toBe(false);
    expect(homeWorkspaceSchema.safeParse({ id: 'Not Kebab', match: { folder: 'a' } }).success).toBe(false);
    expect(homeWorkspaceSchema.safeParse({ ...ok, contentMode: 'everything' }).success).toBe(false);
    expect(homeWorkspaceSchema.safeParse({ id: 'a' }).success).toBe(false);
  });

  it('needs a remote or a folder, and a folder name that is not a path', () => {
    expect(homeWorkspaceSchema.safeParse({ id: 'a', match: {} }).success).toBe(false);
    expect(homeWorkspaceSchema.safeParse({ id: 'a', match: { remotes: [] } }).success).toBe(false);
    expect(homeWorkspaceSchema.safeParse({ id: 'a', match: { folder: 'a/b' } }).success).toBe(false);
    expect(homeWorkspaceSchema.safeParse({ id: 'a', match: { folder: 'a\\b' } }).success).toBe(false);
    expect(homeWorkspaceSchema.safeParse({ id: 'a', match: { remotes: ['https://github.com'] } }).success).toBe(false);
  });

  it('refuses an id that is both on and off', () => {
    const result = homeWorkspaceSchema.safeParse({ id: 'a', match: { folder: 'a' }, rules: { on: ['x'], off: ['x'] } });
    expect(result.success).toBe(false);
  });
});

describe('readHomeManifests', () => {
  it('reads valid manifests and reports the damaged ones', () => {
    write(path.join(dir, 'workspaces/shop-web.yaml'), 'id: shop-web\nmatch:\n  remotes: [github.com/acme/shop-web]\n');
    write(path.join(dir, 'workspaces/bad-yaml.yaml'), 'id: [unclosed\n');
    write(path.join(dir, 'workspaces/bad-schema.yaml'), 'id: bad-schema\nmatch: {}\n');
    write(path.join(dir, 'workspaces/notes.md'), 'ignored');
    const result = readHomeManifests(dir);
    expect(result.manifests.map((item) => item.file)).toEqual(['workspaces/shop-web.yaml']);
    expect(result.errors.map((item) => item.file).sort()).toEqual(['workspaces/bad-schema.yaml', 'workspaces/bad-yaml.yaml']);
    expect(result.errors.find((item) => item.file.includes('bad-schema'))?.message).toContain('match');
  });

  it('is empty for a home without workspaces/', () => {
    expect(readHomeManifests(dir)).toEqual({ manifests: [], errors: [] });
  });

  it('does not follow a manifest that links outside the home', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'acc-outside-'));
    try {
      write(path.join(outside, 'x.yaml'), 'id: sneaky\nmatch:\n  folder: sneaky\n');
      mkdirSync(path.join(dir, 'workspaces'), { recursive: true });
      try {
        symlinkSync(path.join(outside, 'x.yaml'), path.join(dir, 'workspaces', 'sneaky.yaml'), 'file');
      } catch {
        return; // This machine cannot make links (Windows without developer mode): nothing to check.
      }
      expect(readHomeManifests(dir).manifests).toEqual([]);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('matching', () => {
  const candidate = (homeId: string, extra: Record<string, unknown>): ManifestCandidate<string> => ({
    homeId,
    manifest: homeWorkspaceSchema.parse({ match: { remotes: [] }, ...extra }),
    data: `${homeId}/${String(extra.id)}`,
  });

  it('normalizes the remotes of a clone and drops repeats', () => {
    const identity = repoIdentity(['git@github.com:acme/shop-web.git', 'https://github.com/acme/shop-web', ''], 'shop-web');
    expect(identity).toEqual({ remotes: ['github.com/acme/shop-web'], folder: 'shop-web' });
  });

  it('matches SSH, HTTPS and git@ remotes of the clone against one manifest spelling', () => {
    const wanted = manifest();
    for (const remote of ['git@github.com:acme/shop-web.git', 'https://github.com/acme/shop-web.git', 'ssh://git@github.com/acme/shop-web']) {
      expect(manifestMatchesRemote(wanted, repoIdentity([remote], 'x'))).toBe(true);
    }
    expect(manifestMatchesRemote(wanted, repoIdentity(['git@github.com:acme/other.git'], 'x'))).toBe(false);
    expect(manifestMatchesRemote(wanted, repoIdentity([], 'x'))).toBe(false);
  });

  it('matches the folder name', () => {
    const wanted = homeWorkspaceSchema.parse({ id: 'a', match: { folder: 'shop-web' } });
    expect(manifestMatchesFolder(wanted, repoIdentity([], 'shop-web'))).toBe(true);
    expect(manifestMatchesFolder(wanted, repoIdentity([], 'other'))).toBe(false);
    expect(manifestMatchesFolder(manifest(), repoIdentity([], 'shop-web'))).toBe(false);
  });

  it('prefers a remote match over a folder match and falls back to the folder', () => {
    const byRemote = candidate('h', { id: 'by-remote', match: { remotes: ['github.com/acme/shop-web'] } });
    const byFolder = candidate('h', { id: 'by-folder', match: { folder: 'web' } });
    const both = matchManifest([byFolder, byRemote], repoIdentity(['git@github.com:acme/shop-web.git'], 'web'));
    expect(both).toMatchObject({ kind: 'matched', by: 'remote', candidate: { data: 'h/by-remote' } });
    const folder = matchManifest([byFolder, byRemote], repoIdentity(['git@github.com:acme/else.git'], 'web'));
    expect(folder).toMatchObject({ kind: 'matched', by: 'folder', candidate: { data: 'h/by-folder' } });
    expect(matchManifest([byFolder, byRemote], repoIdentity([], 'nothing'))).toEqual({ kind: 'none' });
    expect(matchManifest([], repoIdentity([], 'web'))).toEqual({ kind: 'none' });
  });

  it('reports two homes that claim the same remote as ambiguous', () => {
    const one = candidate('home-a', { id: 'shop-web', match: { remotes: ['github.com/acme/shop-web'] } });
    const two = candidate('home-b', { id: 'shop-web', match: { remotes: ['git@github.com:acme/shop-web.git'] } });
    const outcome = matchManifest([one, two], repoIdentity(['https://github.com/acme/shop-web.git'], 'shop-web'));
    expect(outcome.kind).toBe('ambiguous');
    expect(outcome.kind === 'ambiguous' && outcome.candidates.map((item) => item.homeId)).toEqual(['home-a', 'home-b']);
  });

  it('reports two manifests that name the same folder as ambiguous', () => {
    const one = candidate('home-a', { id: 'one', match: { folder: 'web' } });
    const two = candidate('home-b', { id: 'two', match: { folder: 'web' } });
    expect(matchManifest([one, two], repoIdentity([], 'web'))).toMatchObject({ kind: 'ambiguous', by: 'folder' });
  });
});

describe('manifestDefaults', () => {
  it('lets the manifest win over the home defaults and fills what it leaves out', () => {
    const home = { defaults: { targets: ['cursor'], tools: ['codegraph'] } };
    expect(manifestDefaults(manifest(), home)).toMatchObject({ targets: ['cursor'], tools: ['codegraph'], rules: { on: [], off: [] } });
    expect(manifestDefaults(manifest({ targets: ['kiro'], tools: [] }), home)).toMatchObject({ targets: ['kiro'], tools: [] });
    const bare = manifestDefaults(manifest(), {});
    expect(bare.targets).toBeUndefined();
    expect(bare.tools).toBeUndefined();
    expect(bare.profile).toBeUndefined();
  });

  it('lists the switches in a fixed order', () => {
    const values = manifestDefaults(manifest({ rules: { on: ['a'], off: ['b'] }, skills: { on: ['c'], off: ['d'] } }), {});
    expect(manifestSwitches(values)).toEqual([
      { kind: 'rule', id: 'a', state: 'on' },
      { kind: 'rule', id: 'b', state: 'off' },
      { kind: 'skill', id: 'c', state: 'on' },
      { kind: 'skill', id: 'd', state: 'off' },
    ]);
  });
});

describe('lint of manifests', () => {
  function home(root: string, id: string, files: Record<string, string>): { id: string; dir: string } {
    const folder = path.join(root, id);
    write(path.join(folder, 'acc.home.yaml'), `schemaVersion: 1\nid: ${id}\n${files['groups'] ?? ''}`);
    for (const [file, text] of Object.entries(files)) if (file !== 'groups') write(path.join(folder, file), text);
    return { id, dir: folder };
  }

  function root(): string {
    const base = path.join(dir, 'base');
    write(path.join(base, 'acc.config.yaml'), 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\n');
    return base;
  }

  it('reports a file name that is not the id, a broken file, a duplicate remote and an unknown group', () => {
    const entry = home(dir, 'acme', {
      groups: 'groups:\n  eshop: [shop-web, ghost]\n',
      'workspaces/shop-web.yaml': 'id: shop-web\nmatch:\n  remotes: [github.com/acme/shop]\ngroup: other\n',
      'workspaces/wrong-name.yaml': 'id: shop-global\nmatch:\n  remotes: [git@github.com:acme/shop.git]\n',
      'workspaces/broken.yaml': 'id: broken\n',
    });
    const issues = lintHomes(root(), [entry]);
    const text = issues.map((item) => `${item.severity ?? 'error'} ${item.file}: ${item.message}`).join('\n');
    expect(text).toContain('workspaces/wrong-name.yaml: id shop-global must match the file name');
    expect(text).toContain('workspaces/broken.yaml');
    expect(text).toMatch(/remote github\.com\/acme\/shop is also claimed by/);
    expect(text).toContain('warn home:acme/workspaces/shop-web.yaml: group other is not listed');
    expect(text).toContain('group eshop lists ghost, which has no workspace manifest');
  });

  it('is clean for a valid home and warns when a locked rule is switched off', () => {
    const base = root();
    write(path.join(base, 'registry/rules/keep.md'), '---\nid: keep\ntitle: keep\nactivation: always\nlocked: true\n---\nx\n');
    const entry = home(dir, 'acme', {
      groups: 'groups:\n  eshop: [shop-web]\n',
      'workspaces/shop-web.yaml': 'id: shop-web\nmatch:\n  remotes: [github.com/acme/shop]\ngroup: eshop\nrules:\n  off: [keep]\n',
    });
    const issues = lintHomes(base, [entry]);
    expect(issues).toEqual([{ file: 'home:acme/workspaces/shop-web.yaml', message: 'rule keep is locked and cannot be switched off', severity: 'warn' }]);
  });

  it('flags a remote that two homes claim', () => {
    const one = home(dir, 'home-a', { 'workspaces/a.yaml': 'id: a\nmatch:\n  remotes: [github.com/acme/shop]\n' });
    const two = home(dir, 'home-b', { 'workspaces/b.yaml': 'id: b\nmatch:\n  remotes: [https://github.com/Acme/Shop.git]\n' });
    expect(homeRemoteClashes([one, two])).toEqual([{ remote: 'github.com/acme/shop', homes: ['home-a', 'home-b'] }]);
    expect(lintHomes(root(), [one, two]).some((item) => item.file === 'homes' && item.message.includes('home-a and home-b'))).toBe(true);
    expect(homeRemoteClashes([one])).toEqual([]);
  });
});
