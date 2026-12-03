import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  archifyBinPath,
  archifyCacheDir,
  archifyRunner,
  buildArchify,
  findRepoDependencies,
  listArchify,
  moduleGraphToArchitecture,
  OVERVIEW_FILE,
  overviewDiagram,
  repoDiagramFile,
  resolveArchifyFile,
  type ModuleGraph,
  type RepoBuildResult,
} from './build.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const tmp: string[] = [];
const temp = (prefix: string): string => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tmp.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of tmp) rmSync(dir, { recursive: true, force: true });
});

function writeFile(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A repo with three folders of code: ui imports api, api imports db. */
function tinyRepo(name: string, packageName = name): string {
  const dir = temp(`acc-archify-${name}-`);
  writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: packageName, version: '1.0.0' }));
  writeFile(path.join(dir, 'src/api/index.ts'), "import { q } from '../db/index';\nexport const a = q();\n");
  writeFile(path.join(dir, 'src/db/index.ts'), 'export const q = () => 1;\n');
  writeFile(path.join(dir, 'src/ui/index.ts'), "import { a } from '../api/index';\nexport const u = a;\n");
  return dir;
}

describe('moduleGraphToArchitecture', () => {
  const graph: ModuleGraph = {
    modules: [
      { id: 'a', label: 'apps/web', path: 'apps/web', files: 3, loc: 300 },
      { id: 'b', label: 'packages/db', path: 'packages/db', files: 2, loc: 200 },
      { id: 'c', label: '.specify/tools', path: '.specify/tools', files: 9, loc: 9000 },
      { id: 'd', label: 'packages/cli', path: 'packages/cli', files: 1, loc: 10 },
    ],
    edges: [
      { from: 'a', to: 'b', weight: 2 },
      { from: 'a', to: 'c', weight: 1 },
      { from: 'd', to: 'a', weight: 1 },
      { from: 'a', to: 'a', weight: 1 },
    ],
  };

  it('keeps source modules only, biggest first, and only the imports between kept modules', () => {
    const diagram = moduleGraphToArchitecture(graph, { title: 't', subtitle: 's', limit: 2 });
    expect(diagram?.components.map((c) => c.label)).toEqual(['apps/web', 'packages/db']);
    expect(diagram?.connections).toEqual([{ from: 'm1', to: 'm2' }]);
    expect(moduleGraphToArchitecture({ modules: [], edges: [] }, { title: 't', subtitle: 's', limit: 5 })).toBeNull();
  });

  it('sets the Back link when a parent is given', () => {
    const diagram = moduleGraphToArchitecture(graph, { title: 't', subtitle: 's', limit: 3, parentHref: OVERVIEW_FILE });
    expect(diagram?.meta.parentHref).toBe('overview.html');
  });
});

describe('findRepoDependencies', () => {
  it('draws an edge only when one registered workspace depends on a package another one publishes', () => {
    const lib = tinyRepo('lib', '@acme/lib');
    const app = tinyRepo('app');
    writeFile(path.join(app, 'package.json'), JSON.stringify({ name: 'app', dependencies: { '@acme/lib': '^1.0.0', react: '^19' } }));
    const solo = tinyRepo('solo');
    const edges = findRepoDependencies([
      { id: 'app', path: app },
      { id: 'lib', path: lib },
      { id: 'solo', path: solo },
    ]);
    expect(edges).toEqual([{ from: 'app', to: 'lib', via: ['@acme/lib'] }]);
  });

  it('finds none for repos that only share a scope or a company', () => {
    const one = tinyRepo('one');
    const two = tinyRepo('two');
    writeFile(path.join(one, 'package.json'), JSON.stringify({ name: '@acme/one', dependencies: { '@acme/common': '^1' } }));
    writeFile(path.join(two, 'package.json'), JSON.stringify({ name: '@acme/two', dependencies: { '@acme/branding': '^1' } }));
    expect(
      findRepoDependencies([
        { id: 'one', path: one },
        { id: 'two', path: two },
      ])
    ).toEqual([]);
  });

  it('does not count a package of the same workspace', () => {
    const mono = tinyRepo('mono');
    writeFile(path.join(mono, 'packages/x/package.json'), JSON.stringify({ name: '@m/x' }));
    writeFile(path.join(mono, 'package.json'), JSON.stringify({ name: 'mono', dependencies: { '@m/x': 'workspace:*' } }));
    expect(findRepoDependencies([{ id: 'mono', path: mono }])).toEqual([]);
  });
});

describe('overviewDiagram', () => {
  const workspaces = [
    { id: 'alpha', path: '/x/alpha' },
    { id: 'beta', path: '/x/beta' },
  ];
  const ok = (id: string): RepoBuildResult => ({ id, ok: true, file: repoDiagramFile(id), nodes: 5, edges: 4, message: 'ok' });

  it('has one node per registered workspace, a drilldown only for the ones with a diagram, and no edge without evidence', () => {
    const diagram = overviewDiagram(workspaces, new Map([['alpha', ok('alpha')]]), []);
    expect(diagram?.components).toHaveLength(2);
    expect(diagram?.components[0]).toMatchObject({ label: 'alpha', drilldowns: [{ href: 'repo-alpha.html' }] });
    expect(diagram?.components[1]).not.toHaveProperty('drilldowns');
    expect(diagram?.connections).toEqual([]);
  });

  it('draws an edge when a dependency is given', () => {
    const diagram = overviewDiagram(
      workspaces,
      new Map([
        ['alpha', ok('alpha')],
        ['beta', ok('beta')],
      ]),
      [{ from: 'alpha', to: 'beta', via: ['@acme/beta'] }]
    );
    expect(diagram?.connections).toEqual([{ from: 'w1', to: 'w2', label: '@acme/beta' }]);
  });
});

describe('the cache file route', () => {
  it('serves a plain html name from the top of the cache and nothing else', () => {
    const home = temp('acc-archify-home-');
    const dir = archifyCacheDir(home);
    writeFile(path.join(dir, 'overview.html'), '<html></html>');
    writeFile(path.join(dir, 'sub/inner.html'), '<html></html>');
    writeFile(path.join(home, 'secret.html'), 'secret');
    symlinkSync(path.join(home, 'secret.html'), path.join(dir, 'link.html'));
    expect(resolveArchifyFile(home, 'overview.html')).toBe(path.join(dir, 'overview.html'));
    for (const name of [
      '../secret.html',
      '..%2Fsecret.html',
      'sub/inner.html',
      '/etc/passwd',
      '.hidden.html',
      'overview.txt',
      'link.html',
      'missing.html',
      '',
    ]) {
      expect(resolveArchifyFile(home, name)).toBeNull();
    }
  });
});

describe('buildArchify with the vendored Archify', () => {
  const home = temp('acc-archify-build-');
  let alpha = '';
  let beta = '';
  let result: Awaited<ReturnType<typeof buildArchify>>;
  const repoDirBefore: Record<string, string[]> = {};

  beforeAll(async () => {
    alpha = tinyRepo('alpha');
    beta = tinyRepo('beta');
    repoDirBefore.alpha = readdirSync(alpha).sort();
    result = await buildArchify(
      [
        { id: 'alpha', path: alpha },
        { id: 'beta', path: beta },
        { id: 'gone', path: path.join(home, 'does-not-exist') },
      ],
      { home, runner: archifyRunner(archifyBinPath(root)) }
    );
  }, 120_000);

  it('writes one diagram per workspace and an overview that links to them, all in the cache', () => {
    const dir = archifyCacheDir(home);
    expect(result.repos.map((repo) => [repo.id, repo.ok])).toEqual([
      ['alpha', true],
      ['beta', true],
      ['gone', false],
    ]);
    expect(result.overview.ok).toBe(true);
    for (const file of ['overview.html', 'repo-alpha.html', 'repo-beta.html']) expect(existsSync(path.join(dir, file))).toBe(true);
    expect(existsSync(path.join(dir, 'repo-gone.html'))).toBe(false);
    const overview = readFileSync(path.join(dir, 'overview.html'), 'utf8');
    expect(overview).toContain('repo-alpha.html');
    expect(overview).toContain('repo-beta.html');
    expect(readFileSync(path.join(dir, 'repo-alpha.html'), 'utf8')).toContain('overview.html');
  });

  it('shows the three folders of the repo as nodes and its two imports as arrows', () => {
    const json = JSON.parse(readFileSync(path.join(archifyCacheDir(home), 'alpha', 'architecture.json'), 'utf8')) as {
      components: unknown[];
      connections: unknown[];
      meta: { parentHref: string };
    };
    expect(json.components).toHaveLength(3);
    expect(json.connections).toHaveLength(2);
    expect(json.meta.parentHref).toBe('overview.html');
  });

  it('draws no arrow between the registered workspaces and leaves the repos untouched', () => {
    expect(result.dependencies).toEqual([]);
    const overview = JSON.parse(readFileSync(path.join(archifyCacheDir(home), '_overview', 'overview.json'), 'utf8')) as {
      connections: unknown[];
      components: unknown[];
    };
    expect(overview.connections).toEqual([]);
    expect(overview.components).toHaveLength(3);
    expect(readdirSync(alpha).sort()).toEqual(repoDirBefore.alpha);
  });

  it('lists what is built', () => {
    const listing = listArchify(home, [
      { id: 'alpha', path: alpha },
      { id: 'gone', path: '/nope' },
    ]);
    expect(listing.overview?.file).toBe('overview.html');
    expect(listing.repos.map((repo) => [repo.id, repo.builtAt !== null])).toEqual([
      ['alpha', true],
      ['gone', false],
    ]);
  });
});
